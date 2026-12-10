import "server-only";
import { LIMITS } from "../config";

export type Extracted = {
  text: string;
  pages?: number;
  sheets?: { name: string; rows: number; cols: number }[];
  truncated: boolean;
  needsOcr?: boolean;
  warnings: string[];
};

function cap(text: string, warnings: string[]): { text: string; truncated: boolean } {
  if (text.length <= LIMITS.maxExtractChars) return { text, truncated: false };
  warnings.push(`Only the first ${LIMITS.maxExtractChars.toLocaleString()} characters are used.`);
  return { text: text.slice(0, LIMITS.maxExtractChars), truncated: true };
}

export async function extractPdf(buf: Buffer): Promise<Extracted> {
  const { getDocumentProxy, extractText } = await import("unpdf");
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(buf));
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/password|encrypt/i.test(msg)) throw new Error("This PDF is password-protected. Remove the password and upload it again.");
    throw new Error("This PDF could not be read. It may be damaged or use an unsupported format.");
  }
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  const pages = text as string[];
  const chars = pages.reduce((n, p) => n + p.trim().length, 0);
  const warnings: string[] = [];
  if (chars < Math.max(30, totalPages * 15)) {
    return { text: "", pages: totalPages, truncated: false, needsOcr: true, warnings: ["No text layer found — this looks like a scanned PDF."] };
  }
  const joined = pages.map((p, i) => `--- Page ${i + 1} ---\n${p.trim()}`).join("\n\n");
  const c = cap(joined, warnings);
  return { text: c.text, pages: totalPages, truncated: c.truncated, warnings };
}

export async function extractDocx(buf: Buffer): Promise<Extracted> {
  const mammoth = await import("mammoth");
  const r = await mammoth.extractRawText({ buffer: buf });
  const warnings: string[] = [];
  const c = cap(r.value.replace(/\n{3,}/g, "\n\n").trim(), warnings);
  if (!c.text) warnings.push("The document contains no text.");
  return { text: c.text, truncated: c.truncated, warnings };
}

const MAX_PREVIEW_ROWS_LARGE = 200;
const LARGE_SHEET_THRESHOLD = 500;

export async function extractSheet(buf: Buffer, kind: "xlsx" | "csv"): Promise<Extracted> {
  const XLSX = await import("xlsx");
  const wb =
    kind === "csv"
      ? XLSX.read(buf.toString("utf8"), { type: "string", raw: true, dense: true })
      : XLSX.read(buf, { type: "buffer", cellFormula: false, cellHTML: false, cellStyles: false, dense: true });
  const warnings: string[] = [];
  const sheets: { name: string; rows: number; cols: number }[] = [];
  const parts: string[] = [];
  for (const name of wb.SheetNames.slice(0, 20)) {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, defval: "" }) as unknown[][];
    const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
    sheets.push({ name, rows: rows.length, cols });
    const isLarge = rows.length > LARGE_SHEET_THRESHOLD;
    const used = isLarge ? rows.slice(0, MAX_PREVIEW_ROWS_LARGE) : rows;
    if (isLarge) warnings.push(`Sheet "${name}" has ${rows.length.toLocaleString()} rows: preview shows the first ${MAX_PREVIEW_ROWS_LARGE}; full data is available to spreadsheet tools.`);
    const csv = used.map((r) => r.map((v) => csvCell(v)).join(",")).join("\n");
    parts.push(
      `### Sheet: ${name} (${rows.length} rows × ${cols} columns; first row is usually the header${isLarge ? `; showing first ${MAX_PREVIEW_ROWS_LARGE} rows — use sheet_inspect/sheet_query/sheet_pivot for full data` : ""})\n${csv}`,
    );
  }
  if (wb.SheetNames.length > 20) warnings.push("Only the first 20 sheets are included.");
  const c = cap(parts.join("\n\n"), warnings);
  return { text: c.text, sheets, truncated: c.truncated, warnings };
}

function csvCell(v: unknown) {
  const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function extractText(buf: Buffer): Extracted {
  const warnings: string[] = [];
  const c = cap(new TextDecoder("utf-8").decode(buf).replace(/^﻿/, ""), warnings);
  return { text: c.text, truncated: c.truncated, warnings };
}
