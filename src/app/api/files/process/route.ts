import { NextResponse } from "next/server";
import { LIMITS } from "@/lib/server/config";
import { handle, rateKey } from "@/lib/server/http";
import { clamScan, scanPdf, scanZip } from "@/lib/server/files/scan";
import { extractDocx, extractPdf, extractSheet, extractText, type Extracted } from "@/lib/server/files/extract";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireEmployee } from "@/lib/server/identity";
import { isImageKind, validateFile } from "@/lib/shared/filetype";

export const maxDuration = 120;

/**
 * Temporary document processing. The upload is held in memory for the duration of
 * this request only — never written to disk, never stored. The extracted text is
 * returned to the browser, which keeps it in the employee's local IndexedDB.
 */
export const POST = handle(async (req: Request) => {
  const employee = await requireEmployee();
  if (!rateLimit(rateKey("files", employee, req), 30, 60_000)) return NextResponse.json({ error: "Too many uploads. Wait a minute." }, { status: 429 });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > LIMITS.maxFileBytes + 64 * 1024) return NextResponse.json({ error: `Files must be under ${Math.round(LIMITS.maxFileBytes / 1048576)} MB.` }, { status: 413 });

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "No file received." }, { status: 400 });
  if (file.size === 0) return NextResponse.json({ error: `${file.name} is empty.` }, { status: 400 });
  if (file.size > LIMITS.maxFileBytes) return NextResponse.json({ error: `${file.name} is larger than ${Math.round(LIMITS.maxFileBytes / 1048576)} MB.` }, { status: 413 });

  const buf = Buffer.from(await file.arrayBuffer());
  const v = validateFile(new Uint8Array(buf), file.name, file.type);
  if ("error" in v) return NextResponse.json({ error: v.error }, { status: 415 });
  if (isImageKind(v.kind)) return NextResponse.json({ error: "Images are handled by the vision model, not this endpoint." }, { status: 400 });

  const av = await clamScan(buf);
  if (!av.ok) return NextResponse.json({ error: av.reason }, { status: 422 });
  if (v.kind === "pdf") {
    const s = scanPdf(buf);
    if (!s.ok) return NextResponse.json({ error: s.reason }, { status: 422 });
  }
  if (v.kind === "docx" || v.kind === "xlsx") {
    const s = scanZip(buf, v.kind);
    if (!s.ok) return NextResponse.json({ error: s.reason }, { status: 422 });
  }

  let out: Extracted;
  try {
    switch (v.kind) {
      case "pdf":
        out = await extractPdf(buf);
        out.warnings.unshift(...(scanPdf(buf) as { warnings: string[] }).warnings);
        break;
      case "docx":
        out = await extractDocx(buf);
        break;
      case "xlsx":
      case "csv":
        out = await extractSheet(buf, v.kind);
        break;
      default:
        out = extractText(buf);
    }
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "Could not read this file." }, { status: 422 });
  } finally {
    buf.fill(0); // drop file contents from memory as soon as we're done
  }
  return NextResponse.json({ kind: v.kind, ...out, chars: out.text.length });
});
