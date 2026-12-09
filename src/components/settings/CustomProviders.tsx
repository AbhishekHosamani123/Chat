"use client";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Loader2, Plus, RefreshCw, Server, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Section } from "@/components/settings/SettingsShell";
import { Button } from "@/components/ui/button";
import { Badge, Input, Modal } from "@/components/ui/primitives";
import { DEFAULT_PREFS, setPrefs, usePrefs } from "@/lib/client/settings";
import { selectModel, testModel } from "@/lib/client/models";
import {
  addProvider,
  PRESETS,
  providerModelIds,
  refreshModels,
  removeProvider,
  replaceProviderKey,
  updateProvider,
  useProviders,
  type CustomProvider,
} from "@/lib/client/providers";
import { timeLabel } from "@/lib/utils";

/** Selects a custom provider's model as the chat model, then checks that the key can really use it. */
export async function selectCustomModel(p: CustomProvider, model: string) {
  await selectModel(p.id, model);
  const id = toast.loading(`Using ${model} (${p.name}) — checking it works…`);
  const r = await testModel(p.id, model);
  if (r.ok) toast.success(`${model} (${p.name}) works${r.latencyMs ? ` — replied in ${r.latencyMs} ms` : ""}. New messages use it.`, { id });
  else toast.error(`${model} did not respond: ${r.error ?? "unknown error"} Pick another model.`, { id, duration: 9000 });
}

/**
 * "Bring your own provider": any OpenAI-compatible API. The user enters a base URL and key; the model
 * list is fetched automatically from {baseUrl}/models and the models appear in the chat model picker.
 */
export function CustomProviders() {
  const providers = useProviders();
  const prefs = usePrefs();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [key, setKey] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<CustomProvider | null>(null);

  const preset = PRESETS.find((p) => p.baseUrl === baseUrl);
  const reset = () => {
    setName("");
    setBaseUrl("");
    setKey("");
    setShow(false);
  };

  const add = async () => {
    setBusy(true);
    try {
      const p = await addProvider({ name, baseUrl, key });
      reset();
      setOpen(false);
      if (p.models.length) {
        // Start using it right away with the first model that really answers (providers sometimes
        // list models a key cannot use).
        const id = toast.loading(`${p.name} added — ${p.models.length} models loaded. Finding one that works with your key…`);
        const candidates = [...p.models].sort((a, b) => Number(b.tools) - Number(a.tools)).slice(0, 5);
        let chosen: string | null = null;
        let lastErr = "";
        for (const m of candidates) {
          const r = await testModel(p.id, m.id);
          if (r.ok) {
            chosen = m.id;
            break;
          }
          lastErr = r.error ?? "";
        }
        if (chosen) {
          await selectModel(p.id, chosen);
          toast.success(`${p.name} added. Now chatting with ${chosen}. Switch models any time from the message box.`, { id, duration: 7000 });
        } else toast.error(`${p.name} added, but none of the first models answered${lastErr ? `: ${lastErr}` : "."} Pick a model on its card.`, { id, duration: 9000 });
      } else toast.warning(`${p.name} added, but its model list could not be loaded${p.lastError ? `: ${p.lastError}` : "."} Type a model ID on its card.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title="Your own providers"
      description="Add any OpenAI-compatible API — OpenAI, OpenRouter, Google Gemini, Anthropic, Groq, DeepSeek, Mistral, xAI, Together or your own server. Enter its base URL and API key; the available models are loaded automatically and appear in the model picker. The key is encrypted in this browser like your other keys."
      aside={
        <Button variant="primary" size="sm" onClick={() => setOpen(true)}>
          <Plus /> Add provider
        </Button>
      }
    >
      {providers?.length ? (
        <ul className="flex flex-col gap-3">
          {providers.map((p) => (
            <ProviderCard key={p.id} p={p} active={prefs?.providerId === p.id} activeModel={prefs?.model} onRemove={() => setConfirm(p)} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No custom providers yet. Your default provider above is used.</p>
      )}

      <Modal
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) reset();
        }}
        title="Add an AI provider"
        description="Pick a provider or enter any OpenAI-compatible base URL."
        className="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
          className="flex flex-col gap-3"
        >
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => {
                  setBaseUrl(p.baseUrl);
                  setName(p.name);
                }}
                className={`rounded-full border px-3 py-1 text-xs transition ${baseUrl === p.baseUrl ? "border-accent bg-accent/10 text-ink" : "border-line text-muted hover:text-ink"}`}
              >
                {p.name}
              </button>
            ))}
          </div>
          <label className="text-sm">
            <span className="mb-1.5 block font-medium">Base URL</span>
            <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" spellCheck={false} autoComplete="off" required />
          </label>
          <label className="text-sm">
            <span className="mb-1.5 block font-medium">API key</span>
            <div className="relative">
              <Input
                type={show ? "text" : "password"}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="Paste the provider's API key"
                autoComplete="off"
                spellCheck={false}
                className="pr-11 font-mono"
                required
              />
              <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink" aria-label={show ? "Hide key" : "Show key"}>
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
            {preset && (
              <span className="mt-1 block text-xs text-muted">
                Get a key at{" "}
                <a href={preset.keysUrl} target="_blank" rel="noreferrer" className="text-accent underline-offset-2 hover:underline">
                  {new URL(preset.keysUrl).host}
                </a>
                {preset.note ? ` · ${preset.note}` : ""}
              </span>
            )}
          </label>
          <label className="text-sm">
            <span className="mb-1.5 block font-medium">
              Name <span className="font-normal text-muted">(optional)</span>
            </span>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. OpenAI work account" maxLength={60} />
          </label>
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !baseUrl.trim() || !key.trim()}>
              {busy ? <Loader2 className="animate-spin" /> : <Plus />} {busy ? "Loading models…" : "Add & load models"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Remove ${confirm?.name ?? "provider"}?`}
        description="Its encrypted key is deleted from this browser. You can add it again any time."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={async () => {
              const p = confirm!;
              setConfirm(null);
              await removeProvider(p.id);
              if (prefs?.providerId === p.id) await setPrefs({ providerId: "", model: DEFAULT_PREFS.model });
              toast.success(`${p.name} removed`);
            }}
          >
            Remove
          </Button>
        </div>
      </Modal>
    </Section>
  );
}

function ProviderCard({ p, active, activeModel, onRemove }: { p: CustomProvider; active: boolean; activeModel?: string; onRemove: () => void }) {
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const ids = providerModelIds(p);

  const refresh = async () => {
    setBusy(true);
    const r = await refreshModels(p.id);
    setBusy(false);
    if (r.ok) toast.success(`${p.name}: ${r.count} models loaded`);
    else toast.error(r.error ?? "Could not load models");
  };

  const saveKey = async () => {
    if (!newKey?.trim()) return;
    setBusy(true);
    const r = await replaceProviderKey(p.id, newKey.trim());
    setBusy(false);
    setNewKey(null);
    if (r.ok) toast.success(`Key replaced — ${r.count} models loaded`);
    else toast.error(r.error ?? "Key saved, but the model list could not be loaded");
  };

  const addManual = async () => {
    const id = manual.trim();
    if (!id) return;
    await updateProvider(p.id, { manualModels: [...new Set([...p.manualModels, id])] });
    setManual("");
    void selectCustomModel(p, id);
  };

  return (
    <li className={`rounded-2xl border p-4 ${active ? "border-accent" : "border-line"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Server className="size-4 text-accent" />
        <span className="font-medium">{p.name}</span>
        {active && <Badge tone="accent">In use</Badge>}
        {p.lastError ? (
          <Badge tone="danger">
            <AlertTriangle className="size-3" /> Problem
          </Badge>
        ) : p.models.length ? (
          <Badge tone="ok">
            <CheckCircle2 className="size-3" /> {p.models.length} models
          </Badge>
        ) : null}
        <div className="ml-auto flex gap-1">
          <Button variant="ghost" size="icon-sm" onClick={() => void refresh()} disabled={busy} aria-label={`Reload ${p.name} models`}>
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setNewKey("")}>
            Replace key
          </Button>
          <Button variant="danger-ghost" size="icon-sm" onClick={onRemove} aria-label={`Remove ${p.name}`}>
            <Trash2 />
          </Button>
        </div>
      </div>
      <p className="mt-1 break-all font-mono text-xs text-muted">
        {p.baseUrl}
        {p.fetchedAt ? ` · models loaded ${timeLabel(p.fetchedAt)}` : ""}
      </p>
      {p.lastError && <p className="mt-2 text-xs text-danger">{p.lastError}</p>}

      {newKey !== null && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveKey();
          }}
          className="mt-3 flex gap-2"
        >
          <Input type="password" value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder="New API key" autoComplete="off" className="font-mono" autoFocus />
          <Button type="submit" variant="primary" disabled={busy || !newKey.trim()}>
            Save
          </Button>
          <Button variant="ghost" onClick={() => setNewKey(null)}>
            Cancel
          </Button>
        </form>
      )}

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        {ids.length > 0 && (
          <select
            value={active && activeModel && ids.includes(activeModel) ? activeModel : ""}
            onChange={(e) => e.target.value && void selectCustomModel(p, e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-full border border-line-strong bg-surface px-3 text-sm outline-none focus:border-accent"
            aria-label={`Use a ${p.name} model`}
          >
            <option value="">{active ? "Choose a model…" : `Use a ${p.name} model…`}</option>
            {ids.map((id) => {
              const m = p.models.find((x) => x.id === id);
              return (
                <option key={id} value={id}>
                  {m?.name ?? id}
                  {m && m.name !== id ? ` (${id})` : ""}
                  {m?.contextLength ? ` · ${Math.round(m.contextLength / 1000)}k ctx` : ""}
                </option>
              );
            })}
          </select>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void addManual();
          }}
          className="flex gap-2"
        >
          <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Or type a model ID" className="h-9 w-48" spellCheck={false} />
          <Button type="submit" variant="outline" size="sm" disabled={!manual.trim()}>
            Use
          </Button>
        </form>
      </div>
    </li>
  );
}
