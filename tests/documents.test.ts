import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildDocx, buildPdfDefinition, docFileName, docTitle, wordCount } from "@/lib/client/documents";
import { evaluate } from "@/lib/client/formula";
import { splitArtifacts } from "@/lib/client/spreadsheet";

const DOC = `# Zeebly — Weekly Client Update

Spend was **₹26,879.64** with *19.98%* ACoS. See [ScaleSKUs](https://scaleskus.example).

## Actions

1. Pause wasted terms
2. Raise bids on winners
   - Brand exact

| Metric | Value |
|---|---:|
| Spend (INR) | 26,879.64 |
| ACoS | 19.98% |

> Note: Dec 3 is a partial day.
`;

describe("formula calculator (previews)", () => {
  it("calculates arithmetic, ranges, functions and cross-sheet references", () => {
    const [main, summary] = evaluate([
      { name: "Campaigns", cells: [["Campaign", "Spend", "Sales", "ACoS"], ["A", 100, 400, "=B2/C2"], ["B", 50, 0, "=IFERROR(B3/C3, 0)"], ["Total", "=SUM(B2:B3)", "=SUM(C2:C3)", "=ROUND(B4/C4*100, 1)"]] },
      { name: "Summary", cells: [["Metric", "Value"], ["Spend", "=Campaigns!B4"], ["Label", '="Total: "&Campaigns!B4'], ["Bad", "=B3/0"], ["Unknown", "=FOO(1)"]] },
    ]);
    expect(main[1][3]).toBe(0.25);
    expect(main[2][3]).toBe(0);
    expect(main[3][1]).toBe(150);
    expect(main[3][3]).toBe(37.5);
    expect(summary[1][1]).toBe(150);
    expect(summary[2][1]).toBe("Total: 150");
    expect(summary[3][1]).toEqual({ error: "#VALUE!" });
    expect(summary[4][1]).toEqual({ error: "#NAME?" });
  });

  it("does not loop forever on circular references", () => {
    const [s] = evaluate([{ name: "S", cells: [["=A2"], ["=A1"]] }]);
    expect(s[0][0]).toEqual({ error: "#CIRC!" });
  });
});

describe("Word and PDF documents", () => {
  it("finds document blocks next to spreadsheets, even with a table inside", () => {
    const segs = splitArtifacts(`Here it is:\n\n\`\`\`document\n${DOC}\`\`\`\n\nAnd the data:\n\`\`\`spreadsheet\n{"rows": [[1]]}\n\`\`\``);
    expect(segs.map((s) => s.kind)).toEqual(["md", "doc", "md", "sheet"]);
    expect(segs[1]).toMatchObject({ kind: "doc", complete: true });
    expect((segs[1] as { md: string }).md).toContain("| ACoS | 19.98% |");
  });

  it("takes the title from the first heading", () => {
    expect(docTitle(DOC)).toBe("Zeebly — Weekly Client Update");
    expect(docFileName("Q4: plan/draft", "pdf")).toBe("Q4 plan draft.pdf");
    expect(wordCount(DOC)).toBeGreaterThan(20);
  });

  it("builds a real .docx with headings, lists, a table and the ₹ symbol", async () => {
    const blob = await buildDocx(DOC, docTitle(DOC));
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toContain("Weekly Client Update");
    expect(xml).toContain("₹26,879.64");
    expect(xml).toContain("<w:tbl>");
    expect(xml).toContain('w:val="Heading2"');
    expect(xml).toContain("<w:numPr>");
  });

  it("builds a PDF definition with a title, list, table and footer", () => {
    const def = buildPdfDefinition(DOC, "T");
    const json = JSON.stringify(def.content);
    expect(json).toContain("Weekly Client Update");
    expect(json).toContain('"ol"');
    expect(json).toContain('"table"');
    expect(json).toContain("₹26,879.64");
    expect(typeof def.footer).toBe("function");
  });
});
