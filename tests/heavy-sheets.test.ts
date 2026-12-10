import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { compileRowExpr, parseNum } from "@/lib/server/sheets/expr";
import {
  inspectWorkbook,
  joinTables,
  parseBufferToWorkbook,
  pivotTable,
  queryTable,
  transformTable,
  WorkbookRegistry,
} from "@/lib/server/sheets/engine";
import { runSheetTool } from "@/lib/server/sheets/tools";

describe("row expression evaluator & number parsing", () => {
  it("parses currency, percentages, and accounting negatives", () => {
    expect(parseNum("₹1,250.50")).toBe(1250.5);
    expect(parseNum("$4,000")).toBe(4000);
    expect(parseNum("18.5%")).toBeCloseTo(0.185, 8);
    expect(parseNum("(450.25)")).toBe(-450.25);
    expect(parseNum("not-a-num")).toBeNull();
  });

  it("evaluates computed expressions safely without eval", () => {
    const fn = compileRowExpr('IF([Sales] > 0, ROUND([Spend] / [Sales], 4), 0)');
    expect(fn(new Map<string, string | number | boolean | null>([["Spend", "₹500"], ["Sales", 2000]]))).toBe(0.25);
    expect(fn(new Map<string, string | number | boolean | null>([["Spend", 100], ["Sales", 0]]))).toBe(0);

    const cat = compileRowExpr('IF(CONTAINS([Campaign], "Brand"), "Branded", "Non-Brand")');
    expect(cat(new Map([["Campaign", "US - Brand Exact"]]))).toBe("Branded");
    expect(cat(new Map([["Campaign", "Generic Auto"]]))).toBe("Non-Brand");
  });
});

describe("heavy Excel workbook engine", () => {
  it("loads a 5,000-row .xlsx workbook and computes exact pivots, joins, and transforms", async () => {
    const rows: (string | number)[][] = [["Date", "Campaign", "SKU", "Spend", "Sales"]];
    for (let i = 0; i < 5000; i++) {
      rows.push([
        `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
        i % 2 === 0 ? "Brand SP" : "Generic Auto",
        i % 3 === 0 ? "SKU-A" : i % 3 === 1 ? "SKU-B" : "SKU-C",
        i % 2 === 0 ? 10 : 20,
        i % 2 === 0 ? 50 : 40,
      ]);
    }
    const wbOut = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbOut, XLSX.utils.aoa_to_sheet(rows), "Ads");
    const buf = XLSX.write(wbOut, { type: "buffer", bookType: "xlsx" }) as Buffer;

    const wb = await parseBufferToWorkbook(buf, "xlsx", {
      id: "att1",
      title: "ads_5k.xlsx",
      source: "attachment:ads_5k.xlsx",
    });
    expect(wb.sheets[0].rows).toHaveLength(5000);

    const summary = inspectWorkbook(wb, { sampleRows: 5 });
    expect(summary).toContain("5,000 data rows × 5 columns");
    expect(summary).toContain("sum=75000"); // 2500*10 + 2500*20
    expect(summary).toContain("sum=225000"); // 2500*50 + 2500*40

    const piv = pivotTable(wb.sheets[0], {
      groupBy: ["Campaign"],
      metrics: [
        { column: "Spend", agg: "sum", as: "Total Spend" },
        { column: "Sales", agg: "sum", as: "Total Sales" },
        { column: "SKU", agg: "count_distinct", as: "SKUs" },
      ],
      computedColumns: [{ name: "ACoS", expr: "ROUND([Total Spend] / [Total Sales], 4)" }],
      includeTotals: true,
      sortBy: [{ column: "Total Spend", dir: "desc" }],
    });
    expect(piv.rows).toHaveLength(3); // Generic Auto, Brand SP, Grand Total
    expect(piv.rows[0][0]).toBe("Generic Auto");
    expect(piv.rows[0][1]).toBe(50000);
    expect(piv.rows[0][2]).toBe(100000);
    expect(piv.rows[0][4]).toBe(0.5);
    expect(piv.rows[2][0]).toBe("Grand Total");
    expect(piv.rows[2][1]).toBe(75000);
    expect(piv.rows[2][2]).toBe(225000);
  });

  it("joins (VLOOKUP) and cleans messy Excel tables end-to-end with sheet_export", async () => {
    const registry = new WorkbookRegistry();
    registry.saveWorkingTable("orders", {
      name: "Orders",
      columns: ["OrderID", "SKU", "Qty", "Revenue"],
      rows: [
        ["O1", " sku-1 ", 2, "₹1,000"],
        ["O2", null, 1, "₹500"],
        ["O3", "SKU-2", 3, "₹1,500"],
      ],
    });
    registry.saveWorkingTable("catalog", {
      name: "Catalog",
      columns: ["SKU", "Unit Cost"],
      rows: [
        ["SKU-1", 200],
        ["SKU-2", 300],
      ],
    });

    // Clean orders: fill_down merged SKU, trim, parse currency
    const rClean = await runSheetTool(
      { registry, employee: { sub: "u1", email: "", name: "Test" }, googleEnabled: false },
      "sheet_transform",
      {
        source: "work:orders",
        operations: [
          { type: "fill_down", columns: ["SKU"] },
          { type: "trim", columns: ["SKU"] },
          { type: "parse_numbers", columns: ["Revenue"] },
        ],
        saveAs: "work:clean_orders",
      },
    );
    expect(rClean.ok).toBe(true);

    // Join with catalog on SKU
    const rJoin = await runSheetTool(
      { registry, employee: { sub: "u1", email: "", name: "Test" }, googleEnabled: false },
      "sheet_join",
      {
        leftSource: "work:clean_orders",
        rightSource: "work:catalog",
        leftKeys: ["SKU"],
        rightKeys: ["SKU"],
        joinType: "left",
        saveAs: "work:orders_with_cost",
      },
    );
    expect(rJoin.ok).toBe(true);
    expect(rJoin.text).toContain("Matched left rows: 3");

    // Add live Excel formula column + export artifact
    await runSheetTool(
      { registry, employee: { sub: "u1", email: "", name: "Test" }, googleEnabled: false },
      "sheet_transform",
      {
        source: "work:orders_with_cost",
        operations: [{ type: "add_column", name: "Total Cost", excelFormula: "=C{row}*E{row}" }],
        saveAs: "work:final_orders",
      },
    );

    let exportedJson = "";
    const rExport = await runSheetTool(
      {
        registry,
        employee: { sub: "u1", email: "", name: "Test" },
        googleEnabled: false,
        onArtifact: (j) => {
          exportedJson = j;
        },
      },
      "sheet_export",
      {
        filename: "Orders Margin",
        sheets: [{ source: "work:final_orders", tabName: "Orders" }],
      },
    );
    expect(rExport.ok).toBe(true);
    const parsed = JSON.parse(exportedJson) as { filename: string; sheets: Array<{ rows: unknown[][] }> };
    expect(parsed.filename).toBe("Orders Margin");
    expect(parsed.sheets[0].rows[0]).toEqual(["O1", "sku-1", 2, 1000, 200, "=C2*E2"]);
  });

  it("supports queryTable filters, sorting, and join types", () => {
    const left = {
      name: "L",
      columns: ["Key", "Val"],
      rows: [
        ["a", "₹100"],
        ["b", "₹250"],
        ["c", "₹50"],
      ],
    };
    const q = queryTable(left, {
      where: [{ column: "Val", op: "gte", value: 100 }],
      sortBy: [{ column: "Val", dir: "desc" }],
    });
    expect(q.rows.map((r) => r[0])).toEqual(["b", "a"]);

    const right = { name: "R", columns: ["Key", "Tag"], rows: [["B", "vip"], ["D", "new"]] };
    const full = joinTables(left, right, { leftKeys: ["Key"], rightKeys: ["Key"], joinType: "full" });
    expect(full.stats.matchedLeftRows).toBe(1);
    expect(full.stats.resultRows).toBe(4);

    const cleaned = transformTable(left, [{ type: "parse_numbers", columns: ["Val"] }]);
    expect(cleaned.rows[0][1]).toBe(100);
  });

  it("creates, edits, recalculates, and adds summary rows with live Excel formulas", async () => {
    const registry = new WorkbookRegistry();
    const emp = { sub: "u1", email: "", name: "Test" };

    // 1. sheet_create with formulas -> evaluates live numbers AND retains formulas
    const rCreate = await runSheetTool({ registry, employee: emp, googleEnabled: false }, "sheet_create", {
      saveAs: "work:budget",
      sheets: [
        {
          name: "Q1",
          columns: ["Category", "Budget", "Actual", "Variance"],
          rows: [
            ["Ads", 1000, 800, "=B2-C2"],
            ["Tools", 500, 600, "=B3-C3"],
          ],
        },
      ],
    });
    expect(rCreate.ok).toBe(true);
    expect(rCreate.text).toContain("| Ads | 1000 | 800 | 200 |");
    expect(rCreate.text).toContain("| Tools | 500 | 600 | -100 |");

    // 2. sheet_edit: set_cells, update_rows, append_rows, add_summary_row, copy_sheet
    const rEdit = await runSheetTool({ registry, employee: emp, googleEnabled: false }, "sheet_edit", {
      source: "work:budget",
      edits: [
        { action: "set_cells", cells: { C2: 900 } },
        { action: "append_rows", rows: [["Logistics", 300, 250, "=B4-C4"]] },
        { action: "add_summary_row", label: "Grand Total", ops: { Budget: "SUM", Actual: "SUM", Variance: "SUM" } },
        { action: "copy_sheet", sheetName: "Q1", newName: "Q1 Backup" },
      ],
    });
    expect(rEdit.ok).toBe(true);
    expect(rEdit.text).toContain("| Grand Total | 1800 | 1750 | 50 |");

    let exported = "";
    await runSheetTool(
      { registry, employee: emp, googleEnabled: false, onArtifact: (j) => (exported = j) },
      "sheet_export",
      { filename: "Budget Q1", sheets: [{ source: "work:budget", sourceSheet: "Q1", tabName: "Q1" }] },
    );
    const spec = JSON.parse(exported) as { sheets: Array<{ rows: unknown[][] }> };
    expect(spec.sheets[0].rows[0][3]).toBe("=B2-C2");
    expect(spec.sheets[0].rows[3]).toEqual(["Grand Total", "=SUM(B2:B4)", "=SUM(C2:C4)", "=SUM(D2:D4)"]);
  });

  it("performs window functions, unpivot, transpose, append_sheets, date_extract/bucket, and data audit", async () => {
    const registry = new WorkbookRegistry();
    const emp = { sub: "u1", email: "", name: "Test" };

    registry.saveWorkingTable("jan", {
      name: "Jan",
      columns: ["Date", "Campaign", "Spend"],
      rows: [
        ["2026-01-05", "Brand", 100],
        ["2026-01-12", "Brand", 200],
        ["2026-01-15", "Generic", 50],
      ],
    });
    registry.saveWorkingTable("feb", {
      name: "Feb",
      columns: ["Date", "Campaign", "Spend"],
      rows: [
        ["2026-02-03", "Brand", 300],
        ["2026-02-10", "Generic", 9000], // outlier for audit
      ],
    });

    // Stack Jan + Feb vertically
    const rStack = await runSheetTool({ registry, employee: emp, googleEnabled: false }, "sheet_analyze", {
      mode: "append_sheets",
      sources: [{ source: "work:jan", label: "Jan" }, { source: "work:feb", label: "Feb" }],
      sourceColumn: "MonthTab",
      saveAs: "work:all_months",
    });
    expect(rStack.ok).toBe(true);
    expect(rStack.text).toContain("5 rows");

    // Date extract + bucket
    const rTrans = await runSheetTool({ registry, employee: emp, googleEnabled: false }, "sheet_transform", {
      source: "work:all_months",
      operations: [
        { type: "date_extract", column: "Date", part: "ym", into: "YearMonth" },
        { type: "bucket", column: "Spend", into: "Tier", bins: [{ max: 150, label: "Small" }, { max: 500, label: "Mid" }, { label: "Large" }] },
      ],
      saveAs: "work:enriched",
    });
    expect(rTrans.ok).toBe(true);
    expect(rTrans.text).toContain("2026-01");
    expect(rTrans.text).toContain("Large");

    // Window: running_total partitioned by Campaign ordered by Date
    const rWin = await runSheetTool({ registry, employee: emp, googleEnabled: false }, "sheet_analyze", {
      mode: "window",
      source: "work:enriched",
      fn: "running_total",
      column: "Spend",
      outputColumn: "CumSpend",
      partitionBy: ["Campaign"],
      orderBy: [{ column: "Date", dir: "asc" }],
      saveAs: "work:cum",
    });
    expect(rWin.ok).toBe(true);
    expect(rWin.text).toContain("| 2026-02-03 | Brand | 300 | 2026-02 | Mid | 600 |");

    // Audit
    const rAudit = await runSheetTool({ registry, employee: emp, googleEnabled: false }, "sheet_analyze", {
      mode: "audit",
      source: "work:enriched",
      keyColumns: ["Campaign"],
    });
    expect(rAudit.ok).toBe(true);
    expect(rAudit.text).toContain("Duplicate keys on (Campaign): 2");

    // Unpivot + Transpose
    registry.saveWorkingTable("wide", {
      name: "Wide",
      columns: ["SKU", "Jan", "Feb"],
      rows: [["S1", 10, 20]],
    });
    const rUnpivot = await runSheetTool({ registry, employee: emp, googleEnabled: false }, "sheet_analyze", {
      mode: "unpivot",
      source: "work:wide",
      idColumns: ["SKU"],
      attributeColumn: "Month",
      valueColumn: "Units",
      saveAs: "work:long",
    });
    expect(rUnpivot.ok).toBe(true);
    expect(rUnpivot.text).toContain("| S1 | Jan | 10 |");
    expect(rUnpivot.text).toContain("| S1 | Feb | 20 |");

    const rT = await runSheetTool({ registry, employee: emp, googleEnabled: false }, "sheet_analyze", {
      mode: "transpose",
      source: "work:wide",
      saveAs: "work:transposed",
    });
    expect(rT.ok).toBe(true);
    expect(rT.text).toContain("| Jan | 10 |");
  });
});
