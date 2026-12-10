import "server-only";
import type { OaiTool } from "../ai/provider";
import type { Employee } from "../identity";
import { whoIs } from "../identity";
import { extractDocx, extractPdf, extractText } from "../files/extract";
import { scanPdf, scanZip } from "../files/scan";
import { exportRowsWithFormulas, inspectWorkbook, resolveSheet, toMarkdownTable, type WorkbookRegistry } from "../sheets/engine";
import { loadDriveSpreadsheetIntoRegistry, loadGoogleSheetIntoRegistry } from "../sheets/tools";
import {
  driveDownloadBytes,
  driveExportText,
  driveGetFileMeta,
  driveListFiles,
  driveUploadXlsx,
  freshGoogleTokens,
  googleHasWriteScope,
  MIME_DOCX,
  MIME_GDOC,
  MIME_GSLIDES,
  MIME_GSHEET,
  MIME_XLSX,
  sheetsBatchGetValues,
  sheetsBatchUpdate,
  sheetsClearRange,
  sheetsCreateSpreadsheet,
  sheetsGetMeta,
  sheetsWriteValues,
  validateGoogleId,
} from "./client";

const READ_TOOLS: OaiTool[] = [
  {
    type: "function",
    function: {
      name: "gdrive_search",
      description:
        "Search or list files in the user's Google Drive (Google Sheets, Excel .xlsx, CSV, Google Docs, PDFs, folders). Returns file IDs, names, MIME types, modified dates and web links.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search by filename substring (leave empty to list recent files)." },
          kind: { type: "string", enum: ["all", "spreadsheets", "documents", "folders"], description: "Filter by file category (default all)." },
          folderId: { type: "string", description: "Optional Google Drive folder ID or URL to list inside." },
          pageSize: { type: "integer", minimum: 1, maximum: 50 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "gdrive_read_file",
      description:
        "Read a file from Google Drive by ID or URL. Supports Google Sheets, Excel (.xlsx), CSV, Google Docs, Google Slides, PDF, Word (.docx), and text files. For Google Sheets and Excel/CSV files, loads ALL sheets into memory and returns the full inspection schema + sample rows so you can run sheet_query, sheet_pivot, sheet_join, sheet_transform, and sheet_export on them.",
      parameters: {
        type: "object",
        properties: {
          fileId: { type: "string", description: "Google Drive file ID or full Google Drive/Sheets URL." },
          maxChars: { type: "integer", minimum: 1000, maximum: 60000, description: "Max characters to return for text/PDF/Doc files (default 20000)." },
        },
        required: ["fileId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "gsheets_get_info",
      description: "Get metadata for a Google Sheet (title, URL, and every tab's sheetId, name, rowCount, columnCount).",
      parameters: {
        type: "object",
        properties: {
          spreadsheetId: { type: "string", description: "Google Spreadsheet ID or full URL." },
        },
        required: ["spreadsheetId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "gsheets_read",
      description:
        "Read data or formulas from a Google Sheet. When range is omitted, loads the requested tab(s) (or all tabs) into the heavy spreadsheet engine as `google_sheet:<id>` and returns the inspection summary + sample rows. When range is given (e.g. \"Sheet1!A1:Z100\"), returns that exact range.",
      parameters: {
        type: "object",
        properties: {
          spreadsheetId: { type: "string", description: "Google Spreadsheet ID or full URL." },
          range: { type: "string", description: 'Optional A1 range, e.g. "Campaigns!A1:M500". Omit to load entire tab(s) into the heavy spreadsheet engine.' },
          sheetNames: { type: "array", items: { type: "string" }, description: "Optional tab names to load when range is omitted." },
          valueRenderOption: { type: "string", enum: ["FORMATTED_VALUE", "UNFORMATTED_VALUE", "FORMULA"], description: "Use FORMULA to inspect actual cell formulas." },
        },
        required: ["spreadsheetId"],
      },
    },
  },
];

const WRITE_TOOLS: OaiTool[] = [
  {
    type: "function",
    function: {
      name: "gsheets_create",
      description:
        "Create a brand-new Google Sheet in the user's Google Drive. Each tab can come from `fromSource` (e.g. a working table `work:pivot_result` built by sheet_pivot/sheet_join/sheet_transform) OR inline `columns` + `rows` (with live formulas starting with `=`). Automatically freezes and styles headers and auto-resizes columns.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Title of the new Google Spreadsheet." },
          sheets: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string", description: "Tab name." },
                fromSource: { type: "string", description: 'Optional source in memory, e.g. "work:cleaned" or "sales.xlsx".' },
                sourceSheet: { type: "string", description: "Optional tab name inside fromSource." },
                columns: { type: "array", items: { type: "string" }, description: "Header row (when providing inline rows)." },
                rows: { type: "array", items: { type: "array", items: {} }, description: "Data rows (formulas start with `=`)." },
              },
              required: ["name"],
            },
          },
        },
        required: ["title", "sheets"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "gsheets_write",
      description:
        "Write or append values/formulas to an existing Google Sheet. Can write either inline `values` (2D array) OR an entire working table via `fromSource` (e.g. `work:filtered`). Formulas starting with `=` are evaluated live by Google Sheets.",
      parameters: {
        type: "object",
        properties: {
          spreadsheetId: { type: "string", description: "Google Spreadsheet ID or full URL." },
          range: { type: "string", description: 'Target A1 range or tab start cell, e.g. "Analysis!A1".' },
          mode: { type: "string", enum: ["update", "append"], description: "update overwrites starting at range; append adds new rows after existing data." },
          fromSource: { type: "string", description: 'Optional working table / workbook source to write, e.g. "work:pivot_summary".' },
          sourceSheet: { type: "string" },
          includeHeader: { type: "boolean", description: "When writing fromSource, include header row (default true for update, false for append)." },
          values: { type: "array", items: { type: "array", items: {} }, description: "Inline 2D rows to write (if not using fromSource)." },
        },
        required: ["spreadsheetId", "range"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "gsheets_manage",
      description:
        "Perform structural and formatting operations on a Google Sheet: add_sheet, rename_sheet, clear_range, freeze, format_header, format_numbers (currency/percent/number), auto_resize, or sort_range.",
      parameters: {
        type: "object",
        properties: {
          spreadsheetId: { type: "string" },
          action: {
            type: "string",
            enum: ["add_sheet", "rename_sheet", "clear_range", "freeze", "format_header", "format_numbers", "auto_resize", "sort_range"],
          },
          sheetName: { type: "string", description: "Tab name to act on (or new tab name for add_sheet)." },
          newName: { type: "string", description: "For rename_sheet." },
          range: { type: "string", description: "A1 range for clear_range." },
          frozenRows: { type: "integer", minimum: 0, maximum: 20 },
          frozenColumns: { type: "integer", minimum: 0, maximum: 20 },
          startCol: { type: "integer", minimum: 0, description: "0-based start column index for format_numbers / sort_range." },
          endCol: { type: "integer", minimum: 1, description: "0-based exclusive end column index." },
          numberFormat: { type: "string", enum: ["currency_inr", "currency_usd", "percent", "number", "integer"], description: "For format_numbers." },
          sortCol: { type: "integer", minimum: 0, description: "0-based column index to sort by (for sort_range)." },
          sortDir: { type: "string", enum: ["ASCENDING", "DESCENDING"] },
        },
        required: ["spreadsheetId", "action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "gdrive_save_xlsx",
      description: "Save a working table or workbook as a real .xlsx Excel file directly into the user's Google Drive.",
      parameters: {
        type: "object",
        properties: {
          filename: { type: "string", description: 'Filename (e.g. "Cleaned Orders.xlsx").' },
          sheets: {
            type: "array",
            items: {
              type: "object",
              properties: {
                source: { type: "string" },
                sourceSheet: { type: "string" },
                tabName: { type: "string" },
              },
              required: ["source"],
            },
          },
          folderId: { type: "string", description: "Optional target Google Drive folder ID or URL." },
        },
        required: ["filename", "sheets"],
      },
    },
  },
];

const ALL_GOOGLE_NAMES = new Set([...READ_TOOLS, ...WRITE_TOOLS].map((t) => t.function.name));
export const isGoogleTool = (name: string) => ALL_GOOGLE_NAMES.has(name);

export function googleTools(allowWrite: boolean): OaiTool[] {
  return allowWrite ? [...READ_TOOLS, ...WRITE_TOOLS] : READ_TOOLS;
}

export function googleToolLabel(name: string, args: unknown): string {
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  switch (name) {
    case "gdrive_search":
      return a.query ? `Searching Google Drive: “${String(a.query).slice(0, 50)}”` : "Listing Google Drive files";
    case "gdrive_read_file":
      return "Reading file from Google Drive";
    case "gsheets_get_info":
      return "Inspecting Google Sheet";
    case "gsheets_read":
      return "Reading Google Sheet data";
    case "gsheets_create":
      return `Creating Google Sheet “${String(a.title ?? "").slice(0, 40)}”`;
    case "gsheets_write":
      return "Updating Google Sheet";
    case "gsheets_manage":
      return "Formatting Google Sheet";
    case "gdrive_save_xlsx":
      return "Saving Excel file to Google Drive";
    default:
      return name;
  }
}

function auditGoogle(employee: Employee, tool: string, argKeys: string[], outcome: "ok" | "error" | "blocked", ms: number, reason?: string) {
  console.info(
    JSON.stringify({
      at: new Date().toISOString(),
      kind: "google.tool_call",
      employee: whoIs(employee),
      tool,
      arg_keys: argKeys.slice(0, 20),
      outcome,
      ms,
      ...(reason ? { reason: reason.slice(0, 200) } : {}),
    }),
  );
}

export async function runGoogleTool(
  opts: { employee: Employee; registry: WorkbookRegistry; allowWrite: boolean },
  name: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; text: string }> {
  const start = Date.now();
  const keys = Object.keys(args);
  const isWrite = WRITE_TOOLS.some((t) => t.function.name === name);
  if (isWrite && !opts.allowWrite) {
    auditGoogle(opts.employee, name, keys, "blocked", 0, "write not enabled");
    return { ok: false, text: "Google Sheets editing is disabled (read-only mode). Enable editing in Settings → Google Drive & Sheets if needed." };
  }

  try {
    const tokens = await freshGoogleTokens(opts.employee);
    if (isWrite && !googleHasWriteScope(tokens)) {
      auditGoogle(opts.employee, name, keys, "blocked", 0, "missing write scope");
      return { ok: false, text: "Your Google connection is read-only. Reconnect with full Sheets access in Settings → Google Drive & Sheets." };
    }

    if (name === "gdrive_search") {
      const r = await driveListFiles(tokens, {
        query: args.query ? String(args.query) : undefined,
        kind: (args.kind as "all" | "spreadsheets" | "documents" | "folders") ?? "all",
        folderId: args.folderId ? String(args.folderId) : undefined,
        pageSize: typeof args.pageSize === "number" ? args.pageSize : 25,
      });
      auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
      if (!r.files.length) return { ok: true, text: "No matching files found in Google Drive." };
      const lines = r.files.map(
        (f, i) =>
          `${i + 1}. **${f.name}**\n   ID: \`${f.id}\` · Type: ${f.mimeType}` +
          (f.size ? ` · Size: ${Math.round(Number(f.size) / 1024)} KB` : "") +
          (f.modifiedTime ? ` · Modified: ${f.modifiedTime.slice(0, 10)}` : "") +
          (f.webViewLink ? `\n   Link: ${f.webViewLink}` : ""),
      );
      return { ok: true, text: `Found ${r.files.length} file(s) in Google Drive:\n\n${lines.join("\n")}` };
    }

    if (name === "gdrive_read_file") {
      const id = validateGoogleId(String(args.fileId ?? ""), "fileId");
      const meta = await driveGetFileMeta(tokens, id);
      const maxChars = Math.min(Math.max(1000, Number(args.maxChars) || 20_000), 60_000);

      if (meta.mimeType === MIME_GSHEET) {
        const wb = await loadGoogleSheetIntoRegistry(opts.registry, tokens, id);
        auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
        return { ok: true, text: inspectWorkbook(wb, { sampleRows: 15 }) };
      }

      const lower = meta.name.toLowerCase();
      if (
        meta.mimeType === MIME_XLSX ||
        meta.mimeType === "text/csv" ||
        meta.mimeType === "application/csv" ||
        meta.mimeType === "application/vnd.ms-excel" ||
        lower.endsWith(".xlsx") ||
        lower.endsWith(".csv")
      ) {
        const wb = await loadDriveSpreadsheetIntoRegistry(opts.registry, tokens, id);
        auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
        return { ok: true, text: inspectWorkbook(wb, { sampleRows: 15 }) };
      }

      if (meta.mimeType === MIME_GDOC || meta.mimeType === MIME_GSLIDES) {
        const txt = await driveExportText(tokens, id, "text/plain");
        auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
        return {
          ok: true,
          text: `File: ${meta.name} (ID: ${id})\n\n${txt.slice(0, maxChars)}${txt.length > maxChars ? "\n\n[…truncated]" : ""}`,
        };
      }

      const buf = await driveDownloadBytes(tokens, id, 20 * 1024 * 1024);
      let outText = "";
      if (meta.mimeType === "application/pdf" || lower.endsWith(".pdf")) {
        const scan = scanPdf(buf);
        if (!scan.ok) throw new Error(scan.reason);
        const ex = await extractPdf(buf);
        outText = ex.needsOcr ? "This PDF appears to be scanned (no selectable text layer)." : ex.text;
      } else if (meta.mimeType === MIME_DOCX || lower.endsWith(".docx")) {
        const scan = scanZip(buf, "docx");
        if (!scan.ok) throw new Error(scan.reason);
        outText = (await extractDocx(buf)).text;
      } else {
        outText = extractText(buf).text;
      }
      auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
      return {
        ok: true,
        text: `File: ${meta.name} (ID: ${id})\n\n${outText.slice(0, maxChars)}${outText.length > maxChars ? "\n\n[…truncated]" : ""}`,
      };
    }

    if (name === "gsheets_get_info") {
      const meta = await sheetsGetMeta(tokens, String(args.spreadsheetId ?? ""));
      auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
      const tabs = meta.sheets.map((s) => `- **${s.title}** (sheetId: ${s.sheetId}, grid: ${s.rowCount} rows × ${s.columnCount} cols)`).join("\n");
      return {
        ok: true,
        text: `Spreadsheet: **${meta.title}**\nID: \`${meta.spreadsheetId}\`\nURL: ${meta.spreadsheetUrl}\nSource handle for sheet tools: \`google_sheet:${meta.spreadsheetId}\`\n\nTabs (${meta.sheets.length}):\n${tabs}`,
      };
    }

    if (name === "gsheets_read") {
      const id = validateGoogleId(String(args.spreadsheetId ?? ""), "spreadsheetId");
      if (typeof args.range === "string" && args.range.trim()) {
        const render = (args.valueRenderOption as "FORMATTED_VALUE" | "UNFORMATTED_VALUE" | "FORMULA") ?? "UNFORMATTED_VALUE";
        const vr = await sheetsBatchGetValues(tokens, id, [args.range.trim()], render);
        const rows = vr[0]?.values ?? [];
        auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
        if (!rows.length) return { ok: true, text: `Range ${args.range} is empty.` };
        const cols = (rows[0] ?? []).map((c, i) => String(c ?? `Col_${i + 1}`));
        const data = rows.slice(1).map((r) => cols.map((_, i) => (r[i] as string | number | boolean | null) ?? null));
        return {
          ok: true,
          text: `Range ${vr[0]?.range || args.range} (${data.length} data rows):\n\n${toMarkdownTable(cols, data, 100)}`,
        };
      }
      const sheetNames = Array.isArray(args.sheetNames) ? args.sheetNames.map(String) : undefined;
      const wb = await loadGoogleSheetIntoRegistry(opts.registry, tokens, id, sheetNames);
      auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
      return { ok: true, text: inspectWorkbook(wb, { sampleRows: 15 }) };
    }

    if (name === "gsheets_create") {
      const title = String(args.title ?? "Rohit AI Spreadsheet").trim() || "Rohit AI Spreadsheet";
      const reqSheets = Array.isArray(args.sheets) ? args.sheets : [];
      if (!reqSheets.length) throw new Error("At least one sheet is required.");
      const built: Array<{ name: string; rows: unknown[][] }> = [];

      for (const item of reqSheets.slice(0, 20)) {
        const s = item as { name?: string; fromSource?: string; sourceSheet?: string; columns?: string[]; rows?: unknown[][] };
        const tabName = String(s.name ?? "Sheet1").slice(0, 100);
        if (s.fromSource) {
          const wb = opts.registry.get(String(s.fromSource));
          if (!wb) throw new Error(`Source "${s.fromSource}" not found in memory. Load or compute it first.`);
          const t = resolveSheet(wb, s.sourceSheet ? String(s.sourceSheet) : undefined);
          const rows = exportRowsWithFormulas(t).slice(0, 25_000);
          built.push({ name: tabName, rows: t.columns.length ? [t.columns, ...rows] : rows });
        } else {
          const cols = Array.isArray(s.columns) ? s.columns.map((c) => String(c ?? "")) : [];
          const rows = Array.isArray(s.rows) ? (s.rows as unknown[][]).slice(0, 25_000) : [];
          built.push({ name: tabName, rows: cols.length ? [cols, ...rows] : rows });
        }
      }

      const created = await sheetsCreateSpreadsheet(tokens, { title, sheets: built });
      auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
      return {
        ok: true,
        text:
          `Created Google Sheet **"${created.title}"**\n` +
          `- Spreadsheet ID: \`${created.spreadsheetId}\`\n` +
          `- URL: ${created.spreadsheetUrl}\n` +
          `- Tabs: ${created.sheetTitles.join(", ")}`,
      };
    }

    if (name === "gsheets_write") {
      const id = validateGoogleId(String(args.spreadsheetId ?? ""), "spreadsheetId");
      const range = String(args.range ?? "").trim();
      if (!range) throw new Error("range is required (e.g. 'Sheet1!A1').");
      const mode = args.mode === "append" ? "append" : "update";

      let values: unknown[][];
      if (typeof args.fromSource === "string" && args.fromSource.trim()) {
        const wb = opts.registry.get(args.fromSource.trim());
        if (!wb) throw new Error(`Source "${args.fromSource}" not found in memory.`);
        const t = resolveSheet(wb, args.sourceSheet ? String(args.sourceSheet) : undefined);
        const includeHeader = typeof args.includeHeader === "boolean" ? args.includeHeader : mode === "update";
        const exp = exportRowsWithFormulas(t).slice(0, 25_000);
        values = includeHeader && t.columns.length ? [t.columns, ...exp] : exp;
      } else {
        values = Array.isArray(args.values) ? (args.values as unknown[][]).slice(0, 25_000) : [];
      }
      if (!values.length) throw new Error("No rows to write.");

      const res = await sheetsWriteValues(tokens, { spreadsheetId: id, range, values, mode });
      auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
      return {
        ok: true,
        text: `Updated Google Sheet (\`${res.updatedRange}\`): ${res.updatedRows.toLocaleString()} row(s), ${res.updatedCells.toLocaleString()} cell(s) written.`,
      };
    }

    if (name === "gsheets_manage") {
      const id = validateGoogleId(String(args.spreadsheetId ?? ""), "spreadsheetId");
      const action = String(args.action ?? "");
      const meta = await sheetsGetMeta(tokens, id);
      const findTab = (n?: string) => {
        if (!n) return meta.sheets[0];
        const m = meta.sheets.find((s) => s.title.toLowerCase() === n.toLowerCase());
        if (!m) throw new Error(`Tab "${n}" not found. Available: ${meta.sheets.map((s) => s.title).join(", ")}`);
        return m;
      };

      const reqs: Record<string, unknown>[] = [];
      if (action === "add_sheet") {
        reqs.push({ addSheet: { properties: { title: String(args.sheetName ?? "New Sheet").slice(0, 100) } } });
      } else if (action === "rename_sheet") {
        const tab = findTab(args.sheetName ? String(args.sheetName) : undefined);
        reqs.push({ updateSheetProperties: { properties: { sheetId: tab.sheetId, title: String(args.newName ?? "Renamed").slice(0, 100) }, fields: "title" } });
      } else if (action === "clear_range") {
        const range = String(args.range ?? "").trim();
        if (!range) throw new Error("range is required for clear_range.");
        const cleared = await sheetsClearRange(tokens, id, range);
        auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
        return { ok: true, text: `Cleared range \`${cleared.clearedRange ?? range}\` in Google Sheet "${meta.title}".` };
      } else if (action === "freeze") {
        const tab = findTab(args.sheetName ? String(args.sheetName) : undefined);
        reqs.push({
          updateSheetProperties: {
            properties: {
              sheetId: tab.sheetId,
              gridProperties: {
                ...(typeof args.frozenRows === "number" ? { frozenRowCount: args.frozenRows } : {}),
                ...(typeof args.frozenColumns === "number" ? { frozenColumnCount: args.frozenColumns } : {}),
              },
            },
            fields: [typeof args.frozenRows === "number" ? "gridProperties.frozenRowCount" : "", typeof args.frozenColumns === "number" ? "gridProperties.frozenColumnCount" : ""]
              .filter(Boolean)
              .join(","),
          },
        });
      } else if (action === "format_header") {
        const tab = findTab(args.sheetName ? String(args.sheetName) : undefined);
        reqs.push({
          repeatCell: {
            range: { sheetId: tab.sheetId, startRowIndex: 0, endRowIndex: 1 },
            cell: { userEnteredFormat: { backgroundColor: { red: 0.94, green: 0.93, blue: 0.9 }, textFormat: { bold: true } } },
            fields: "userEnteredFormat(backgroundColor,textFormat.bold)",
          },
        });
      } else if (action === "format_numbers") {
        const tab = findTab(args.sheetName ? String(args.sheetName) : undefined);
        const patterns: Record<string, { type: string; pattern: string }> = {
          currency_inr: { type: "CURRENCY", pattern: "₹#,##0.00" },
          currency_usd: { type: "CURRENCY", pattern: "$#,##0.00" },
          percent: { type: "PERCENT", pattern: "0.00%" },
          number: { type: "NUMBER", pattern: "#,##0.00" },
          integer: { type: "NUMBER", pattern: "#,##0" },
        };
        const fmt = patterns[String(args.numberFormat ?? "number")] ?? patterns.number;
        reqs.push({
          repeatCell: {
            range: {
              sheetId: tab.sheetId,
              startRowIndex: 1,
              startColumnIndex: Number(args.startCol ?? 0),
              endColumnIndex: Number(args.endCol ?? (Number(args.startCol ?? 0) + 1)),
            },
            cell: { userEnteredFormat: { numberFormat: fmt } },
            fields: "userEnteredFormat.numberFormat",
          },
        });
      } else if (action === "auto_resize") {
        const tab = findTab(args.sheetName ? String(args.sheetName) : undefined);
        reqs.push({
          autoResizeDimensions: {
            dimensions: { sheetId: tab.sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: Math.min(tab.columnCount || 26, 40) },
          },
        });
      } else if (action === "sort_range") {
        const tab = findTab(args.sheetName ? String(args.sheetName) : undefined);
        reqs.push({
          sortRange: {
            range: { sheetId: tab.sheetId, startRowIndex: 1 },
            sortSpecs: [{ dimensionIndex: Number(args.sortCol ?? 0), sortOrder: args.sortDir === "DESCENDING" ? "DESCENDING" : "ASCENDING" }],
          },
        });
      } else {
        throw new Error(`Unsupported gsheets_manage action "${action}".`);
      }

      await sheetsBatchUpdate(tokens, id, reqs);
      auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
      return { ok: true, text: `Applied "${action}" to Google Sheet "${meta.title}".` };
    }

    if (name === "gdrive_save_xlsx") {
      const filename = String(args.filename ?? "Rohit AI export").trim() || "Rohit AI export";
      const reqSheets = Array.isArray(args.sheets) ? args.sheets : [];
      if (!reqSheets.length) throw new Error("At least one sheet is required.");
      const XLSX = await import("xlsx");
      const wbOut = XLSX.utils.book_new();
      for (const item of reqSheets.slice(0, 20)) {
        const s = item as { source: string; sourceSheet?: string; tabName?: string };
        const srcWb = opts.registry.get(String(s.source ?? ""));
        if (!srcWb) throw new Error(`Source "${s.source}" not found in memory.`);
        const t = resolveSheet(srcWb, s.sourceSheet ? String(s.sourceSheet) : undefined);
        const aoa = t.columns.length ? [t.columns, ...exportRowsWithFormulas(t)] : exportRowsWithFormulas(t);
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        aoa.forEach((row, r) =>
          row.forEach((v, c) => {
            if (typeof v === "string" && /^=[A-Za-z0-9(]/.test(v)) ws[XLSX.utils.encode_cell({ r, c })] = { t: "n", f: v.slice(1) };
          }),
        );
        const tab = (s.tabName || t.name || "Sheet1").replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 31) || "Sheet1";
        XLSX.utils.book_append_sheet(wbOut, ws, tab);
      }
      const bytes = XLSX.write(wbOut, { type: "buffer", bookType: "xlsx", compression: true }) as Uint8Array;
      const uploaded = await driveUploadXlsx(tokens, {
        filename,
        bytes,
        folderId: args.folderId ? String(args.folderId) : undefined,
      });
      auditGoogle(opts.employee, name, keys, "ok", Date.now() - start);
      return {
        ok: true,
        text: `Saved Excel workbook **${uploaded.name}** to Google Drive.\n- File ID: \`${uploaded.id}\`${uploaded.webViewLink ? `\n- Link: ${uploaded.webViewLink}` : ""}`,
      };
    }

    return { ok: false, text: `Unknown Google tool: ${name}` };
  } catch (e) {
    auditGoogle(opts.employee, name, keys, "error", Date.now() - start, (e as Error).message);
    return { ok: false, text: `Google Drive/Sheets error: ${(e as Error).message}` };
  }
}
