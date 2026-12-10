"use client";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ModelPicker } from "./ModelPicker";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, FileSpreadsheet, FileText, HardDrive, Loader2, Paperclip, Square, X, AlertCircle, Plug, Mic, MicOff } from "lucide-react";
import { db } from "@/lib/client/db";
import { MAX_FILES, attachDriveFile, formatBytes, processFile, type Pending } from "@/lib/client/files";
import { ACCEPT_ATTR, extOf } from "@/lib/shared/filetype";
import { DrivePickerModal, type DrivePickerFile } from "./DrivePickerModal";
import { Tip } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type SpeechRecResult = { isFinal: boolean; 0: { transcript: string } };
type SpeechRec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<SpeechRecResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechRecCtor = new () => SpeechRec;

export type ComposerHandle = { addFiles: (files: File[]) => void; focus: () => void };

type Props = {
  busy: boolean;
  disabled?: boolean;
  onSend: (text: string, attachmentIds: string[], opts?: { research?: boolean }) => Promise<boolean>;
  onStop: () => void;
  scaleskus: { connected: boolean; enabled: boolean; onToggle: () => void } | null;
  google?: { connected: boolean; enabled: boolean; onToggle: () => void } | null;
  placeholder?: string;
};

export const Composer = forwardRef<ComposerHandle, Props>(function Composer({ busy, disabled, onSend, onStop, scaleskus, google, placeholder }, ref) {
  const [text, setText] = useState("");
  const [items, setItems] = useState<Pending[]>([]);
  const [driveOpen, setDriveOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const recog = useRef<SpeechRec | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const resize = () => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  };
  useEffect(resize, [text]);

  const addFiles = useCallback(
    (files: File[]) => {
      const room = MAX_FILES - items.length;
      if (files.length > room) toast.error(`You can attach up to ${MAX_FILES} files per message.`);
      for (const file of files.slice(0, Math.max(0, room))) {
        const localId = crypto.randomUUID();
        const isImage = /^image\//.test(file.type) || ["png", "jpg", "jpeg", "webp"].includes(extOf(file.name));
        const p: Pending = {
          localId,
          name: file.name,
          size: file.size,
          kind: isImage ? "image" : "document",
          status: "processing",
          progress: isImage ? "Checking…" : "Uploading…",
          previewUrl: isImage ? URL.createObjectURL(file) : undefined,
        };
        setItems((cur) => [...cur, p]);
        const update = (patch: Partial<Pending>) => setItems((cur) => cur.map((x) => (x.localId === localId ? { ...x, ...patch } : x)));
        processFile(file, "draft", (s) => update({ progress: s }))
          .then((a) => update({ status: "ready", attachmentId: a.id, progress: undefined }))
          .catch((e: Error) => update({ status: "error", error: e.message, progress: undefined }));
      }
    },
    [items.length],
  );

  useImperativeHandle(ref, () => ({ addFiles, focus: () => ta.current?.focus() }), [addFiles]);

  const addDrive = useCallback(
    async (f: DrivePickerFile) => {
      if (items.length >= MAX_FILES) {
        toast.error(`You can attach up to ${MAX_FILES} files per message.`);
        return;
      }
      const localId = crypto.randomUUID();
      setItems((cur) => [
        ...cur,
        {
          localId,
          name: f.name,
          size: Number(f.size ?? 0) || 0,
          kind: "document",
          status: "processing",
          progress: "Linking Drive file…",
          isDrive: true,
        },
      ]);
      try {
        const a = await attachDriveFile(f, "draft");
        setItems((cur) => cur.map((x) => (x.localId === localId ? { ...x, status: "ready", attachmentId: a.id, progress: undefined } : x)));
      } catch (e) {
        setItems((cur) => cur.map((x) => (x.localId === localId ? { ...x, status: "error", error: (e as Error).message, progress: undefined } : x)));
      }
    },
    [items.length],
  );

  const remove = async (p: Pending) => {
    if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
    if (p.attachmentId) await db().attachments.delete(p.attachmentId);
    setItems((cur) => cur.filter((x) => x.localId !== p.localId));
  };

  const processing = items.some((i) => i.status === "processing");
  const ready = items.filter((i) => i.status === "ready");
  const canSend = !busy && !disabled && !processing && (text.trim().length > 0 || ready.length > 0);

  const stopListening = () => {
    recog.current?.stop();
    recog.current = null;
    setListening(false);
  };
  useEffect(() => () => recog.current?.abort(), []);

  /** Voice dictation with the browser's speech recognition (Chrome, Edge, Safari). */
  const toggleDictation = () => {
    if (listening) return stopListening();
    const Ctor = (window as unknown as { SpeechRecognition?: SpeechRecCtor; webkitSpeechRecognition?: SpeechRecCtor }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: SpeechRecCtor }).webkitSpeechRecognition;
    if (!Ctor) {
      toast.error("Voice input is not supported in this browser. Try Chrome or Edge.");
      return;
    }
    const r = new Ctor();
    r.lang = navigator.language || "en-IN";
    r.continuous = true;
    r.interimResults = true;
    const base = text ? `${text.replace(/\s+$/, "")} ` : "";
    let finalText = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      setText(base + finalText + interim);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") toast.error("Microphone access was blocked. Allow it in the browser's site settings.");
      else if (e.error !== "aborted" && e.error !== "no-speech") toast.error(`Voice input stopped: ${e.error}`);
      stopListening();
    };
    r.onend = () => {
      recog.current = null;
      setListening(false);
    };
    recog.current = r;
    r.start();
    setListening(true);
    ta.current?.focus();
  };

  const submit = async () => {
    if (!canSend) return;
    if (listening) stopListening();
    const ok = await onSend(text.trim() || (ready.length ? "Please review the attached file(s)." : ""), ready.map((r) => r.attachmentId!));
    if (ok) {
      items.forEach((i) => i.previewUrl && URL.revokeObjectURL(i.previewUrl));
      setText("");
      setItems([]);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-3 pb-3 md:px-4 xl:max-w-4xl 2xl:max-w-5xl">
      <motion.div
        layout
        className="relative rounded-[28px] border border-line-strong bg-surface shadow-soft transition-[border-color] duration-200 focus-within:border-[#ff5400]"
      >
        <AnimatePresence initial={false}>
          {items.length > 0 && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
              <div className="flex flex-wrap gap-2 px-3 pt-3">
                <AnimatePresence>
                  {items.map((p) => (
                    <motion.div
                      key={p.localId}
                      layout
                      initial={{ scale: 0.6, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.6, opacity: 0 }}
                      transition={{ type: "spring", stiffness: 500, damping: 26 }}
                      className={cn(
                        "group relative flex items-center gap-2.5 rounded-2xl border bg-paper p-1.5 pr-3",
                        p.status === "error" ? "border-danger/40" : "border-line",
                        p.kind === "image" && p.status !== "error" && "p-0 pr-0",
                      )}
                    >
                      {p.kind === "image" && p.previewUrl && p.status !== "error" ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.previewUrl} alt={p.name} className="size-16 rounded-2xl object-cover" />
                      ) : (
                        <>
                          <span className={cn("grid size-10 place-items-center rounded-xl", p.status === "error" ? "bg-danger/10 text-danger" : "bg-accent text-accent-ink")}>
                            {p.status === "error" ? (
                              <AlertCircle className="size-5" />
                            ) : ["xlsx", "csv"].includes(extOf(p.name)) ? (
                              <FileSpreadsheet className="size-5" />
                            ) : (
                              <FileText className="size-5" />
                            )}
                          </span>
                          <span className="max-w-44 min-w-0">
                            <span className="block truncate text-sm font-medium">{p.name}</span>
                            <span className={cn("block truncate text-xs", p.status === "error" ? "text-danger" : "text-muted")} title={p.error}>
                              {p.status === "error" ? p.error : p.progress ?? (p.isDrive ? "Google Drive" : `${extOf(p.name).toUpperCase()} · ${formatBytes(p.size)}`)}
                            </span>
                          </span>
                        </>
                      )}
                      {p.status === "processing" && (
                        <span className={cn("grid place-items-center", p.kind === "image" ? "absolute inset-0 rounded-2xl bg-ink/40" : "")}>
                          <Loader2 className={cn("size-4 animate-spin", p.kind === "image" ? "text-white" : "text-muted")} />
                        </span>
                      )}
                      <button
                        onClick={() => void remove(p)}
                        aria-label={`Remove ${p.name}`}
                        className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-ink text-paper opacity-90 shadow transition hover:scale-110"
                      >
                        <X className="size-3" />
                      </button>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <textarea
          ref={ta}
          rows={1}
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.length) {
              e.preventDefault();
              addFiles(files);
            }
          }}
          placeholder={placeholder ?? (listening ? "Listening…" : "Message Rohit AI")}
          aria-label="Message"
          className="block max-h-60 w-full resize-none bg-transparent px-5 pb-2 pt-4 text-[15px] leading-relaxed outline-none placeholder:text-muted/80 focus-visible:outline-none disabled:opacity-60"
        />

        <div className="flex items-center gap-1.5 px-2.5 pb-2.5">
          <input
            ref={fileInput}
            type="file"
            multiple
            accept={ACCEPT_ATTR}
            className="hidden"
            onChange={(e) => {
              addFiles([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          <Tip label="Attach images, PDFs, Word, Excel, CSV or text">
            <button
              onClick={() => fileInput.current?.click()}
              disabled={disabled}
              aria-label="Attach files"
              className="grid size-9 place-items-center rounded-full text-ink-2 transition duration-300 ease-[var(--ease-spring)] hover:rotate-[-12deg] hover:bg-paper-2 hover:text-ink"
            >
              <Paperclip className="size-[18px]" />
            </button>
          </Tip>
          {google?.connected && (
            <Tip label="Attach from Google Drive">
              <button
                onClick={() => setDriveOpen(true)}
                disabled={disabled}
                aria-label="Attach from Google Drive"
                className="grid size-9 place-items-center rounded-full text-ink-2 transition duration-300 hover:bg-paper-2 hover:text-ink"
              >
                <HardDrive className="size-[18px]" />
              </button>
            </Tip>
          )}
          {google && (
            <Tip label={google.connected ? (google.enabled ? "Google Drive & Sheets on" : "Google Drive & Sheets off") : "Connect Google Drive & Sheets in Settings"}>
              <button
                onClick={google.onToggle}
                className={cn(
                  "flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition duration-300",
                  google.connected && google.enabled ? "border-accent/30 bg-accent-soft text-accent" : "border-line text-muted hover:text-ink",
                )}
              >
                <HardDrive className="size-3.5" />
                Drive & Sheets
                <span className={cn("size-1.5 rounded-full", google.connected ? (google.enabled ? "bg-accent" : "bg-muted") : "bg-muted/50")} />
              </button>
            </Tip>
          )}
          {scaleskus && (
            <Tip label={scaleskus.connected ? (scaleskus.enabled ? "ScaleSKUs tools on" : "ScaleSKUs tools off") : "Connect ScaleSKUs in Settings"}>
              <button
                onClick={scaleskus.onToggle}
                className={cn(
                  "flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition duration-300",
                  scaleskus.connected && scaleskus.enabled ? "border-accent/30 bg-accent-soft text-accent" : "border-line text-muted hover:text-ink",
                )}
              >
                <Plug className="size-3.5" />
                ScaleSKUs
                <span className={cn("size-1.5 rounded-full", scaleskus.connected ? (scaleskus.enabled ? "bg-accent" : "bg-muted") : "bg-muted/50")} />
              </button>
            </Tip>
          )}
          <span className="ml-auto" />
          <ModelPicker disabled={busy} />
          <Tip label={listening ? "Stop dictation" : "Dictate (voice input)"}>
            <button
              onClick={toggleDictation}
              disabled={disabled}
              aria-label={listening ? "Stop dictation" : "Start voice input"}
              aria-pressed={listening}
              className={cn(
                "grid size-9 place-items-center rounded-full transition duration-300",
                listening ? "animate-pulse bg-danger/15 text-danger" : "text-ink-2 hover:bg-paper-2 hover:text-ink",
              )}
            >
              {listening ? <MicOff className="size-[18px]" /> : <Mic className="size-[18px]" />}
            </button>
          </Tip>
          <AnimatePresence mode="popLayout" initial={false}>
            {busy ? (
              <motion.button
                key="stop"
                initial={{ scale: 0.4, rotate: -90 }}
                animate={{ scale: 1, rotate: 0 }}
                exit={{ scale: 0.4, opacity: 0 }}
                transition={{ type: "spring", stiffness: 500, damping: 22 }}
                onClick={onStop}
                aria-label="Stop generating"
                className="grid size-9 place-items-center rounded-full bg-ink text-paper"
              >
                <Square className="size-3.5 fill-current" />
              </motion.button>
            ) : (
              <motion.button
                key="send"
                initial={{ scale: 0.4, rotate: 90 }}
                animate={{ scale: 1, rotate: 0 }}
                exit={{ scale: 0.4, opacity: 0 }}
                transition={{ type: "spring", stiffness: 500, damping: 22 }}
                whileHover={canSend ? { y: -2 } : undefined}
                whileTap={canSend ? { scale: 0.9 } : undefined}
                onClick={() => void submit()}
                disabled={!canSend}
                aria-label="Send message"
                className={cn("grid size-9 place-items-center rounded-full transition-colors", canSend ? "bg-accent text-accent-ink" : "bg-paper-3 text-muted")}
              >
                {processing ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-[18px]" strokeWidth={2.4} />}
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
      <p className="mt-2 text-center text-[11px] text-muted">
        Rohit AI can make mistakes. Check important info.
      </p>
      <DrivePickerModal open={driveOpen} onOpenChange={setDriveOpen} onPick={(f) => void addDrive(f)} />
    </div>
  );
});
