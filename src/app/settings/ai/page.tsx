"use client";
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, RefreshCw, Trash2, XCircle, Zap } from "lucide-react";
import { toast } from "sonner";
import { PageTitle, Row, Section } from "@/components/settings/SettingsShell";
import { Button } from "@/components/ui/button";
import { Badge, Input, Modal } from "@/components/ui/primitives";
import { loadActiveAiKey, loadSecret, removeSecret, saveSecret, secretInfo, type SecretId } from "@/lib/client/vault";
import { AiKeys } from "@/components/settings/AiKeys";
import { CustomProviders } from "@/components/settings/CustomProviders";
import { decodeChoice, encodeChoice, providerModelIds, useProviders } from "@/lib/client/providers";
import { DEFAULT_PREFS, lowestEffort, setPrefs, usePrefs, type AiPrefs } from "@/lib/client/settings";
import { EFFORT_ORDER, type ReasoningEffort } from "@/lib/shared/types";
import { cn, timeLabel } from "@/lib/utils";

type TestResult = { ok: boolean; error?: string; latencyMs?: number; model?: string; contextLength?: number | null; keyValid?: boolean };
type Model = {
  id: string;
  name: string;
  contextLength: number | null;
  tools: boolean;
  vision: boolean;
  maxImages: number | null;
  efforts: ReasoningEffort[];
  price: { input: number | null; output: number | null };
  deprecated: boolean;
};
type Provider = { name: string; baseUrl: string; keysUrl: string };

const DEFAULT_PROVIDER: Provider = { name: "Coarena", baseUrl: "https://coarena.ai/api/v1", keysUrl: "https://coarena.ai/account/api" };
const EFFORT_LABEL: Record<ReasoningEffort, string> = { none: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/** Tested picks (2026-12-04, ad-account analysis with tool calls). Shown as hints next to the model list. */
const PICKS: Record<string, string> = {
  "deepseek-v4-1-flash-1017": "recommended",
  "gemini-3-8-flash": "higher quality",
  "gpt-6-luna": "cheapest",
};

const price = (m: Model) => (m.price.input != null && m.price.output != null ? ` · $${m.price.input}/$${m.price.output} per 1M` : "");
const sortEfforts = (e: ReasoningEffort[]) => [...e].sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b));

export default function AiSettings() {
  const prefs = usePrefs();
  const [models, setModels] = useState<Model[] | null>(null);
  const [modelsErr, setModelsErr] = useState<string | null>(null);
  const [provider, setProvider] = useState<Provider>(DEFAULT_PROVIDER);

  const loadModels = useCallback(async () => {
    const key = await loadActiveAiKey();
    const r = await fetch("/api/models", { headers: key ? { "x-ai-key": key } : {} });
    const j = await r.json().catch(() => ({}));
    if (j.provider) setProvider(j.provider);
    if (!key) {
      setModels(null);
      setModelsErr(null);
      return;
    }
    if (r.ok) {
      setModels(j.models);
      setModelsErr(null);
    } else setModelsErr(j.error ?? "Could not load models.");
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void loadModels(), 0);
    return () => clearTimeout(t);
  }, [loadModels]);

  const providers = useProviders();
  const customId = prefs?.providerId ?? "";
  const custom = customId ? providers?.find((p) => p.id === customId) : undefined;
  const current = customId ? undefined : models?.find((m) => m.id === prefs?.model);
  const customModel = custom?.models.find((m) => m.id === prefs?.model);
  const listed = customId ? !!custom && providerModelIds(custom).includes(prefs?.model ?? "") : !!models?.some((m) => m.id === prefs?.model);
  // Keep the cached effort list in step with the live model list.
  useEffect(() => {
    if (!prefs || !current || prefs.providerId) return;
    const live = sortEfforts(current.efforts);
    if (live.join() !== prefs.efforts.join()) {
      const effort = prefs.reasoningEffort && !live.includes(prefs.reasoningEffort) ? "" : prefs.reasoningEffort;
      void setPrefs({ efforts: live, reasoningEffort: effort });
    }
  }, [prefs, current]);

  const chooseModel = (value: string) => {
    const { providerId, model: id } = decodeChoice(value);
    if (providerId) {
      void setPrefs({ providerId, model: id, efforts: [], reasoningEffort: "" });
      return;
    }
    const m = models?.find((x) => x.id === id);
    const efforts = m ? sortEfforts(m.efforts) : [];
    // Reasoning off by default when the model allows it: faster and far cheaper.
    void setPrefs({ providerId: "", model: id, efforts, reasoningEffort: efforts.includes("none") ? "none" : "" });
  };

  const visionModels = models?.filter((m) => m.vision && !m.deprecated) ?? [];
  const host = (u: string) => {
    try {
      return new URL(u).host;
    } catch {
      return "";
    }
  };
  const sameProvider = !!prefs && host(prefs.vision.baseUrl) !== "" && host(prefs.vision.baseUrl) === host(provider.baseUrl);
  const efforts = prefs?.efforts ?? [];

  return (
    <>
      <PageTitle
        title="AI Provider"
        description="ATIL AI uses your own API key and your own credits (BYOK). Keys are encrypted in this browser with Web Crypto and sent to ATIL's backend over HTTPS only for the request that needs them — never stored on ATIL servers. There is no company fallback key."
      />

      <AiKeys
        provider={provider}
        onChanged={loadModels}
        testBody={() => ({ target: "chat", model: prefs?.model, reasoningEffort: prefs ? lowestEffort(prefs) : undefined })}
      />

      <CustomProviders />

      <Section title="Chat model" description="Loaded live from your providers with your keys. Prices are USD per 1 million tokens (input / output).">
        <Row
          label="Default model"
          hint={
            custom
              ? `Using ${custom.name}${customModel?.contextLength ? ` · ${Math.round(customModel.contextLength / 1000)}k context` : ""}`
              : customId && providers
                ? "The selected provider was removed — pick another model."
                : (modelsErr ?? (models ? `${models.length} chat models available to your key` : "Add a key to load the model list"))
          }
        >
          <div className="flex items-center gap-2">
            <select
              value={encodeChoice(customId, prefs?.model ?? DEFAULT_PREFS.model)}
              onChange={(e) => chooseModel(e.target.value)}
              className="h-10 max-w-[22rem] rounded-full border border-line-strong bg-surface px-4 text-sm outline-none focus:border-accent"
              aria-label="Default model"
            >
              {!listed && prefs?.model && <option value={encodeChoice(customId, prefs.model)}>{prefs.model}</option>}
              <optgroup label={`${provider.name} (default)`}>
                {models?.map((m) => (
                  <option key={m.id} value={encodeChoice("", m.id)}>
                    {m.name}
                    {PICKS[m.id] ? ` (${PICKS[m.id]})` : ""}
                    {price(m)}
                    {m.tools ? "" : " · no tools"}
                    {m.deprecated ? " · deprecated" : ""}
                  </option>
                ))}
              </optgroup>
              {providers?.map((p) => (
                <optgroup key={p.id} label={p.name}>
                  {providerModelIds(p).map((id) => {
                    const m = p.models.find((x) => x.id === id);
                    return (
                      <option key={id} value={encodeChoice(p.id, id)}>
                        {m?.name ?? id}
                        {m && m.price.input != null && m.price.output != null ? ` · $${m.price.input}/$${m.price.output} per 1M` : ""}
                      </option>
                    );
                  })}
                </optgroup>
              ))}
            </select>
            <Button variant="ghost" size="icon-sm" onClick={() => void loadModels()} aria-label="Reload models">
              <RefreshCw />
            </Button>
          </div>
        </Row>
        {current && !current.tools && <p className="-mt-1 mb-3 text-xs text-danger">This model cannot call tools, so ScaleSKUs data will not be available in chat.</p>}
        <Row
          label="Reasoning"
          hint={
            efforts.length
              ? "Off is fastest and cheapest and works well for most account questions. Turn it up for complex analysis."
              : "This model does not offer a reasoning setting."
          }
        >
          {efforts.length > 0 && (
            <Segmented
              value={prefs?.reasoningEffort ?? ""}
              options={[["", "Default"], ...efforts.map((e) => [e, EFFORT_LABEL[e]] as [string, string])]}
              onChange={(v) => void setPrefs({ reasoningEffort: v as ReasoningEffort | "" })}
            />
          )}
        </Row>
        <Row label="Temperature" hint="Lower = more consistent, higher = more creative. Leave on default unless you need it.">
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={prefs?.temperature ?? 0.7}
              onChange={(e) => void setPrefs({ temperature: Number(e.target.value) })}
              className="w-36 accent-[var(--accent)]"
              aria-label="Temperature"
            />
            <span className="w-16 text-sm tabular-nums text-muted">{prefs?.temperature == null ? "Default" : prefs.temperature.toFixed(2)}</span>
            {prefs?.temperature != null && (
              <Button variant="ghost" size="sm" onClick={() => void setPrefs({ temperature: null })}>
                Reset
              </Button>
            )}
          </div>
        </Row>
      </Section>

      <Section
        title="Vision model (images & scanned PDFs)"
        description="Reads images and scanned PDFs. Its description is passed to the chat model as text, so any chat model can answer questions about images."
        aside={<VisionTest prefs={prefs} />}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="mb-1.5 block font-medium">Base URL</span>
            <Input
              value={prefs?.vision.baseUrl ?? ""}
              onChange={(e) => prefs && void setPrefs({ vision: { ...prefs.vision, baseUrl: e.target.value.trim() } })}
              placeholder={provider.baseUrl}
            />
          </label>
          <label className="text-sm">
            <span className="mb-1.5 block font-medium">Model ID</span>
            <Input
              value={prefs?.vision.model ?? ""}
              onChange={(e) => prefs && void setPrefs({ vision: { ...prefs.vision, model: e.target.value.trim() } })}
              placeholder="gpt-6-luna"
              list="vision-models"
            />
            <datalist id="vision-models">
              {(sameProvider ? visionModels : []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {price(m)}
                </option>
              ))}
            </datalist>
          </label>
        </div>
        <p className="mt-2 text-xs text-muted">
          {sameProvider
            ? `Uses your ${provider.name} key. Recommended: gpt-6-luna (cheapest, reads text in screenshots accurately) or gemini-3-8-flash.`
            : "This vision model is on a different provider, so it needs its own key below."}{" "}
          Allowed hosts are set by your administrator (VISION_ALLOWED_HOSTS).
        </p>
      </Section>
      <KeyCard
        id="vision"
        title="Separate vision key (optional)"
        description={sameProvider ? `Not needed: your ${provider.name} key is used. Add one only to bill images to a different key.` : "Required for a vision model on another provider. Used only for image analysis and OCR."}
        optional={sameProvider}
      />
    </>
  );
}

/** Tests the vision model with the separate vision key if saved, otherwise the main AI key (same provider only, enforced by the server). */
function VisionTest({ prefs }: { prefs: AiPrefs | undefined }) {
  const [state, setState] = useState<{ testing?: boolean; result?: TestResult }>({});
  const run = async () => {
    if (!prefs) return;
    setState({ testing: true });
    try {
      const own = await loadSecret("vision");
      const main = await loadActiveAiKey();
      const r = await fetch("/api/connection/test", {
        method: "POST",
        headers: { "content-type": "application/json", ...(own ? { "x-vision-key": own } : {}), ...(main ? { "x-ai-key": main } : {}) },
        body: JSON.stringify({ target: "vision", model: prefs.vision.model, baseUrl: prefs.vision.baseUrl }),
      });
      const j = (await r.json().catch(() => ({ ok: false, error: "Bad response" }))) as TestResult;
      setState({ result: j });
      if (j.ok) toast.success(`Vision works — ${j.model} replied in ${j.latencyMs} ms`);
      else toast.error(j.error ?? "Vision test failed");
    } catch (e) {
      setState({ result: { ok: false, error: (e as Error).message } });
      toast.error((e as Error).message);
    }
  };
  return (
    <div className="flex items-center gap-2">
      {state.result &&
        (state.result.ok ? (
          <Badge tone="ok">
            <CheckCircle2 className="size-3" /> Works
          </Badge>
        ) : (
          <Badge tone="danger">
            <XCircle className="size-3" /> Failed
          </Badge>
        ))}
      <Button variant="outline" size="sm" onClick={() => void run()} disabled={state.testing || !prefs?.vision.model}>
        {state.testing ? <Loader2 className="animate-spin" /> : <Zap />} Test vision
      </Button>
    </div>
  );
}

function Segmented({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap rounded-full bg-paper-2 p-1">
      {options.map(([v, l]) => (
        <button key={v} onClick={() => onChange(v)} className={cn("relative rounded-full px-3 py-1.5 text-[13px] transition", value === v ? "text-ink" : "text-muted hover:text-ink")}>
          {value === v && <motion.span layoutId="seg-effort" className="absolute inset-0 rounded-full bg-surface shadow-soft" transition={{ type: "spring", stiffness: 450, damping: 32 }} />}
          <span className="relative">{l}</span>
        </button>
      ))}
    </div>
  );
}

function KeyCard({
  id,
  title,
  description,
  onChanged,
  testBody,
  optional,
}: {
  id: SecretId;
  title: string;
  description: React.ReactNode;
  onChanged?: () => void;
  /** Omit to hide the Test button (the vision key is tested from the vision section). */
  testBody?: () => Record<string, unknown>;
  optional?: boolean;
}) {
  const [info, setInfo] = useState<{ hint: string; updatedAt: number } | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [confirm, setConfirm] = useState(false);

  const refresh = useCallback(() => void secretInfo(id).then(setInfo), [id]);
  useEffect(refresh, [refresh]);

  const test = async (keyOverride?: string) => {
    if (!testBody) return null;
    setTesting(true);
    setResult(null);
    let key = keyOverride ?? (await loadSecret(id));
    try {
      if (!key) throw new Error("No key saved.");
      const r = await fetch("/api/connection/test", {
        method: "POST",
        headers: { "content-type": "application/json", "x-ai-key": key },
        body: JSON.stringify(testBody()),
      });
      key = null; // drop the plaintext reference
      const j = (await r.json().catch(() => ({ ok: false, error: "Bad response" }))) as TestResult;
      setResult(j);
      return j;
    } catch (e) {
      const j = { ok: false, error: (e as Error).message };
      setResult(j);
      return j;
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    try {
      const v = value.trim();
      await saveSecret(id, v);
      setValue("");
      setEditing(false);
      setShow(false);
      refresh();
      onChanged?.();
      toast.success("Key encrypted and saved in this browser");
      void test();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <Section
      title={title}
      description={description}
      aside={
        info === undefined ? null : info ? (
          result?.ok === false ? (
            <Badge tone="danger">
              <XCircle className="size-3" /> Failed
            </Badge>
          ) : result?.ok ? (
            <Badge tone="ok">
              <CheckCircle2 className="size-3" /> Valid
            </Badge>
          ) : (
            <Badge tone="neutral">Saved</Badge>
          )
        ) : optional ? (
          <Badge tone="neutral">Not needed</Badge>
        ) : (
          <Badge tone="warn">Not set</Badge>
        )
      }
    >
      {info && !editing ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-3 rounded-2xl bg-paper-2 px-4 py-3">
            <KeyRound className="size-4 text-accent" />
            <span className="font-mono text-sm">{info.hint}</span>
            <span className="ml-auto text-xs text-muted">Saved {timeLabel(info.updatedAt)}</span>
          </div>
          <div className="flex gap-2">
            {testBody && (
              <Button variant="primary" size="md" onClick={() => void test()} disabled={testing}>
                {testing ? <Loader2 className="animate-spin" /> : <Zap />} Test
              </Button>
            )}
            <Button variant="outline" onClick={() => setEditing(true)}>
              Replace
            </Button>
            <Button variant="danger-ghost" size="icon" onClick={() => setConfirm(true)} aria-label="Remove key">
              <Trash2 />
            </Button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <div className="relative flex-1">
            <Input
              type={show ? "text" : "password"}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Paste your API key"
              autoComplete="off"
              spellCheck={false}
              className="pr-11 font-mono"
              aria-label={`${title} API key`}
            />
            <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink" aria-label={show ? "Hide key" : "Show key"}>
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          <Button type="submit" variant="primary" disabled={!value.trim()}>
            Save key
          </Button>
          {info && (
            <Button
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setValue("");
              }}
            >
              Cancel
            </Button>
          )}
        </form>
      )}

      <AnimatePresence>
        {result && (
          <motion.div
            initial={{ opacity: 0, y: -6, height: 0 }}
            animate={{ opacity: 1, y: 0, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className={cn("mt-3 overflow-hidden rounded-2xl px-4 py-3 text-sm", result.ok ? "bg-ok/10 text-ok" : "bg-danger/10 text-danger")}
          >
            {result.ok
              ? `Connection works — ${result.model}${result.contextLength ? ` (${Math.round(result.contextLength / 1000)}K context)` : ""} replied in ${result.latencyMs} ms.`
              : result.error}
          </motion.div>
        )}
      </AnimatePresence>

      <Modal open={confirm} onOpenChange={setConfirm} title="Remove this key?" description="The encrypted key is deleted from this browser. You can add it again any time.">
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={async () => {
              await removeSecret(id);
              setConfirm(false);
              setResult(null);
              refresh();
              onChanged?.();
              toast("Key removed");
            }}
          >
            Remove
          </Button>
        </div>
      </Modal>
    </Section>
  );
}
