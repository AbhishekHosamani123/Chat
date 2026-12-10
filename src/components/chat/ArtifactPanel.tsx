"use client";
import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { Check, Copy, Download, FileSpreadsheet, FileText, Loader2, Sheet, X } from "lucide-react";
import { toast } from "sonner";
import { closePanel, type PanelContent } from "@/lib/client/panel";
import { columnFormat, computeSheets, downloadCsv, downloadSpreadsheet, fileName, formatNumber, parseSpreadsheet, type SpreadsheetSpec } from "@/lib/client/spreadsheet";
import { docTitle, downloadDocx, downloadPdf, wordCount } from "@/lib/client/documents";
import { colLetter, isError, type ErrorValue, type Value } from "@/lib/client/formula";
import { cn } from "@/lib/utils";
import { useApp } from "./AppContext";
import { exportSpecToGoogleSheets } from "./SpreadsheetCard";
import { Markdown } from "./Markdown";
import { PreviewView } from "./PreviewView";

/** Side panel next to the chat that shows a spreadsheet or document from an answer (like ChatGPT's canvas). */
export function ArtifactPanel({ content }: { content: PanelContent }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closePanel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <motion.aside
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 24 }}
      transition={{ type: "spring", stiffness: 380, damping: 36 }}
      className="fixed inset-0 z-50 flex flex-col bg-surface lg:static lg:z-auto lg:w-[min(52vw,880px)] lg:min-w-[420px] lg:shrink-0 lg:border-l lg:border-line"
      aria-label="File viewer"
    >
      {content.kind === "sheet" ? <SheetView json={content.json} /> : content.kind === "doc" ? <DocView md={content.md} /> : <PreviewView lang={content.lang} code={content.code} />}
    </motion.aside>
  );
}

function Header({ icon, title, sub, children }: { icon: React.ReactNode; title: string; sub: string; children: React.ReactNode }) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-4 py-3">
      {icon}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{title}</div>
        <div className="truncate text-xs text-muted">{sub}</div>
      </div>
      <div className="flex items-center gap-1.5">{children}</div>
      <button type="button" onClick={closePanel} className="grid size-8 place-items-center rounded-full text-muted transition hover:bg-paper-2 hover:text-ink" aria-label="Close viewer">
        <X className="size-4" />
      </button>
    </header>
  );
}

export function ActionButton({
  onClick,
  children,
  primary,
  icon,
}: {
  onClick: () => Promise<void> | void;
  children: React.ReactNode;
  primary?: boolean;
  icon?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await onClick();
        } catch (e) {
          toast.error(`Action failed: ${(e as Error).message}`);
        } finally {
          setBusy(false);
        }
      }}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition disabled:opacity-60",
        primary ? "bg-accent text-accent-ink hover:brightness-110" : "border border-line-strong hover:bg-paper-2",
      )}
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : (icon ?? (primary ? <Download className="size-3.5" /> : null))}
      {children}
    </button>
  );
}

// ── Spreadsheet ─────────────────────────────────────────────────────────────

const PREVIEW_ROW_CAP = 500;

function SheetView({ json }: { json: string }) {
  const { google } = useApp();
  const parsed = useMemo(() => {
    try {
      return { spec: parseSpreadsheet(json) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [json]);
  const [sheet, setSheet] = useState(0);
  const [values, setValues] = useState<(Value | ErrorValue)[][][] | null>(null);
  const [sel, setSel] = useState<{ r: number; c: number } | null>(null);

  useEffect(() => {
    if (parsed.spec) void computeSheets(parsed.spec).then(setValues);
  }, [parsed]);

  if ("error" in parsed) {
    return (
      <>
        <Header icon={<FileSpreadsheet className="size-5 text-danger" />} title="Spreadsheet" sub="Could not be read">
          {null}
        </Header>
        <p className="p-4 text-sm text-danger">{parsed.error}</p>
      </>
    );
  }

  const spec: SpreadsheetSpec = parsed.spec;
  const s = spec.sheets[Math.min(sheet, spec.sheets.length - 1)];
  const vals = values?.[sheet];
  const formats = s.columns.map((c, i) => columnFormat(c, s.rows.map((r) => r[i])));
  const ncols = Math.max(s.columns.length, ...s.rows.map((r) => r.length));
  const raw = sel ? (sel.r === 0 && s.columns.length ? s.columns[sel.c] : s.rows[sel.r - (s.columns.length ? 1 : 0)]?.[sel.c]) : null;
  const rows = s.rows.length;

  const show = (v: Value | ErrorValue | undefined, c: number) => {
    if (v == null) return "";
    if (isError(v)) return v.error;
    if (typeof v === "number") return formatNumber(v, formats[c] ?? null);
    if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
    return v;
  };

  return (
    <>
      <Header
        icon={
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#1d6f42]/12 text-[#1d6f42] dark:bg-[#33c481]/15 dark:text-[#33c481]">
            <FileSpreadsheet className="size-5" />
          </span>
        }
        title={fileName(spec.filename)}
        sub={`${spec.sheets.length === 1 ? "1 sheet" : `${spec.sheets.length} sheets`} · ${rows.toLocaleString()} rows in “${s.name}”`}
      >
        {google?.connected && google?.canWrite && (
          <ActionButton icon={<Sheet className="size-3.5" />} onClick={() => exportSpecToGoogleSheets(spec)}>
            Google Sheets
          </ActionButton>
        )}
        <ActionButton onClick={() => downloadCsv(spec, sheet)}>CSV</ActionButton>
        <ActionButton primary onClick={() => downloadSpreadsheet(spec)}>
          Excel
        </ActionButton>
      </Header>

      {/* Formula bar */}
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-paper-2/50 px-3 font-mono text-xs">
        <span className="w-12 shrink-0 text-muted">{sel ? `${colLetter(sel.c)}${sel.r + 1}` : ""}</span>
        <span className="text-muted">fx</span>
        <span className="truncate">{raw == null ? "" : String(raw)}</span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="border-separate border-spacing-0 text-[13px]">
          <thead className="sticky top-0 z-10">
            <tr>
              <th className="sticky left-0 z-20 w-10 min-w-10 border-b border-r border-line bg-paper-2" />
              {Array.from({ length: ncols }, (_, c) => (
                <th key={c} className="min-w-24 border-b border-r border-line bg-paper-2 px-2 py-1 text-center text-xs font-normal text-muted">
                  {colLetter(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.columns.length > 0 && (
              <tr>
                <td className="sticky left-0 z-[5] border-b border-r border-line bg-paper-2 px-2 text-center text-xs text-muted">1</td>
                {Array.from({ length: ncols }, (_, c) => (
                  <td
                    key={c}
                    onClick={() => setSel({ r: 0, c })}
                    className={cn("cursor-cell whitespace-nowrap border-b border-r border-line bg-paper-2/60 px-2 py-1.5 font-semibold", sel?.r === 0 && sel.c === c && "outline outline-2 -outline-offset-2 outline-[#1d6f42]")}
                  >
                    {s.columns[c] ?? ""}
                  </td>
                ))}
              </tr>
            )}
            {s.rows.slice(0, PREVIEW_ROW_CAP).map((row, ri) => {
              const r = ri + (s.columns.length ? 1 : 0);
              return (
                <tr key={ri}>
                  <td className="sticky left-0 z-[5] border-b border-r border-line bg-paper-2 px-2 text-center text-xs text-muted">{r + 1}</td>
                  {Array.from({ length: ncols }, (_, c) => {
                    const v = vals ? vals[ri]?.[c] : row[c];
                    const isNum = typeof v === "number";
                    const formula = typeof row[c] === "string" && (row[c] as string).startsWith("=");
                    return (
                      <td
                        key={c}
                        onClick={() => setSel({ r, c })}
                        title={formula ? String(row[c]) : undefined}
                        className={cn(
                          "cursor-cell whitespace-nowrap border-b border-r border-line px-2 py-1.5",
                          (isNum || formula) && "text-right tabular-nums",
                          isError(v) && "text-danger",
                          sel?.r === r && sel.c === c && "outline outline-2 -outline-offset-2 outline-[#1d6f42]",
                        )}
                      >
                        {vals ? show(v, c) : formula ? "…" : show(row[c], c)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        {s.rows.length > PREVIEW_ROW_CAP && (
          <div className="border-t border-line bg-paper-2/60 px-4 py-2.5 text-xs text-muted">
            Showing first {PREVIEW_ROW_CAP.toLocaleString()} of {s.rows.length.toLocaleString()} rows in preview — use <strong>Excel</strong>, <strong>CSV</strong>, or <strong>Google Sheets</strong> above for the complete dataset.
          </div>
        )}
      </div>

      {/* Sheet tabs, like Excel */}
      {spec.sheets.length > 1 && (
        <nav className="flex shrink-0 gap-1 overflow-x-auto border-t border-line bg-paper-2/50 px-2 py-1.5">
          {spec.sheets.map((sh, i) => (
            <button
              key={sh.name}
              type="button"
              onClick={() => {
                setSheet(i);
                setSel(null);
              }}
              className={cn("whitespace-nowrap rounded-md px-3 py-1 text-xs transition", i === sheet ? "bg-surface font-medium text-[#1d6f42] shadow-soft dark:text-[#33c481]" : "text-muted hover:text-ink")}
            >
              {sh.name}
            </button>
          ))}
        </nav>
      )}
    </>
  );
}

// ── Document ────────────────────────────────────────────────────────────────

function DocView({ md }: { md: string }) {
  const title = useMemo(() => docTitle(md), [md]);
  const words = useMemo(() => wordCount(md), [md]);
  const [copied, setCopied] = useState(false);
  return (
    <>
      <Header
        icon={
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#2b579a]/12 text-[#2b579a] dark:bg-[#6ea2f0]/15 dark:text-[#6ea2f0]">
            <FileText className="size-5" />
          </span>
        }
        title={title}
        sub={`Document · ${words.toLocaleString()} words`}
      >
        <button
          type="button"
          onClick={() =>
            void navigator.clipboard.writeText(md).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
          className="grid size-8 place-items-center rounded-full text-muted transition hover:bg-paper-2 hover:text-ink"
          aria-label="Copy document text"
          title="Copy text"
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </button>
        <ActionButton onClick={() => downloadPdf(md, title)}>PDF</ActionButton>
        <ActionButton primary onClick={() => downloadDocx(md, title)}>
          Word
        </ActionButton>
      </Header>
      <div className="min-h-0 flex-1 overflow-auto bg-paper-2/40 p-3 md:p-6">
        <article className="mx-auto max-w-[760px] rounded-2xl border border-line bg-surface px-6 py-8 shadow-soft md:px-12 md:py-12 [&_p]:whitespace-pre-line">
          <Markdown text={md} />
        </article>
      </div>
    </>
  );
}
