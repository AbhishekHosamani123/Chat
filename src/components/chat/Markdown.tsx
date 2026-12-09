"use client";
import { Fragment, memo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import "katex/dist/katex.min.css";
import { Check, Copy, FileSpreadsheet, Play } from "lucide-react";
import { openPanel } from "@/lib/client/panel";
import { normalizeMath, previewKind, textOf, type HastNode } from "@/lib/client/rich";
import { MermaidBlock } from "./MermaidBlock";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { downloadTable, splitArtifacts } from "@/lib/client/spreadsheet";
import { DocumentCard, SpreadsheetCard } from "./SpreadsheetCard";

/** Any table in an answer can be downloaded as an Excel file. */
/**
 * Table cells may wrap after "/" (e.g. "Chennai/Delhi/Mumbai", "Python/React/.NET"), which browsers
 * otherwise treat as one unbreakable word. <wbr> adds a break opportunity without changing the text
 * (copy and Excel export stay exact). Only plain strings are touched, not links or code.
 */
function softBreaks(children: ReactNode): ReactNode {
  const one = (c: ReactNode, k: number): ReactNode => {
    if (typeof c !== "string" || !c.includes("/")) return c;
    const parts = c.split("/");
    return (
      <Fragment key={k}>
        {parts.map((p, i) => (
          <Fragment key={i}>
            {p}
            {i < parts.length - 1 && (
              <>
                /<wbr />
              </>
            )}
          </Fragment>
        ))}
      </Fragment>
    );
  };
  return Array.isArray(children) ? children.map(one) : one(children, 0);
}

function TableBlock({ children }: { children?: React.ReactNode }) {
  const ref = useRef<HTMLTableElement>(null);
  return (
    <div className="group/table relative my-4">
      <div className="overflow-x-auto rounded-2xl border border-line">
        <table ref={ref}>{children}</table>
      </div>
      <button
        type="button"
        onClick={() => ref.current && void downloadTable(ref.current).catch((e: Error) => toast.error(`Download failed: ${e.message}`))}
        className="not-prose mt-1.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs text-muted transition hover:bg-paper-2 hover:text-ink"
        aria-label="Download table as Excel"
      >
        <FileSpreadsheet className="size-3.5" /> Download as Excel
      </button>
    </div>
  );
}

function CodeBlock({ children, className, node, streaming, ...rest }: ComponentProps<"pre"> & { node?: HastNode; streaming?: boolean }) {
  const [copied, setCopied] = useState(false);
  const child = (Array.isArray(children) ? children[0] : children) as { props?: { className?: string } } | undefined;
  const lang = (/language-([\w+-]+)/.exec(child?.props?.className ?? "")?.[1] ?? "text").toLowerCase();
  const code = node ? textOf(node).replace(/\n$/, "") : "";
  if (lang === "mermaid" && code) return <MermaidBlock code={code} live={streaming} />;
  const preview = code ? previewKind(lang, code) : null;
  return (
    <div className="not-prose group/code my-4 overflow-hidden rounded-2xl border border-line bg-[var(--code-bg)] text-[13px] shadow-soft">
      <div className="flex items-center justify-between border-b border-white/5 px-4 py-2 text-xs text-[#b9a597]">
        <span className="font-mono lowercase">{lang}</span>
        <span className="ml-auto" />
        {preview && !streaming && (
          <button
            type="button"
            onClick={() => openPanel({ kind: "preview", lang: preview, code })}
            className="mr-1 flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-0.5 font-medium text-accent-ink transition hover:brightness-110"
          >
            <Play className="size-3 fill-current" /> Preview
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            const pre = (e.currentTarget.closest(".group\\/code") as HTMLElement)?.querySelector("pre");
            void navigator.clipboard.writeText(pre?.innerText ?? "").then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            });
          }}
          className="flex items-center gap-1.5 rounded-full px-2 py-0.5 transition hover:bg-white/10 hover:text-white"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy code"}
        </button>
      </div>
      <pre className={cn("overflow-x-auto p-4 font-mono leading-relaxed", className)} {...rest}>
        {children}
      </pre>
    </div>
  );
}

function MarkdownImpl({ text, streaming }: { text: string; streaming?: boolean }) {
  const segments = splitArtifacts(text);
  if (segments.length === 1 && segments[0].kind === "md") return <MarkdownPart text={text} streaming={streaming} />;
  return (
    <div className="prose-atil">
      {segments.map((s, i) =>
        s.kind === "sheet" ? (
          <SpreadsheetCard key={i} json={s.json} complete={s.complete} live={streaming} />
        ) : s.kind === "doc" ? (
          <DocumentCard key={i} md={s.md} complete={s.complete} live={streaming} />
        ) : (
          <MarkdownPart key={i} text={s.text} streaming={streaming && i === segments.length - 1} />
        ),
      )}
    </div>
  );
}

function MarkdownPart({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <div className={cn("prose-atil", streaming && "stream-caret")}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
        rehypePlugins={[
          [rehypeKatex, { throwOnError: false, strict: "ignore", output: "html" }],
          [rehypeHighlight, { detect: true, ignoreMissing: true }],
        ]}
        components={{
          pre: (p) => <CodeBlock {...p} streaming={streaming} />,
          a: ({ href, children, node }) => (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {/* A link written without visible text still shows its address. */}
              {node && !textOf(node as HastNode).trim() ? href : children}
            </a>
          ),
          table: ({ children }) => <TableBlock>{children}</TableBlock>,
          td: ({ children, style }) => <td style={style}>{softBreaks(children)}</td>,
          th: ({ children, style }) => <th style={style}>{softBreaks(children)}</th>,
          // Never load remote images referenced by model output (privacy / tracking pixels).
          img: ({ alt }) => <span className="text-muted">[image: {alt || "untitled"}]</span>,
        }}
      >
        {normalizeMath(text)}
      </ReactMarkdown>
    </div>
  );
}

export const Markdown = memo(MarkdownImpl);
