import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, rateKey } from "@/lib/server/http";
import { freshGoogleTokens, googleHasWriteScope, sheetsCreateSpreadsheet } from "@/lib/server/google/client";
import { requireEmployee } from "@/lib/server/identity";
import { rateLimit } from "@/lib/server/rate-limit";

const Body = z.object({
  title: z.string().min(1).max(120),
  sheets: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        columns: z.array(z.string().max(200)).max(100),
        rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(100)).max(20_000),
      }),
    )
    .min(1)
    .max(20),
});

export const POST = handle(async (req: Request) => {
  const employee = await requireEmployee();
  if (!rateLimit(rateKey("google-export", employee, req), 20, 60_000)) {
    return NextResponse.json({ error: "Too many requests. Wait a moment." }, { status: 429 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid spreadsheet payload." }, { status: 400 });

  const tokens = await freshGoogleTokens(employee);
  if (!googleHasWriteScope(tokens)) {
    return NextResponse.json({ error: "Google Sheets write permission is not enabled. Reconnect with write access in Settings → Google Drive & Sheets." }, { status: 403 });
  }

  const created = await sheetsCreateSpreadsheet(tokens, {
    title: parsed.data.title,
    sheets: parsed.data.sheets.map((s) => ({
      name: s.name,
      rows: s.columns.length ? [s.columns, ...s.rows] : s.rows,
      freezeHeader: s.columns.length > 0,
    })),
  });
  return NextResponse.json(created);
});
