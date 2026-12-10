import { describe, expect, it } from "vitest";
import { evaluate } from "@/lib/client/formula";

describe("upgraded Excel formula evaluator", () => {
  it("evaluates SUMIF, SUMIFS, COUNTIF, VLOOKUP, INDEX/MATCH, and text/date functions", () => {
    const [data, summary] = evaluate([
      {
        name: "Data",
        cells: [
          ["SKU", "Channel", "Spend", "Sales"],
          ["A1", "SP", 100, 500],
          ["B2", "SB", 200, 600],
          ["A1", "SP", 50, 250],
        ],
      },
      {
        name: "Summary",
        cells: [
          ['=SUMIF(Data!A2:A4, "A1", Data!D2:D4)'],
          ['=SUMIFS(Data!D2:D4, Data!A2:A4, "A1", Data!B2:B4, "SP")'],
          ['=COUNTIF(Data!C2:C4, ">=100")'],
          ['=VLOOKUP("B2", Data!A2:D4, 4, FALSE)'],
          ['=INDEX(Data!C2:C4, MATCH("B2", Data!A2:A4, 0))'],
          ['=MEDIAN(Data!C2:C4)'],
          ['=PROPER(TRIM("  hello   world  "))'],
          ['=YEAR(DATE(2026, 12, 10))'],
          ['=IFS(FALSE, "x", TRUE, "matched")'],
        ],
      },
    ]);
    void data;
    expect(summary[0][0]).toBe(750);
    expect(summary[1][0]).toBe(750);
    expect(summary[2][0]).toBe(2);
    expect(summary[3][0]).toBe(600);
    expect(summary[4][0]).toBe(200);
    expect(summary[5][0]).toBe(100);
    expect(summary[6][0]).toBe("Hello World");
    expect(summary[7][0]).toBe(2026);
    expect(summary[8][0]).toBe("matched");
  });
});
