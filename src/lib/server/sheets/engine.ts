import "server-only";
import { colIndex, colLetter, evaluate as evaluateFormulas, isError as isFormulaError } from "@/lib/client/formula";
import { compileRowExpr, parseNum, type CellVal } from "./expr";

export type SheetTable = {
  name: string;
  columns: string[];
  rows: CellVal[][];
  /** Optional live Excel formulas aligned with `rows` (`=SUM(...)`); `rows` holds evaluated values. */
  formulas?: (string | null)[][];
  truncatedRows?: number;
};

export type WorkbookData = {
  id: string;
  title: string;
  source: string; // e.g. "attachment:sales.xlsx", "google_sheet:abc", "drive_file:xyz", "work:cleaned"
  url?: string;
  sheets: SheetTable[];
};

const MAX_ROWS_LOAD = 30_000;
const MAX_COLS_LOAD = 100;
const MAX_CELLS_LOAD = 300_000;

export function normalizeCell(v: unknown): CellVal {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

export function normalizeHeaders(rawRow: unknown[], width: number): string[] {
  const seen = new Map<string, number>();
  const cols: string[] = [];
  for (let c = 0; c < width; c++) {
    const base = String(rawRow[c] ?? "").replace(/[\r\n]+/g, " ").trim() || `Column_${c + 1}`;
    const k = base.toLowerCase();
    const count = (seen.get(k) ?? 0) + 1;
    seen.set(k, count);
    cols.push(count === 1 ? base : `${base} (${count})`);
  }
  return cols;
}

export function rawGridToSheetTable(name: string, grid: unknown[][], headerRow1Based?: number): SheetTable {
  // Skip completely empty leading rows unless an explicit headerRow was passed.
  let startIdx = headerRow1Based ? Math.max(0, headerRow1Based - 1) : 0;
  if (!headerRow1Based) {
    while (startIdx < grid.length && grid[startIdx].every((c) => c === null || c === undefined || String(c).trim() === "")) {
      startIdx++;
    }
  }
  if (startIdx >= grid.length) return { name, columns: [], rows: [] };

  const headerRaw = grid[startIdx] ?? [];
  const dataRaw = grid.slice(startIdx + 1);
  let width = headerRaw.length;
  for (let i = 0; i < Math.min(dataRaw.length, 200); i++) width = Math.max(width, dataRaw[i]?.length ?? 0);
  width = Math.min(Math.max(width, 1), MAX_COLS_LOAD);

  const columns = normalizeHeaders(headerRaw, width);
  const maxRowsByCells = Math.max(1, Math.floor(MAX_CELLS_LOAD / Math.max(1, width)));
  const limit = Math.min(MAX_ROWS_LOAD, maxRowsByCells);
  const rows: CellVal[][] = [];
  let truncatedRows = 0;

  for (let i = 0; i < dataRaw.length; i++) {
    const raw = dataRaw[i] ?? [];
    // Skip trailing completely blank rows
    if (raw.every((c) => c === null || c === undefined || String(c).trim() === "")) continue;
    if (rows.length >= limit) {
      truncatedRows++;
      continue;
    }
    const row: CellVal[] = new Array(width);
    for (let c = 0; c < width; c++) row[c] = normalizeCell(raw[c]);
    rows.push(row);
  }
  return { name, columns, rows, ...(truncatedRows > 0 ? { truncatedRows } : {}) };
}

export async function parseBufferToWorkbook(
  buf: Buffer,
  kind: "xlsx" | "csv",
  opts: { id: string; title: string; source: string; url?: string },
): Promise<WorkbookData> {
  const XLSX = await import("xlsx");
  const wb =
    kind === "csv"
      ? XLSX.read(buf.toString("utf8"), { type: "string", raw: false, dense: true })
      : XLSX.read(buf, { type: "buffer", cellFormula: true, cellHTML: false, cellStyles: false, dense: true });
  const sheets: SheetTable[] = [];
  for (const name of wb.SheetNames.slice(0, 20)) {
    const ws = wb.Sheets[name];
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, defval: null }) as unknown[][];
    const table = rawGridToSheetTable(name, grid);
    // Preserve live Excel formulas when present (for editing and re-exporting).
    if (kind === "xlsx" && ws && table.rows.length > 0) {
      const formulas: (string | null)[][] = [];
      let hasFormula = false;
      const denseData = (ws as { "!data"?: Array<Array<{ f?: string } | undefined>> })["!data"];
      if (Array.isArray(denseData)) {
        for (let r = 0; r < table.rows.length; r++) {
          const srcRow = denseData[r + 1];
          const fRow: (string | null)[] = new Array(table.columns.length).fill(null);
          if (srcRow) {
            for (let c = 0; c < table.columns.length; c++) {
              const f = srcRow[c]?.f;
              if (f) {
                fRow[c] = f.startsWith("=") ? f : `=${f}`;
                hasFormula = true;
              }
            }
          }
          formulas.push(fRow);
        }
      }
      if (hasFormula) table.formulas = formulas;
    }
    sheets.push(table);
  }
  return { id: opts.id, title: opts.title, source: opts.source, url: opts.url, sheets };
}

export async function parseCsvTextToWorkbook(
  csvText: string,
  opts: { id: string; title: string; source: string },
): Promise<WorkbookData> {
  // Note: extracted attachment text can have "### Sheet: Name (...)\n..." sections.
  const sections = csvText.split(/^### Sheet:\s*/m).filter((s) => s.trim());
  const XLSX = await import("xlsx");
  const sheets: SheetTable[] = [];
  if (sections.length > 1 || csvText.startsWith("### Sheet:")) {
    for (const sec of sections.slice(0, 20)) {
      const nl = sec.indexOf("\n");
      if (nl < 0) continue;
      const head = sec.slice(0, nl);
      const name = head.replace(/\s*\(\d+\s+rows.*\)$/, "").trim() || `Sheet${sheets.length + 1}`;
      const body = sec.slice(nl + 1);
      const wb = XLSX.read(body, { type: "string", raw: false, dense: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, defval: null }) as unknown[][];
      sheets.push(rawGridToSheetTable(name, grid));
    }
  } else {
    const wb = XLSX.read(csvText, { type: "string", raw: false, dense: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, defval: null }) as unknown[][];
    sheets.push(rawGridToSheetTable("Sheet1", grid));
  }
  return { id: opts.id, title: opts.title, source: opts.source, sheets };
}

export function resolveSheet(wb: WorkbookData, sheetName?: string): SheetTable {
  if (!wb.sheets.length) throw new Error(`Workbook "${wb.title}" has no sheets.`);
  if (!sheetName) return wb.sheets[0];
  const exact = wb.sheets.find((s) => s.name === sheetName);
  if (exact) return exact;
  const ci = wb.sheets.find((s) => s.name.toLowerCase() === sheetName.toLowerCase());
  if (ci) return ci;
  throw new Error(`Sheet "${sheetName}" not found in "${wb.title}". Available sheets: ${wb.sheets.map((s) => s.name).join(", ")}`);
}

export function colIndexByName(table: SheetTable, name: string): number {
  const exact = table.columns.indexOf(name);
  if (exact >= 0) return exact;
  const lower = name.trim().toLowerCase();
  const ci = table.columns.findIndex((c) => c.toLowerCase() === lower);
  if (ci >= 0) return ci;
  throw new Error(`Column "${name}" not found in sheet "${table.name}". Available columns: ${table.columns.join(", ")}`);
}

function rowToMap(columns: string[], row: CellVal[]): Map<string, CellVal> {
  const m = new Map<string, CellVal>();
  for (let i = 0; i < columns.length; i++) m.set(columns[i], row[i] ?? null);
  return m;
}

function formatPreviewVal(v: CellVal): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") {
    if (Number.isInteger(v)) return String(v);
    return Number(v.toFixed(6)).toString();
  }
  return String(v).replace(/[\r\n|]+/g, " ").slice(0, 80);
}

export function toMarkdownTable(columns: string[], rows: CellVal[][], maxRows = 30): string {
  if (!columns.length) return "(empty table)";
  const shown = rows.slice(0, maxRows);
  const esc = (s: string) => s.replace(/\|/g, "\\|");
  const header = `| ${columns.map(esc).join(" | ")} |`;
  const sep = `| ${columns.map(() => "---").join(" | ")} |`;
  const body = shown.map((r) => `| ${columns.map((_, i) => esc(formatPreviewVal(r[i] ?? null))).join(" | ")} |`).join("\n");
  const footer = rows.length > maxRows ? `\n\n*(Showing ${maxRows} of ${rows.length.toLocaleString()} rows)*` : "";
  return [header, sep, body].filter(Boolean).join("\n") + footer;
}

export function inspectWorkbook(wb: WorkbookData, opts: { sheetName?: string; sampleRows?: number; startRow?: number } = {}): string {
  const sampleN = Math.min(Math.max(1, opts.sampleRows ?? 15), 50);
  const startRow = Math.max(0, (opts.startRow ?? 1) - 1);
  const lines: string[] = [
    `Workbook: "${wb.title}" (source: ${wb.source})`,
    ...(wb.url ? [`URL: ${wb.url}`] : []),
    `Sheets (${wb.sheets.length}): ${wb.sheets.map((s) => `${s.name} (${s.rows.length.toLocaleString()} rows × ${s.columns.length} cols${s.truncatedRows ? `, +${s.truncatedRows} truncated` : ""})`).join(", ")}`,
  ];

  const targets = opts.sheetName ? [resolveSheet(wb, opts.sheetName)] : wb.sheets.slice(0, 5);
  for (const s of targets) {
    lines.push("", `### Sheet "${s.name}" — ${s.rows.length.toLocaleString()} data rows × ${s.columns.length} columns`);
    if (!s.columns.length) {
      lines.push("(No columns or data found)");
      continue;
    }
    const profiles = s.columns.map((col, ci) => {
      let nonNull = 0;
      let numCount = 0;
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;
      const uniq = new Set<string>();
      const samples: string[] = [];
      for (const r of s.rows) {
        const v = r[ci];
        if (v === null || v === undefined || String(v).trim() === "") continue;
        nonNull++;
        const sv = String(v);
        if (uniq.size < 1000) uniq.add(sv);
        if (samples.length < 3 && !samples.includes(sv.slice(0, 40))) samples.push(sv.slice(0, 40));
        const n = parseNum(v);
        if (n !== null) {
          numCount++;
          sum += n;
          if (n < min) min = n;
          if (n > max) max = n;
        }
      }
      const isNum = nonNull > 0 && numCount / nonNull >= 0.8;
      const stats = isNum
        ? `number | min=${Number(min.toFixed(4))}, max=${Number(max.toFixed(4))}, sum=${Number(sum.toFixed(2))}, avg=${Number((sum / numCount).toFixed(4))}`
        : `text | ${uniq.size}${uniq.size >= 1000 ? "+" : ""} unique | e.g. ${samples.join(", ") || "—"}`;
      return `- **${col}**: ${nonNull.toLocaleString()} non-empty (${stats})`;
    });
    lines.push("Columns:", ...profiles);
    const slice = s.rows.slice(startRow, startRow + sampleN);
    if (slice.length) {
      lines.push("", `Sample rows (rows ${startRow + 1}–${startRow + slice.length}):`, toMarkdownTable(s.columns, slice, sampleN));
    }
  }
  return lines.join("\n");
}

export type WhereCond = {
  column: string;
  op: "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "contains" | "not_contains" | "starts_with" | "ends_with" | "regex" | "in" | "is_empty" | "not_empty";
  value?: CellVal | CellVal[];
  caseSensitive?: boolean;
};

function matchCond(val: CellVal, cond: WhereCond): boolean {
  const empty = val === null || val === undefined || String(val).trim() === "";
  if (cond.op === "is_empty") return empty;
  if (cond.op === "not_empty") return !empty;

  const cs = !!cond.caseSensitive;
  const sVal = cs ? String(val ?? "") : String(val ?? "").toLowerCase();

  if (cond.op === "in") {
    const arr = Array.isArray(cond.value) ? cond.value : [cond.value ?? ""];
    const set = new Set(arr.map((x) => (cs ? String(x ?? "") : String(x ?? "").toLowerCase())));
    return set.has(sVal);
  }

  const target = cond.value as CellVal;
  const sTarget = cs ? String(target ?? "") : String(target ?? "").toLowerCase();

  if (cond.op === "contains") return sVal.includes(sTarget);
  if (cond.op === "not_contains") return !sVal.includes(sTarget);
  if (cond.op === "starts_with") return sVal.startsWith(sTarget);
  if (cond.op === "ends_with") return sVal.endsWith(sTarget);
  if (cond.op === "regex") {
    try {
      const re = new RegExp(String(target ?? "").slice(0, 200), cs ? "" : "i");
      return re.test(String(val ?? ""));
    } catch {
      return false;
    }
  }

  const nVal = parseNum(val);
  const nTarget = parseNum(target);
  if (nVal !== null && nTarget !== null) {
    if (cond.op === "eq") return nVal === nTarget;
    if (cond.op === "neq") return nVal !== nTarget;
    if (cond.op === "gt") return nVal > nTarget;
    if (cond.op === "gte") return nVal >= nTarget;
    if (cond.op === "lt") return nVal < nTarget;
    if (cond.op === "lte") return nVal <= nTarget;
  }
  if (cond.op === "eq") return sVal === sTarget;
  if (cond.op === "neq") return sVal !== sTarget;
  if (cond.op === "gt") return sVal > sTarget;
  if (cond.op === "gte") return sVal >= sTarget;
  if (cond.op === "lt") return sVal < sTarget;
  if (cond.op === "lte") return sVal <= sTarget;
  return false;
}

export type SortSpec = { column: string; dir?: "asc" | "desc" };

export function sortRows(columns: string[], rows: CellVal[][], sortBy: SortSpec[]): CellVal[][] {
  if (!sortBy.length) return rows;
  const specs = sortBy.map((s) => {
    const idx = columns.findIndex((c) => c === s.column || c.toLowerCase() === s.column.toLowerCase());
    if (idx < 0) throw new Error(`Sort column "${s.column}" not found.`);
    return { idx, mul: s.dir === "desc" ? -1 : 1 };
  });
  return [...rows].sort((a, b) => {
    for (const { idx, mul } of specs) {
      const av = a[idx];
      const bv = b[idx];
      if (av == null && bv == null) continue;
      if (av == null) return 1;
      if (bv == null) return -1;
      const na = parseNum(av);
      const nb = parseNum(bv);
      if (na !== null && nb !== null) {
        if (na !== nb) return (na - nb) * mul;
      } else {
        const cmp = String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: "base" });
        if (cmp !== 0) return cmp * mul;
      }
    }
    return 0;
  });
}

export function queryTable(
  table: SheetTable,
  opts: {
    where?: WhereCond[];
    logic?: "AND" | "OR";
    select?: string[];
    sortBy?: SortSpec[];
    distinct?: boolean;
    limit?: number;
  },
): SheetTable {
  const where = (opts.where ?? []).map((w) => ({ ...w, idx: colIndexByName(table, w.column) }));
  const logic = opts.logic ?? "AND";

  let filtered = where.length
    ? table.rows.filter((row) =>
        logic === "OR" ? where.some((w) => matchCond(row[w.idx] ?? null, w)) : where.every((w) => matchCond(row[w.idx] ?? null, w)),
      )
    : table.rows;

  const selIdx = opts.select?.length ? opts.select.map((c) => colIndexByName(table, c)) : table.columns.map((_, i) => i);
  const outCols = selIdx.map((i) => table.columns[i]);
  filtered = filtered.map((r) => selIdx.map((i) => r[i] ?? null));

  if (opts.distinct) {
    const seen = new Set<string>();
    filtered = filtered.filter((r) => {
      const k = JSON.stringify(r);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  if (opts.sortBy?.length) {
    filtered = sortRows(outCols, filtered, opts.sortBy);
  }
  if (opts.limit && opts.limit > 0) {
    filtered = filtered.slice(0, opts.limit);
  }

  return { name: table.name, columns: outCols, rows: filtered };
}

export type PivotMetric = {
  column: string;
  agg: "sum" | "avg" | "min" | "max" | "count" | "count_distinct" | "median" | "stdev";
  as?: string;
};

function computeAgg(vals: CellVal[], agg: PivotMetric["agg"]): number | null {
  if (agg === "count") return vals.filter((v) => v !== null && v !== undefined && String(v).trim() !== "").length;
  if (agg === "count_distinct") {
    const s = new Set(vals.filter((v) => v !== null && v !== undefined && String(v).trim() !== "").map((v) => String(v)));
    return s.size;
  }
  const nums = vals.map(parseNum).filter((n): n is number => n !== null);
  if (!nums.length) return 0;
  if (agg === "sum") return nums.reduce((a, b) => a + b, 0);
  if (agg === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (agg === "min") return Math.min(...nums);
  if (agg === "max") return Math.max(...nums);
  if (agg === "median") {
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  if (agg === "stdev") {
    if (nums.length < 2) return 0;
    const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
    const variance = nums.reduce((s, n) => s + (n - mean) ** 2, 0) / (nums.length - 1);
    return Math.sqrt(variance);
  }
  return 0;
}

export function pivotTable(
  table: SheetTable,
  opts: {
    groupBy?: string[];
    pivotColumn?: string;
    metrics: PivotMetric[];
    computedColumns?: Array<{ name: string; expr: string }>;
    where?: WhereCond[];
    sortBy?: SortSpec[];
    includeTotals?: boolean;
    limit?: number;
  },
): SheetTable {
  const base = opts.where?.length ? queryTable(table, { where: opts.where }) : table;
  const groupIdx = (opts.groupBy ?? []).map((c) => colIndexByName(base, c));
  const pivotIdx = opts.pivotColumn ? colIndexByName(base, opts.pivotColumn) : -1;
  const metricIdx = opts.metrics.map((m) => ({
    ...m,
    idx: colIndexByName(base, m.column),
    label: m.as || `${m.agg}_${m.column}`,
  }));

  const pivotVals: string[] = [];
  const pivotSet = new Set<string>();
  if (pivotIdx >= 0) {
    for (const r of base.rows) {
      const pv = String(r[pivotIdx] ?? "(blank)").trim() || "(blank)";
      if (!pivotSet.has(pv)) {
        pivotSet.add(pv);
        pivotVals.push(pv);
        if (pivotVals.length >= 40) break;
      }
    }
  }

  type Bucket = { keys: CellVal[]; cells: Map<string, CellVal[]> };
  const buckets = new Map<string, Bucket>();
  for (const r of base.rows) {
    const keys = groupIdx.map((i) => r[i] ?? null);
    const gk = JSON.stringify(keys);
    let b = buckets.get(gk);
    if (!b) {
      b = { keys, cells: new Map() };
      buckets.set(gk, b);
    }
    const pv = pivotIdx >= 0 ? String(r[pivotIdx] ?? "(blank)").trim() || "(blank)" : "";
    if (pivotIdx >= 0 && !pivotSet.has(pv)) continue;
    for (let mi = 0; mi < metricIdx.length; mi++) {
      const mk = pivotIdx >= 0 ? `${pv}::${mi}` : `::${mi}`;
      let arr = b.cells.get(mk);
      if (!arr) {
        arr = [];
        b.cells.set(mk, arr);
      }
      arr.push(r[metricIdx[mi].idx] ?? null);
    }
  }

  const columns: string[] = [...groupIdx.map((i) => base.columns[i])];
  if (pivotIdx >= 0) {
    for (const pv of pivotVals) {
      for (const m of metricIdx) {
        columns.push(metricIdx.length === 1 ? pv : `${pv} (${m.label})`);
      }
    }
  } else {
    for (const m of metricIdx) columns.push(m.label);
  }

  const compiled = (opts.computedColumns ?? []).map((c) => ({ name: c.name, fn: compileRowExpr(c.expr) }));
  for (const c of compiled) columns.push(c.name);

  let rows: CellVal[][] = [];
  for (const b of buckets.values()) {
    const out: CellVal[] = [...b.keys];
    if (pivotIdx >= 0) {
      for (const pv of pivotVals) {
        for (let mi = 0; mi < metricIdx.length; mi++) {
          const v = computeAgg(b.cells.get(`${pv}::${mi}`) ?? [], metricIdx[mi].agg);
          out.push(typeof v === "number" ? Number(v.toFixed(6)) : v);
        }
      }
    } else {
      for (let mi = 0; mi < metricIdx.length; mi++) {
        const v = computeAgg(b.cells.get(`::${mi}`) ?? [], metricIdx[mi].agg);
        out.push(typeof v === "number" ? Number(v.toFixed(6)) : v);
      }
    }
    if (compiled.length) {
      const rowMap = rowToMap(columns.slice(0, out.length), out);
      for (const c of compiled) {
        try {
          const val = c.fn(rowMap);
          out.push(typeof val === "number" ? Number(val.toFixed(6)) : val);
          rowMap.set(c.name, out[out.length - 1]);
        } catch {
          out.push(null);
        }
      }
    }
    rows.push(out);
  }

  if (opts.sortBy?.length) rows = sortRows(columns, rows, opts.sortBy);
  if (opts.limit && opts.limit > 0) rows = rows.slice(0, opts.limit);

  if (opts.includeTotals && rows.length > 0) {
    const totalRow: CellVal[] = columns.map((_, ci) => {
      if (ci < groupIdx.length) return ci === 0 ? "Grand Total" : "";
      if (ci >= columns.length - compiled.length) return null;
      // Re-aggregate directly over all filtered rows for exact Grand Total (even for avg/median/count_distinct!)
      const rel = ci - groupIdx.length;
      if (pivotIdx >= 0) {
        const pIdx = Math.floor(rel / metricIdx.length);
        const mIdx = rel % metricIdx.length;
        const pv = pivotVals[pIdx];
        const allVals = base.rows
          .filter((r) => (String(r[pivotIdx] ?? "(blank)").trim() || "(blank)") === pv)
          .map((r) => r[metricIdx[mIdx].idx] ?? null);
        const v = computeAgg(allVals, metricIdx[mIdx].agg);
        return typeof v === "number" ? Number(v.toFixed(6)) : v;
      }
      const m = metricIdx[rel];
      const v = computeAgg(base.rows.map((r) => r[m.idx] ?? null), m.agg);
      return typeof v === "number" ? Number(v.toFixed(6)) : v;
    });
    if (compiled.length) {
      const rowMap = rowToMap(columns.slice(0, columns.length - compiled.length), totalRow.slice(0, columns.length - compiled.length));
      for (let i = 0; i < compiled.length; i++) {
        const ci = columns.length - compiled.length + i;
        try {
          const val = compiled[i].fn(rowMap);
          totalRow[ci] = typeof val === "number" ? Number(val.toFixed(6)) : val;
          rowMap.set(compiled[i].name, totalRow[ci]);
        } catch {
          totalRow[ci] = null;
        }
      }
    }
    rows.push(totalRow);
  }

  return { name: "Pivot", columns, rows };
}

export function joinTables(
  left: SheetTable,
  right: SheetTable,
  opts: {
    leftKeys: string[];
    rightKeys: string[];
    joinType?: "left" | "inner" | "full";
    rightColumns?: string[];
    caseInsensitive?: boolean;
    trimKeys?: boolean;
  },
): { table: SheetTable; stats: { leftRows: number; rightRows: number; matchedLeftRows: number; unmatchedLeftRows: number; resultRows: number } } {
  if (opts.leftKeys.length !== opts.rightKeys.length || !opts.leftKeys.length) {
    throw new Error("leftKeys and rightKeys must be non-empty arrays of the same length.");
  }
  const lKeyIdx = opts.leftKeys.map((k) => colIndexByName(left, k));
  const rKeyIdx = opts.rightKeys.map((k) => colIndexByName(right, k));
  const joinType = opts.joinType ?? "left";
  const ci = opts.caseInsensitive ?? true;
  const trim = opts.trimKeys ?? true;

  const normKey = (row: CellVal[], idxs: number[]) =>
    idxs
      .map((i) => {
        let s = String(row[i] ?? "");
        if (trim) s = s.trim();
        if (ci) s = s.toLowerCase();
        return s;
      })
      .join("\u0000");

  const rKeySet = new Set(rKeyIdx);
  const wantedRightIdx = opts.rightColumns?.length
    ? opts.rightColumns.map((c) => colIndexByName(right, c))
    : right.columns.map((_, i) => i).filter((i) => !rKeySet.has(i));

  const leftColLower = new Set(left.columns.map((c) => c.toLowerCase()));
  const rightOutCols = wantedRightIdx.map((i) => {
    const base = right.columns[i];
    return leftColLower.has(base.toLowerCase()) ? `${right.name}_${base}` : base;
  });
  const columns = [...left.columns, ...rightOutCols];

  const rIndex = new Map<string, number[]>();
  right.rows.forEach((r, ri) => {
    const k = normKey(r, rKeyIdx);
    const list = rIndex.get(k);
    if (list) list.push(ri);
    else rIndex.set(k, [ri]);
  });

  const rows: CellVal[][] = [];
  const usedRight = new Set<number>();
  let matchedLeftRows = 0;
  let unmatchedLeftRows = 0;
  const MAX_OUT = 40_000;

  for (const lr of left.rows) {
    const k = normKey(lr, lKeyIdx);
    const hits = rIndex.get(k);
    if (hits?.length) {
      matchedLeftRows++;
      for (const ri of hits) {
        usedRight.add(ri);
        if (rows.length >= MAX_OUT) break;
        const rr = right.rows[ri];
        rows.push([...lr, ...wantedRightIdx.map((i) => rr[i] ?? null)]);
      }
    } else {
      unmatchedLeftRows++;
      if (joinType === "left" || joinType === "full") {
        if (rows.length < MAX_OUT) rows.push([...lr, ...wantedRightIdx.map(() => null)]);
      }
    }
    if (rows.length >= MAX_OUT) break;
  }

  if (joinType === "full") {
    right.rows.forEach((rr, ri) => {
      if (usedRight.has(ri) || rows.length >= MAX_OUT) return;
      const blankLeft: CellVal[] = left.columns.map(() => null);
      lKeyIdx.forEach((li, kPos) => (blankLeft[li] = rr[rKeyIdx[kPos]] ?? null));
      rows.push([...blankLeft, ...wantedRightIdx.map((i) => rr[i] ?? null)]);
    });
  }

  return {
    table: { name: `${left.name}_joined`, columns, rows },
    stats: {
      leftRows: left.rows.length,
      rightRows: right.rows.length,
      matchedLeftRows,
      unmatchedLeftRows,
      resultRows: rows.length,
    },
  };
}

export type TransformOp =
  | { type: "trim"; columns?: string[] }
  | { type: "parse_numbers"; columns: string[] }
  | { type: "drop_empty_rows" }
  | { type: "fill_down"; columns: string[] }
  | { type: "dedupe"; columns?: string[]; keep?: "first" | "last" }
  | { type: "rename_columns"; mapping: Record<string, string> }
  | { type: "drop_columns"; columns: string[] }
  | { type: "keep_columns"; columns: string[] }
  | { type: "add_column"; name: string; expr?: string; excelFormula?: string }
  | { type: "find_replace"; column: string; find: string; replace: string; regex?: boolean }
  | { type: "split_column"; column: string; delimiter: string; into: string[] }
  | { type: "date_extract"; column: string; part: "year" | "month" | "quarter" | "day" | "weekday" | "ym"; into: string }
  | { type: "bucket"; column: string; into: string; bins: Array<{ max?: number; label: string }> }
  | { type: "coalesce"; column: string; sources: string[]; fallback?: CellVal }
  | { type: "sort"; sortBy: SortSpec[] };

export function transformTable(table: SheetTable, ops: TransformOp[]): SheetTable {
  let columns = [...table.columns];
  let rows = table.rows.map((r) => [...r]);

  const idxOf = (name: string) => {
    const i = columns.findIndex((c) => c === name || c.toLowerCase() === name.toLowerCase());
    if (i < 0) throw new Error(`Column "${name}" not found. Available: ${columns.join(", ")}`);
    return i;
  };

  for (const op of ops) {
    switch (op.type) {
      case "trim": {
        const idxs = op.columns?.length ? op.columns.map(idxOf) : columns.map((_, i) => i);
        for (const r of rows) {
          for (const i of idxs) if (typeof r[i] === "string") r[i] = (r[i] as string).replace(/\s+/g, " ").trim();
        }
        break;
      }
      case "parse_numbers": {
        const idxs = op.columns.map(idxOf);
        for (const r of rows) {
          for (const i of idxs) {
            const n = parseNum(r[i] ?? null);
            if (n !== null) r[i] = n;
          }
        }
        break;
      }
      case "drop_empty_rows": {
        rows = rows.filter((r) => r.some((v) => v !== null && v !== undefined && String(v).trim() !== ""));
        break;
      }
      case "fill_down": {
        const idxs = op.columns.map(idxOf);
        const last: CellVal[] = idxs.map(() => null);
        for (const r of rows) {
          idxs.forEach((ci, k) => {
            const v = r[ci];
            if (v !== null && v !== undefined && String(v).trim() !== "") last[k] = v;
            else r[ci] = last[k];
          });
        }
        break;
      }
      case "dedupe": {
        const idxs = op.columns?.length ? op.columns.map(idxOf) : columns.map((_, i) => i);
        const seen = new Set<string>();
        const list = op.keep === "last" ? [...rows].reverse() : rows;
        const kept = list.filter((r) => {
          const k = JSON.stringify(idxs.map((i) => r[i] ?? null));
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        rows = op.keep === "last" ? kept.reverse() : kept;
        break;
      }
      case "rename_columns": {
        for (const [oldName, newName] of Object.entries(op.mapping)) {
          const i = idxOf(oldName);
          columns[i] = newName.trim() || columns[i];
        }
        break;
      }
      case "drop_columns": {
        const drop = new Set(op.columns.map(idxOf));
        const keep = columns.map((_, i) => i).filter((i) => !drop.has(i));
        columns = keep.map((i) => columns[i]);
        rows = rows.map((r) => keep.map((i) => r[i] ?? null));
        break;
      }
      case "keep_columns": {
        const keep = op.columns.map(idxOf);
        columns = keep.map((i) => columns[i]);
        rows = rows.map((r) => keep.map((i) => r[i] ?? null));
        break;
      }
      case "add_column": {
        const existing = columns.findIndex((c) => c.toLowerCase() === op.name.toLowerCase());
        const targetIdx = existing >= 0 ? existing : columns.length;
        if (existing < 0) columns.push(op.name);
        if (op.excelFormula) {
          const tpl = op.excelFormula.startsWith("=") ? op.excelFormula : `=${op.excelFormula}`;
          rows.forEach((r, ri) => {
            r[targetIdx] = tpl.replace(/\{row\}/gi, String(ri + 2));
          });
        } else if (op.expr) {
          const fn = compileRowExpr(op.expr);
          rows.forEach((r) => {
            const m = rowToMap(columns, r);
            try {
              const v = fn(m);
              r[targetIdx] = typeof v === "number" ? Number(v.toFixed(6)) : v;
            } catch {
              r[targetIdx] = null;
            }
          });
        } else {
          rows.forEach((r) => {
            r[targetIdx] = null;
          });
        }
        break;
      }
      case "find_replace": {
        const ci = idxOf(op.column);
        const re = op.regex ? new RegExp(op.find.slice(0, 200), "g") : null;
        for (const r of rows) {
          if (r[ci] == null) continue;
          const s = String(r[ci]);
          r[ci] = re ? s.replace(re, op.replace) : s.split(op.find).join(op.replace);
        }
        break;
      }
      case "split_column": {
        const ci = idxOf(op.column);
        const startCol = columns.length;
        for (const name of op.into) columns.push(name);
        for (const r of rows) {
          const parts = String(r[ci] ?? "").split(op.delimiter);
          op.into.forEach((_, k) => {
            r[startCol + k] = (parts[k] ?? "").trim() || null;
          });
        }
        break;
      }
      case "sort": {
        rows = sortRows(columns, rows, op.sortBy);
        break;
      }
      case "date_extract": {
        const ci = idxOf(op.column);
        const existing = columns.findIndex((c) => c.toLowerCase() === op.into.toLowerCase());
        const targetIdx = existing >= 0 ? existing : columns.length;
        if (existing < 0) columns.push(op.into);
        const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        for (const r of rows) {
          const raw = r[ci];
          const dt = raw == null ? null : new Date(String(raw));
          if (!dt || Number.isNaN(dt.getTime())) {
            r[targetIdx] = null;
            continue;
          }
          if (op.part === "year") r[targetIdx] = dt.getUTCFullYear();
          else if (op.part === "month") r[targetIdx] = dt.getUTCMonth() + 1;
          else if (op.part === "quarter") r[targetIdx] = `Q${Math.floor(dt.getUTCMonth() / 3) + 1}`;
          else if (op.part === "day") r[targetIdx] = dt.getUTCDate();
          else if (op.part === "weekday") r[targetIdx] = days[dt.getUTCDay()];
          else r[targetIdx] = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
        }
        break;
      }
      case "bucket": {
        const ci = idxOf(op.column);
        const existing = columns.findIndex((c) => c.toLowerCase() === op.into.toLowerCase());
        const targetIdx = existing >= 0 ? existing : columns.length;
        if (existing < 0) columns.push(op.into);
        const bins = op.bins ?? [];
        for (const r of rows) {
          const n = parseNum(r[ci] ?? null);
          if (n === null) {
            r[targetIdx] = null;
            continue;
          }
          const hit = bins.find((b) => b.max === undefined || n <= b.max);
          r[targetIdx] = hit ? hit.label : (bins.at(-1)?.label ?? null);
        }
        break;
      }
      case "coalesce": {
        const existing = columns.findIndex((c) => c.toLowerCase() === op.column.toLowerCase());
        const targetIdx = existing >= 0 ? existing : columns.length;
        if (existing < 0) columns.push(op.column);
        const srcIdxs = op.sources.map(idxOf);
        for (const r of rows) {
          let found: CellVal = null;
          for (const si of srcIdxs) {
            const v = r[si];
            if (v !== null && v !== undefined && String(v).trim() !== "") {
              found = v;
              break;
            }
          }
          r[targetIdx] = found ?? op.fallback ?? null;
        }
        break;
      }
    }
  }
  return { name: table.name, columns, rows };
}

/** Returns rows with any stored Excel formulas restored so exports keep live `=...` formulas. */
export function exportRowsWithFormulas(t: SheetTable): CellVal[][] {
  if (!t.formulas?.length) return t.rows;
  return t.rows.map((r, ri) => r.map((v, ci) => t.formulas?.[ri]?.[ci] ?? v ?? null));
}

/** Evaluates all `=...` formulas across a workbook, storing evaluated values in `rows` and formulas in `formulas`. */
export function recalculateWorkbook(wb: WorkbookData): WorkbookData {
  const formulaBook = wb.sheets.map((s) => {
    const fRows = s.rows.map((r, ri) =>
      r.map((v, ci) => {
        const f = s.formulas?.[ri]?.[ci];
        if (f && f.startsWith("=")) return f;
        if (typeof v === "string" && /^=[A-Za-z0-9(]/.test(v)) return v;
        return v;
      }),
    );
    return {
      name: s.name,
      cells: s.columns.length ? [s.columns, ...fRows] : fRows,
    };
  });

  const evaluated = evaluateFormulas(formulaBook);
  const sheets: SheetTable[] = wb.sheets.map((s, si) => {
    const grid = evaluated[si] ?? [];
    const body = s.columns.length ? grid.slice(1) : grid;
    const formulas: (string | null)[][] = [];
    let hasFormula = false;
    const rows: CellVal[][] = s.rows.map((r, ri) => {
      const fRow: (string | null)[] = new Array(s.columns.length || r.length).fill(null);
      return (s.columns.length ? s.columns : r).map((_, ci) => {
        const orig = s.formulas?.[ri]?.[ci] ?? (typeof r[ci] === "string" && /^=[A-Za-z0-9(]/.test(r[ci] as string) ? (r[ci] as string) : null);
        if (orig) {
          fRow[ci] = orig;
          hasFormula = true;
        }
        const ev = body[ri]?.[ci];
        if (ev && isFormulaError(ev)) return ev.error;
        return (ev as CellVal) ?? null;
      });
    });
    if (hasFormula) {
      s.rows.forEach((r, ri) => {
        const fRow: (string | null)[] = new Array(Math.max(s.columns.length, r.length)).fill(null);
        for (let ci = 0; ci < fRow.length; ci++) {
          const orig = s.formulas?.[ri]?.[ci] ?? (typeof r[ci] === "string" && /^=[A-Za-z0-9(]/.test(r[ci] as string) ? (r[ci] as string) : null);
          if (orig) fRow[ci] = orig;
        }
        formulas.push(fRow);
      });
    }
    return { name: s.name, columns: [...s.columns], rows, ...(hasFormula ? { formulas } : {}) };
  });
  return { ...wb, sheets };
}

export type EditOp =
  | { action: "set_cells"; sheetName?: string; cells: Record<string, CellVal> }
  | { action: "update_rows"; sheetName?: string; where: WhereCond[]; logic?: "AND" | "OR"; set: Record<string, CellVal | { expr: string }> }
  | { action: "append_rows"; sheetName?: string; rows: CellVal[][] }
  | { action: "insert_row"; sheetName?: string; atRow: number; row: CellVal[] }
  | { action: "delete_rows"; sheetName?: string; where?: WhereCond[]; logic?: "AND" | "OR"; rowNumbers?: number[] }
  | { action: "add_summary_row"; sheetName?: string; label?: string; ops: Record<string, "SUM" | "AVERAGE" | "MIN" | "MAX" | "COUNT"> }
  | { action: "add_sheet"; sheetName: string; columns: string[]; rows?: CellVal[][] }
  | { action: "rename_sheet"; sheetName: string; newName: string }
  | { action: "copy_sheet"; sheetName: string; newName: string }
  | { action: "delete_sheet"; sheetName: string }
  | { action: "recalculate" };

function cloneWorkbook(wb: WorkbookData, nextSource?: string): WorkbookData {
  return {
    ...wb,
    ...(nextSource ? { id: nextSource, source: nextSource, title: nextSource.replace(/^work:/i, "") } : {}),
    sheets: wb.sheets.map((s) => ({
      name: s.name,
      columns: [...s.columns],
      rows: s.rows.map((r) => [...r]),
      ...(s.formulas ? { formulas: s.formulas.map((f) => [...f]) } : {}),
    })),
  };
}

function ensureFormulaGrid(t: SheetTable) {
  if (!t.formulas) t.formulas = t.rows.map((r) => new Array(Math.max(t.columns.length, r.length)).fill(null));
  while (t.formulas.length < t.rows.length) t.formulas.push(new Array(t.columns.length).fill(null));
}

export function editWorkbook(wb: WorkbookData, edits: EditOp[], nextSource?: string): { workbook: WorkbookData; log: string[] } {
  let cur = cloneWorkbook(wb, nextSource);
  const log: string[] = [];

  for (const ed of edits) {
    if (ed.action === "add_sheet") {
      if (cur.sheets.some((s) => s.name.toLowerCase() === ed.sheetName.toLowerCase())) {
        throw new Error(`Sheet "${ed.sheetName}" already exists.`);
      }
      const cols = ed.columns.map((c) => String(c ?? ""));
      const rows = (ed.rows ?? []).map((r) => cols.map((_, i) => normalizeCell(r[i])));
      cur.sheets.push({ name: ed.sheetName.slice(0, 31), columns: cols, rows });
      log.push(`Added sheet "${ed.sheetName}" (${rows.length} rows).`);
    } else if (ed.action === "rename_sheet") {
      const s = resolveSheet(cur, ed.sheetName);
      s.name = ed.newName.slice(0, 31) || s.name;
      log.push(`Renamed "${ed.sheetName}" to "${s.name}".`);
    } else if (ed.action === "copy_sheet") {
      const s = resolveSheet(cur, ed.sheetName);
      cur.sheets.push({
        name: ed.newName.slice(0, 31) || `${s.name} Copy`.slice(0, 31),
        columns: [...s.columns],
        rows: s.rows.map((r) => [...r]),
        ...(s.formulas ? { formulas: s.formulas.map((f) => [...f]) } : {}),
      });
      log.push(`Copied "${s.name}" to "${ed.newName}".`);
    } else if (ed.action === "delete_sheet") {
      if (cur.sheets.length <= 1) throw new Error("Cannot delete the only remaining sheet.");
      const target = resolveSheet(cur, ed.sheetName);
      cur.sheets = cur.sheets.filter((s) => s !== target);
      log.push(`Deleted sheet "${target.name}".`);
    } else if (ed.action === "set_cells") {
      const s = resolveSheet(cur, ed.sheetName);
      let count = 0;
      for (const [ref, val] of Object.entries(ed.cells)) {
        const m = ref.trim().match(/^\$?([A-Za-z]{1,3})\$?(\d+)$/);
        if (!m) throw new Error(`Invalid cell reference "${ref}". Use A1 notation like "B2" or "D10".`);
        const ci = colIndex(m[1]);
        const r1 = Number(m[2]); // 1-based Excel row (row 1 = header when columns exist)
        while (s.columns.length <= ci) s.columns.push(`Column_${s.columns.length + 1}`);
        if (r1 === 1 && s.columns.length > 0) {
          s.columns[ci] = String(val ?? "");
        } else {
          const dataRow = s.columns.length > 0 ? r1 - 2 : r1 - 1;
          if (dataRow < 0) continue;
          while (s.rows.length <= dataRow) s.rows.push(new Array(s.columns.length).fill(null));
          while (s.rows[dataRow].length < s.columns.length) s.rows[dataRow].push(null);
          const norm = normalizeCell(val);
          if (typeof norm === "string" && norm.startsWith("=")) {
            ensureFormulaGrid(s);
            while (s.formulas![dataRow].length < s.columns.length) s.formulas![dataRow].push(null);
            s.formulas![dataRow][ci] = norm;
          } else if (s.formulas?.[dataRow]) {
            s.formulas[dataRow][ci] = null;
          }
          s.rows[dataRow][ci] = norm;
        }
        count++;
      }
      log.push(`Updated ${count} cell(s) in "${s.name}".`);
    } else if (ed.action === "update_rows") {
      const s = resolveSheet(cur, ed.sheetName);
      const where = ed.where.map((w) => ({ ...w, idx: colIndexByName(s, w.column) }));
      const setEntries = Object.entries(ed.set).map(([col, val]) => ({
        ci: colIndexByName(s, col),
        val,
        fn: val && typeof val === "object" && "expr" in val ? compileRowExpr(val.expr) : null,
      }));
      let updated = 0;
      s.rows.forEach((row, ri) => {
        const hit =
          !where.length ||
          (ed.logic === "OR"
            ? where.some((w) => matchCond(row[w.idx] ?? null, w))
            : where.every((w) => matchCond(row[w.idx] ?? null, w)));
        if (!hit) return;
        updated++;
        const rMap = rowToMap(s.columns, row);
        for (const item of setEntries) {
          let next: CellVal;
          if (item.fn) {
            next = item.fn(rMap);
          } else {
            const raw = normalizeCell(item.val);
            next = typeof raw === "string" && raw.startsWith("=") ? raw.replace(/\{row\}/gi, String(ri + 2)) : raw;
          }
          if (typeof next === "string" && next.startsWith("=")) {
            ensureFormulaGrid(s);
            s.formulas![ri][item.ci] = next;
          } else if (s.formulas?.[ri]) {
            s.formulas[ri][item.ci] = null;
          }
          row[item.ci] = next;
        }
      });
      log.push(`Updated ${updated} row(s) in "${s.name}".`);
    } else if (ed.action === "append_rows") {
      const s = resolveSheet(cur, ed.sheetName);
      for (const rawRow of ed.rows) {
        const row = s.columns.map((_, ci) => normalizeCell(rawRow[ci]));
        const hasF = row.some((v) => typeof v === "string" && v.startsWith("="));
        if (hasF) {
          ensureFormulaGrid(s);
          s.formulas!.push(row.map((v) => (typeof v === "string" && v.startsWith("=") ? v : null)));
        } else if (s.formulas) {
          s.formulas.push(new Array(s.columns.length).fill(null));
        }
        s.rows.push(row);
      }
      log.push(`Appended ${ed.rows.length} row(s) to "${s.name}".`);
    } else if (ed.action === "insert_row") {
      const s = resolveSheet(cur, ed.sheetName);
      const pos = Math.min(Math.max(0, ed.atRow - 1), s.rows.length);
      const row = s.columns.map((_, ci) => normalizeCell(ed.row[ci]));
      s.rows.splice(pos, 0, row);
      if (s.formulas) s.formulas.splice(pos, 0, row.map((v) => (typeof v === "string" && v.startsWith("=") ? v : null)));
      log.push(`Inserted 1 row at data row ${pos + 1} in "${s.name}".`);
    } else if (ed.action === "delete_rows") {
      const s = resolveSheet(cur, ed.sheetName);
      const before = s.rows.length;
      const dropIdx = new Set((ed.rowNumbers ?? []).map((n) => n - 1));
      const where = (ed.where ?? []).map((w) => ({ ...w, idx: colIndexByName(s, w.column) }));
      const keepRows: CellVal[][] = [];
      const keepFormulas: (string | null)[][] = [];
      s.rows.forEach((row, ri) => {
        const byNum = dropIdx.has(ri);
        const byWhere =
          where.length > 0 &&
          (ed.logic === "OR" ? where.some((w) => matchCond(row[w.idx] ?? null, w)) : where.every((w) => matchCond(row[w.idx] ?? null, w)));
        if (byNum || byWhere) return;
        keepRows.push(row);
        if (s.formulas) keepFormulas.push(s.formulas[ri] ?? new Array(s.columns.length).fill(null));
      });
      s.rows = keepRows;
      if (s.formulas) s.formulas = keepFormulas;
      log.push(`Deleted ${before - s.rows.length} row(s) from "${s.name}".`);
    } else if (ed.action === "add_summary_row") {
      const s = resolveSheet(cur, ed.sheetName);
      if (!s.rows.length) throw new Error(`Sheet "${s.name}" has no data rows to summarize.`);
      const lastDataExcelRow = s.rows.length + 1;
      const row: CellVal[] = new Array(s.columns.length).fill(null);
      const fRow: (string | null)[] = new Array(s.columns.length).fill(null);
      row[0] = ed.label ?? "Total";
      for (const [colName, fn] of Object.entries(ed.ops)) {
        const ci = colIndexByName(s, colName);
        const colL = colLetter(ci);
        const formula = `=${fn}(${colL}2:${colL}${lastDataExcelRow})`;
        row[ci] = formula;
        fRow[ci] = formula;
      }
      ensureFormulaGrid(s);
      s.rows.push(row);
      s.formulas!.push(fRow);
      log.push(`Added summary row "${row[0]}" with live formulas to "${s.name}".`);
    } else if (ed.action === "recalculate") {
      cur = recalculateWorkbook(cur);
      log.push("Recalculated workbook formulas.");
    }
  }
  // Always keep evaluated values synced when formulas exist.
  if (cur.sheets.some((s) => s.formulas?.length || s.rows.some((r) => r.some((v) => typeof v === "string" && /^=[A-Za-z0-9(]/.test(v))))) {
    cur = recalculateWorkbook(cur);
  }
  return { workbook: cur, log };
}

export function windowTable(
  table: SheetTable,
  opts: {
    fn: "running_total" | "rank" | "dense_rank" | "pct_of_total" | "moving_avg" | "pct_change" | "lag" | "lead";
    column: string;
    outputColumn: string;
    partitionBy?: string[];
    orderBy?: SortSpec[];
    windowSize?: number;
  },
): SheetTable {
  const valIdx = colIndexByName(table, opts.column);
  const partIdxs = (opts.partitionBy ?? []).map((c) => colIndexByName(table, c));
  let rows = table.rows.map((r) => [...r]);
  if (opts.orderBy?.length) rows = sortRows(table.columns, rows, opts.orderBy);

  const columns = [...table.columns, opts.outputColumn];
  const groups = new Map<string, number[]>();
  rows.forEach((r, ri) => {
    const k = partIdxs.length ? JSON.stringify(partIdxs.map((i) => r[i] ?? null)) : "__all__";
    const arr = groups.get(k);
    if (arr) arr.push(ri);
    else groups.set(k, [ri]);
  });

  const outVals: CellVal[] = new Array(rows.length).fill(null);
  const winSize = Math.max(2, Math.min(opts.windowSize ?? 3, 365));

  for (const idxs of groups.values()) {
    if (opts.fn === "running_total") {
      let acc = 0;
      for (const ri of idxs) {
        acc += parseNum(rows[ri][valIdx] ?? null) ?? 0;
        outVals[ri] = Number(acc.toFixed(6));
      }
    } else if (opts.fn === "pct_of_total") {
      const total = idxs.reduce((s, ri) => s + (parseNum(rows[ri][valIdx] ?? null) ?? 0), 0);
      for (const ri of idxs) {
        const v = parseNum(rows[ri][valIdx] ?? null) ?? 0;
        outVals[ri] = total !== 0 ? Number((v / total).toFixed(6)) : 0;
      }
    } else if (opts.fn === "moving_avg") {
      const buf: number[] = [];
      for (const ri of idxs) {
        const v = parseNum(rows[ri][valIdx] ?? null);
        if (v !== null) buf.push(v);
        if (buf.length > winSize) buf.shift();
        outVals[ri] = buf.length ? Number((buf.reduce((a, b) => a + b, 0) / buf.length).toFixed(6)) : null;
      }
    } else if (opts.fn === "lag" || opts.fn === "lead" || opts.fn === "pct_change") {
      for (let pos = 0; pos < idxs.length; pos++) {
        const ri = idxs[pos];
        if (opts.fn === "lag") {
          outVals[ri] = pos > 0 ? (rows[idxs[pos - 1]][valIdx] ?? null) : null;
        } else if (opts.fn === "lead") {
          outVals[ri] = pos + 1 < idxs.length ? (rows[idxs[pos + 1]][valIdx] ?? null) : null;
        } else {
          if (pos === 0) outVals[ri] = null;
          else {
            const prev = parseNum(rows[idxs[pos - 1]][valIdx] ?? null);
            const cur = parseNum(rows[ri][valIdx] ?? null);
            outVals[ri] = prev !== null && prev !== 0 && cur !== null ? Number(((cur - prev) / prev).toFixed(6)) : null;
          }
        }
      }
    } else {
      // rank / dense_rank (descending by default if no orderBy, or matches numeric value order)
      const scored = idxs
        .map((ri) => ({ ri, n: parseNum(rows[ri][valIdx] ?? null) ?? -Infinity }))
        .sort((a, b) => b.n - a.n);
      let rank = 0;
      let dense = 0;
      let prev: number | null = null;
      scored.forEach((item, pos) => {
        if (prev === null || item.n !== prev) {
          rank = pos + 1;
          dense += 1;
          prev = item.n;
        }
        outVals[item.ri] = opts.fn === "dense_rank" ? dense : rank;
      });
    }
  }

  return {
    name: table.name,
    columns,
    rows: rows.map((r, ri) => [...r, outVals[ri]]),
  };
}

export function unpivotTable(
  table: SheetTable,
  opts: {
    idColumns: string[];
    valueColumns?: string[];
    attributeColumn?: string;
    valueColumn?: string;
    skipEmpty?: boolean;
  },
): SheetTable {
  const idIdxs = opts.idColumns.map((c) => colIndexByName(table, c));
  const idSet = new Set(idIdxs);
  const valIdxs = opts.valueColumns?.length
    ? opts.valueColumns.map((c) => colIndexByName(table, c))
    : table.columns.map((_, i) => i).filter((i) => !idSet.has(i));
  const columns = [...idIdxs.map((i) => table.columns[i]), opts.attributeColumn || "Attribute", opts.valueColumn || "Value"];
  const rows: CellVal[][] = [];
  const skipEmpty = opts.skipEmpty !== false;

  for (const r of table.rows) {
    const ids = idIdxs.map((i) => r[i] ?? null);
    for (const vi of valIdxs) {
      const val = r[vi] ?? null;
      if (skipEmpty && (val === null || val === undefined || String(val).trim() === "")) continue;
      rows.push([...ids, table.columns[vi], val]);
      if (rows.length >= 40_000) break;
    }
    if (rows.length >= 40_000) break;
  }
  return { name: `${table.name}_unpivoted`, columns, rows };
}

export function transposeTable(table: SheetTable): SheetTable {
  const all = table.columns.length ? [table.columns, ...table.rows] : table.rows;
  if (!all.length) return { name: `${table.name}_transposed`, columns: [], rows: [] };
  const rowCount = Math.min(all.length, MAX_COLS_LOAD);
  const colCount = all[0].length;
  const grid: CellVal[][] = [];
  for (let c = 0; c < colCount; c++) {
    const newRow: CellVal[] = [];
    for (let r = 0; r < rowCount; r++) newRow.push(all[r]?.[c] ?? null);
    grid.push(newRow);
  }
  return {
    name: `${table.name}_transposed`,
    columns: (grid[0] ?? []).map((v, i) => String(v ?? `Col_${i + 1}`)),
    rows: grid.slice(1),
  };
}

export function appendTables(tables: Array<{ label: string; table: SheetTable }>, sourceColumn?: string): SheetTable {
  const cols: string[] = sourceColumn ? [sourceColumn] : [];
  const colPos = new Map<string, number>();
  if (sourceColumn) colPos.set(sourceColumn.toLowerCase(), 0);

  for (const { table } of tables) {
    for (const c of table.columns) {
      const k = c.toLowerCase();
      if (!colPos.has(k)) {
        colPos.set(k, cols.length);
        cols.push(c);
      }
    }
  }

  const rows: CellVal[][] = [];
  for (const { label, table } of tables) {
    const mapIdx = table.columns.map((c) => colPos.get(c.toLowerCase())!);
    for (const r of table.rows) {
      if (rows.length >= 40_000) break;
      const out: CellVal[] = new Array(cols.length).fill(null);
      if (sourceColumn) out[0] = label;
      for (let i = 0; i < r.length; i++) out[mapIdx[i]] = r[i] ?? null;
      rows.push(out);
    }
  }
  return { name: "Combined", columns: cols, rows };
}

export function auditTable(table: SheetTable, keyColumns?: string[]): string {
  const lines: string[] = [
    `Data Quality & Statistical Audit for "${table.name}" (${table.rows.length.toLocaleString()} rows × ${table.columns.length} columns):`,
  ];

  // 1. Full-row and key-column duplicates
  const fullSeen = new Set<string>();
  let fullDups = 0;
  for (const r of table.rows) {
    const k = JSON.stringify(r);
    if (fullSeen.has(k)) fullDups++;
    else fullSeen.add(k);
  }
  lines.push(`- Exact duplicate rows: ${fullDups.toLocaleString()}`);

  if (keyColumns?.length) {
    const keyIdx = keyColumns.map((c) => colIndexByName(table, c));
    const seen = new Set<string>();
    const dupKeys = new Set<string>();
    for (const r of table.rows) {
      const k = keyIdx.map((i) => String(r[i] ?? "").trim().toLowerCase()).join(" | ");
      if (seen.has(k)) dupKeys.add(k);
      else seen.add(k);
    }
    lines.push(`- Duplicate keys on (${keyColumns.join(", ")}): ${dupKeys.size.toLocaleString()} distinct duplicate key(s)${dupKeys.size ? ` (e.g. ${[...dupKeys].slice(0, 5).join(", ")})` : ""}`);
  }

  // 2. Formula errors & per-column quality / percentiles / IQR outliers
  const errRegex = /^#(DIV\/0!|N\/A|REF!|VALUE!|NAME\?|NUM!|CIRC!|ERROR!)$/;
  let formulaErrors = 0;
  const colIssues: string[] = [];

  table.columns.forEach((col, ci) => {
    let blanks = 0;
    let wsIssues = 0;
    let numCnt = 0;
    let strCnt = 0;
    const nums: number[] = [];
    for (const r of table.rows) {
      const v = r[ci];
      if (v === null || v === undefined || String(v).trim() === "") {
        blanks++;
        continue;
      }
      const sv = String(v);
      if (errRegex.test(sv)) formulaErrors++;
      if (typeof v === "string" && v !== v.trim()) wsIssues++;
      const n = parseNum(v);
      if (n !== null) {
        numCnt++;
        nums.push(n);
      } else {
        strCnt++;
      }
    }
    const notes: string[] = [];
    if (blanks) notes.push(`${blanks} blank`);
    if (wsIssues) notes.push(`${wsIssues} leading/trailing spaces`);
    if (numCnt > 0 && strCnt > 0) notes.push(`mixed types (${numCnt} numeric, ${strCnt} text)`);
    if (nums.length >= 4) {
      const sorted = [...nums].sort((a, b) => a - b);
      const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
      const q1 = pct(0.25);
      const med = pct(0.5);
      const q3 = pct(0.75);
      const p95 = pct(0.95);
      const iqr = q3 - q1;
      const lo = q1 - 1.5 * iqr;
      const hi = q3 + 1.5 * iqr;
      const outliers = nums.filter((n) => n < lo || n > hi).length;
      notes.push(`P25=${Number(q1.toFixed(2))}, Median=${Number(med.toFixed(2))}, P75=${Number(q3.toFixed(2))}, P95=${Number(p95.toFixed(2))}, IQR outliers=${outliers}`);
    }
    if (notes.length) colIssues.push(`  - **${col}**: ${notes.join(" · ")}`);
  });

  lines.push(`- Formula error cells (#DIV/0!, #N/A, etc.): ${formulaErrors}`);
  if (colIssues.length) lines.push("- Column profiling & anomalies:", ...colIssues);
  return lines.join("\n");
}

export class WorkbookRegistry {
  private map = new Map<string, WorkbookData>();

  register(wb: WorkbookData) {
    this.map.set(wb.source, wb);
    this.map.set(wb.source.toLowerCase(), wb);
    this.map.set(wb.title.toLowerCase(), wb);
    this.map.set(wb.id, wb);
  }

  get(source: string): WorkbookData | undefined {
    const key = source.trim();
    return (
      this.map.get(key) ??
      this.map.get(key.toLowerCase()) ??
      this.map.get(`attachment:${key.toLowerCase()}`) ??
      this.map.get(`work:${key.toLowerCase()}`)
    );
  }

  list(): WorkbookData[] {
    const seen = new Set<string>();
    const out: WorkbookData[] = [];
    for (const wb of this.map.values()) {
      if (seen.has(wb.source)) continue;
      seen.add(wb.source);
      out.push(wb);
    }
    return out;
  }

  saveWorkingTable(name: string, table: SheetTable): WorkbookData {
    const clean = name.replace(/^work:/i, "").trim() || "result";
    const source = `work:${clean}`;
    const wb: WorkbookData = {
      id: source,
      title: clean,
      source,
      sheets: [{ ...table, name: table.name || clean }],
    };
    this.register(wb);
    return wb;
  }
}
