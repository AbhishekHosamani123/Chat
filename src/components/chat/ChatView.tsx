"use client";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowDown, Upload } from "lucide-react";
import { db } from "@/lib/client/db";
import { editAndResend, regenerate, send, stop, useLive } from "@/lib/client/engine";
import { getMessages } from "@/lib/client/repo";
import { setPrefs, usePrefs } from "@/lib/client/settings";
import { Composer, type ComposerHandle } from "./Composer";
import { AssistantMessage, UserMessage } from "./MessageItem";
import { Welcome } from "./Welcome";
import { useApp } from "./AppContext";
import { toast } from "sonner";

export function ChatView({ conversationId }: { conversationId: string | null }) {
  const router = useRouter();
  const { me, mcp, google, hasKey } = useApp();
  const prefs = usePrefs();
  const live = useLive();
  const composer = useRef<ComposerHandle>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const conversation = useLiveQuery(async () => (conversationId ? ((await db().conversations.get(conversationId)) ?? null) : null), [conversationId]);
  const messages = useLiveQuery(async () => (conversationId ? getMessages(conversationId) : []), [conversationId]);

  useEffect(() => {
    if (conversationId && conversation === undefined) return;
    if (conversationId && conversation === null) {
      toast.error("That chat was not found in this browser.");
      router.replace("/");
    }
  }, [conversation, conversationId, router]);

  useEffect(() => {
    document.title = conversation?.title ? `${conversation.title} · Rohit AI` : "Rohit AI";
  }, [conversation?.title]);

  const busy = live !== null;
  const streamingHere = live?.conversationId === conversationId;

  // Jump to the bottom when a chat opens or a message is sent (new messages), but do not follow
  // the answer while it streams: the reader stays where they are and the arrow takes them down.
  const pinNext = useRef(true);
  useEffect(() => {
    pinNext.current = true;
  }, [conversationId]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !messages?.length) return;
    if (pinNext.current) {
      el.scrollTop = el.scrollHeight;
      pinNext.current = false;
    }
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  }, [messages?.length]);
  // As the answer grows, only update whether there is more below (shows the arrow).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  }, [live?.text, live?.status, live?.tools?.length]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };

  const onSend = async (text: string, attachmentIds: string[], opts?: { research?: boolean }) => {
    if (!text && !attachmentIds.length) return false;
    try {
      pinNext.current = true;
      const id = await send(conversationId, text, attachmentIds, opts);
      if (!conversationId) router.push(`/c/${id}`);
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    }
  };

  const scaleskus =
    mcp && mcp.configured
      ? {
          connected: mcp.connected,
          enabled: !!prefs?.useScaleskus,
          onToggle: () => {
            if (!mcp.connected) router.push("/settings/mcp");
            else void setPrefs({ useScaleskus: !prefs?.useScaleskus });
          },
        }
      : null;

  const googleCtl =
    google && google.configured
      ? {
          connected: google.connected,
          enabled: prefs?.useGoogle !== false,
          onToggle: () => {
            if (!google.connected) router.push("/settings/google");
            else void setPrefs({ useGoogle: !(prefs?.useGoogle !== false) });
          },
        }
      : null;

  const empty = !conversationId || (messages && messages.length === 0);
  const lastAssistant = messages?.filter((m) => m.role === "assistant").at(-1)?.id;
  const lastUser = messages?.filter((m) => m.role === "user").at(-1)?.id;

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        dragDepth.current++;
        setDragging(true);
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        composer.current?.addFiles([...e.dataTransfer.files]);
      }}
    >
      {empty ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
          <Welcome
            name={me?.name}
            hasKey={hasKey}
            onPick={(p) => {
              if (hasKey === false) {
                router.push("/settings/ai");
                return;
              }
              void onSend(p, []);
            }}
          />
        </div>
      ) : (
        <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-7 px-4 pb-14 pt-4 md:px-6 xl:max-w-4xl 2xl:max-w-5xl">
            {messages?.map((m) =>
              m.role === "user" ? (
                <UserMessage key={m.id} m={m} canEdit={!busy && m.id === lastUser} onEdit={(t) => void editAndResend(m.conversationId, m.id, t)} />
              ) : m.role === "assistant" ? (
                <AssistantMessage
                  key={m.id}
                  m={m}
                  streaming={streamingHere && live?.messageId === m.id}
                  liveText={live?.messageId === m.id ? live.text : undefined}
                  liveStatus={live?.messageId === m.id ? live.status : undefined}
                  liveTools={live?.messageId === m.id ? live.tools : undefined}
                  liveArtifacts={live?.messageId === m.id ? live.artifacts : undefined}
                  isLast={m.id === lastAssistant}
                  busy={busy}
                  onRegenerate={() => void regenerate(m.conversationId, m.id)}
                />
              ) : null,
            )}
          </div>
        </div>
      )}

      <div className="relative">
        {/* Soft fade so scrolled content melts into the composer instead of being cut off. */}
        {!empty && <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-12 h-12 bg-gradient-to-b from-transparent to-paper" />}
        <AnimatePresence>
          {!empty && !atBottom && (
            <motion.button
              initial={{ opacity: 0, y: 8, scale: 0.85 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.85 }}
              transition={{ type: "spring", stiffness: 500, damping: 30 }}
              onClick={() => {
                setAtBottom(true);
                scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
              }}
              className="absolute -top-12 left-1/2 z-10 grid size-9 -translate-x-1/2 place-items-center rounded-full border border-line bg-surface text-ink-2 shadow-lift transition-colors hover:text-ink"
              aria-label="Scroll to bottom"
            >
              <ArrowDown className="size-4" />
            </motion.button>
          )}
        </AnimatePresence>
        <Composer
          ref={composer}
          busy={busy}
          onSend={onSend}
          onStop={stop}
          scaleskus={scaleskus}
          google={googleCtl}
          placeholder={hasKey === false ? "Add your API key in Settings to start chatting" : undefined}
        />
      </div>

      <AnimatePresence>
        {dragging && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-3 z-30 grid place-items-center rounded-[32px] border-2 border-dashed border-accent bg-paper/85 backdrop-blur-sm"
          >
            <motion.div initial={{ scale: 0.8 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 400, damping: 18 }} className="flex flex-col items-center gap-3 text-center">
              <span className="grid size-16 place-items-center rounded-full bg-accent text-accent-ink">
                <Upload className="size-7" />
              </span>
              <p className="font-display text-2xl tracking-wide">Drop files to attach</p>
              <p className="text-sm text-muted">Images, PDF, Word, Excel, CSV or text · up to 15 MB each</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
