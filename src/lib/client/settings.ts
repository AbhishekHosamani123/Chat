"use client";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "./db";
import { EFFORT_ORDER, type ReasoningEffort } from "@/lib/shared/types";

/** AI preferences (IndexedDB — they can contain personal instructions). */
export type AiPrefs = {
  model: string;
  /** "" = the default provider (Coarena, with key rotation); otherwise a custom provider id (providers.ts). */
  providerId: string;
  reasoningEffort: ReasoningEffort | "";
  /** Efforts the selected model accepts (from the provider's model list), lowest first. */
  efforts: ReasoningEffort[];
  temperature: number | null;
  customInstructions: string;
  useScaleskus: boolean;
  /** Google Drive & Google Sheets tools enabled in chat when connected. */
  useGoogle: boolean;
  /** Allow AI to create or edit Google Sheets (when connected with write permissions). */
  googleWrite: boolean;
  /** Web search: when on, the AI searches and reads the web by itself whenever a question needs it. */
  useWeb: boolean;
  /** Deep Research: when on (with web search), research / comparison questions get a multi-source cited report. */
  useResearch: boolean;
  contextBudget: number; // tokens of history sent per request
  /** Bumped when defaults change in a way that should reach saved preferences. */
  prefsVersion?: number;
  vision: { baseUrl: string; model: string };
};

export const DEFAULT_PREFS: AiPrefs = {
  // Coarena defaults (tested 2026-12-04): best quality per cost for ad-account analysis
  // with tool calls, and fast with reasoning off.
  model: "deepseek-v4-1-flash-1017",
  providerId: "",
  reasoningEffort: "none",
  efforts: ["none", "high", "max"],
  temperature: null,
  customInstructions: "",
  useScaleskus: true,
  useGoogle: true,
  googleWrite: true,
  // Off by default; each user can turn them on in Settings → General.
  useWeb: false,
  useResearch: false,
  // Coarena chat models have ~1M-token windows; 128K keeps long chats verbatim for about $0.02 per
  // message at most (DeepSeek input price), and short chats cost the same as before.
  contextBudget: 128_000,
  prefsVersion: 3,
  // Same provider as chat, so the Coarena key is reused (no separate vision key needed).
  vision: { baseUrl: "https://coarena.ai/api/v1", model: "gpt-6-luna" },
};

export async function getPrefs(): Promise<AiPrefs> {
  const rec = await db().settings.get("ai");
  const p = { ...DEFAULT_PREFS, ...((rec?.value as Partial<AiPrefs>) ?? {}) };
  // Migrate preferences saved when Inception (Mercury) was the built-in provider. Only for the
  // default provider: Mercury models chosen from a custom provider are kept.
  if (!p.providerId && /^mercury/i.test(p.model)) {
    p.model = DEFAULT_PREFS.model;
    p.reasoningEffort = DEFAULT_PREFS.reasoningEffort;
    p.efforts = DEFAULT_PREFS.efforts;
  }
  if ((p.reasoningEffort as string) === "instant") p.reasoningEffort = "";
  if (!p.vision.model) p.vision = DEFAULT_PREFS.vision;
  // v2: the old 24K default dropped too much of long chats.
  if ((p.prefsVersion ?? 1) < 2) {
    if (p.contextBudget === 24_000) p.contextBudget = DEFAULT_PREFS.contextBudget;
    p.prefsVersion = 2;
  }
  // v3: web search and Deep Research became settings that start off (they used to be on).
  if ((p.prefsVersion ?? 1) < 3) {
    p.useWeb = false;
    p.useResearch = false;
    p.prefsVersion = 3;
  }
  return p;
}

/** The cheapest reasoning effort the model accepts (for titles, summaries, tests), if any. */
export function lowestEffort(p: AiPrefs): ReasoningEffort | undefined {
  return [...p.efforts].sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b))[0];
}

export async function setPrefs(patch: Partial<AiPrefs>) {
  const cur = await getPrefs();
  await db().settings.put({ id: "ai", value: { ...cur, ...patch } });
}

export function usePrefs(): AiPrefs | undefined {
  return useLiveQuery(getPrefs, []);
}

/** Harmless UI preferences live in localStorage. */
export const ui = {
  get<T>(k: string, d: T): T {
    if (typeof window === "undefined") return d;
    try {
      const v = localStorage.getItem(`atil.ui.${k}`);
      return v === null ? d : (JSON.parse(v) as T);
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem(`atil.ui.${k}`, JSON.stringify(v));
    } catch {
      /* ignore quota */
    }
  },
};
