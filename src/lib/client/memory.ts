"use client";
import { useLiveQuery } from "dexie-react-hooks";
import { db, uid } from "./db";

/**
 * Long-term memory across chats (like ChatGPT / Claude memory). Facts live only in this browser's
 * IndexedDB; they are sent with each chat request so the model can personalise answers, and the
 * model adds or removes them with its save_memory / forget_memory tools.
 */

export type MemoryItem = { id: string; text: string; createdAt: number; source: "ai" | "user" };
export type MemoryState = { enabled: boolean; items: MemoryItem[] };

const KEY = "memory";
export const MAX_MEMORIES = 200;

export async function getMemory(): Promise<MemoryState> {
  const rec = await db().settings.get(KEY);
  const v = (rec?.value as Partial<MemoryState> | undefined) ?? {};
  return { enabled: v.enabled ?? true, items: v.items ?? [] };
}

async function save(m: MemoryState) {
  await db().settings.put({ id: KEY, value: m });
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9ऀ-ॿ ]+/g, " ").replace(/\s+/g, " ").trim();

function similarity(a: string, b: string) {
  const A = new Set(norm(a).split(" ").filter((w) => w.length > 2));
  const B = new Set(norm(b).split(" ").filter((w) => w.length > 2));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

/** Adds a fact unless an (almost) identical one exists. Returns false when it was a duplicate. */
export async function addMemory(text: string, source: MemoryItem["source"] = "ai"): Promise<boolean> {
  const t = text.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!t) return false;
  const m = await getMemory();
  if (m.items.some((i) => norm(i.text) === norm(t) || similarity(i.text, t) >= 0.9)) return false;
  m.items = [...m.items, { id: uid(), text: t, createdAt: Date.now(), source }].slice(-MAX_MEMORIES);
  await save(m);
  return true;
}

/** Removes the memory that best matches the text (exact id match first). */
export async function forgetMemory(textOrId: string): Promise<MemoryItem | null> {
  const m = await getMemory();
  let best: MemoryItem | null = m.items.find((i) => i.id === textOrId) ?? null;
  if (!best) {
    let score = 0;
    for (const i of m.items) {
      const s = norm(i.text) === norm(textOrId) ? 2 : similarity(i.text, textOrId);
      if (s > score) {
        score = s;
        best = i;
      }
    }
    if (score < 0.5) best = null;
  }
  if (!best) return null;
  m.items = m.items.filter((i) => i.id !== best!.id);
  await save(m);
  return best;
}

export async function updateMemory(id: string, text: string) {
  const m = await getMemory();
  m.items = m.items.map((i) => (i.id === id ? { ...i, text: text.trim().slice(0, 300) } : i)).filter((i) => i.text);
  await save(m);
}

export async function setMemoryEnabled(enabled: boolean) {
  await save({ ...(await getMemory()), enabled });
}

export async function clearMemory() {
  await save({ ...(await getMemory()), items: [] });
}

export function useMemory(): MemoryState | undefined {
  return useLiveQuery(getMemory, []);
}
