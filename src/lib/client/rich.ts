/** Helpers for rich answer rendering: LaTeX delimiters, live previews and raw code text. */

export type HastNode = { type: string; value?: string; children?: HastNode[] };

/** Raw text of a hast node (works after syntax highlighting split it into spans). */
export function textOf(n: HastNode): string {
  if (n.type === "text") return n.value ?? "";
  return (n.children ?? []).map(textOf).join("");
}

/**
 * Models write LaTeX as \( … \) and \[ … \]; remark-math understands $$ … $$. Convert outside
 * code. Single $ is deliberately NOT math, so prices like "$30 and $40" stay text.
 */
export function normalizeMath(md: string): string {
  if (!md.includes("\\(") && !md.includes("\\[")) return md;
  return md
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) => {
      if (i % 2 === 1) return part; // code
      return part
        .replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex: string) => `\n$$\n${tex.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex: string) => `$$${tex.trim()}$$`);
    })
    .join("");
}

export type PreviewLang = "html" | "svg" | "react";

/** Which code blocks get a live Preview button. */
export function previewKind(lang: string, code: string): PreviewLang | null {
  if (lang === "html" || lang === "htm" || lang === "xhtml") return code.length > 40 && /<\w/.test(code) ? "html" : null;
  if (lang === "svg" || (lang === "xml" && /^\s*<svg[\s>]/.test(code))) return "svg";
  if (["jsx", "tsx", "react", "javascript", "js", "typescript", "ts"].includes(lang)) {
    const jsx = /export\s+default\b/.test(code) && /<[A-Za-z][\w.]*[\s/>]/.test(code) && /return\s*\(?\s*</.test(code);
    return jsx ? "react" : null;
  }
  return null;
}
