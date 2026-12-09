import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { buildWorkbook, fileName, parseSpreadsheet, repairJson, splitArtifacts } from "@/lib/client/spreadsheet";

const SPEC = JSON.stringify({
  filename: "Client report: Nov/2026",
  sheets: [
    { name: "Campaigns", columns: ["Campaign", "Spend", "Sales", "ACoS"], rows: [["Brand SP", 1200.5, 5400, "=B2/C2"], ["Auto", 300, 900, "=B3/C3"]] },
    { name: "Campaigns", columns: ["Note"], rows: [["dup name"]] },
  ],
});

describe("Excel files from answers", () => {
  it("splits answer text into markdown and spreadsheet blocks, including one still streaming", () => {
    const done = splitArtifacts(`Here you go:\n\n\`\`\`spreadsheet\n${SPEC}\n\`\`\`\n\nAnything else?`);
    expect(done.map((s) => s.kind)).toEqual(["md", "sheet", "md"]);
    expect(done[1]).toMatchObject({ kind: "sheet", complete: true });
    const streaming = splitArtifacts('Here:\n```spreadsheet\n{"sheets": [');
    expect(streaming.at(-1)).toMatchObject({ kind: "sheet", complete: false });
    expect(splitArtifacts("plain **text**")).toEqual([{ kind: "md", text: "plain **text**" }]);
  });

  it("validates the JSON and fixes sheet names Excel would reject", () => {
    const spec = parseSpreadsheet(SPEC);
    expect(spec.sheets.map((s) => s.name)).toEqual(["Campaigns", "Campaigns 2"]);
    expect(fileName(spec.filename)).toBe("Client report Nov 2026.xlsx");
    expect(() => parseSpreadsheet("{not json")).toThrow(/not valid JSON/);
    expect(() => parseSpreadsheet('{"sheets": []}')).toThrow(/no sheets/);
    // rows given as objects keyed by column
    const obj = parseSpreadsheet('{"columns": ["A", "B"], "rows": [{"A": 1, "B": "x"}]}');
    expect(obj.sheets[0].rows).toEqual([[1, "x"]]);
  });

  it("repairs the JSON slips models make (missing ], trailing commas, cut-off block)", () => {
    // Real DeepSeek output: the rows array of the first sheet is never closed.
    const broken = '{"filename": "X", "sheets": [{"name": "Campaigns", "columns": ["Campaign", "Spend"], "rows": [["A", 1], ["Total", "=SUM(B2:B2)"]}, {"name": "Summary", "columns": ["Metric"], "rows": [["ok"]]}]}';
    const spec = parseSpreadsheet(broken);
    expect(spec.sheets.map((s) => s.name)).toEqual(["Campaigns", "Summary"]);
    expect(spec.sheets[0].rows).toEqual([["A", 1], ["Total", "=SUM(B2:B2)"]]);
    expect(JSON.parse(repairJson('{"a": [1, 2,], "b": "x],}",}'))).toEqual({ a: [1, 2], b: "x],}" });
    expect(JSON.parse(repairJson('{"sheets": [{"rows": [[1, 2]'))).toEqual({ sheets: [{ rows: [[1, 2]] }] });
  });

  it("formats ratio columns as percentages and money columns with separators", async () => {
    const { wb } = await buildWorkbook(parseSpreadsheet('{"columns": ["Campaign", "Spend (INR)", "Sales (INR)", "ACoS", "ROAS"], "rows": [["A", 1000, 4000, "=B2/C2", "=C2/B2"]]}'));
    const ws = wb.Sheets[wb.SheetNames[0]];
    expect(ws["B2"].z).toBe("#,##0.00");
    expect(ws["D2"].z).toBe("0.00%");
    expect(ws["E2"].z).toBe("0.00");
  });

  it("builds a real .xlsx with numbers, formulas, widths and a filter", async () => {
    const { wb } = await buildWorkbook(parseSpreadsheet(SPEC));
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    const back = XLSX.read(buf, { cellFormula: true });
    const ws = back.Sheets["Campaigns"];
    expect(back.SheetNames).toEqual(["Campaigns", "Campaigns 2"]);
    expect(ws["A1"].v).toBe("Campaign");
    expect(ws["B2"].v).toBe(1200.5);
    expect(ws["D2"].f).toBe("B2/C2");
    expect(ws["!autofilter"]?.ref).toBe("A1:D3");
  });
});
