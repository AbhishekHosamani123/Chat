"use client";
import { db, uid, type Attachment } from "./db";
import { loadActiveAiKey, loadSecret } from "./vault";
import { getPrefs } from "./settings";
import { isImageKind, validateFile, ACCEPT } from "@/lib/shared/filetype";

export const MAX_FILE_MB = 15;
export const MAX_FILES = 10;

export type Pending = {
  localId: string;
  name: string;
  size: number;
  kind: "image" | "document";
  status: "processing" | "ready" | "error";
  progress?: string;
  error?: string;
  previewUrl?: string;
  attachmentId?: string;
  isDrive?: boolean;
};

/** Attaches a file selected from Google Drive (metadata only; server reads content on demand with OAuth token). */
export async function attachDriveFile(
  file: { id: string; name: string; mimeType: string; size?: string; webViewLink?: string },
  conversationId: string,
): Promise<Attachment> {
  const base: Attachment = {
    id: uid(),
    conversationId,
    name: file.name,
    mime: file.mimeType,
    kind: "document",
    size: Number(file.size ?? 0) || 0,
    createdAt: Date.now(),
    driveFile: { id: file.id, mime: file.mimeType, name: file.name, webViewLink: file.webViewLink },
  };
  await db().attachments.add(base);
  return base;
}

/** Reads a File, validates its signature locally, and processes it (server for documents). */
export async function processFile(file: File, conversationId: string, onStatus: (s: string) => void): Promise<Attachment> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`${file.name} is larger than ${MAX_FILE_MB} MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const v = validateFile(bytes, file.name, file.type);
  if ("error" in v) throw new Error(v.error);
  const base: Attachment = {
    id: uid(),
    conversationId,
    name: file.name,
    mime: ACCEPT[v.kind].mimes[0],
    kind: isImageKind(v.kind) ? "image" : "document",
    size: file.size,
    createdAt: Date.now(),
  };
  if (base.kind === "image") {
    if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name}: images must be under 10 MB.`);
    base.blob = new Blob([bytes], { type: base.mime });
    await db().attachments.add(base);
    return base;
  }
  onStatus("Uploading…");
  const fd = new FormData();
  fd.append("file", new File([bytes], file.name, { type: base.mime }));
  const res = await fetch("/api/files/process", { method: "POST", body: fd });
  const j = await res.json().catch(() => ({ error: "Processing failed." }));
  if (!res.ok) throw new Error(j.error ?? "Processing failed.");
  base.meta = { pages: j.pages, sheets: j.sheets, warnings: j.warnings, truncated: j.truncated };
  if (v.kind === "xlsx" || v.kind === "csv") {
    base.blob = new Blob([bytes], { type: base.mime });
  }
  if (j.needsOcr) {
    onStatus("Scanned PDF — running OCR…");
    base.text = await ocrPdf(bytes, file.name, onStatus);
    base.meta.ocr = true;
  } else {
    base.text = j.text as string;
  }
  await db().attachments.add(base);
  return base;
}

/** Renders up to 10 pages of a scanned PDF in the browser and sends them to the vision model. */
async function ocrPdf(bytes: Uint8Array, name: string, onStatus: (s: string) => void): Promise<string> {
  const prefs = await getPrefs();
  const own = await loadSecret("vision");
  const main = await loadActiveAiKey();
  if ((!own && !main) || !prefs.vision.model) throw new Error(`${name} is a scanned PDF. Add a vision model in Settings → AI Provider to read it with OCR.`);
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const n = Math.min(doc.numPages, 10);
  const pages: string[] = [];
  for (let i = 1; i <= n; i++) {
    onStatus(`Rendering page ${i}/${n}…`);
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1.6 });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvas, viewport }).promise;
    pages.push(canvas.toDataURL("image/jpeg", 0.82));
  }
  onStatus("Reading text with the vision model…");
  const res = await fetch("/api/files/ocr", {
    method: "POST",
    // The server uses the vision key, or the AI key only if the vision model is on the same provider.
    headers: { "content-type": "application/json", ...(own ? { "x-vision-key": own } : {}), ...(main ? { "x-ai-key": main } : {}) },
    body: JSON.stringify({ name, baseUrl: prefs.vision.baseUrl, model: prefs.vision.model, pages }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "OCR failed.");
  const note = doc.numPages > 10 ? `\n\n[OCR covered the first 10 of ${doc.numPages} pages.]` : "";
  return (j.text as string) + note;
}

export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
