"use client";
import { useLiveQuery } from "dexie-react-hooks";
import { db, uid } from "./db";
import { loadSecret, removeSecret, saveSecret, type SecretId } from "./vault";

/**
 * Custom AI providers the user adds themselves: any OpenAI-compatible API (OpenAI, OpenRouter,
 * Groq, Gemini, DeepSeek, Mistral, xAI, Together, self-hosted …). The provider (name, base URL,
 * model list) lives in IndexedDB settings; its API key is encrypted in the vault as `prov:<id>`.
 */

export type ProviderModel = { id: string; name: string; contextLength: number | null; tools: boolean; vision: boolean; price: { input: number | null; output: number | null } };
export type CustomProvider = {
  id: string;
  name: string;
  baseUrl: string;
  createdAt: number;
  /** Last model list fetched from GET {baseUrl}/models. */
  models: ProviderModel[];
  fetchedAt?: number;
  /** Model ids typed in by hand (for providers without a model list). */
  manualModels: string[];
  lastError?: string | null;
};

/** Ready-made settings for popular providers (all OpenAI-compatible). */
export const PRESETS: { name: string; baseUrl: string; keysUrl: string; note?: string }[] = [
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1", keysUrl: "https://platform.openai.com/api-keys" },
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", keysUrl: "https://openrouter.ai/keys", note: "hundreds of models with one key" },
  { name: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keysUrl: "https://aistudio.google.com/apikey" },
  { name: "Anthropic Claude", baseUrl: "https://api.anthropic.com/v1", keysUrl: "https://console.anthropic.com/settings/keys" },
  { name: "Groq", baseUrl: "https://api.groq.com/openai/v1", keysUrl: "https://console.groq.com/keys", note: "very fast" },
  { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", keysUrl: "https://platform.deepseek.com/api_keys" },
  { name: "Mistral", baseUrl: "https://api.mistral.ai/v1", keysUrl: "https://console.mistral.ai/api-keys" },
  { name: "xAI Grok", baseUrl: "https://api.x.ai/v1", keysUrl: "https://console.x.ai" },
  { name: "Together AI", baseUrl: "https://api.together.xyz/v1", keysUrl: "https://api.together.ai/settings/api-keys" },
];

const KEY = "providers";
export const providerKeyId = (id: string): SecretId => `prov:${id}`;

export async function listProviders(): Promise<CustomProvider[]> {
  const rec = await db().settings.get(KEY);
  return ((rec?.value as CustomProvider[] | undefined) ?? []).map((p) => ({ ...p, models: p.models ?? [], manualModels: p.manualModels ?? [] }));
}

async function saveAll(list: CustomProvider[]) {
  await db().settings.put({ id: KEY, value: list });
}

export async function getProvider(id: string): Promise<CustomProvider | null> {
  return (await listProviders()).find((p) => p.id === id) ?? null;
}

export function useProviders(): CustomProvider[] | undefined {
  return useLiveQuery(listProviders, []);
}

export function cleanBaseUrl(raw: string) {
  return raw.trim().replace(/\/+$/, "").replace(/\/(chat\/completions|completions|models)$/i, "").replace(/\/+$/, "");
}

export function guessName(baseUrl: string): string {
  const preset = PRESETS.find((p) => cleanBaseUrl(p.baseUrl).toLowerCase() === cleanBaseUrl(baseUrl).toLowerCase());
  if (preset) return preset.name;
  try {
    const host = new URL(baseUrl).hostname.replace(/^(api|www)\./, "");
    return host.split(".")[0].replace(/^\w/, (c) => c.toUpperCase());
  } catch {
    return "Custom provider";
  }
}

/** Loads the provider's model list through ATIL's backend (which validates the base URL). */
export async function fetchModels(baseUrl: string, key: string): Promise<{ ok: true; models: ProviderModel[] } | { ok: false; error: string }> {
  const r = await fetch("/api/models", { headers: { "x-ai-key": key, "x-ai-base-url": baseUrl } });
  const j = (await r.json().catch(() => ({}))) as { models?: (ProviderModel & { deprecated?: boolean })[]; error?: string };
  if (!r.ok) return { ok: false, error: j.error ?? `Could not load models (${r.status}).` };
  const models = (j.models ?? [])
    .filter((m) => !m.deprecated)
    .map((m) => ({ id: m.id, name: m.name || m.id, contextLength: m.contextLength ?? null, tools: m.tools !== false, vision: !!m.vision, price: m.price ?? { input: null, output: null } }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, models };
}

/** Adds a provider: saves the key encrypted, then fetches its models. Returns the provider (also on a model-list error). */
export async function addProvider(input: { name?: string; baseUrl: string; key: string }): Promise<CustomProvider> {
  const baseUrl = cleanBaseUrl(input.baseUrl);
  if (!/^https?:\/\//i.test(baseUrl)) throw new Error("The base URL must start with https://");
  const key = input.key.trim();
  if (!key) throw new Error("Enter the API key.");
  const list = await listProviders();
  if (list.some((p) => p.baseUrl.toLowerCase() === baseUrl.toLowerCase())) throw new Error("That provider is already added. Use Refresh or replace its key instead.");
  const res = await fetchModels(baseUrl, key);
  // A wrong base URL or key should not be saved silently; a provider without a model list is fine.
  if (!res.ok && /rejected|not allowed|valid base URL|https:\/\/|turned off|administrator|private|internal|credentials|too long/i.test(res.error)) throw new Error(res.error);
  const p: CustomProvider = {
    id: uid(),
    name: input.name?.trim() || guessName(baseUrl),
    baseUrl,
    createdAt: Date.now(),
    models: res.ok ? res.models : [],
    fetchedAt: res.ok ? Date.now() : undefined,
    manualModels: [],
    lastError: res.ok ? null : res.error,
  };
  await saveSecret(providerKeyId(p.id), key);
  await saveAll([...list, p]);
  return p;
}

export async function updateProvider(id: string, patch: Partial<Omit<CustomProvider, "id">>) {
  await saveAll((await listProviders()).map((p) => (p.id === id ? { ...p, ...patch } : p)));
}

export async function refreshModels(id: string): Promise<{ ok: boolean; count: number; error?: string }> {
  const p = await getProvider(id);
  const key = p && (await loadSecret(providerKeyId(id)));
  if (!p || !key) return { ok: false, count: 0, error: "The key for this provider is missing. Replace it." };
  const res = await fetchModels(p.baseUrl, key);
  if (res.ok) {
    await updateProvider(id, { models: res.models, fetchedAt: Date.now(), lastError: null });
    return { ok: true, count: res.models.length };
  }
  await updateProvider(id, { lastError: res.error });
  return { ok: false, count: 0, error: res.error };
}

export async function replaceProviderKey(id: string, key: string) {
  await saveSecret(providerKeyId(id), key);
  return refreshModels(id);
}

export async function removeProvider(id: string) {
  await saveAll((await listProviders()).filter((p) => p.id !== id));
  await removeSecret(providerKeyId(id));
}

/** All selectable model ids of a provider (fetched + manual). */
export function providerModelIds(p: CustomProvider): string[] {
  return [...new Set([...p.models.map((m) => m.id), ...p.manualModels])];
}

/** Value used in model pickers: "" provider = the default provider (Coarena). */
export const encodeChoice = (providerId: string, model: string) => `${providerId}::${model}`;
export function decodeChoice(v: string): { providerId: string; model: string } {
  const i = v.indexOf("::");
  return i < 0 ? { providerId: "", model: v } : { providerId: v.slice(0, i), model: v.slice(i + 2) };
}
