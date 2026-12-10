"use client";
import { useSyncExternalStore } from "react";
import { db, uid, type Message, type ToolTrace } from "./db";
import { attachmentsFor, createConversation, getMessages, touch } from "./repo";
import { getPrefs, lowestEffort } from "./settings";
import { aiKeyOrder, FAILOVER_CODES, loadSecret, markAiKey, type SecretId } from "./vault";
import { getProvider, providerKeyId } from "./providers";
import { MAX_SEND_MESSAGES, planContext, type CtxMessage } from "./context";
import { blobToDataUrl } from "./files";
import { addMemory, forgetMemory, getMemory } from "./memory";
import type { ChatRequest, StreamEvent, WireMessage } from "@/lib/shared/types";

/** Live generation state (one active generation at a time, like ChatGPT). */
type Live = {
  conversationId: string;
  messageId: string;
  text: string;
  status?: string;
  tools: ToolTrace[];
  artifacts: { kind: "sheet"; json: string }[];
} | null;

let live: Live = null;
let abort: AbortController | null = null;
const listeners = new Set<() => void>();
function emit() {
  for (const l of listeners) l();
}
function setLive(next: Live) {
  live = next;
  emit();
}

export function useLive(): Live {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => live,
    () => null,
  );
}

export function isBusy() {
  return live !== null;
}

export function stop() {
  abort?.abort();
}

export class NoKeyError extends Error {}

/** Sends a new user message (creating the conversation if needed). Returns the conversation id. */
export type SendOptions = { research?: boolean };

export async function send(conversationId: string | null, text: string, attachmentIds: string[], opts: SendOptions = {}): Promise<string> {
  if (live) throw new Error("Wait for the current response to finish.");
  const prefs = await getPrefs();
  let cid = conversationId;
  if (!cid) cid = (await createConversation(prefs.model)).id;
  const now = Date.now();
  const user: Message = { id: uid(), conversationId: cid, role: "user", content: text, createdAt: now, attachmentIds, status: "complete" };
  await db().messages.add(user);
  if (attachmentIds.length) await db().attachments.where("id").anyOf(attachmentIds).modify({ conversationId: cid, messageId: user.id });
  await touch(cid);
  void generate(cid, opts);
  return cid;
}

/** Re-runs the answer for the last user turn, replacing the given assistant message and anything after it. */
export async function regenerate(conversationId: string, assistantMessageId: string) {
  if (live) return;
  const msgs = await getMessages(conversationId);
  const idx = msgs.findIndex((m) => m.id === assistantMessageId);
  if (idx < 0) return;
  await db().messages.bulkDelete(msgs.slice(idx).map((m) => m.id));
  void generate(conversationId);
}

/** Edits a user message and re-answers from there. */
export async function editAndResend(conversationId: string, userMessageId: string, newText: string) {
  if (live) return;
  const msgs = await getMessages(conversationId);
  const idx = msgs.findIndex((m) => m.id === userMessageId);
  if (idx < 0) return;
  await db().messages.update(userMessageId, { content: newText });
  await db().messages.bulkDelete(msgs.slice(idx + 1).map((m) => m.id));
  void generate(conversationId);
}

async function generate(conversationId: string, opts: SendOptions = {}) {
  const prefs = await getPrefs();
  const conv = await db().conversations.get(conversationId);
  if (!conv) return;
  const history = (await getMessages(conversationId)).filter((m) => (m.role === "user" || m.role === "assistant") && !(m.role === "assistant" && m.status === "error" && !m.content));
  const assistant: Message = {
    id: uid(),
    conversationId,
    role: "assistant",
    content: "",
    createdAt: Math.max(Date.now(), (history.at(-1)?.createdAt ?? 0) + 1),
    attachmentIds: [],
    model: prefs.model,
    status: "streaming",
    tools: [],
    artifacts: [],
  };
  await db().messages.add(assistant);
  setLive({ conversationId, messageId: assistant.id, text: "", tools: [], artifacts: [], status: undefined });

  const finish = async (patch: Partial<Message>) => {
    await db().messages.update(assistant.id, patch);
    await touch(conversationId, { model: prefs.model });
    setLive(null);
    abort = null;
  };

  // The keys to try, in order. A custom provider (Settings → AI Provider) uses its own key and base
  // URL; the default provider uses the employee's keys with rotation (key in use first).
  const keys: { id: SecretId; key: string }[] = [];
  let baseUrl: string | undefined;
  let providerName: string | undefined;
  if (prefs.providerId) {
    const p = await getProvider(prefs.providerId);
    const key = p && (await loadSecret(providerKeyId(p.id)));
    if (!p || !key) {
      await finish({ status: "error", error: "The custom AI provider selected in Settings → AI Provider was removed or its key is missing. Pick another model there.", errorCode: "no_key" });
      return;
    }
    baseUrl = p.baseUrl;
    providerName = p.name;
    if (providerName) void db().messages.update(assistant.id, { provider: providerName });
    keys.push({ id: providerKeyId(p.id), key });
  } else {
    for (const id of await aiKeyOrder()) {
      const key = await loadSecret(id);
      if (key) keys.push({ id, key });
    }
  }
  const custom = !!baseUrl;
  const base = (h: Record<string, string>) => (baseUrl ? { ...h, "x-ai-base-url": baseUrl } : h);
  let apiKey = keys[0]?.key;
  if (!apiKey) {
    await finish({ status: "error", error: "Add your AI API key in Settings to start chatting.", errorCode: "no_key" });
    return;
  }

  abort = new AbortController();
  let text = "";
  const tools: ToolTrace[] = [];
  const artifacts: { kind: "sheet"; json: string }[] = [];
  const notes: string[] = [];
  try {
    // ── Context planning
    const atts = new Map((await attachmentsFor(history.flatMap((m) => m.attachmentIds))).map((a) => [a.id, a]));
    const ctx: CtxMessage[] = history.map((m) => ({
      id: m.id,
      role: m.role as "user" | "assistant",
      content: m.content,
      attachmentChars: m.attachmentIds.reduce((n, id) => n + (atts.get(id)?.text?.length ?? atts.get(id)?.analysis?.length ?? 0), 0),
    }));
    const plan = planContext(ctx, conv.summarizedCount, prefs.contextBudget);
    let summary = conv.summary;
    let send = plan.send;
    if (plan.toSummarize.length) {
      setLive({ ...live!, status: "Condensing earlier conversation…" });
      const r = await fetch("/api/summarize", {
        method: "POST",
        headers: base({ "content-type": "application/json", "x-ai-key": apiKey }),
        body: JSON.stringify({
          kind: "summary",
          model: prefs.model,
          reasoningEffort: lowestEffort(prefs),
          previousSummary: summary,
          messages: plan.toSummarize.slice(-80).map((m) => ({ role: m.role, content: m.content.slice(0, 60_000) })),
        }),
        signal: abort.signal,
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.text) {
        summary = j.text as string;
        await db().conversations.update(conversationId, { summary, summarizedCount: plan.newSummarizedCount });
      } else {
        // Condensing failed: send the older messages verbatim rather than silently forgetting them.
        send = [...plan.toSummarize, ...plan.send].slice(-MAX_SEND_MESSAGES);
      }
      setLive({ ...live!, status: undefined });
    }

    const lastId = send.at(-1)?.id;
    const wire: WireMessage[] = new Array(send.length);
    let base64Budget = 15_000_000;
    for (let idx = send.length - 1; idx >= 0; idx--) {
      const cm = send[idx];
      const m = history.find((h) => h.id === cm.id)!;
      const w: WireMessage = { role: m.role as "user" | "assistant", content: m.content };
      if (m.role === "user" && m.attachmentIds.length) {
        w.attachments = [];
        for (const id of m.attachmentIds) {
          const a = atts.get(id);
          if (!a) continue;
          if (a.kind === "document") {
            let fileBase64: string | undefined;
            if (a.blob && (/\.(xlsx|csv)$/i.test(a.name) || a.mime.includes("spreadsheetml") || a.mime === "text/csv")) {
              const estB64 = Math.ceil((a.blob.size * 4) / 3) + 4;
              if (estB64 <= base64Budget) {
                try {
                  const url = await blobToDataUrl(a.blob);
                  const comma = url.indexOf(",");
                  if (comma >= 0) {
                    const b64 = url.slice(comma + 1);
                    if (b64.length <= base64Budget) {
                      fileBase64 = b64;
                      base64Budget -= b64.length;
                    }
                  }
                } catch {
                  /* fallback to extracted text */
                }
              }
            }
            w.attachments.push({
              id: a.id,
              kind: "document",
              name: a.name,
              mime: a.mime,
              text: a.text ?? "",
              ...(fileBase64 ? { fileBase64 } : {}),
              ...(a.driveFile ? { driveFile: a.driveFile } : {}),
            });
          } else {
            const needsAnalysis = !a.analysis && m.id === lastId && a.blob;
            w.attachments.push({ id: a.id, kind: "image", name: a.name, mime: a.mime, analysis: a.analysis, dataUrl: needsAnalysis ? await blobToDataUrl(a.blob!) : undefined });
          }
        }
      }
      wire[idx] = w;
    }

    // Optional separate vision key; without one the server reuses the AI key when the vision
    // model is on the same provider (and refuses to send it anywhere else).
    const visionKey = prefs.vision.model ? await loadSecret("vision") : null;
    const memory = await getMemory();
    const req: ChatRequest = {
      model: prefs.model,
      reasoningEffort: prefs.reasoningEffort || undefined,
      temperature: prefs.temperature ?? undefined,
      customInstructions: prefs.customInstructions || undefined,
      summary,
      messages: wire,
      useTools: prefs.useScaleskus,
      useGoogle: prefs.useGoogle,
      googleWrite: prefs.googleWrite,
      useWeb: prefs.useWeb,
      useResearch: prefs.useResearch,
      research: opts.research || undefined,
      memories: memory.enabled ? memory.items.map((m) => m.text) : undefined,
      vision: prefs.vision.model && prefs.vision.baseUrl ? { baseUrl: prefs.vision.baseUrl, model: prefs.vision.model } : undefined,
    };
    let lastWrite = 0;
    let errored: { message: string; code?: string } | null = null;
    let finishReason = "stop";
    const skipped: string[] = [];

    // Try each key in turn. Switch to the next one only when the provider refuses this key (limit
    // reached, no credits, rejected) before any answer text arrived, so nothing is duplicated.
    for (let k = 0; k < keys.length; k++) {
      apiKey = keys[k].key;
      errored = null;
      tools.length = 0;
      if (k > 0) setLive({ ...live!, tools: [], status: `API key ${k} hit a limit — switching to key ${k + 1} of ${keys.length}…` });
      const headers: Record<string, string> = base({ "content-type": "application/json", "x-ai-key": apiKey });
      if (visionKey) headers["x-vision-key"] = visionKey;

      const res = await fetch("/api/chat", { method: "POST", headers, body: JSON.stringify(req), signal: abort.signal });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        await finish({ status: "error", error: j.error ?? `Request failed (${res.status}).`, errorCode: j.code, content: "" });
        return;
      }

      for await (const ev of readEvents(res.body)) {
        switch (ev.type) {
          case "delta":
            text += ev.text;
            setLive({ ...live!, text, status: undefined });
            if (Date.now() - lastWrite > 400) {
              lastWrite = Date.now();
              void db().messages.update(assistant.id, { content: text });
            }
            break;
          case "status":
            if (ev.text.startsWith("ScaleSKUs unavailable") || ev.text.startsWith("Could not analyze") || ev.text.startsWith("Images need")) notes.push(ev.text);
            setLive({ ...live!, status: ev.text });
            break;
          case "tool_start":
            tools.push({ id: ev.id, name: ev.name, label: ev.label, source: ev.source });
            setLive({ ...live!, tools: [...tools], status: ev.label });
            break;
          case "tool_end": {
            const t = tools.find((x) => x.id === ev.id);
            if (t) t.ok = ev.ok;
            setLive({ ...live!, tools: [...tools] });
            break;
          }
          case "sheet_artifact":
            artifacts.push({ kind: "sheet", json: ev.json });
            setLive({ ...live!, artifacts: [...artifacts] });
            break;
          case "memory":
            if (ev.action === "save") {
              if (await addMemory(ev.text, "ai")) notes.push(`Memory updated: ${ev.text}`);
            } else {
              const gone = await forgetMemory(ev.text);
              if (gone) notes.push(`Forgot: ${gone.text}`);
            }
            break;
          case "image_analysis":
            await db().attachments.update(ev.attachmentId, { analysis: ev.text });
            // A retry with another key reuses the analysis instead of paying for it again.
            for (const a of req.messages.flatMap((m) => m.attachments ?? [])) {
              if (a.id === ev.attachmentId && a.kind === "image") {
                a.analysis = ev.text;
                a.dataUrl = undefined;
              }
            }
            break;
          case "error":
            errored = { message: ev.message, code: ev.code };
            break;
          case "done":
            finishReason = ev.finishReason ?? "stop";
            break;
        }
      }
      if (errored && !custom && FAILOVER_CODES.has(errored.code ?? "") && !text) {
        await markAiKey(keys[k].id, { ok: false, code: errored.code!, message: errored.message });
        skipped.push(errored.message);
        continue;
      }
      if (!errored && !custom) await markAiKey(keys[k].id, { ok: true });
      break;
    }
    if (errored && keys.length > 1 && skipped.length === keys.length) {
      errored =
        errored.code === "rate_limited"
          ? {
              ...errored,
              message: `Your AI provider's rate limit was reached on all ${keys.length} of your API keys, even after waiting and retrying. Web search and Deep Research send several requests per answer, which can hit per-minute limits. Wait 1–2 minutes and press Retry. If it keeps happening, check your plan's rate limits with your AI provider (keys on the same account usually share one limit).`,
            }
          : { ...errored, message: `All ${keys.length} of your API keys failed. Last error: ${errored.message}` };
    }
    if (skipped.length && !errored) notes.push(`Answered with another API key: ${skipped.length === 1 ? "your previous key" : `${skipped.length} of your keys`} hit a limit or was refused.`);
    if (errored) await finish({ status: "error", error: errored.message, errorCode: errored.code, content: text, tools, artifacts, notes });
    else await finish({ status: finishReason === "aborted" ? "stopped" : "complete", content: text, tools, artifacts, notes });
    if (!errored) void maybeTitle(conversationId, apiKey, prefs.model, lowestEffort(prefs), baseUrl);
  } catch (e) {
    if ((e as Error).name === "AbortError") await finish({ status: "stopped", content: text, tools, artifacts, notes });
    else await finish({ status: "error", error: (e as Error).message || "Network error.", content: text, tools, artifacts, notes });
  }
}

async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const line = block.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;
      try {
        yield JSON.parse(line.slice(6)) as StreamEvent;
      } catch {
        /* ignore */
      }
    }
  }
}

async function maybeTitle(conversationId: string, apiKey: string, model: string, effort?: string, baseUrl?: string) {
  const conv = await db().conversations.get(conversationId);
  if (!conv?.titleAuto || conv.title !== "New chat") return;
  const msgs = (await getMessages(conversationId)).filter((m) => m.role !== "tool").slice(0, 2);
  const fallback = (msgs[0]?.content ?? "").replace(/\s+/g, " ").trim().slice(0, 48) || "New chat";
  try {
    const r = await fetch("/api/summarize", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ai-key": apiKey, ...(baseUrl ? { "x-ai-base-url": baseUrl } : {}) },
      body: JSON.stringify({ kind: "title", model, reasoningEffort: effort, messages: msgs.map((m) => ({ role: m.role, content: m.content })) }),
    });
    const j = await r.json().catch(() => ({}));
    const title = (r.ok && (j.text as string)) || fallback;
    const now = await db().conversations.get(conversationId);
    if (now?.titleAuto) await db().conversations.update(conversationId, { title });
  } catch {
    await db().conversations.update(conversationId, { title: fallback });
  }
}
