"use client";
/**
 * Word (.docx) and PDF files created in the browser from a Markdown document the assistant wrote in a
 * ```document block. Nothing is uploaded. Supports headings, paragraphs with bold / italic /
 * strikethrough / code / links, bullet and numbered lists (nested), tables, code blocks, quotes and
 * horizontal rules.
 */
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import type { Root, RootContent, PhrasingContent, List, Table } from "mdast";

export function parseMarkdown(md: string): Root {
  return fromMarkdown(md, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
}

const plain = (nodes: PhrasingContent[] | RootContent[]): string =>
  nodes.map((n) => ("value" in n && typeof n.value === "string" ? n.value : "children" in n ? plain(n.children as PhrasingContent[]) : "")).join("");

/** The document's title: its first heading, else its first line. */
export function docTitle(md: string): string {
  const root = parseMarkdown(md);
  const h = root.children.find((n) => n.type === "heading");
  const t = h ? plain([h]) : md.split("\n").find((l) => l.trim())?.replace(/^#+\s*/, "") ?? "";
  return t.trim().slice(0, 100) || "Document";
}

export function docFileName(title: string, ext: "docx" | "pdf") {
  const base = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || "Rohit AI document";
  return `${base}.${ext}`;
}

export function wordCount(md: string) {
  return plain(parseMarkdown(md).children).split(/\s+/).filter(Boolean).length;
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const ACCENT = "FF5400";

// ── Word ────────────────────────────────────────────────────────────────────

export async function buildDocx(md: string, title: string): Promise<Blob> {
  const d = await import("docx");
  const { Document, Packer, Paragraph, TextRun, ExternalHyperlink, HeadingLevel, Table: DTable, TableRow, TableCell, WidthType, BorderStyle, ShadingType, AlignmentType, LevelFormat } = d;
  type Run = InstanceType<typeof TextRun> | InstanceType<typeof ExternalHyperlink>;
  type Block = InstanceType<typeof Paragraph> | InstanceType<typeof DTable>;

  const runs = (nodes: PhrasingContent[], s: { bold?: boolean; italics?: boolean; strike?: boolean } = {}): Run[] =>
    nodes.flatMap((n): Run[] => {
      switch (n.type) {
        case "text":
          // A single newline in the document is a line break (e.g. "Week ending…" / "Prepared by…").
          return n.value.split("\n").map((t, i) => new TextRun({ text: t, break: i > 0 ? 1 : undefined, ...s }));
        case "strong":
          return runs(n.children, { ...s, bold: true });
        case "emphasis":
          return runs(n.children, { ...s, italics: true });
        case "delete":
          return runs(n.children, { ...s, strike: true });
        case "inlineCode":
          return [new TextRun({ text: n.value, font: "Consolas", shading: { type: ShadingType.CLEAR, fill: "F2EEEA", color: "auto" }, ...s })];
        case "break":
          return [new TextRun({ text: "", break: 1 })];
        case "link":
          return [new ExternalHyperlink({ link: n.url, children: [new TextRun({ text: plain(n.children) || n.url, style: "Hyperlink", ...s })] })];
        default:
          return "children" in n ? runs(n.children as PhrasingContent[], s) : "value" in n ? [new TextRun({ text: String(n.value), ...s })] : [];
      }
    });

  const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
  let numberedLists = 0;

  const blocks = (nodes: RootContent[], ctx: { level?: number; quote?: boolean } = {}): Block[] =>
    nodes.flatMap((n): Block[] => {
      switch (n.type) {
        case "heading":
          return [new Paragraph({ heading: headings[n.depth - 1], children: runs(n.children) })];
        case "paragraph":
          return [new Paragraph({ children: runs(n.children, ctx.quote ? { italics: true } : {}), indent: ctx.quote ? { left: 480 } : undefined, spacing: { after: 120 } })];
        case "list":
          return list(n, ctx.level ?? 0);
        case "table":
          return [table(n), new Paragraph({ children: [] })];
        case "code":
          return n.value.split("\n").map((line) => new Paragraph({ children: [new TextRun({ text: line || " ", font: "Consolas", size: 19 })], shading: { type: ShadingType.CLEAR, fill: "F4F1EE", color: "auto" }, spacing: { after: 0 } }));
        case "blockquote":
          return blocks(n.children, { ...ctx, quote: true });
        case "thematicBreak":
          return [new Paragraph({ children: [], border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "D9D0C8", space: 1 } } })];
        case "html":
          return [new Paragraph({ children: [new TextRun(n.value.replace(/<[^>]+>/g, ""))] })];
        default:
          return [];
      }
    });

  const list = (n: List, level: number): Block[] => {
    const ref = n.ordered ? `num-${numberedLists++}` : null;
    return n.children.flatMap((item) =>
      item.children.flatMap((child, i): Block[] => {
        if (child.type === "list") return list(child, level + 1);
        if (child.type === "paragraph" && i === 0) {
          const kids = runs(child.children);
          if (item.checked != null) kids.unshift(new TextRun(item.checked ? "☑ " : "☐ "));
          return [new Paragraph({ children: kids, ...(ref ? { numbering: { reference: ref, level } } : { bullet: { level } }), spacing: { after: 60 } })];
        }
        return blocks([child], { level: level + 1 });
      }),
    );
  };

  const table = (t: Table): InstanceType<typeof DTable> => {
    const cols = Math.max(...t.children.map((r) => r.children.length));
    return new DTable({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: t.children.map(
        (row, ri) =>
          new TableRow({
            tableHeader: ri === 0,
            children: Array.from({ length: cols }, (_, ci) => {
              const c = row.children[ci];
              const align = t.align?.[ci];
              return new TableCell({
                shading: ri === 0 ? { type: ShadingType.CLEAR, fill: "F3EDE7", color: "auto" } : undefined,
                margins: { top: 60, bottom: 60, left: 100, right: 100 },
                children: [
                  new Paragraph({
                    alignment: align === "right" ? AlignmentType.RIGHT : align === "center" ? AlignmentType.CENTER : AlignmentType.LEFT,
                    children: c ? runs(c.children, ri === 0 ? { bold: true } : {}) : [],
                  }),
                ],
              });
            }),
          }),
      ),
    });
  };

  const root = parseMarkdown(md);
  const body = blocks(root.children);
  const numbering = Array.from({ length: Math.max(1, numberedLists) }, (_, i) => ({
    reference: `num-${i}`,
    levels: Array.from({ length: 6 }, (_, level) => ({
      level,
      format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][level % 3],
      text: `%${level + 1}.`,
      alignment: AlignmentType.START,
      style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
    })),
  }));

  const doc = new Document({
    creator: "Rohit AI",
    title,
    numbering: { config: numbering },
    styles: {
      default: { document: { run: { font: "Calibri", size: 22, color: "1A1410" } } },
      paragraphStyles: [
        { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 36, bold: true, color: ACCENT }, paragraph: { spacing: { before: 240, after: 160 } } },
        { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 28, bold: true }, paragraph: { spacing: { before: 240, after: 120 } } },
        { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 24, bold: true }, paragraph: { spacing: { before: 200, after: 100 } } },
      ],
    },
    sections: [{ properties: { page: { margin: { top: 1080, bottom: 1080, left: 1080, right: 1080 } } }, children: body }],
  });
  return Packer.toBlob(doc);
}

export async function downloadDocx(md: string, title: string) {
  save(await buildDocx(md, title), docFileName(title, "docx"));
}

// ── PDF ─────────────────────────────────────────────────────────────────────

/** The PDF font has no emoji: replace the common ones with words so nothing silently disappears. */
const pdfText = (s: string) =>
  s
    .replace(/[✅✔✓☑]️?/g, "Yes")
    .replace(/[❌✗✘☒]️?/g, "No")
    .replace(/⚠️?/g, "(!)")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]️?/gu, "");

type PdfContent = import("pdfmake/interfaces").Content;
type PdfInline = { text: string | PdfInline[]; bold?: boolean; italics?: boolean; decoration?: "lineThrough" | "underline"; link?: string; color?: string; background?: string; fontSize?: number };

export function buildPdfDefinition(md: string, title: string): import("pdfmake/interfaces").TDocumentDefinitions {
  const inline = (nodes: PhrasingContent[], s: Partial<PdfInline> = {}): PdfInline[] =>
    nodes.flatMap((n): PdfInline[] => {
      switch (n.type) {
        case "text":
          return [{ text: pdfText(n.value), ...s }];
        case "strong":
          return inline(n.children, { ...s, bold: true });
        case "emphasis":
          return inline(n.children, { ...s, italics: true });
        case "delete":
          return inline(n.children, { ...s, decoration: "lineThrough" });
        case "inlineCode":
          return [{ text: n.value, background: "#F2EEEA", ...s }];
        case "break":
          return [{ text: "\n" }];
        case "link":
          return [{ text: pdfText(plain(n.children) || n.url), link: n.url, color: "#C2410C", decoration: "underline", ...s }];
        default:
          return "children" in n ? inline(n.children as PhrasingContent[], s) : "value" in n ? [{ text: pdfText(String(n.value)), ...s }] : [];
      }
    });

  const sizes = [20, 15, 12.5, 11.5, 11, 11];
  const blocks = (nodes: RootContent[], quote = false): PdfContent[] =>
    nodes.flatMap((n): PdfContent[] => {
      switch (n.type) {
        case "heading":
          return [{ text: inline(n.children), fontSize: sizes[n.depth - 1], bold: true, color: n.depth === 1 ? "#FF5400" : "#1A1410", margin: [0, n.depth === 1 ? 0 : 10, 0, 6] }];
        case "paragraph":
          return [{ text: inline(n.children, quote ? { italics: true, color: "#5C534C" } : {}), margin: [quote ? 14 : 0, 0, 0, 7] }];
        case "list":
          return [list(n)];
        case "table":
          return [table(n)];
        case "code":
          return [{ table: { widths: ["*"], body: [[{ text: n.value, fontSize: 8.5, preserveLeadingSpaces: true }]] }, layout: { fillColor: () => "#F4F1EE", hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 6, paddingBottom: () => 6 }, margin: [0, 2, 0, 8] }];
        case "blockquote":
          return blocks(n.children, true);
        case "thematicBreak":
          return [{ canvas: [{ type: "line", x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.6, lineColor: "#D9D0C8" }], margin: [0, 6, 0, 10] }];
        case "html":
          return [{ text: n.value.replace(/<[^>]+>/g, "") }];
        default:
          return [];
      }
    });

  const list = (n: List): PdfContent => {
    const items = n.children.map((item) => {
      const parts = item.children.flatMap((c, i): PdfContent[] => (c.type === "paragraph" && i === 0 ? [{ text: [...(item.checked != null ? [{ text: item.checked ? "[x] " : "[ ] " }] : []), ...inline(c.children)] }] : c.type === "list" ? [list(c)] : blocks([c])));
      return parts.length === 1 ? parts[0] : { stack: parts };
    });
    return n.ordered ? { ol: items, margin: [0, 0, 0, 7] } : { ul: items, margin: [0, 0, 0, 7] };
  };

  const table = (t: Table): PdfContent => {
    const cols = Math.max(...t.children.map((r) => r.children.length));
    return {
      table: {
        headerRows: 1,
        widths: Array.from({ length: cols }, () => "auto"),
        body: t.children.map((row, ri) =>
          Array.from({ length: cols }, (_, ci) => ({ text: row.children[ci] ? inline(row.children[ci].children, ri === 0 ? { bold: true } : {}) : "", alignment: t.align?.[ci] ?? "left", fontSize: 9.5 })),
        ),
      },
      layout: {
        fillColor: (r: number) => (r === 0 ? "#F3EDE7" : null),
        hLineWidth: (i: number) => (i === 0 ? 0 : 0.5),
        vLineWidth: () => 0,
        hLineColor: () => "#E4DCD4",
        paddingTop: () => 4,
        paddingBottom: () => 4,
      },
      margin: [0, 2, 0, 10],
    };
  };

  return {
    info: { title, creator: "Rohit AI" },
    pageSize: "A4",
    pageMargins: [40, 48, 40, 52],
    defaultStyle: { font: "Roboto", fontSize: 10.5, lineHeight: 1.25, color: "#1A1410" },
    content: blocks(parseMarkdown(md).children),
    footer: (page: number, pages: number) => ({ text: `${page} / ${pages}`, alignment: "center", fontSize: 8, color: "#9A8F86", margin: [0, 20, 0, 0] }),
  };
}

let pdfReady: Promise<typeof import("pdfmake/build/pdfmake")> | null = null;
async function pdfMake() {
  pdfReady ??= (async () => {
    const pm = (await import("pdfmake/build/pdfmake")).default as unknown as typeof import("pdfmake/build/pdfmake");
    const vfs = (await import("pdfmake/build/vfs_fonts")).default as unknown as Record<string, string>;
    pm.addVirtualFileSystem(vfs);
    return pm;
  })();
  return pdfReady;
}

export async function buildPdf(md: string, title: string): Promise<Blob> {
  const pm = await pdfMake();
  return pm.createPdf(buildPdfDefinition(md, title)).getBlob();
}

export async function downloadPdf(md: string, title: string) {
  save(await buildPdf(md, title), docFileName(title, "pdf"));
}
