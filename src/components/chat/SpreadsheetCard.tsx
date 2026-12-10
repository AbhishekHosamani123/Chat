"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { FileSpreadsheet, FileText, Loader2, PanelRightOpen, Sheet } from "lucide-react";
import { toast } from "sonner";
import { columnFormat, computeSheets, downloadSpreadsheet, fileName, formatNumber, parseSpreadsheet, type SpreadsheetSpec } from "@/lib/client/spreadsheet";
import { docTitle, downloadDocx, downloadPdf, wordCount } from "@/lib/client/documents";
import { isError, type ErrorValue, type Value } from "@/lib/client/formula";
import { isShowing, openPanel, usePanel, type PanelContent } from "@/lib/client/panel";
import { useApp } from "./AppContext";
import { cn } from "@/lib/utils";
import { ActionButton } from "./ArtifactPanel";

export async function exportSpecToGoogleSheets(spec: SpreadsheetSpec) {
  const r = await fetch("/api/google/export-sheet", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: spec.filename || "Rohit AI export", sheets: spec.sheets }),
  });
  const j = (await r.json().catch(() => ({}))) as { spreadsheetUrl?: string; title?: string; error?: string };
  if (!r.ok || !j.spreadsheetUrl) throw new Error(j.error ?? "Could not save to Google Sheets.");
  toast.success(`Saved "${j.title ?? spec.filename}" to Google Sheets`, {
    action: {
      label: "Open",
      onClick: () => window.open(j.spreadsheetUrl, "_blank", "noopener,noreferrer"),
    },
    duration: 10_000,
  });
}

/** Opens the side panel once when a file finishes arriving in a live answer (like ChatGPT's canvas). */
function useAutoOpen(content: PanelContent | null, live?: boolean) {
  const done = useRef(false);
  useEffect(() => {
    if (live && content && !done.current) {
      done.current = true;
      openPanel(content);
    }
  }, [content, live]);
}

function OpenButton({ content }: { content: PanelContent }) {
  const panel = usePanel();
  const showing = isShowing(content, panel);
  return (
    <button
      type="button"
      onClick={() => openPanel(content)}
      disabled={showing}
      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line-strong px-3 text-[13px] font-medium transition hover:bg-paper-2 disabled:border-transparent disabled:text-muted"
    >
      <PanelRightOpen className="size-3.5" /> {showing ? "Showing" : "Open"}
    </button>
  );
}

function Preparing({ label }: { label: string }) {
  return (
    <div className="not-prose my-4 flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-muted shadow-soft">
      <Loader2 className="size-4 animate-spin text-accent" /> {label}
    </div>
  );
}

/** A spreadsheet the assistant created: preview, Open in the side panel, Download Excel. */
export function SpreadsheetCard({ json, complete, live }: { json: string; complete: boolean; live?: boolean }) {
  const { google } = useApp();
  const [raw, setRaw] = useState(false);
  const [values, setValues] = useState<(Value | ErrorValue)[][] | null>(null);
  const parsed = useMemo(() => {
    if (!complete) return null;
    try {
      return { spec: parseSpreadsheet(json) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [json, complete]);
  const content = useMemo<PanelContent | null>(() => (parsed && "spec" in parsed ? { kind: "sheet", json } : null), [parsed, json]);
  useAutoOpen(content, live);
  useEffect(() => {
    if (parsed?.spec) void computeSheets(parsed.spec).then((v) => setValues(v[0]));
  }, [parsed]);

  if (!complete) return <Preparing label="Preparing Excel file…" />;

  if (!parsed || "error" in parsed) {
    return (
      <div className="not-prose my-4 rounded-2xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm">
        <p className="text-danger">Could not build the Excel file: {parsed?.error}</p>
        <button type="button" className="mt-1 text-xs text-muted underline" onClick={() => setRaw((r) => !r)}>
          {raw ? "Hide data" : "Show data"}
        </button>
        {raw && <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap font-mono text-xs">{json}</pre>}
      </div>
    );
  }

  const { spec } = parsed;
  const first = spec.sheets[0];
  const rows = spec.sheets.reduce((n, s) => n + s.rows.length, 0);
  const preview = first.rows.slice(0, 5);
  const formats = first.columns.map((c, i) => columnFormat(c, first.rows.map((r) => r[i])));
  const show = (v: Value | ErrorValue | undefined, j: number) => (v == null ? "" : isError(v) ? v.error : typeof v === "number" ? formatNumber(v, formats[j] ?? null) : String(v));

  return (
    <div className="not-prose my-4 overflow-hidden rounded-2xl border border-line bg-surface shadow-soft">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#1d6f42]/12 text-[#1d6f42] dark:bg-[#33c481]/15 dark:text-[#33c481]">
          <FileSpreadsheet className="size-5" />
        </span>
        <div className="min-w-[10rem] flex-1">
          <div className="truncate text-sm font-medium">{fileName(spec.filename)}</div>
          <div className="text-xs text-muted">
            {spec.sheets.length === 1 ? "1 sheet" : `${spec.sheets.length} sheets`} · {rows.toLocaleString()} {rows === 1 ? "row" : "rows"}
            {spec.sheets.length > 1 ? ` · ${spec.sheets.map((s) => s.name).join(", ")}` : ""}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <OpenButton content={content!} />
          {google?.connected && google?.canWrite && (
            <ActionButton icon={<Sheet className="size-3.5" />} onClick={() => exportSpecToGoogleSheets(spec)}>
              Google Sheets
            </ActionButton>
          )}
          <ActionButton primary onClick={() => downloadSpreadsheet(spec)}>
            Download Excel
          </ActionButton>
        </div>
      </div>
      {first.columns.length > 0 && (
        <button type="button" onClick={() => openPanel(content!)} className="block w-full overflow-x-auto border-t border-line text-left" aria-label="Open spreadsheet">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-paper-2">
                {first.columns.map((c, i) => (
                  <th key={i} className="whitespace-nowrap px-3 py-2 text-left font-semibold">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.map((r, i) => (
                <tr key={i} className="border-t border-line">
                  {first.columns.map((_, j) => {
                    const v = values ? values[i]?.[j] : r[j];
                    const formula = typeof r[j] === "string" && (r[j] as string).startsWith("=");
                    return (
                      <td key={j} className={cn("whitespace-nowrap px-3 py-1.5", (typeof v === "number" || formula) && "text-right tabular-nums")}>
                        {values ? show(v, j) : formula ? "…" : show(r[j], j)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {first.rows.length > preview.length && <div className="border-t border-line px-3 py-1.5 text-xs text-muted">+ {(first.rows.length - preview.length).toLocaleString()} more rows — open to see all</div>}
        </button>
      )}
    </div>
  );
}

/** A document the assistant wrote: excerpt, Open in the side panel, Download Word / PDF. */
export function DocumentCard({ md, complete, live }: { md: string; complete: boolean; live?: boolean }) {
  const content = useMemo<PanelContent | null>(() => (complete && md.trim() ? { kind: "doc", md } : null), [md, complete]);
  useAutoOpen(content, live);
  const title = useMemo(() => (complete ? docTitle(md) : ""), [md, complete]);
  const words = useMemo(() => (complete ? wordCount(md) : 0), [md, complete]);
  const excerpt = useMemo(
    () =>
      md
        .split("\n")
        .filter((l) => l.trim() && !/^#/.test(l.trim()) && !/^\|/.test(l.trim()))
        .slice(0, 3)
        .join(" ")
        .replace(/[*_`>#-]/g, "")
        .slice(0, 260),
    [md],
  );

  if (!complete) return <Preparing label="Writing document…" />;

  return (
    <div className="not-prose my-4 overflow-hidden rounded-2xl border border-line bg-surface shadow-soft">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#2b579a]/12 text-[#2b579a] dark:bg-[#6ea2f0]/15 dark:text-[#6ea2f0]">
          <FileText className="size-5" />
        </span>
        <div className="min-w-[10rem] flex-1">
          <div className="truncate text-sm font-medium">{title}</div>
          <div className="text-xs text-muted">Document · {words.toLocaleString()} words</div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <OpenButton content={content!} />
          <ActionButton onClick={() => downloadPdf(md, title)}>PDF</ActionButton>
          <ActionButton primary onClick={() => downloadDocx(md, title)}>
            Word
          </ActionButton>
        </div>
      </div>
      {excerpt && (
        <button type="button" onClick={() => openPanel(content!)} className="block w-full border-t border-line px-4 py-3 text-left text-[13px] leading-relaxed text-muted transition hover:bg-paper-2/50" aria-label="Open document">
          {excerpt}
          {excerpt.length >= 260 ? "…" : ""}
        </button>
      )}
    </div>
  );
}
