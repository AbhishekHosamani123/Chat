import "server-only";

/**
 * Upload safety checks. Files are processed in memory only — nothing is written to disk.
 *  - PDF: refuse launch actions / embedded files; note active content (JavaScript is never executed).
 *  - DOCX/XLSX (ZIP): refuse macro projects, zip bombs (size/ratio), path tricks, too many entries.
 *  - Optional ClamAV scan (CLAMAV_HOST / CLAMAV_PORT) via the INSTREAM protocol.
 */

export type ScanResult = { ok: true; warnings: string[] } | { ok: false; reason: string };

export function scanPdf(buf: Buffer): ScanResult {
  const s = buf.toString("latin1");
  if (/\/Launch\b/.test(s)) return { ok: false, reason: "The PDF contains a launch action and was rejected." };
  if (/\/EmbeddedFiles?\b/.test(s)) return { ok: false, reason: "The PDF contains embedded files and was rejected." };
  const warnings: string[] = [];
  if (/\/(JavaScript|JS)\b/.test(s)) warnings.push("The PDF contains scripts; they were ignored and only text was extracted.");
  return { ok: true, warnings };
}

/** Reads the ZIP central directory (no decompression) to check entries before parsing. */
export function scanZip(buf: Buffer, kind: "docx" | "xlsx"): ScanResult {
  // Find End Of Central Directory record.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { ok: false, reason: "The file is not a valid Office document." };
  const entries = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (entries > 5000) return { ok: false, reason: "The document has too many internal parts." };
  let total = 0;
  let p = cdOffset;
  let hasContentTypes = false;
  let hasMain = false;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return { ok: false, reason: "The document structure is corrupt." };
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    if (name.includes("..") || name.startsWith("/")) return { ok: false, reason: "The document contains unsafe paths." };
    if (/vbaProject\.bin$/i.test(name)) return { ok: false, reason: "Macro-enabled documents are not accepted." };
    if (/\.(exe|dll|bat|cmd|ps1|js|vbs|scr)$/i.test(name)) return { ok: false, reason: "The document contains embedded executable content." };
    if (name === "[Content_Types].xml") hasContentTypes = true;
    if (kind === "docx" && name === "word/document.xml") hasMain = true;
    if (kind === "xlsx" && name === "xl/workbook.xml") hasMain = true;
    total += size;
    if (compSize > 0 && size / compSize > 200 && size > 5_000_000) return { ok: false, reason: "The document looks like a compression bomb." };
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (total > 150 * 1024 * 1024) return { ok: false, reason: "The document expands to more than 150 MB." };
  if (!hasContentTypes || !hasMain) return { ok: false, reason: `The file is not a valid ${kind.toUpperCase()} document.` };
  return { ok: true, warnings: [] };
}

/** Optional antivirus scan with clamd. Skipped (not failed) when CLAMAV_HOST is unset. */
export async function clamScan(buf: Buffer): Promise<ScanResult> {
  const host = process.env.CLAMAV_HOST;
  if (!host) return { ok: true, warnings: [] };
  const port = Number(process.env.CLAMAV_PORT ?? 3310);
  // Loaded only when ClamAV is configured, so hosts without TCP sockets never touch node:net.
  const net = await import("node:net");
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    let out = "";
    const done = (r: ScanResult) => {
      sock.destroy();
      resolve(r);
    };
    sock.setTimeout(20_000, () => done({ ok: false, reason: "Virus scan timed out; the file was not processed." }));
    sock.on("error", () => done({ ok: false, reason: "Virus scanner unavailable; the file was not processed." }));
    sock.on("data", (d) => (out += d.toString()));
    sock.on("end", () => {
      if (/OK\s*\0?$/.test(out.trim())) done({ ok: true, warnings: [] });
      else if (/FOUND/.test(out)) done({ ok: false, reason: "The file was flagged by the virus scanner." });
      else done({ ok: false, reason: "Virus scan failed; the file was not processed." });
    });
    sock.on("connect", () => {
      sock.write("zINSTREAM\0");
      for (let i = 0; i < buf.length; i += 64 * 1024) {
        const chunk = buf.subarray(i, i + 64 * 1024);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(chunk.length);
        sock.write(len);
        sock.write(chunk);
      }
      sock.write(Buffer.alloc(4));
    });
  });
}
