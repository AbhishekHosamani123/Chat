"use client";
import { db, uid, type Attachment, type Conversation, type Message } from "./db";

export async function createConversation(model: string): Promise<Conversation> {
  const now = Date.now();
  const c: Conversation = { id: uid(), title: "New chat", titleAuto: true, createdAt: now, updatedAt: now, model, summarizedCount: 0 };
  await db().conversations.add(c);
  return c;
}

export async function renameConversation(id: string, title: string) {
  const t = title.trim().slice(0, 120);
  if (!t) return;
  await db().conversations.update(id, { title: t, titleAuto: false });
}

export async function deleteConversation(id: string) {
  const d = db();
  await d.transaction("rw", d.conversations, d.messages, d.attachments, async () => {
    await d.messages.where("conversationId").equals(id).delete();
    await d.attachments.where("conversationId").equals(id).delete();
    await d.conversations.delete(id);
  });
}

export async function clearAllHistory() {
  const d = db();
  await d.transaction("rw", d.conversations, d.messages, d.attachments, async () => {
    await d.messages.clear();
    await d.attachments.clear();
    await d.conversations.clear();
  });
}

export async function getMessages(conversationId: string): Promise<Message[]> {
  return db().messages.where("[conversationId+createdAt]").between([conversationId, -Infinity], [conversationId, Infinity]).toArray();
}

export async function touch(conversationId: string, patch: Partial<Conversation> = {}) {
  await db().conversations.update(conversationId, { ...patch, updatedAt: Date.now() });
}

/** Search titles and message text locally. */
export async function searchConversations(q: string): Promise<{ id: string; snippet?: string }[]> {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const hits = new Map<string, string | undefined>();
  const convs = await db().conversations.toArray();
  for (const c of convs) if (c.title.toLowerCase().includes(needle)) hits.set(c.id, undefined);
  await db().messages.each((m) => {
    if (hits.has(m.conversationId) && hits.get(m.conversationId)) return;
    const i = m.content.toLowerCase().indexOf(needle);
    if (i >= 0) {
      const s = Math.max(0, i - 30);
      hits.set(m.conversationId, (s > 0 ? "…" : "") + m.content.slice(s, i + needle.length + 50).replace(/\s+/g, " "));
    }
  });
  return [...hits.entries()].map(([id, snippet]) => ({ id, snippet }));
}

export async function exportConversation(id: string, format: "md" | "json"): Promise<{ filename: string; data: string; mime: string }> {
  const c = await db().conversations.get(id);
  if (!c) throw new Error("Conversation not found.");
  const msgs = await getMessages(id);
  const atts = await db().attachments.where("conversationId").equals(id).toArray();
  const byId = new Map(atts.map((a) => [a.id, a]));
  const safe = c.title.replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "conversation";
  if (format === "json") {
    const data = {
      id: c.id,
      title: c.title,
      model: c.model,
      createdAt: new Date(c.createdAt).toISOString(),
      updatedAt: new Date(c.updatedAt).toISOString(),
      messages: msgs.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        timestamp: new Date(m.createdAt).toISOString(),
        model: m.model,
        attachments: m.attachmentIds.map((aid) => {
          const a = byId.get(aid);
          return a ? { id: a.id, name: a.name, mime: a.mime, size: a.size, kind: a.kind } : { id: aid };
        }),
        tools: m.tools,
      })),
    };
    return { filename: `${safe}.json`, data: JSON.stringify(data, null, 2), mime: "application/json" };
  }
  const lines = [`# ${c.title}`, "", `_Exported from Rohit AI · ${new Date().toLocaleString()} · model ${c.model}_`, ""];
  for (const m of msgs) {
    lines.push(`## ${m.role === "user" ? "You" : "Rohit AI"} · ${new Date(m.createdAt).toLocaleString()}`, "");
    const names = m.attachmentIds.map((aid) => byId.get(aid)?.name).filter(Boolean);
    if (names.length) lines.push(`_Attachments: ${names.join(", ")}_`, "");
    if (m.tools?.length) lines.push(`_ScaleSKUs tools used: ${m.tools.map((t) => t.name).join(", ")}_`, "");
    lines.push(m.content || "_(no content)_", "");
  }
  return { filename: `${safe}.md`, data: lines.join("\n"), mime: "text/markdown" };
}

export function downloadText(filename: string, data: string, mime: string) {
  const url = URL.createObjectURL(new Blob([data], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function attachmentsFor(ids: string[]): Promise<Attachment[]> {
  if (!ids.length) return [];
  const rows = await db().attachments.bulkGet(ids);
  return rows.filter(Boolean) as Attachment[];
}

export async function storageEstimate() {
  const [conversations, messages, attachments] = await Promise.all([db().conversations.count(), db().messages.count(), db().attachments.count()]);
  let usage: number | undefined;
  let quota: number | undefined;
  try {
    const e = await navigator.storage?.estimate?.();
    usage = e?.usage;
    quota = e?.quota;
  } catch {
    /* ignore */
  }
  return { conversations, messages, attachments, usage, quota };
}
