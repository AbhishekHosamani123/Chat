import { NextResponse } from "next/server";
import { handle } from "@/lib/server/http";
import { driveGetAbout, freshGoogleTokens, googleHasWriteScope } from "@/lib/server/google/client";
import { writeGoogleTokens } from "@/lib/server/google/token-store";
import { requireEmployee } from "@/lib/server/identity";

export const POST = handle(async () => {
  const employee = await requireEmployee();
  const start = Date.now();
  try {
    const tokens = await freshGoogleTokens(employee);
    const about = await driveGetAbout(tokens);
    const updated = {
      ...tokens,
      email: about.user?.emailAddress ?? tokens.email,
      name: about.user?.displayName ?? tokens.name,
      last_ok: Date.now(),
    };
    const res = NextResponse.json({
      ok: true,
      latencyMs: Date.now() - start,
      email: updated.email ?? null,
      name: updated.name ?? null,
      canWrite: googleHasWriteScope(updated),
    });
    await writeGoogleTokens(updated, res);
    return res;
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message });
  }
});
