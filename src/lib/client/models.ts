"use client";
import { useEffect, useState } from "react";
import { loadActiveAiKey } from "./vault";
import { providerModelIds, useProviders } from "./providers";
import { setPrefs } from "./settings";
import { sortEfforts } from "./efforts";
import type { ReasoningEffort } from "@/lib/shared/types";

/**
 * Every model the user can chat with, grouped by provider: the default provider (Coarena, models
 * loaded live with the user's key) and each custom provider they added.
 */

export type DefaultModel = { id: string; name: string; tools: boolean; efforts: ReasoningEffort[]; deprecated: boolean };
export type ModelGroup = { providerId: string; provider: string; models: { id: string; name: string }[] };

type DefaultState = { provider: string; models: DefaultModel[] };
let cache: DefaultState | null = null;
let inflight: Promise<DefaultState> | null = null;

export async function loadDefaultModels(force = false): Promise<DefaultState> {
  if (cache && !force) return cache;
  if (inflight && !force) return inflight;
  inflight = (async () => {
    const key = await loadActiveAiKey();
    const r = await fetch("/api/models", { headers: key ? { "x-ai-key": key } : {} });
    const j = (await r.json().catch(() => ({}))) as { provider?: { name: string }; models?: DefaultModel[] };
    const state = { provider: j.provider?.name ?? "Default provider", models: key && r.ok ? (j.models ?? []).filter((m) => !m.deprecated) : [] };
    cache = state;
    return state;
  })().finally(() => (inflight = null));
  return inflight;
}

export function useModelGroups(): { groups: ModelGroup[]; defaultProvider: string; defaults: DefaultModel[] } {
  const providers = useProviders();
  const [def, setDef] = useState<DefaultState | null>(cache);
  useEffect(() => {
    let live = true;
    void loadDefaultModels().then((s) => live && setDef(s));
    return () => {
      live = false;
    };
  }, []);
  const groups: ModelGroup[] = [];
  if (def?.models.length) groups.push({ providerId: "", provider: def.provider, models: def.models.map((m) => ({ id: m.id, name: m.name })) });
  for (const p of providers ?? []) {
    const ids = providerModelIds(p);
    if (ids.length) groups.push({ providerId: p.id, provider: p.name, models: ids.map((id) => ({ id, name: p.models.find((m) => m.id === id)?.name ?? id })) });
  }
  return { groups, defaultProvider: def?.provider ?? "Default provider", defaults: def?.models ?? [] };
}

/** Switches the chat model (default provider or a custom one). */
export function selectModel(providerId: string, model: string) {
  if (providerId) return setPrefs({ providerId, model, efforts: [], reasoningEffort: "" });
  const m = cache?.models.find((x) => x.id === model);
  const efforts = m ? sortEfforts(m.efforts) : [];
  // Reasoning off by default when the model allows it: faster and far cheaper.
  return setPrefs({ providerId: "", model, efforts, reasoningEffort: efforts.includes("none") ? "none" : "" });
}

/**
 * Sends a tiny real request with the chosen model, so a model the provider lists but the key cannot
 * use (it happens) is reported right away instead of on the next chat message.
 */
export async function testModel(providerId: string, model: string): Promise<{ ok: boolean; error?: string; latencyMs?: number }> {
  const { getProvider, providerKeyId } = await import("./providers");
  const { loadSecret } = await import("./vault");
  let key: string | null;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (providerId) {
    const p = await getProvider(providerId);
    key = p ? await loadSecret(providerKeyId(p.id)) : null;
    if (p) headers["x-ai-base-url"] = p.baseUrl;
  } else key = await loadActiveAiKey();
  if (!key) return { ok: false, error: "No API key saved for this provider." };
  headers["x-ai-key"] = key;
  try {
    const r = await fetch("/api/connection/test", { method: "POST", headers, body: JSON.stringify({ target: "chat", model }) });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; latencyMs?: number };
    return { ok: !!j.ok, error: j.error, latencyMs: j.latencyMs };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
