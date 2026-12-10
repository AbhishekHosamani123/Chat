import "server-only";
import type { OaiTool } from "../ai/provider";
import type { Employee } from "../identity";
import {
  driveDownloadBytes,
  driveGetFileMeta,
  freshGoogleTokens,
  MIME_GSHEET,
  sheetsBatchGetValues,
  sheetsGetMeta,
  validateGoogleId,
} from "../google/client";
import type { GoogleTokens } from "../google/token-store";
import {
  appendTables,
  auditTable,
  editWorkbook,
  exportRowsWithFormulas,
  inspectWorkbook,
  joinTables,
  normalizeCell,
  parseBufferToWorkbook,
  pivotTable,
  queryTable,
  rawGridToSheetTable,
  recalculateWorkbook,
  resolveSheet,
  toMarkdownTable,
  transformTable,
  transposeTable,
  unpivotTable,
  windowTable,
  type EditOp,
  type PivotMetric,
  type SheetTable,
  type SortSpec,
  type TransformOp,
  type WhereCond,
  type WorkbookData,
  type WorkbookRegistry,
} from "./engine";
import type { CellVal } from "./expr";

export const SHEET_TOOLS: OaiTool[] = [
  {
    type: "function",
    function: {
      name: "sheet_inspect",
      description:
        "Inspect a workbook or spreadsheet (uploaded Excel/CSV, Google Sheet, Drive Excel/CSV, or working table `work:<name>`). Returns exact row/column counts, column names, inferred types, min/max/sum/avg stats, and sample rows. Always call this first on large spreadsheets instead of guessing column names.",
      parameters: {
        type: "object",
        properties: {
          source: {
            type: "string",
            description:
              'Workbook source: uploaded filename (e.g. "sales.xlsx"), "google_sheet:<spreadsheetId>", "drive_file:<fileId>", or working table "work:<name>".',
          },
          sheetName: { type: "string", description: "Optional tab/sheet name to inspect in detail." },
          sampleRows: { type: "integer", minimum: 1, maximum: 50, description: "Number of sample rows to show (default 15)." },
          startRow: { type: "integer", minimum: 1, description: "1-based data row to start sampling from (default 1)." },
        },
        required: ["source"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sheet_query",
      description:
        "Filter, select columns, deduplicate, and sort rows in a spreadsheet (handles tens of thousands of rows accurately). Optionally save the full result to `work:<name>` for further pivots, joins, exports, or writing to Google Sheets.",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string" },
          sheetName: { type: "string" },
          where: {
            type: "array",
            items: {
              type: "object",
              properties: {
                column: { type: "string" },
                op: {
                  type: "string",
                  enum: ["eq", "neq", "gt", "gte", "lt", "lte", "contains", "not_contains", "starts_with", "ends_with", "regex", "in", "is_empty", "not_empty"],
                },
                value: {},
                caseSensitive: { type: "boolean" },
              },
              required: ["column", "op"],
            },
          },
          logic: { type: "string", enum: ["AND", "OR"] },
          select: { type: "array", items: { type: "string" } },
          sortBy: {
            type: "array",
            items: {
              type: "object",
              properties: { column: { type: "string" }, dir: { type: "string", enum: ["asc", "desc"] } },
              required: ["column"],
            },
          },
          distinct: { type: "boolean" },
          limit: { type: "integer", minimum: 1, maximum: 200, description: "Max rows to return in preview (default 50). When saveAs is set, ALL matched rows are saved." },
          saveAs: { type: "string", description: 'Optional working table name, e.g. "work:filtered_orders".' },
        },
        required: ["source"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sheet_pivot",
      description:
        "Create an exact Pivot Table / Group-By aggregation over an entire sheet with sum, avg, min, max, count, count_distinct, median, stdev, optional pivotColumn cross-tab, computed KPI columns (e.g. \"[Spend] / [Sales]\"), and Grand Totals.",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string" },
          sheetName: { type: "string" },
          where: {
            type: "array",
            description: "Optional pre-filter conditions before grouping.",
            items: {
              type: "object",
              properties: { column: { type: "string" }, op: { type: "string" }, value: {}, caseSensitive: { type: "boolean" } },
              required: ["column", "op"],
            },
          },
          groupBy: { type: "array", items: { type: "string" }, description: "Columns to group by. Omit for a single overall summary." },
          pivotColumn: { type: "string", description: "Optional column whose values become separate columns (cross-tab pivot)." },
          metrics: {
            type: "array",
            items: {
              type: "object",
              properties: {
                column: { type: "string" },
                agg: { type: "string", enum: ["sum", "avg", "min", "max", "count", "count_distinct", "median", "stdev"] },
                as: { type: "string" },
              },
              required: ["column", "agg"],
            },
          },
          computedColumns: {
            type: "array",
            description: 'Row expressions evaluated on the aggregated columns, e.g. {"name": "ACoS", "expr": "IF([sum_Sales] > 0, [sum_Spend] / [sum_Sales], 0)"}.',
            items: {
              type: "object",
              properties: { name: { type: "string" }, expr: { type: "string" } },
              required: ["name", "expr"],
            },
          },
          sortBy: {
            type: "array",
            items: {
              type: "object",
              properties: { column: { type: "string" }, dir: { type: "string", enum: ["asc", "desc"] } },
              required: ["column"],
            },
          },
          includeTotals: { type: "boolean" },
          limit: { type: "integer", minimum: 1, maximum: 500 },
          saveAs: { type: "string", description: 'Save the full pivot result as "work:<name>" so it can be exported or written to Google Sheets.' },
        },
        required: ["source", "metrics"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sheet_join",
      description:
        "Join / VLOOKUP / XLOOKUP two sheets across the same or different workbooks (e.g. an uploaded Excel file joined with a Google Sheet) on one or more key columns.",
      parameters: {
        type: "object",
        properties: {
          leftSource: { type: "string" },
          leftSheet: { type: "string" },
          rightSource: { type: "string" },
          rightSheet: { type: "string" },
          leftKeys: { type: "array", items: { type: "string" } },
          rightKeys: { type: "array", items: { type: "string" } },
          joinType: { type: "string", enum: ["left", "inner", "full"], description: "left = VLOOKUP/XLOOKUP (default), inner = matching only, full = all from both." },
          rightColumns: { type: "array", items: { type: "string" }, description: "Subset of columns to bring from right sheet (default: all non-key columns)." },
          caseInsensitive: { type: "boolean" },
          trimKeys: { type: "boolean" },
          saveAs: { type: "string", description: 'Working table name to save the joined table, e.g. "work:merged".' },
        },
        required: ["leftSource", "rightSource", "leftKeys", "rightKeys", "saveAs"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sheet_transform",
      description:
        "Clean and transform an entire sheet: trim whitespace, parse currency/percent strings into real numbers, drop empty rows, fill down merged blanks, deduplicate, rename/drop/keep columns, add computed or live Excel formula columns (`=B{row}/C{row}`), find/replace, split columns, and sort.",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string" },
          sheetName: { type: "string" },
          operations: {
            type: "array",
            items: {
              type: "object",
              properties: {
                type: {
                  type: "string",
                  enum: [
                    "trim",
                    "parse_numbers",
                    "drop_empty_rows",
                    "fill_down",
                    "dedupe",
                    "rename_columns",
                    "drop_columns",
                    "keep_columns",
                    "add_column",
                    "find_replace",
                    "split_column",
                    "date_extract",
                    "bucket",
                    "coalesce",
                    "sort",
                  ],
                },
                columns: { type: "array", items: { type: "string" } },
                keep: { type: "string", enum: ["first", "last"] },
                mapping: { type: "object" },
                name: { type: "string" },
                expr: { type: "string", description: 'For add_column: computed row expression, e.g. "[Revenue] - [Cost]".' },
                excelFormula: { type: "string", description: 'For add_column: live Excel/Sheets formula template with {row}, e.g. "=B{row}/C{row}".' },
                column: { type: "string" },
                find: { type: "string" },
                replace: { type: "string" },
                regex: { type: "boolean" },
                delimiter: { type: "string" },
                into: { type: "array", items: { type: "string" }, description: "Target column name(s) for split_column (array), date_extract/bucket (string or 1-element)." },
                part: { type: "string", enum: ["year", "month", "quarter", "day", "weekday", "ym"], description: "For date_extract." },
                bins: {
                  type: "array",
                  description: 'For bucket: ascending thresholds, e.g. [{"max": 100, "label": "Low"}, {"label": "High"}].',
                  items: { type: "object", properties: { max: { type: "number" }, label: { type: "string" } }, required: ["label"] },
                },
                sources: { type: "array", items: { type: "string" }, description: "For coalesce: fallback source columns." },
                fallback: { description: "For coalesce: default value when all sources are blank." },
                sortBy: { type: "array", items: { type: "object" } },
              },
              required: ["type"],
            },
          },
          saveAs: { type: "string", description: 'Save result as "work:<name>".' },
        },
        required: ["source", "operations", "saveAs"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sheet_create",
      description:
        "Create a new multi-sheet Excel workbook in memory (`work:<name>`). Each sheet can provide `columns` + `rows` (with live Excel formulas like `=SUM(B2:B10)`, `=SUMIFS(...)`, `=VLOOKUP(...)`, `=IF(...)`) OR reference an existing `fromSource` table. Automatically evaluates all formulas so you can verify exact numbers, then export via `sheet_export` or `gsheets_create`.",
      parameters: {
        type: "object",
        properties: {
          saveAs: { type: "string", description: 'Working workbook name, e.g. "work:financial_model".' },
          sheets: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string", description: "Tab name (max 31 chars)." },
                fromSource: { type: "string", description: "Optional existing source to copy into this tab." },
                sourceSheet: { type: "string" },
                columns: { type: "array", items: { type: "string" } },
                rows: { type: "array", items: { type: "array", items: {} } },
              },
              required: ["name"],
            },
          },
        },
        required: ["saveAs", "sheets"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sheet_edit",
      description:
        "Edit an existing workbook (uploaded .xlsx/.csv, loaded Google Sheet, or `work:<name>`): update specific cells by A1 reference (`set_cells`), conditionally update rows (`update_rows`), append/insert/delete rows, add a live Excel formula summary row (`add_summary_row`), add/copy/rename/delete tabs, and recalculate all formulas (`recalculate`). Saves to `saveAs` (or updates `work:<name>` in place).",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string" },
          saveAs: { type: "string", description: 'Destination working workbook name (defaults to updating `source` if it is `work:<name>`, else `work:edited`).' },
          edits: {
            type: "array",
            items: {
              type: "object",
              properties: {
                action: {
                  type: "string",
                  enum: ["set_cells", "update_rows", "append_rows", "insert_row", "delete_rows", "add_summary_row", "add_sheet", "rename_sheet", "copy_sheet", "delete_sheet", "recalculate"],
                },
                sheetName: { type: "string" },
                cells: { type: "object", description: 'For set_cells: map of A1 cell ref -> value or formula, e.g. {"B2": 1200, "D2": "=B2/C2"}.' },
                where: { type: "array", items: { type: "object" }, description: "For update_rows / delete_rows: filter conditions." },
                logic: { type: "string", enum: ["AND", "OR"] },
                set: { type: "object", description: 'For update_rows: map of column name -> value, formula with {row}, or {"expr": "..."}.' },
                rows: { type: "array", items: { type: "array", items: {} }, description: "For append_rows / add_sheet." },
                atRow: { type: "integer", minimum: 1, description: "For insert_row: 1-based data row position." },
                row: { type: "array", items: {}, description: "For insert_row." },
                rowNumbers: { type: "array", items: { type: "integer" }, description: "For delete_rows: 1-based data row numbers." },
                label: { type: "string", description: "For add_summary_row (default 'Total')." },
                ops: { type: "object", description: 'For add_summary_row: map of column name -> "SUM"|"AVERAGE"|"MIN"|"MAX"|"COUNT".' },
                columns: { type: "array", items: { type: "string" }, description: "For add_sheet." },
                newName: { type: "string", description: "For rename_sheet / copy_sheet." },
              },
              required: ["action"],
            },
          },
        },
        required: ["source", "edits"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sheet_analyze",
      description:
        "Advanced Excel & Power Query operations: (1) `window`: running_total, rank, dense_rank, pct_of_total, moving_avg, pct_change, lag, lead (with partitionBy/orderBy); (2) `unpivot`: wide-to-long column melt; (3) `transpose`: swap rows and columns; (4) `append_sheets`: vertically stack/union 2+ sheets by column name; (5) `audit`: data quality, duplicates, IQR outliers, percentiles (P25/P50/P75/P95), and formula error scan.",
      parameters: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["window", "unpivot", "transpose", "append_sheets", "audit"] },
          source: { type: "string", description: "Primary source (for window, unpivot, transpose, audit)." },
          sheetName: { type: "string" },
          saveAs: { type: "string", description: 'Required for window/unpivot/transpose/append_sheets, e.g. "work:ranked".' },
          fn: { type: "string", enum: ["running_total", "rank", "dense_rank", "pct_of_total", "moving_avg", "pct_change", "lag", "lead"], description: "For mode=window." },
          column: { type: "string", description: "Target numeric column for mode=window." },
          outputColumn: { type: "string", description: "New column name for mode=window." },
          partitionBy: { type: "array", items: { type: "string" } },
          orderBy: { type: "array", items: { type: "object" } },
          windowSize: { type: "integer", minimum: 2, maximum: 365 },
          idColumns: { type: "array", items: { type: "string" }, description: "For mode=unpivot." },
          valueColumns: { type: "array", items: { type: "string" }, description: "For mode=unpivot (omit to unpivot all non-ID columns)." },
          attributeColumn: { type: "string" },
          valueColumn: { type: "string" },
          skipEmpty: { type: "boolean" },
          sources: {
            type: "array",
            description: "For mode=append_sheets: list of {source, sheetName?, label?} to stack vertically.",
            items: {
              type: "object",
              properties: { source: { type: "string" }, sheetName: { type: "string" }, label: { type: "string" } },
              required: ["source"],
            },
          },
          sourceColumn: { type: "string", description: "For mode=append_sheets: optional column tracking which sheet each row came from." },
          keyColumns: { type: "array", items: { type: "string" }, description: "For mode=audit: check uniqueness on these key columns." },
        },
        required: ["mode"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sheet_export",
      description:
        "Build a downloadable Excel (.xlsx) workbook card directly in the chat from one or more `work:<name>` tables or existing sources (supports up to 20,000 rows per sheet with live formulas and auto-formatting, without writing JSON in your text answer!). Always use this when exporting large, edited, or transformed tables to Excel.",
      parameters: {
        type: "object",
        properties: {
          filename: { type: "string", description: 'Download filename without extension, e.g. "Q4 Campaign Report".' },
          sheets: {
            type: "array",
            items: {
              type: "object",
              properties: {
                source: { type: "string", description: 'Workbook source, e.g. "work:pivot_summary" or "sales.xlsx".' },
                sourceSheet: { type: "string", description: "Optional tab name in source." },
                tabName: { type: "string", description: "Tab name in the output Excel file (max 31 chars)." },
              },
              required: ["source"],
            },
          },
        },
        required: ["filename", "sheets"],
      },
    },
  },
];

const SHEET_TOOL_NAMES = new Set(SHEET_TOOLS.map((t) => t.function.name));
export const isSheetTool = (name: string) => SHEET_TOOL_NAMES.has(name);

export function sheetToolLabel(name: string, args: unknown): string {
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  switch (name) {
    case "sheet_inspect":
      return `Inspecting workbook ${String(a.source ?? "").slice(0, 40)}`;
    case "sheet_query":
      return "Querying & filtering rows";
    case "sheet_pivot":
      return "Building pivot & aggregations";
    case "sheet_join":
      return "Joining spreadsheets";
    case "sheet_transform":
      return "Transforming & cleaning data";
    case "sheet_create":
      return "Creating Excel workbook";
    case "sheet_edit":
      return "Editing Excel workbook";
    case "sheet_analyze":
      return `Running ${String(a.mode ?? "advanced")} analysis`;
    case "sheet_export":
      return `Preparing Excel file “${String(a.filename ?? "export").slice(0, 40)}”`;
    default:
      return name;
  }
}

export type SheetToolContext = {
  registry: WorkbookRegistry;
  employee: Employee;
  googleEnabled: boolean;
  onArtifact?: (json: string) => void;
};

/** Loads a workbook from Google Sheets / Google Drive on demand if not already in the registry. */
export async function resolveOrLoadWorkbook(ctx: SheetToolContext, source: string, sheetNames?: string[]): Promise<WorkbookData> {
  const existing = ctx.registry.get(source);
  if (existing) return existing;

  const trimmed = source.trim();
  const googleSheetMatch = trimmed.match(/^google_sheet:(.+)$/i);
  const driveFileMatch = trimmed.match(/^drive_file:(.+)$/i);
  if (googleSheetMatch || driveFileMatch) {
    if (!ctx.googleEnabled) {
      throw new Error("Google Drive & Sheets is not connected or enabled for this chat.");
    }
    const tokens = await freshGoogleTokens(ctx.employee);
    if (googleSheetMatch) {
      return await loadGoogleSheetIntoRegistry(ctx.registry, tokens, googleSheetMatch[1], sheetNames);
    }
    if (driveFileMatch) {
      return await loadDriveSpreadsheetIntoRegistry(ctx.registry, tokens, driveFileMatch[1]);
    }
  }

  const avail = ctx.registry.list().map((w) => w.source);
  throw new Error(
    `Workbook "${source}" not found in this conversation.${avail.length ? ` Available sources: ${avail.join(", ")}` : " Upload an Excel/CSV file or read a Google Sheet first."}`,
  );
}

export async function loadGoogleSheetIntoRegistry(
  registry: WorkbookRegistry,
  tokens: GoogleTokens,
  rawId: string,
  sheetNames?: string[],
): Promise<WorkbookData> {
  const id = validateGoogleId(rawId, "spreadsheetId");
  const source = `google_sheet:${id}`;
  const cached = registry.get(source);
  if (cached && !sheetNames?.length) return cached;

  const meta = await sheetsGetMeta(tokens, id);
  const wanted = sheetNames?.length
    ? meta.sheets.filter((s) => sheetNames.some((n) => n.toLowerCase() === s.title.toLowerCase()))
    : meta.sheets.slice(0, 15);
  if (!wanted.length) {
    throw new Error(`None of the requested tabs (${sheetNames?.join(", ")}) exist in "${meta.title}". Available tabs: ${meta.sheets.map((s) => s.title).join(", ")}`);
  }

  const ranges = wanted.map((s) => {
    const maxR = Math.min(Math.max(s.rowCount || 30_000, 1), 30_000);
    const esc = `'${s.title.replace(/'/g, "''")}'`;
    return `${esc}!A1:ZZ${maxR}`;
  });
  const batch = await sheetsBatchGetValues(tokens, id, ranges, "UNFORMATTED_VALUE");
  const sheets = wanted.map((s, i) => rawGridToSheetTable(s.title, batch[i]?.values ?? []));
  const wb: WorkbookData = { id, title: meta.title, source, url: meta.spreadsheetUrl, sheets };
  registry.register(wb);
  return wb;
}

export async function loadDriveSpreadsheetIntoRegistry(registry: WorkbookRegistry, tokens: GoogleTokens, rawId: string): Promise<WorkbookData> {
  const id = validateGoogleId(rawId, "fileId");
  const meta = await driveGetFileMeta(tokens, id);
  if (meta.mimeType === MIME_GSHEET) {
    return loadGoogleSheetIntoRegistry(registry, tokens, id);
  }
  const source = `drive_file:${id}`;
  const cached = registry.get(source);
  if (cached) return cached;

  const lower = meta.name.toLowerCase();
  const isCsv = meta.mimeType === "text/csv" || meta.mimeType === "application/csv" || lower.endsWith(".csv");
  const isXlsx = meta.mimeType.includes("spreadsheetml") || meta.mimeType === "application/vnd.ms-excel" || lower.endsWith(".xlsx") || lower.endsWith(".xls");
  if (!isCsv && !isXlsx) {
    throw new Error(`"${meta.name}" (${meta.mimeType}) is not a spreadsheet file.`);
  }
  const buf = await driveDownloadBytes(tokens, id, 25 * 1024 * 1024);
  const wb = await parseBufferToWorkbook(buf, isCsv ? "csv" : "xlsx", {
    id,
    title: meta.name,
    source,
    url: meta.webViewLink,
  });
  registry.register(wb);
  return wb;
}

export async function runSheetTool(
  ctx: SheetToolContext,
  name: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; text: string }> {
  try {
    if (name === "sheet_inspect") {
      const source = String(args.source ?? "");
      const wb = await resolveOrLoadWorkbook(ctx, source, args.sheetName ? [String(args.sheetName)] : undefined);
      const text = inspectWorkbook(wb, {
        sheetName: args.sheetName ? String(args.sheetName) : undefined,
        sampleRows: typeof args.sampleRows === "number" ? args.sampleRows : undefined,
        startRow: typeof args.startRow === "number" ? args.startRow : undefined,
      });
      return { ok: true, text };
    }

    if (name === "sheet_query") {
      const wb = await resolveOrLoadWorkbook(ctx, String(args.source ?? ""));
      const table = resolveSheet(wb, args.sheetName ? String(args.sheetName) : undefined);
      const full = queryTable(table, {
        where: Array.isArray(args.where) ? (args.where as WhereCond[]) : undefined,
        logic: args.logic === "OR" ? "OR" : "AND",
        select: Array.isArray(args.select) ? args.select.map(String) : undefined,
        sortBy: Array.isArray(args.sortBy) ? (args.sortBy as SortSpec[]) : undefined,
        distinct: !!args.distinct,
      });
      const limit = Math.min(Math.max(1, Number(args.limit) || 50), 200);
      let savedNote = "";
      if (typeof args.saveAs === "string" && args.saveAs.trim()) {
        const saved = ctx.registry.saveWorkingTable(args.saveAs, full);
        savedNote = `\nSaved all ${full.rows.length.toLocaleString()} matched rows to "${saved.source}".`;
      }
      return {
        ok: true,
        text: `Matched ${full.rows.length.toLocaleString()} of ${table.rows.length.toLocaleString()} rows in "${table.name}".${savedNote}\n\n${toMarkdownTable(full.columns, full.rows, limit)}`,
      };
    }

    if (name === "sheet_pivot") {
      const wb = await resolveOrLoadWorkbook(ctx, String(args.source ?? ""));
      const table = resolveSheet(wb, args.sheetName ? String(args.sheetName) : undefined);
      const res = pivotTable(table, {
        where: Array.isArray(args.where) ? (args.where as WhereCond[]) : undefined,
        groupBy: Array.isArray(args.groupBy) ? args.groupBy.map(String) : undefined,
        pivotColumn: args.pivotColumn ? String(args.pivotColumn) : undefined,
        metrics: Array.isArray(args.metrics) ? (args.metrics as PivotMetric[]) : [],
        computedColumns: Array.isArray(args.computedColumns) ? (args.computedColumns as Array<{ name: string; expr: string }>) : undefined,
        sortBy: Array.isArray(args.sortBy) ? (args.sortBy as SortSpec[]) : undefined,
        includeTotals: !!args.includeTotals,
        limit: typeof args.limit === "number" ? args.limit : undefined,
      });
      let savedNote = "";
      if (typeof args.saveAs === "string" && args.saveAs.trim()) {
        const saved = ctx.registry.saveWorkingTable(args.saveAs, res);
        savedNote = `\nSaved full pivot (${res.rows.length.toLocaleString()} rows) to "${saved.source}".`;
      }
      return {
        ok: true,
        text: `Pivot computed over ${table.rows.length.toLocaleString()} source rows → ${res.rows.length.toLocaleString()} output rows.${savedNote}\n\n${toMarkdownTable(res.columns, res.rows, 60)}`,
      };
    }

    if (name === "sheet_join") {
      const leftWb = await resolveOrLoadWorkbook(ctx, String(args.leftSource ?? ""));
      const rightWb = await resolveOrLoadWorkbook(ctx, String(args.rightSource ?? ""));
      const left = resolveSheet(leftWb, args.leftSheet ? String(args.leftSheet) : undefined);
      const right = resolveSheet(rightWb, args.rightSheet ? String(args.rightSheet) : undefined);
      const { table, stats } = joinTables(left, right, {
        leftKeys: Array.isArray(args.leftKeys) ? args.leftKeys.map(String) : [],
        rightKeys: Array.isArray(args.rightKeys) ? args.rightKeys.map(String) : [],
        joinType: (args.joinType as "left" | "inner" | "full") ?? "left",
        rightColumns: Array.isArray(args.rightColumns) ? args.rightColumns.map(String) : undefined,
        caseInsensitive: args.caseInsensitive !== false,
        trimKeys: args.trimKeys !== false,
      });
      const saved = ctx.registry.saveWorkingTable(String(args.saveAs ?? "joined"), table);
      return {
        ok: true,
        text:
          `Joined "${left.name}" (${stats.leftRows.toLocaleString()} rows) with "${right.name}" (${stats.rightRows.toLocaleString()} rows).\n` +
          `Matched left rows: ${stats.matchedLeftRows.toLocaleString()} · Unmatched left rows: ${stats.unmatchedLeftRows.toLocaleString()} · Result rows: ${stats.resultRows.toLocaleString()}.\n` +
          `Saved to "${saved.source}".\n\n${toMarkdownTable(table.columns, table.rows, 25)}`,
      };
    }

    if (name === "sheet_transform") {
      const wb = await resolveOrLoadWorkbook(ctx, String(args.source ?? ""));
      const table = resolveSheet(wb, args.sheetName ? String(args.sheetName) : undefined);
      const rawOps = Array.isArray(args.operations) ? (args.operations as Array<Record<string, unknown>>) : [];
      const ops: TransformOp[] = rawOps.map((op) => {
        if ((op.type === "date_extract" || op.type === "bucket") && Array.isArray(op.into)) {
          return { ...op, into: String(op.into[0] ?? "Derived") } as TransformOp;
        }
        return op as unknown as TransformOp;
      });
      const res = transformTable(table, ops);
      const saved = ctx.registry.saveWorkingTable(String(args.saveAs ?? "transformed"), res);
      return {
        ok: true,
        text: `Applied ${ops.length} transform(s) on "${table.name}" → ${res.rows.length.toLocaleString()} rows × ${res.columns.length} columns. Saved to "${saved.source}".\n\n${toMarkdownTable(res.columns, res.rows, 25)}`,
      };
    }

    if (name === "sheet_create") {
      const rawName = String(args.saveAs ?? "workbook").replace(/^work:/i, "").trim() || "workbook";
      const source = `work:${rawName}`;
      const reqSheets = Array.isArray(args.sheets) ? (args.sheets as Array<Record<string, unknown>>) : [];
      if (!reqSheets.length) return { ok: false, text: "At least one sheet is required." };
      const built: SheetTable[] = [];
      for (const s of reqSheets.slice(0, 20)) {
        const tabName = String(s.name ?? `Sheet${built.length + 1}`).slice(0, 31);
        if (s.fromSource) {
          const srcWb = await resolveOrLoadWorkbook(ctx, String(s.fromSource));
          const t = resolveSheet(srcWb, s.sourceSheet ? String(s.sourceSheet) : undefined);
          built.push({
            name: tabName,
            columns: [...t.columns],
            rows: t.rows.map((r) => [...r]),
            ...(t.formulas ? { formulas: t.formulas.map((f) => [...f]) } : {}),
          });
        } else {
          const cols = Array.isArray(s.columns) ? s.columns.map((c) => String(c ?? "")) : [];
          const rawRows = Array.isArray(s.rows) ? (s.rows as unknown[][]) : [];
          const rows = rawRows.map((r) => (cols.length ? cols.map((_, ci) => normalizeCell(r[ci])) : r.map(normalizeCell)));
          built.push({ name: tabName, columns: cols, rows });
        }
      }
      const created = recalculateWorkbook({ id: source, title: rawName, source, sheets: built });
      ctx.registry.register(created);
      return {
        ok: true,
        text: `Created workbook "${source}" with ${created.sheets.length} sheet(s) and evaluated formulas.\n\n${inspectWorkbook(created, { sampleRows: 15 })}`,
      };
    }

    if (name === "sheet_edit") {
      const srcStr = String(args.source ?? "");
      const wb = await resolveOrLoadWorkbook(ctx, srcStr);
      const targetName =
        typeof args.saveAs === "string" && args.saveAs.trim()
          ? `work:${args.saveAs.replace(/^work:/i, "").trim()}`
          : wb.source.startsWith("work:")
            ? wb.source
            : `work:${wb.title.replace(/\.[^.]+$/, "")}_edited`;
      const edits = Array.isArray(args.edits) ? (args.edits as EditOp[]) : [];
      if (!edits.length) return { ok: false, text: "At least one edit operation is required." };
      const { workbook: edited, log } = editWorkbook(wb, edits, targetName);
      ctx.registry.register(edited);
      const first = edited.sheets[0];
      return {
        ok: true,
        text:
          `Saved edited workbook to "${edited.source}".\nChanges:\n${log.map((l) => `- ${l}`).join("\n")}\n\n` +
          (first ? `Preview of "${first.name}" (${first.rows.length.toLocaleString()} rows):\n${toMarkdownTable(first.columns, first.rows, 25)}` : ""),
      };
    }

    if (name === "sheet_analyze") {
      const mode = String(args.mode ?? "");
      if (mode === "audit") {
        const wb = await resolveOrLoadWorkbook(ctx, String(args.source ?? ""));
        const table = resolveSheet(wb, args.sheetName ? String(args.sheetName) : undefined);
        const keyCols = Array.isArray(args.keyColumns) ? args.keyColumns.map(String) : undefined;
        return { ok: true, text: auditTable(table, keyCols) };
      }
      if (mode === "append_sheets") {
        const items = Array.isArray(args.sources) ? (args.sources as Array<{ source: string; sheetName?: string; label?: string }>) : [];
        if (items.length < 2) return { ok: false, text: "append_sheets requires at least 2 sources." };
        const tables: Array<{ label: string; table: SheetTable }> = [];
        for (const it of items.slice(0, 20)) {
          const wb = await resolveOrLoadWorkbook(ctx, it.source);
          const t = resolveSheet(wb, it.sheetName);
          tables.push({ label: it.label || `${wb.title}:${t.name}`, table: t });
        }
        const combined = appendTables(tables, args.sourceColumn ? String(args.sourceColumn) : undefined);
        const saved = ctx.registry.saveWorkingTable(String(args.saveAs ?? "combined"), combined);
        return {
          ok: true,
          text: `Stacked ${tables.length} sheets into "${saved.source}" (${combined.rows.length.toLocaleString()} rows × ${combined.columns.length} columns).\n\n${toMarkdownTable(combined.columns, combined.rows, 25)}`,
        };
      }

      const wb = await resolveOrLoadWorkbook(ctx, String(args.source ?? ""));
      const table = resolveSheet(wb, args.sheetName ? String(args.sheetName) : undefined);
      let outTable: SheetTable;
      if (mode === "window") {
        outTable = windowTable(table, {
          fn: args.fn as "running_total" | "rank" | "dense_rank" | "pct_of_total" | "moving_avg" | "pct_change" | "lag" | "lead",
          column: String(args.column ?? ""),
          outputColumn: String(args.outputColumn ?? `${String(args.fn)}_${String(args.column)}`),
          partitionBy: Array.isArray(args.partitionBy) ? args.partitionBy.map(String) : undefined,
          orderBy: Array.isArray(args.orderBy) ? (args.orderBy as SortSpec[]) : undefined,
          windowSize: typeof args.windowSize === "number" ? args.windowSize : undefined,
        });
      } else if (mode === "unpivot") {
        outTable = unpivotTable(table, {
          idColumns: Array.isArray(args.idColumns) ? args.idColumns.map(String) : [],
          valueColumns: Array.isArray(args.valueColumns) ? args.valueColumns.map(String) : undefined,
          attributeColumn: args.attributeColumn ? String(args.attributeColumn) : undefined,
          valueColumn: args.valueColumn ? String(args.valueColumn) : undefined,
          skipEmpty: args.skipEmpty !== false,
        });
      } else if (mode === "transpose") {
        outTable = transposeTable(table);
      } else {
        return { ok: false, text: `Unsupported sheet_analyze mode "${mode}".` };
      }
      const saved = ctx.registry.saveWorkingTable(String(args.saveAs ?? mode), outTable);
      return {
        ok: true,
        text: `Computed ${mode} → "${saved.source}" (${outTable.rows.length.toLocaleString()} rows × ${outTable.columns.length} columns).\n\n${toMarkdownTable(outTable.columns, outTable.rows, 25)}`,
      };
    }

    if (name === "sheet_export") {
      const filename = String(args.filename ?? "Rohit AI export").trim() || "Rohit AI export";
      const sheetRequests = Array.isArray(args.sheets) ? (args.sheets as Array<{ source: string; sourceSheet?: string; tabName?: string }>) : [];
      if (!sheetRequests.length) return { ok: false, text: "At least one sheet must be specified." };

      const outSheets: Array<{ name: string; columns: string[]; rows: CellVal[][] }> = [];
      let totalRows = 0;
      for (const req of sheetRequests.slice(0, 20)) {
        const wb = await resolveOrLoadWorkbook(ctx, String(req.source ?? ""));
        const t = resolveSheet(wb, req.sourceSheet ? String(req.sourceSheet) : undefined);
        const rows = exportRowsWithFormulas(t).slice(0, 20_000);
        totalRows += rows.length;
        outSheets.push({
          name: (req.tabName || t.name || `Sheet${outSheets.length + 1}`).slice(0, 31),
          columns: t.columns,
          rows,
        });
      }
      const specJson = JSON.stringify({ filename, sheets: outSheets });
      ctx.onArtifact?.(specJson);
      return {
        ok: true,
        text: `Prepared downloadable Excel workbook "${filename}.xlsx" with ${outSheets.length} sheet(s) and ${totalRows.toLocaleString()} total rows. The interactive spreadsheet card is now displayed to the user.`,
      };
    }

    return { ok: false, text: `Unknown sheet tool: ${name}` };
  } catch (e) {
    return { ok: false, text: `Spreadsheet operation failed: ${(e as Error).message}` };
  }
}
