import { NextResponse, type NextRequest } from "next/server";
import { handle } from "@/lib/server/http";
import { driveListFiles, freshGoogleTokens } from "@/lib/server/google/client";
import { requireEmployee } from "@/lib/server/identity";

export const GET = handle(async (req: NextRequest) => {
  const employee = await requireEmployee();
  const tokens = await freshGoogleTokens(employee);
  const q = req.nextUrl.searchParams.get("q") ?? undefined;
  const kind = (req.nextUrl.searchParams.get("kind") as "all" | "spreadsheets" | "documents" | "folders" | null) ?? "all";
  const pageToken = req.nextUrl.searchParams.get("pageToken") ?? undefined;
  const res = await driveListFiles(tokens, { query: q, kind, pageToken, pageSize: 30 });
  return NextResponse.json(res);
});
