"use client";
import { useEffect, useRef, useState } from "react";
import { AppWindow, Check, Code2, Copy, Download, Eye, RotateCw, X } from "lucide-react";
import { closePanel } from "@/lib/client/panel";
import { cn } from "@/lib/utils";

const LABEL = { html: "Web page", svg: "SVG graphic", react: "React app" } as const;
const EXT = { html: "html", svg: "svg", react: "jsx" } as const;

/**
 * Runs an answer's html / svg / React code in a sandboxed iframe (opaque origin: no access to
 * this app's cookies, storage or keys). /sandbox.html has its own relaxed CSP so the code may load
 * libraries from CDNs; see middleware.ts and public/_headers.
 */
export function PreviewView({ lang, code }: { lang: "html" | "svg" | "react"; code: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const d = e.data as { type?: string; message?: string };
      if (d?.type === "atil-preview-ready") frame.current?.contentWindow?.postMessage({ type: "atil-render", lang, code }, "*");
      if (d?.type === "atil-preview-error") setError(String(d.message ?? "Error").slice(0, 400));
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [lang, code]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the old error when new code arrives
  useEffect(() => setError(null), [code, reload]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([code], { type: lang === "svg" ? "image/svg+xml" : "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `atil-${lang === "react" ? "app" : lang === "svg" ? "graphic" : "page"}.${EXT[lang]}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <>
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <span className="grid size-9 place-items-center rounded-xl bg-accent text-accent-ink">
          <AppWindow className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{LABEL[lang]} preview</div>
          <div className="truncate text-xs text-muted">Runs in an isolated sandbox · {code.split("\n").length} lines</div>
        </div>
        <div className="flex rounded-full border border-line p-0.5 text-[13px]">
          {(["preview", "code"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={cn("flex items-center gap-1 rounded-full px-3 py-1 transition", tab === t ? "bg-ink text-paper" : "text-muted hover:text-ink")}
            >
              {t === "preview" ? <Eye className="size-3.5" /> : <Code2 className="size-3.5" />}
              {t === "preview" ? "Preview" : "Code"}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setReload((n) => n + 1)} className="grid size-8 place-items-center rounded-full text-muted transition hover:bg-paper-2 hover:text-ink" aria-label="Reload preview" title="Reload">
          <RotateCw className="size-4" />
        </button>
        <button
          type="button"
          onClick={() =>
            void navigator.clipboard.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
          className="grid size-8 place-items-center rounded-full text-muted transition hover:bg-paper-2 hover:text-ink"
          aria-label="Copy code"
          title="Copy code"
        >
          {copied ? <Check className="size-4 text-ok" /> : <Copy className="size-4" />}
        </button>
        <button type="button" onClick={download} className="grid size-8 place-items-center rounded-full text-muted transition hover:bg-paper-2 hover:text-ink" aria-label="Download" title="Download">
          <Download className="size-4" />
        </button>
        <button type="button" onClick={closePanel} className="grid size-8 place-items-center rounded-full text-muted transition hover:bg-paper-2 hover:text-ink" aria-label="Close viewer">
          <X className="size-4" />
        </button>
      </header>
      {error && tab === "preview" && <p className="border-b border-danger/20 bg-danger/5 px-4 py-2 font-mono text-xs text-danger">{error}</p>}
      <div className="relative min-h-0 flex-1">
        <iframe
          key={reload}
          ref={frame}
          src="/sandbox.html"
          title={`${LABEL[lang]} preview`}
          // No allow-same-origin: the preview gets an opaque origin and cannot reach this app.
          sandbox="allow-scripts allow-modals allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
          className={cn("absolute inset-0 size-full border-0 bg-white", tab !== "preview" && "invisible")}
        />
        {tab === "code" && (
          <pre className="absolute inset-0 overflow-auto bg-[var(--code-bg)] p-4 font-mono text-[13px] leading-relaxed text-[#e8ddd4]">{code}</pre>
        )}
      </div>
    </>
  );
}
