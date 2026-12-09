import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { sniff, validateFile } from "@/lib/shared/filetype";
import { scanPdf, scanZip } from "@/lib/server/files/scan";
import { extractSheet, extractText, extractDocx, extractPdf } from "@/lib/server/files/extract";
import { validImageDataUrl } from "@/lib/server/ai/vision";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const enc = (s: string) => new TextEncoder().encode(s);

/** A tiny valid one-page PDF with the text "Hello ATIL". */
function makePdf(text: string) {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    null,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = `BT /F1 18 Tf 20 100 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

describe("file signature validation", () => {
  it("detects real types from bytes", () => {
    expect(sniff(PNG, "a.png")).toBe("png");
    expect(sniff(JPG, "a.jpg")).toBe("jpeg");
    expect(sniff(enc("%PDF-1.7\n..."), "a.pdf")).toBe("pdf");
    expect(sniff(enc("a,b\n1,2\n"), "a.csv")).toBe("csv");
    expect(sniff(enc("hello"), "a.txt")).toBe("txt");
  });

  it("rejects a renamed executable / mismatched content", () => {
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    expect("error" in validateFile(exe, "invoice.pdf", "application/pdf")).toBe(true);
    expect("error" in validateFile(PNG, "photo.pdf", "application/pdf")).toBe(true);
    expect("error" in validateFile(PNG, "photo.png", "application/pdf")).toBe(true);
    expect("error" in validateFile(new Uint8Array([0, 1, 2, 0]), "x.txt", "text/plain")).toBe(true);
  });

  it("accepts matching files", () => {
    expect(validateFile(PNG, "photo.png", "image/png")).toEqual({ kind: "png" });
    expect(validateFile(enc("a,b"), "d.csv", "text/csv")).toEqual({ kind: "csv" });
  });

  it("validates image data URLs by signature", () => {
    expect(validImageDataUrl(`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`)).toBe(true);
    expect(validImageDataUrl(`data:image/png;base64,${Buffer.from(JPG).toString("base64")}`)).toBe(false);
    expect(validImageDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
  });
});

describe("upload security scanning", () => {
  it("rejects PDFs with launch actions or embedded files and warns on scripts", () => {
    expect(scanPdf(Buffer.from("%PDF-1.4 /Launch /F (cmd.exe)")).ok).toBe(false);
    expect(scanPdf(Buffer.from("%PDF-1.4 /EmbeddedFiles")).ok).toBe(false);
    const r = scanPdf(Buffer.from("%PDF-1.4 /JavaScript (app.alert(1))"));
    expect(r.ok && r.warnings.length).toBe(1);
  });

  it("rejects macro-enabled office files and accepts a real xlsx", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["sku", "sales"], ["A1", 10]]), "Data");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    expect(scanZip(buf, "xlsx").ok).toBe(true);
    expect(scanZip(buf, "docx").ok).toBe(false); // not a Word document
    const macro = Buffer.from(buf.toString("latin1").replace(/xl\/workbook\.xml/g, "xl/vbaProject.bin"), "latin1");
    expect(scanZip(macro, "xlsx").ok).toBe(false);
  });
});

describe("text extraction", () => {
  it("extracts spreadsheets with sheet structure", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["sku", "sales"], ["A1", 10], ["B2", "1,200"]]), "Q4");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const r = await extractSheet(buf, "xlsx");
    expect(r.sheets).toEqual([{ name: "Q4", rows: 3, cols: 2 }]);
    expect(r.text).toContain("### Sheet: Q4");
    expect(r.text).toContain('B2,"1,200"');
  });

  it("extracts CSV", async () => {
    const r = await extractSheet(Buffer.from("campaign,spend\nAlpha,12.5\n"), "csv");
    expect(r.text).toContain("Alpha,12.5");
  });

  it("extracts plain text and strips BOM", () => {
    expect(extractText(Buffer.from("﻿hello")).text).toBe("hello");
  });

  it("extracts PDF text with page markers", async () => {
    const r = await extractPdf(makePdf("Hello ATIL quarterly report text"));
    expect(r.pages).toBe(1);
    expect(r.text).toContain("--- Page 1 ---");
    expect(r.text).toContain("Hello ATIL");
  });

  it("flags image-only PDFs for OCR", async () => {
    const r = await extractPdf(makePdf(""));
    expect(r.needsOcr).toBe(true);
  });

  it("gives a useful error for unreadable DOCX", async () => {
    await expect(extractDocx(Buffer.from("not a zip"))).rejects.toThrow();
  });
});
