import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/google/token-store", () => ({
  readGoogleTokens: vi.fn(async () => ({
    owner: "u1",
    access_token: "test-access-token",
    scope: "openid email https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets",
    connected_at: 1000,
  })),
  writeGoogleTokens: vi.fn(async () => {}),
}));

import { googleHasWriteScope, validateGoogleId } from "@/lib/server/google/client";
import { googleTools, runGoogleTool } from "@/lib/server/google/tools";
import { WorkbookRegistry } from "@/lib/server/sheets/engine";
import { runSheetTool } from "@/lib/server/sheets/tools";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_READ_ONLY;
});

describe("Google Drive & Sheets integration", () => {
  it("extracts and validates IDs from raw strings and Google URLs", () => {
    expect(validateGoogleId("1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms")).toBe("1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms");
    expect(validateGoogleId("https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0")).toBe(
      "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
    );
    expect(validateGoogleId("https://drive.google.com/file/d/abcDEF1234567890/view")).toBe("abcDEF1234567890");
    expect(() => validateGoogleId("bad/id")).toThrow(/Invalid Google/);
  });

  it("enforces read-only mode on tool exposure and execution", async () => {
    expect(googleTools(false).map((t) => t.function.name)).toEqual(["gdrive_search", "gdrive_read_file", "gsheets_get_info", "gsheets_read"]);
    expect(googleTools(true).map((t) => t.function.name)).toContain("gsheets_create");

    process.env.GOOGLE_READ_ONLY = "true";
    expect(
      googleHasWriteScope({
        owner: "u1",
        access_token: "x",
        scope: "https://www.googleapis.com/auth/spreadsheets",
        connected_at: 1,
      }),
    ).toBe(false);

    const res = await runGoogleTool(
      { employee: { sub: "u1", email: "", name: "Test" }, registry: new WorkbookRegistry(), allowWrite: false },
      "gsheets_create",
      { title: "Test", sheets: [{ name: "S1" }] },
    );
    expect(res.ok).toBe(false);
    expect(res.text).toMatch(/read-only/i);
  });

  it("reads a Google Sheet into WorkbookRegistry and computes pivots over it", async () => {
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "csec";

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/values:batchGet")) {
        return new Response(
          JSON.stringify({
            valueRanges: [
              {
                range: "Campaigns!A1:C4",
                values: [
                  ["Campaign", "Spend", "Sales"],
                  ["Brand", 100, 500],
                  ["Brand", 150, 750],
                  ["Generic", 200, 400],
                ],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/spreadsheets/sheet123456")) {
        return new Response(
          JSON.stringify({
            spreadsheetId: "sheet123456",
            spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sheet123456",
            properties: { title: "Q4 Ads" },
            sheets: [{ properties: { sheetId: 0, title: "Campaigns", index: 0, gridProperties: { rowCount: 100, columnCount: 10 } } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const registry = new WorkbookRegistry();
    const emp = { sub: "u1", email: "", name: "Test" };
    const rRead = await runGoogleTool({ employee: emp, registry, allowWrite: true }, "gsheets_read", {
      spreadsheetId: "https://docs.google.com/spreadsheets/d/sheet123456/edit",
    });
    expect(rRead.ok).toBe(true);
    expect(rRead.text).toContain('Workbook: "Q4 Ads"');
    expect(rRead.text).toContain("google_sheet:sheet123456");

    const rPivot = await runSheetTool({ registry, employee: emp, googleEnabled: true }, "sheet_pivot", {
      source: "google_sheet:sheet123456",
      groupBy: ["Campaign"],
      metrics: [
        { column: "Spend", agg: "sum", as: "Spend" },
        { column: "Sales", agg: "sum", as: "Sales" },
      ],
      computedColumns: [{ name: "ROAS", expr: "[Sales] / [Spend]" }],
      sortBy: [{ column: "ROAS", dir: "desc" }],
    });
    expect(rPivot.ok).toBe(true);
    expect(rPivot.text).toContain("| Brand | 250 | 1250 | 5 |");
    expect(rPivot.text).toContain("| Generic | 200 | 400 | 2 |");
  });
});
