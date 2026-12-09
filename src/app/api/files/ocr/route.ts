import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, rateKey, requireHttps } from "@/lib/server/http";
import { analyzeImages, resolveVisionKey } from "@/lib/server/ai/vision";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireEmployee } from "@/lib/server/identity";

export const maxDuration = 180;

const Body = z.object({
  name: z.string().max(260),
  baseUrl: z.string().url().max(300),
  model: z.string().min(1).max(120),
  pages: z.array(z.string().regex(/^data:image\/(png|jpeg);base64,/).max(4_000_000)).min(1).max(10),
});

/** OCR for scanned PDFs: page images rendered in the browser are transcribed by the employee's vision model. */
export const POST = handle(async (req: Request) => {
  const employee = await requireEmployee();
  requireHttps(req);
  if (!rateLimit(rateKey("ocr", employee, req), 6, 60_000)) return NextResponse.json({ error: "Too many OCR requests. Wait a minute." }, { status: 429 });
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "Invalid OCR request." }, { status: 400 });
  const key = resolveVisionKey(req, b.data.baseUrl);
  if (!key) return NextResponse.json({ error: "Scanned PDFs need a vision model. Add one in Settings → AI Provider." }, { status: 400 });
  try {
    const text = await analyzeImages({
      apiKey: key,
      baseUrl: b.data.baseUrl,
      model: b.data.model,
      question: "",
      mode: "ocr",
      images: b.data.pages.map((dataUrl, i) => ({ name: `${b.data.name} p${i + 1}`, dataUrl })),
    });
    return NextResponse.json({ text });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
});
