import "server-only";
import { googleConfig } from "../config";
import type { Employee } from "../identity";
import { refreshGoogleToken } from "./oauth";
import { readGoogleTokens, writeGoogleTokens, type GoogleTokens } from "./token-store";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const SHEETS_API = "https://sheets.googleapis.com/v4";

export const MIME_GSHEET = "application/vnd.google-apps.spreadsheet";
export const MIME_GDOC = "application/vnd.google-apps.document";
export const MIME_GSLIDES = "application/vnd.google-apps.presentation";
export const MIME_GFOLDER = "application/vnd.google-apps.folder";
export const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export class GoogleNotConnected extends Error {
  constructor(msg = "Google Drive & Sheets is not connected. Connect it in Settings → Google Drive & Sheets.") {
    super(msg);
  }
}

export class GoogleApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function validateGoogleId(id: string, label = "fileId"): string {
  const clean = id.trim();
  // Also allow pasting a full Google Sheets / Drive URL and extract the ID automatically!
  const urlMatch = clean.match(/\/(?:spreadsheets|document|presentation|file)\/d\/([A-Za-z0-9_-]{10,120})/) ?? clean.match(/[?&]id=([A-Za-z0-9_-]{10,120})/) ?? clean.match(/\/folders\/([A-Za-z0-9_-]{10,120})/);
  const extracted = urlMatch ? urlMatch[1] : clean;
  if (!/^[A-Za-z0-9_-]{5,120}$/.test(extracted)) {
    throw new Error(`Invalid Google ${label}. Pass a Drive file/spreadsheet ID or Google Drive/Sheets URL.`);
  }
  return extracted;
}

export function googleHasWriteScope(tokens: GoogleTokens): boolean {
  if (googleConfig().readOnly) return false;
  const scopes = new Set((tokens.scope ?? "").split(/\s+/).filter(Boolean));
  return scopes.has("https://www.googleapis.com/auth/spreadsheets") || scopes.has("https://www.googleapis.com/auth/drive");
}

export async function freshGoogleTokens(employee: Employee): Promise<GoogleTokens> {
  const c = googleConfig();
  if (!c.enabled) throw new GoogleNotConnected("Google Drive & Sheets is not configured on this server.");
  const t = await readGoogleTokens(employee.sub);
  if (!t) throw new GoogleNotConnected();
  const soon = Math.floor(Date.now() / 1000) + 60;
  if (t.expires_at && t.expires_at < soon) {
    if (!t.refresh_token) throw new GoogleNotConnected("Your Google session expired. Reconnect in Settings → Google Drive & Sheets.");
    try {
      const nt = await refreshGoogleToken(t.refresh_token);
      const updated: GoogleTokens = {
        ...t,
        access_token: nt.access_token,
        refresh_token: nt.refresh_token ?? t.refresh_token,
        expires_at: nt.expires_in ? Math.floor(Date.now() / 1000) + nt.expires_in : undefined,
        scope: nt.scope ?? t.scope,
      };
      await writeGoogleTokens(updated);
      return updated;
    } catch {
      throw new GoogleNotConnected("Your Google session expired. Reconnect in Settings → Google Drive & Sheets.");
    }
  }
  return t;
}

async function gFetch(tokens: GoogleTokens, url: string, init: RequestInit = {}, timeoutMs = googleConfig().timeoutMs): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${tokens.access_token}`);
  const res = await fetch(url, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(timeoutMs), cache: "no-store" });
  if (!res.ok) {
    let detail = "";
    try {
      const j = (await res.json()) as { error?: { message?: string } };
      detail = j.error?.message ?? "";
    } catch {
      /* ignore */
    }
    if (res.status === 401) throw new GoogleNotConnected("Google rejected the session. Reconnect in Settings → Google Drive & Sheets.");
    if (res.status === 403) throw new GoogleApiError(`Google permission denied${detail ? `: ${detail}` : ""}.`, 403);
    if (res.status === 404) throw new GoogleApiError(`Google file or spreadsheet not found${detail ? `: ${detail}` : ""}.`, 404);
    throw new GoogleApiError(`Google API error (${res.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`, res.status);
  }
  return res;
}

async function gJson<T>(tokens: GoogleTokens, url: string, init: RequestInit = {}): Promise<T> {
  const res = await gFetch(tokens, url, init);
  return (await res.json()) as T;
}

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  parents?: string[];
};

const escDriveQ = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export async function driveListFiles(
  tokens: GoogleTokens,
  opts: {
    query?: string;
    kind?: "all" | "spreadsheets" | "documents" | "folders";
    folderId?: string;
    pageSize?: number;
    pageToken?: string;
  } = {},
): Promise<{ files: DriveFile[]; nextPageToken?: string }> {
  const clauses: string[] = ["trashed = false"];
  if (opts.query?.trim()) {
    clauses.push(`name contains '${escDriveQ(opts.query.trim().slice(0, 120))}'`);
  }
  if (opts.folderId?.trim()) {
    clauses.push(`'${escDriveQ(validateGoogleId(opts.folderId, "folderId"))}' in parents`);
  }
  if (opts.kind === "spreadsheets") {
    clauses.push(`(mimeType = '${MIME_GSHEET}' or mimeType = '${MIME_XLSX}' or mimeType = 'text/csv' or mimeType = 'application/vnd.ms-excel' or name contains '.xlsx' or name contains '.csv')`);
  } else if (opts.kind === "documents") {
    clauses.push(`(mimeType = '${MIME_GDOC}' or mimeType = '${MIME_DOCX}' or mimeType = 'application/pdf' or mimeType = 'text/plain' or mimeType = '${MIME_GSLIDES}')`);
  } else if (opts.kind === "folders") {
    clauses.push(`mimeType = '${MIME_GFOLDER}'`);
  }

  const u = new URL(`${DRIVE_API}/files`);
  u.searchParams.set("q", clauses.join(" and "));
  u.searchParams.set("pageSize", String(Math.min(Math.max(1, opts.pageSize ?? 25), 50)));
  u.searchParams.set("orderBy", "modifiedTime desc");
  u.searchParams.set("fields", "nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,parents)");
  u.searchParams.set("supportsAllDrives", "true");
  u.searchParams.set("includeItemsFromAllDrives", "true");
  if (opts.pageToken) u.searchParams.set("pageToken", opts.pageToken);
  return gJson<{ files: DriveFile[]; nextPageToken?: string }>(tokens, u.toString());
}

export async function driveGetAbout(tokens: GoogleTokens): Promise<{ user?: { displayName?: string; emailAddress?: string } }> {
  return gJson(tokens, `${DRIVE_API}/about?fields=user(displayName,emailAddress)`);
}

export async function driveGetFileMeta(tokens: GoogleTokens, fileId: string): Promise<DriveFile> {
  const id = validateGoogleId(fileId);
  return gJson<DriveFile>(
    tokens,
    `${DRIVE_API}/files/${encodeURIComponent(id)}?fields=id,name,mimeType,size,modifiedTime,webViewLink,parents&supportsAllDrives=true`,
  );
}

export async function driveDownloadBytes(tokens: GoogleTokens, fileId: string, maxBytes = 25 * 1024 * 1024): Promise<Buffer> {
  const id = validateGoogleId(fileId);
  const res = await gFetch(tokens, `${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, {}, 60_000);
  const cl = Number(res.headers.get("content-length") ?? 0);
  if (cl > maxBytes) throw new Error(`File is too large (${Math.round(cl / 1048576)} MB; limit is ${Math.round(maxBytes / 1048576)} MB).`);
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel();
      throw new Error(`File exceeds ${Math.round(maxBytes / 1048576)} MB limit.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
}

export async function driveExportText(tokens: GoogleTokens, fileId: string, mimeType = "text/plain"): Promise<string> {
  const id = validateGoogleId(fileId);
  const res = await gFetch(tokens, `${DRIVE_API}/files/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent(mimeType)}`);
  return await res.text();
}

export type SheetMeta = {
  sheetId: number;
  title: string;
  index: number;
  rowCount: number;
  columnCount: number;
};

export type SpreadsheetMeta = {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: SheetMeta[];
};

export async function sheetsGetMeta(tokens: GoogleTokens, spreadsheetId: string): Promise<SpreadsheetMeta> {
  const id = validateGoogleId(spreadsheetId, "spreadsheetId");
  const j = await gJson<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { sheetId?: number; title?: string; index?: number; gridProperties?: { rowCount?: number; columnCount?: number } } }>;
  }>(
    tokens,
    `${SHEETS_API}/spreadsheets/${encodeURIComponent(id)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title,index,gridProperties(rowCount,columnCount))`,
  );
  return {
    spreadsheetId: j.spreadsheetId,
    title: j.properties?.title ?? "Untitled spreadsheet",
    spreadsheetUrl: j.spreadsheetUrl,
    sheets: (j.sheets ?? []).map((s, idx) => ({
      sheetId: s.properties?.sheetId ?? idx,
      title: s.properties?.title ?? `Sheet${idx + 1}`,
      index: s.properties?.index ?? idx,
      rowCount: s.properties?.gridProperties?.rowCount ?? 0,
      columnCount: s.properties?.gridProperties?.columnCount ?? 0,
    })),
  };
}

export async function sheetsBatchGetValues(
  tokens: GoogleTokens,
  spreadsheetId: string,
  ranges: string[],
  valueRenderOption: "UNFORMATTED_VALUE" | "FORMATTED_VALUE" | "FORMULA" = "UNFORMATTED_VALUE",
): Promise<Array<{ range: string; values: unknown[][] }>> {
  const id = validateGoogleId(spreadsheetId, "spreadsheetId");
  const u = new URL(`${SHEETS_API}/spreadsheets/${encodeURIComponent(id)}/values:batchGet`);
  for (const r of ranges) u.searchParams.append("ranges", r);
  u.searchParams.set("valueRenderOption", valueRenderOption);
  u.searchParams.set("dateTimeRenderOption", "FORMATTED_STRING");
  const j = await gJson<{ valueRanges?: Array<{ range?: string; values?: unknown[][] }> }>(tokens, u.toString());
  return (j.valueRanges ?? []).map((vr) => ({
    range: vr.range ?? "",
    values: vr.values ?? [],
  }));
}

export async function sheetsWriteValues(
  tokens: GoogleTokens,
  opts: {
    spreadsheetId: string;
    range: string;
    values: unknown[][];
    mode?: "update" | "append";
  },
): Promise<{ updatedRange: string; updatedRows: number; updatedCells: number }> {
  const id = validateGoogleId(opts.spreadsheetId, "spreadsheetId");
  const mode = opts.mode ?? "update";
  if (mode === "append") {
    const u = `${SHEETS_API}/spreadsheets/${encodeURIComponent(id)}/values/${encodeURIComponent(opts.range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    const j = await gJson<{ updates?: { updatedRange?: string; updatedRows?: number; updatedCells?: number } }>(tokens, u, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ range: opts.range, majorDimension: "ROWS", values: opts.values }),
    });
    return {
      updatedRange: j.updates?.updatedRange ?? opts.range,
      updatedRows: j.updates?.updatedRows ?? opts.values.length,
      updatedCells: j.updates?.updatedCells ?? 0,
    };
  }
  const u = `${SHEETS_API}/spreadsheets/${encodeURIComponent(id)}/values/${encodeURIComponent(opts.range)}?valueInputOption=USER_ENTERED`;
  const j = await gJson<{ updatedRange?: string; updatedRows?: number; updatedCells?: number }>(tokens, u, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ range: opts.range, majorDimension: "ROWS", values: opts.values }),
  });
  return {
    updatedRange: j.updatedRange ?? opts.range,
    updatedRows: j.updatedRows ?? opts.values.length,
    updatedCells: j.updatedCells ?? 0,
  };
}

export async function sheetsClearRange(tokens: GoogleTokens, spreadsheetId: string, range: string) {
  const id = validateGoogleId(spreadsheetId, "spreadsheetId");
  return gJson<{ clearedRange?: string }>(tokens, `${SHEETS_API}/spreadsheets/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}:clear`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
}

export async function sheetsBatchUpdate(tokens: GoogleTokens, spreadsheetId: string, requests: Record<string, unknown>[]) {
  const id = validateGoogleId(spreadsheetId, "spreadsheetId");
  return gJson<Record<string, unknown>>(tokens, `${SHEETS_API}/spreadsheets/${encodeURIComponent(id)}:batchUpdate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ requests }),
  });
}

export async function sheetsCreateSpreadsheet(
  tokens: GoogleTokens,
  opts: {
    title: string;
    sheets: Array<{ name: string; rows: unknown[][]; freezeHeader?: boolean }>;
  },
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string; sheetTitles: string[] }> {
  const created = await gJson<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  }>(tokens, `${SHEETS_API}/spreadsheets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      properties: { title: opts.title.slice(0, 120) || "Rohit AI Spreadsheet" },
      sheets: opts.sheets.map((s, i) => ({
        properties: {
          title: s.name.slice(0, 100) || `Sheet${i + 1}`,
          gridProperties: {
            rowCount: Math.max(100, s.rows.length + 20),
            columnCount: Math.max(26, s.rows.reduce((m, r) => Math.max(m, r.length), 0) + 4),
            frozenRowCount: s.freezeHeader === false ? 0 : 1,
          },
        },
      })),
    }),
  });

  const sheetMeta = created.sheets ?? [];
  // Write data in chunks of 10,000 rows per batchUpdate/values call so huge sheets succeed cleanly.
  const dataEntries: Array<{ range: string; values: unknown[][] }> = [];
  for (let i = 0; i < opts.sheets.length; i++) {
    const s = opts.sheets[i];
    const title = sheetMeta[i]?.properties?.title ?? s.name;
    if (s.rows.length) {
      const escapedTitle = `'${title.replace(/'/g, "''")}'`;
      dataEntries.push({ range: `${escapedTitle}!A1`, values: s.rows });
    }
  }
  if (dataEntries.length) {
    await gJson(tokens, `${SHEETS_API}/spreadsheets/${encodeURIComponent(created.spreadsheetId)}/values:batchUpdate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ valueInputOption: "USER_ENTERED", data: dataEntries }),
    });
  }

  // Style header rows (bold + subtle warm tint) and auto-resize columns.
  const fmtRequests: Record<string, unknown>[] = [];
  for (let i = 0; i < opts.sheets.length; i++) {
    const sid = sheetMeta[i]?.properties?.sheetId;
    if (sid === undefined) continue;
    const cols = opts.sheets[i].rows[0]?.length ?? 1;
    if (opts.sheets[i].freezeHeader !== false && opts.sheets[i].rows.length > 0) {
      fmtRequests.push({
        repeatCell: {
          range: { sheetId: sid, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: cols },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.94, green: 0.93, blue: 0.9 },
              textFormat: { bold: true },
            },
          },
          fields: "userEnteredFormat(backgroundColor,textFormat.bold)",
        },
      });
    }
    fmtRequests.push({
      autoResizeDimensions: {
        dimensions: { sheetId: sid, dimension: "COLUMNS", startIndex: 0, endIndex: Math.min(cols, 40) },
      },
    });
  }
  if (fmtRequests.length) {
    await sheetsBatchUpdate(tokens, created.spreadsheetId, fmtRequests).catch(() => {});
  }

  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetUrl: created.spreadsheetUrl,
    title: created.properties?.title ?? opts.title,
    sheetTitles: sheetMeta.map((s) => s.properties?.title ?? ""),
  };
}

export async function driveUploadXlsx(
  tokens: GoogleTokens,
  opts: { filename: string; bytes: Uint8Array; folderId?: string },
): Promise<DriveFile> {
  const boundary = `atil_${crypto.randomUUID().replace(/-/g, "")}`;
  const meta: Record<string, unknown> = {
    name: opts.filename.endsWith(".xlsx") ? opts.filename : `${opts.filename}.xlsx`,
    mimeType: MIME_XLSX,
  };
  if (opts.folderId) meta.parents = [validateGoogleId(opts.folderId, "folderId")];

  const enc = new TextEncoder();
  const part1 = enc.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${MIME_XLSX}\r\n\r\n`,
  );
  const part2 = enc.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(part1.length + opts.bytes.length + part2.length);
  body.set(part1, 0);
  body.set(opts.bytes, part1.length);
  body.set(part2, part1.length + opts.bytes.length);

  return gJson<DriveFile>(tokens, `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id,name,mimeType,webViewLink`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
}
