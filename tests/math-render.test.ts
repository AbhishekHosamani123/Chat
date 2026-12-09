import { expect, it } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkMath from "remark-math";
import remarkRehype from "remark-rehype";
import rehypeKatex from "rehype-katex";
import { normalizeMath } from "@/lib/client/rich";

/** Same remark/rehype math setup as components/chat/Markdown.tsx. */
it("renders \\( \\) and \\[ \\] LaTeX with KaTeX while prices stay text", async () => {
  const md = normalizeMath("EMI is \\(E = P r \\frac{(1+r)^n}{(1+r)^n - 1}\\) and costs $30 or $40.\n\n\\[\\sum_{i=1}^n i = \\frac{n(n+1)}{2}\\]");
  const proc = unified().use(remarkParse).use(remarkMath, { singleDollarTextMath: false }).use(remarkRehype).use(rehypeKatex as never, { throwOnError: false });
  const json = JSON.stringify(await proc.run(proc.parse(md)));
  expect(json).toContain('"katex"');
  expect(json).toContain("katex-display");
  expect(json).toContain("costs $30 or $40.");
});
