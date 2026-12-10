"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { useLiveQuery } from "dexie-react-hooks";
import { AlertTriangle, Check, CheckCircle2, ChevronRight, Copy, FileSpreadsheet, FileText, Loader2, Pencil, RefreshCw, Settings, XCircle, Info, Volume2, Square } from "lucide-react";
import { db, type Message, type ToolTrace } from "@/lib/client/db";
import { extOf } from "@/lib/shared/filetype";
import { formatBytes } from "@/lib/client/files";
import { LogoMark } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/primitives";
import { Markdown } from "./Markdown";
import { SpreadsheetCard } from "./SpreadsheetCard";
import { activityLabel, WorkingIndicator } from "./WorkingIndicator";
import { cn, timeLabel } from "@/lib/utils";

const rise = {
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.55, ease: [0.34, 1.4, 0.64, 1] as const },
};

export function UserMessage({ m, onEdit, canEdit }: { m: Message; onEdit: (text: string) => void; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.content);
  return (
    <motion.div {...rise} className="group flex flex-col items-end gap-2">
      <Attachments ids={m.attachmentIds} />
      {editing ? (
        <div className="w-full max-w-[85%] rounded-3xl border border-line-strong bg-surface p-3 transition-[border-color] focus-within:border-[#ff5400]">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoFocus
            rows={Math.min(10, Math.max(2, draft.split("\n").length))}
            className="w-full resize-none bg-transparent text-[15px] outline-none"
            aria-label="Edit message"
          />
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button
              variant="ink"
              size="sm"
              disabled={!draft.trim()}
              onClick={() => {
                setEditing(false);
                onEdit(draft.trim());
              }}
            >
              Send
            </Button>
          </div>
        </div>
      ) : (
        m.content && (
          <div className="max-w-[85%] whitespace-pre-wrap rounded-[22px] rounded-br-md bg-paper-3 px-4.5 py-2.5 text-[15px] leading-relaxed">{m.content}</div>
        )
      )}
      <div className="flex items-center gap-1 text-xs text-muted opacity-0 transition group-hover:opacity-100">
        <span className="px-1">{timeLabel(m.createdAt)}</span>
        <CopyBtn text={m.content} />
        {canEdit && !editing && (
          <Tip label="Edit">
            <button onClick={() => setEditing(true)} className="rounded-full p-1.5 transition hover:bg-paper-2 hover:text-ink" aria-label="Edit message">
              <Pencil className="size-3.5" />
            </button>
          </Tip>
        )}
      </div>
    </motion.div>
  );
}

export function AssistantMessage({
  m,
  liveText,
  liveStatus,
  liveTools,
  liveArtifacts,
  streaming,
  isLast,
  busy,
  onRegenerate,
}: {
  m: Message;
  liveText?: string;
  liveStatus?: string;
  liveTools?: ToolTrace[];
  liveArtifacts?: { kind: "sheet"; json: string }[];
  streaming: boolean;
  isLast: boolean;
  busy: boolean;
  onRegenerate: () => void;
}) {
  const text = streaming ? (liveText ?? "") : m.content;
  const tools = streaming ? (liveTools ?? []) : (m.tools ?? []);
  const artifacts = streaming ? (liveArtifacts ?? []) : (m.artifacts ?? []);
  return (
    <motion.div {...rise} className="group flex gap-3.5">
      <div className="pt-0.5">
        <motion.div animate={streaming ? { rotate: [0, -8, 8, 0] } : { rotate: 0 }} transition={streaming ? { repeat: Infinity, duration: 2.4, ease: "easeInOut" } : {}}>
          <LogoMark className="size-7" />
        </motion.div>
      </div>
      <div className="min-w-0 flex-1">
        {/* While answering, searches and tool calls stay out of sight: one short line says what is happening. */}
        {streaming && !text && <WorkingIndicator label={activityLabel(tools, liveStatus, false)} />}
        {!streaming && tools.length > 0 && <ToolTrail tools={tools} />}
        {text && <Markdown text={text} streaming={streaming} />}
        {artifacts.map((a, i) => (
          <SpreadsheetCard key={i} json={a.json} complete live={streaming} />
        ))}
        {streaming && text && (liveStatus || tools.some((t) => t.ok === undefined)) && (
          <div className="mt-2">
            <WorkingIndicator label={activityLabel(tools, liveStatus, true)} />
          </div>
        )}
        {!streaming && m.status === "stopped" && <p className="mt-2 text-xs text-muted">Generation stopped.</p>}
        {!streaming && m.notes?.map((n, i) => (
          <p key={i} className="mt-2 flex items-start gap-1.5 text-xs text-muted">
            <Info className="mt-px size-3.5 shrink-0" />
            {n}
          </p>
        ))}
        {!streaming && m.status === "error" && <ErrorCard m={m} onRetry={onRegenerate} busy={busy} />}
        {!streaming && (
          <div className={cn("mt-2 flex items-center gap-0.5 text-xs text-muted transition", isLast ? "opacity-100" : "opacity-0 group-hover:opacity-100")}>
            {m.content && <CopyBtn text={m.content} />}
            {m.content && <SpeakBtn text={m.content} />}
            {!busy && (
              <Tip label="Regenerate">
                <button onClick={onRegenerate} className="rounded-full p-1.5 transition duration-500 hover:rotate-180 hover:bg-paper-2 hover:text-ink" aria-label="Regenerate response">
                  <RefreshCw className="size-3.5" />
                </button>
              </Tip>
            )}
            <span className="px-1.5">{timeLabel(m.createdAt)}</span>
            {m.model && (
              <span className="truncate px-1.5" title="Model that wrote this answer">
                · {m.model}
                {m.provider ? ` (${m.provider})` : ""}
              </span>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
}

/** What the assistant searched, read and ran — collapsed under a small toggle once the answer is done. */
function ToolTrail({ tools }: { tools: ToolTrace[] }) {
  const [open, setOpen] = useState(false);
  const web = tools.filter((t) => t.source === "web").length;
  const failed = tools.filter((t) => t.ok === false).length;
  const summary = web === tools.length ? `Used ${web} web ${web === 1 ? "source" : "sources"}` : `Used ${tools.length} ${tools.length === 1 ? "tool" : "tools"}${web ? ` · ${web} web` : ""}`;
  return (
    <div className="mb-3">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 rounded-full py-0.5 pr-2 text-xs text-muted transition hover:text-ink"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        {summary}
        {failed ? <span className="text-danger"> · {failed} failed</span> : null}
      </button>
      {open && (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {tools.map((t) => (
        <motion.span
          key={t.id}
          initial={{ scale: 0.7, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 500, damping: 24 }}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
            t.ok === false ? "border-danger/30 text-danger" : "border-line bg-paper-2 text-ink-2",
          )}
          title={t.label}
        >
          {t.ok === undefined ? <Loader2 className="size-3 animate-spin text-accent" /> : t.ok ? <CheckCircle2 className="size-3 text-ok" /> : <XCircle className="size-3" />}
          {t.source === "web" || t.source === "tool" || t.source === "google" || t.source === "sheets" ? (
            <span className="max-w-[22rem] truncate">{t.label}</span>
          ) : (
            <>
              ScaleSKUs · <span className="font-mono">{t.name}</span>
            </>
          )}
        </motion.span>
      ))}
    </div>
      )}
    </div>
  );
}

function ErrorCard({ m, onRetry, busy }: { m: Message; onRetry: () => void; busy: boolean }) {
  const noKey = m.errorCode === "no_key" || m.errorCode === "invalid_key";
  return (
    <motion.div
      initial={{ x: 0 }}
      animate={{ x: [0, -6, 6, -3, 3, 0] }}
      transition={{ duration: 0.45 }}
      className="mt-2 flex flex-col gap-3 rounded-2xl border border-danger/25 bg-danger/5 p-4 sm:flex-row sm:items-center"
    >
      <AlertTriangle className="size-5 shrink-0 text-danger" />
      <p className="flex-1 text-sm text-ink-2">{m.error}</p>
      <div className="flex gap-2">
        {noKey ? (
          <Link href="/settings/ai">
            <Button variant="ink" size="sm">
              <Settings /> Open Settings
            </Button>
          </Link>
        ) : null}
        {m.errorCode !== "no_key" && (
          <Button variant="outline" size="sm" onClick={onRetry} disabled={busy}>
            <RefreshCw /> Retry
          </Button>
        )}
      </div>
    </motion.div>
  );
}

/** Turns Markdown into plain sentences for text-to-speech (code, tables and links are skipped). */
export function speakable(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " (code block omitted) ")
    .replace(/^\|.*\|$/gm, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[*_~#>]+/g, " ")
    .replace(/\$\$?[^$]*\$\$?/g, " (formula) ")
    .replace(/\s+/g, " ")
    .trim();
}

let speakingId = 0;
/** Read aloud with the browser's built-in speech synthesis (works offline, no data leaves the device). */
function SpeakBtn({ text }: { text: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => () => {
    if (on) window.speechSynthesis?.cancel();
  }, [on]);
  if (typeof window !== "undefined" && !("speechSynthesis" in window)) return null;
  const toggle = () => {
    const synth = window.speechSynthesis;
    if (on) {
      synth.cancel();
      setOn(false);
      return;
    }
    synth.cancel();
    const id = ++speakingId;
    // Chrome stops long utterances; speak sentence chunks in sequence.
    const chunks = speakable(text).match(/[^.!?]+[.!?]*\s*/g)?.reduce<string[]>((acc, s) => {
      if (acc.length && (acc[acc.length - 1] + s).length < 220) acc[acc.length - 1] += s;
      else acc.push(s);
      return acc;
    }, []) ?? [];
    if (!chunks.length) return;
    const voices = synth.getVoices();
    const voice = voices.find((v) => v.lang === "en-IN") ?? voices.find((v) => v.lang.startsWith("en") && /natural|google|online/i.test(v.name)) ?? voices.find((v) => v.lang.startsWith("en"));
    chunks.forEach((c, i) => {
      const u = new SpeechSynthesisUtterance(c);
      if (voice) u.voice = voice;
      u.rate = 1.03;
      if (i === chunks.length - 1) u.onend = () => id === speakingId && setOn(false);
      u.onerror = () => id === speakingId && setOn(false);
      synth.speak(u);
    });
    setOn(true);
  };
  return (
    <Tip label={on ? "Stop reading" : "Read aloud"}>
      <button onClick={toggle} className="rounded-full p-1.5 transition hover:bg-paper-2 hover:text-ink" aria-label={on ? "Stop reading aloud" : "Read aloud"}>
        {on ? <Square className="size-3.5 fill-current text-accent" /> : <Volume2 className="size-3.5" />}
      </button>
    </Tip>
  );
}

function CopyBtn({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return (
    <Tip label={ok ? "Copied" : "Copy"}>
      <button
        onClick={() =>
          void navigator.clipboard.writeText(text).then(() => {
            setOk(true);
            setTimeout(() => setOk(false), 1500);
          })
        }
        className="rounded-full p-1.5 transition hover:bg-paper-2 hover:text-ink"
        aria-label="Copy message"
      >
        {ok ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
      </button>
    </Tip>
  );
}

function Attachments({ ids }: { ids: string[] }) {
  const atts = useLiveQuery(async () => (ids.length ? await db().attachments.bulkGet(ids) : []), [ids.join(",")]);
  const urls = useMemo(() => (atts ?? []).map((a) => (a?.blob ? URL.createObjectURL(a.blob) : null)), [atts]);
  useEffect(() => () => urls.forEach((u) => u && URL.revokeObjectURL(u)), [urls]);
  if (!atts?.length) return null;
  return (
    <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
      {atts.map((a, i) =>
        !a ? null : a.kind === "image" && urls[i] ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={a.id} src={urls[i]!} alt={a.name} className="max-h-56 max-w-64 rounded-2xl border border-line object-cover shadow-soft" />
        ) : (
          <div key={a.id} className="flex items-center gap-2.5 rounded-2xl border border-line bg-surface p-1.5 pr-3.5" title={a.meta?.warnings?.join("\n")}>
            <span className="grid size-10 place-items-center rounded-xl bg-accent text-accent-ink">
              {a.driveFile?.mime.includes("spreadsheet") || ["xlsx", "csv"].includes(extOf(a.name)) ? <FileSpreadsheet className="size-5" /> : <FileText className="size-5" />}
            </span>
            <span className="min-w-0">
              <span className="block max-w-52 truncate text-sm font-medium">{a.name}</span>
              <span className="block text-xs text-muted">
                {a.driveFile ? "Google Drive" : `${extOf(a.name).toUpperCase()} · ${formatBytes(a.size)}`}
                {a.meta?.pages ? ` · ${a.meta.pages} pages` : ""}
                {a.meta?.sheets ? ` · ${a.meta.sheets.length} sheet${a.meta.sheets.length > 1 ? "s" : ""}` : ""}
                {a.meta?.ocr ? " · OCR" : ""}
              </span>
            </span>
          </div>
        ),
      )}
    </div>
  );
}
