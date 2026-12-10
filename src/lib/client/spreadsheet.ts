"use client";

/**
 * Excel files created in the browser from the assistant's answer (nothing is uploaded or stored on
 * the server). The model writes a fenced ```spreadsheet block containing JSON:
 *
 *   { "filename": "Client report", "sheets": [ { "name": "Campaigns",
 *       "columns": ["Campaign", "Spend", "Sales", "ACoS"],
 *       "rows": [["Brand – SP", 1200.5, 5400, "=B2/C2"]] } ] }
 *
 * Numbers stay numbers, strings starting with "=" become formulas.
 */

export type SheetSpec = { name: string; columns: string[]; rows: (string | number | boolean | null)[][] };
export type SpreadsheetSpec = { filename: string; sheets: SheetSpec[] };

const MAX_SHEETS = 20;
const MAX_ROWS = 20_000;
const MAX_COLS = 100;

type Cell = string | number | boolean | null;
const isCell = (v: unknown): v is Cell => v === null || ["string", "number", "boolean"].includes(typeof v);

function sheetName(raw: unknown, i: number, used: Set<string>): string {
  // Excel: max 31 chars, none of : \ / ? * [ ]
  let n = (typeof raw === "string" ? raw : "").replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 31) || `Sheet${i + 1}`;
  let k = 2;
  while (used.has(n.toLowerCase())) n = `${n.slice(0, 28)} ${k++}`;
  used.add(n.toLowerCase());
  return n;
}

/**
 * Repairs the small JSON slips language models make: a missing or extra ] or }, trailing commas,
 * and a block cut off at the end. Strings are left untouched.
 */
export function repairJson(src: string): string {
  let out = "";
  const stack: string[] = [];
  let inStr = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      out += ch;
      if (ch === "\\") out += src[++i] ?? "";
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") {
      if (!stack.includes(ch)) continue; // stray closer: drop it
      while (stack.length && stack[stack.length - 1] !== ch) out = out.replace(/,\s*$/, "") + stack.pop(); // close what was left open
      stack.pop();
      out = out.replace(/,\s*$/, ""); // trailing comma before the closer
    }
    out += ch;
  }
  if (inStr) out += '"';
  out = out.replace(/,\s*$/, "");
  while (stack.length) out += stack.pop();
  return out;
}

/** Parses and validates the JSON the model wrote. Throws a readable error when it is unusable. */
export function parseSpreadsheet(json: string): SpreadsheetSpec {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    try {
      data = JSON.parse(repairJson(json));
    } catch {
      throw new Error("The spreadsheet data is not valid JSON.");
    }
  }
  const d = data as { filename?: unknown; sheets?: unknown; columns?: unknown; rows?: unknown; name?: unknown };
  // Accept a single sheet at the top level too.
  const rawSheets = Array.isArray(d.sheets) ? d.sheets : Array.isArray(d.rows) ? [d] : null;
  if (!rawSheets?.length) throw new Error("The spreadsheet has no sheets.");
  const used = new Set<string>();
  const sheets: SheetSpec[] = rawSheets.slice(0, MAX_SHEETS).map((s, i) => {
    const sh = s as { name?: unknown; columns?: unknown; rows?: unknown };
    const columns = (Array.isArray(sh.columns) ? sh.columns : []).slice(0, MAX_COLS).map((c) => String(c ?? ""));
    const rows = (Array.isArray(sh.rows) ? sh.rows : [])
      .slice(0, MAX_ROWS)
      .map((r) => (Array.isArray(r) ? r : r && typeof r === "object" ? columns.map((c) => (r as Record<string, unknown>)[c]) : [r]))
      .map((r) => r.slice(0, MAX_COLS).map((v) => (isCell(v) ? v : v === undefined ? null : JSON.stringify(v))));
    return { name: sheetName(sh.name, i, used), columns, rows };
  });
  const filename = (typeof d.filename === "string" ? d.filename : "Rohit AI export").replace(/\.xlsx$/i, "");
  return { filename, sheets };
}

/** Safe file name for downloads. */
export function fileName(name: string) {
  const base = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || "Rohit AI export";
  return `${base}.xlsx`;
}

/** Column widths from the longest value in each column (Excel character units). */
function widths(aoa: Cell[][]) {
  const w: number[] = [];
  for (const row of aoa) row.forEach((v, i) => (w[i] = Math.max(w[i] ?? 8, Math.min(60, String(v ?? "").length + 2))));
  return w.map((wch) => ({ wch }));
}

const PERCENT = /acos|tacos|ctr|cvr|conversion|rate|margin|share|%/i;
const MONEY = /spend|sales|revenue|cost|cpc|budget|profit|price|amount|inr|usd|\$|₹|€|£/i;

/**
 * Number formats by column header: ratio columns (ACoS, CTR…) as percentages when their values are
 * fractions or formulas, money columns with thousands separators.
 */
export type ColumnFormat = "percent" | "ratio" | "money" | null;

/** How a column's numbers should look, from its header and values (shared by the .xlsx and the viewer). */
export function columnFormat(col: string, vals: Cell[]): ColumnFormat {
  const nums = vals.filter((v): v is number => typeof v === "number");
  const formulas = vals.some((v) => typeof v === "string" && v.startsWith("="));
  if (!nums.length && !formulas) return null;
  if (/roas/i.test(col)) return "ratio";
  if (PERCENT.test(col) && nums.every((n) => Math.abs(n) <= 1.5)) return "percent";
  if (MONEY.test(col)) return "money";
  return null;
}

/** Display text for a number in a column of the given format. */
export function formatNumber(n: number, f: ColumnFormat): string {
  if (f === "percent") return `${(n * 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
  if (f === "ratio") return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (f === "money") return n.toLocaleString(undefined, { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
  return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

const Z: Record<Exclude<ColumnFormat, null>, string> = { percent: "0.00%", ratio: "0.00", money: "#,##0.00" };

function formatColumns(XLSX: typeof import("xlsx"), ws: import("xlsx").WorkSheet, s: SheetSpec) {
  s.columns.forEach((col, c) => {
    const f = columnFormat(col, s.rows.map((r) => r[c]));
    const z = f ? Z[f] : null;
    if (!z) return;
    for (let r = 1; r <= s.rows.length; r++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && (cell.t === "n" || cell.f)) cell.z = z;
    }
  });
}

export async function buildWorkbook(spec: SpreadsheetSpec) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  for (const s of spec.sheets) {
    const aoa: Cell[][] = s.columns.length ? [s.columns, ...s.rows] : s.rows;
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // Strings starting with "=" become live formulas.
    aoa.forEach((row, r) =>
      row.forEach((v, c) => {
        if (typeof v === "string" && /^=[A-Za-z0-9(]/.test(v)) ws[XLSX.utils.encode_cell({ r, c })] = { t: "n", f: v.slice(1) };
      }),
    );
    ws["!cols"] = widths(aoa);
    formatColumns(XLSX, ws, s);
    if (s.columns.length && aoa.length > 1) {
      ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: s.columns.length - 1 } }) };
      (ws as Record<string, unknown>)["!views"] = [{ state: "frozen", ySplit: 1 }];
    }
    XLSX.utils.book_append_sheet(wb, ws, s.name);
  }
  return { XLSX, wb };
}

export async function downloadSpreadsheet(spec: SpreadsheetSpec) {
  const { XLSX, wb } = await buildWorkbook(spec);
  XLSX.writeFile(wb, fileName(spec.filename), { compression: true });
}

/** Turns a table shown in an answer into an Excel file (numbers like "1,234.50" or "12%" become numbers). */
export async function downloadTable(table: HTMLTableElement, name = "Rohit AI table") {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.table_to_sheet(table, { raw: false });
  const range = XLSX.utils.decode_range(ws["!ref"] ?? "A1");
  const aoa: Cell[][] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const row: Cell[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) row.push((ws[XLSX.utils.encode_cell({ r, c })]?.v as Cell) ?? null);
    aoa.push(row);
  }
  ws["!cols"] = widths(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Table");
  XLSX.writeFile(wb, fileName(name), { compression: true });
}

/**
 * Splits answer text into markdown, ```spreadsheet blocks and ```document blocks (a block still
 * streaming has no closing fence yet). The closing fence must be ``` alone on its line.
 */
export type Segment = { kind: "md"; text: string } | { kind: "sheet"; json: string; complete: boolean } | { kind: "doc"; md: string; complete: boolean };
export function splitArtifacts(text: string): Segment[] {
  const out: Segment[] = [];
  const re = /```(spreadsheet|xlsx|excel|document|docx|word|pdf)[ \t]*\r?\n([\s\S]*?)(\r?\n```[ \t]*(?=\r?\n|$)|$)/g;
  let last = 0;
  for (let m: RegExpExecArray | null; (m = re.exec(text)); ) {
    if (m.index > last) out.push({ kind: "md", text: text.slice(last, m.index) });
    const complete = m[3] !== "";
    out.push(/^(document|docx|word|pdf)$/.test(m[1]) ? { kind: "doc", md: m[2], complete } : { kind: "sheet", json: m[2], complete });
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < text.length) out.push({ kind: "md", text: text.slice(last) });
  return out;
}

/** Every sheet with its formulas calculated (header row excluded), for previews and CSV. */
export async function computeSheets(spec: SpreadsheetSpec) {
  const { evaluate } = await import("./formula");
  const grids = evaluate(spec.sheets.map((s) => ({ name: s.name, cells: s.columns.length ? [s.columns, ...s.rows] : s.rows })));
  return spec.sheets.map((s, i) => (s.columns.length ? grids[i].slice(1) : grids[i]));
}

/** One sheet as CSV (calculated values, UTF-8 with BOM so Excel shows ₹ correctly). */
export async function downloadCsv(spec: SpreadsheetSpec, sheet = 0) {
  const s = spec.sheets[sheet];
  const rows = (await computeSheets(spec))[sheet];
  const esc = (v: unknown) => {
    const t = v == null ? "" : typeof v === "object" ? String((v as { error?: string }).error ?? "") : String(v);
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const csv = [...(s.columns.length ? [s.columns] : []), ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName(spec.sheets.length > 1 ? `${spec.filename} - ${s.name}` : spec.filename).replace(/\.xlsx$/, ".csv");
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
