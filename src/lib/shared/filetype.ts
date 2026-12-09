/**
 * File-type detection by signature ("magic bytes"), shared by browser and server.
 * The declared MIME type / extension must agree with the detected type.
 */

export type Kind = "png" | "jpeg" | "webp" | "pdf" | "docx" | "xlsx" | "csv" | "txt";

export const ACCEPT: Record<Kind, { mimes: string[]; exts: string[]; label: string; image?: boolean }> = {
  png: { mimes: ["image/png"], exts: ["png"], label: "PNG", image: true },
  jpeg: { mimes: ["image/jpeg", "image/jpg", "image/pjpeg"], exts: ["jpg", "jpeg"], label: "JPEG", image: true },
  webp: { mimes: ["image/webp"], exts: ["webp"], label: "WebP", image: true },
  pdf: { mimes: ["application/pdf"], exts: ["pdf"], label: "PDF" },
  docx: { mimes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"], exts: ["docx"], label: "Word" },
  xlsx: { mimes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], exts: ["xlsx"], label: "Excel" },
  csv: { mimes: ["text/csv", "application/csv", "application/vnd.ms-excel", "text/plain", ""], exts: ["csv"], label: "CSV" },
  txt: { mimes: ["text/plain", "text/markdown", ""], exts: ["txt", "md"], label: "Text" },
};

export const ACCEPT_ATTR = ".png,.jpg,.jpeg,.webp,.pdf,.docx,.txt,.md,.csv,.xlsx";

export function extOf(name: string) {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

function startsWith(b: Uint8Array, sig: number[], offset = 0) {
  if (b.length < offset + sig.length) return false;
  return sig.every((v, i) => b[offset + i] === v);
}

function ascii(b: Uint8Array, from: number, to: number) {
  return String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));
}

/** True if bytes look like UTF-8 text (no NULs, decodes cleanly). */
export function looksLikeText(b: Uint8Array): boolean {
  const sample = b.subarray(0, 64 * 1024);
  if (sample.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(sample.length === b.length ? sample : trimPartialUtf8(sample));
    return true;
  } catch {
    return false;
  }
}

function trimPartialUtf8(b: Uint8Array) {
  // Cut back to a char boundary so a truncated multi-byte sequence isn't flagged.
  const end = b.length;
  for (let i = 1; i <= 3 && end - i >= 0; i++) {
    const c = b[end - i];
    if ((c & 0xc0) === 0xc0) return b.subarray(0, end - i);
    if ((c & 0x80) === 0) break;
  }
  return b;
}

/** Detect the real file kind from its bytes, using the extension only to split ZIP and text formats. */
export function sniff(bytes: Uint8Array, name: string): Kind | null {
  const ext = extOf(name);
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "webp";
  if (ascii(bytes, 0, 1024).includes("%PDF-")) return "pdf";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    if (ext === "docx") return "docx";
    if (ext === "xlsx") return "xlsx";
    return null;
  }
  if (looksLikeText(bytes)) {
    if (ext === "csv") return "csv";
    if (ext === "txt" || ext === "md") return "txt";
  }
  return null;
}

/** Validates bytes + declared mime + extension agree. Returns the kind or an error message. */
export function validateFile(bytes: Uint8Array, name: string, mime: string): { kind: Kind } | { error: string } {
  const kind = sniff(bytes, name);
  if (!kind) return { error: `${name}: unsupported or unrecognised file type. Supported: PNG, JPG, WebP, PDF, DOCX, TXT, CSV, XLSX.` };
  const spec = ACCEPT[kind];
  if (!spec.exts.includes(extOf(name))) return { error: `${name}: the file extension does not match its contents.` };
  if (mime && !spec.mimes.includes(mime.toLowerCase())) return { error: `${name}: the file type (${mime}) does not match its contents.` };
  return { kind };
}

export function isImageKind(k: Kind) {
  return !!ACCEPT[k].image;
}
