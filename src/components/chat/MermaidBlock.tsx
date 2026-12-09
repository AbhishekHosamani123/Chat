"use client";
import { useEffect, useId, useState } from "react";
import { Code2, Download, Loader2, Network } from "lucide-react";
import { cn } from "@/lib/utils";

/** Renders a ```mermaid block as a diagram (flowcharts, sequences, mind maps, Gantt …). */
export function MermaidBlock({ code, live }: { code: string; live?: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);

  useEffect(() => {
    if (live) return; // wait until the block has finished streaming
    let cancelled = false;
    void (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        const dark = document.documentElement.classList.contains("dark");
        mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default", fontFamily: "inherit" });
        const { svg } = await mermaid.render(`m${id}${Date.now()}`, code);
        if (!cancelled) {
          setSvg(svg);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200));
        document.querySelectorAll(`[id^="dm${id}"]`).forEach((n) => n.remove()); // mermaid leaves error nodes behind
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, live, id]);

  const download = () => {
    if (!svg) return;
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "diagram.svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="not-prose my-4 overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs text-muted">
        <Network className="size-3.5 text-accent" />
        <span className="font-medium">Diagram</span>
        <span className="ml-auto" />
        <button type="button" onClick={() => setShowCode((v) => !v)} className="flex items-center gap-1 rounded-full px-2 py-0.5 transition hover:bg-paper-2 hover:text-ink">
          <Code2 className="size-3.5" /> {showCode ? "Diagram" : "Code"}
        </button>
        {svg && (
          <button type="button" onClick={download} className="flex items-center gap-1 rounded-full px-2 py-0.5 transition hover:bg-paper-2 hover:text-ink">
            <Download className="size-3.5" /> SVG
          </button>
        )}
      </div>
      {showCode || (error && !svg) ? (
        <div>
          {error && <p className="px-4 pt-3 text-xs text-danger">Could not draw this diagram: {error}</p>}
          <pre className="overflow-x-auto p-4 font-mono text-[13px] leading-relaxed">{code}</pre>
        </div>
      ) : svg ? (
        // Mermaid output is sanitised (securityLevel "strict").
        <div className={cn("flex justify-center overflow-x-auto p-4 [&_svg]:h-auto [&_svg]:max-w-full")} dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div className="flex h-32 items-center justify-center gap-2 text-sm text-muted">
          <Loader2 className="size-4 animate-spin" /> {live ? "Writing diagram…" : "Drawing diagram…"}
        </div>
      )}
    </div>
  );
}
