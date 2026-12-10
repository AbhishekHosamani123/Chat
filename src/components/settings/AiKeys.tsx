"use client";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Plus, Trash2, XCircle, Zap } from "lucide-react";
import { toast } from "sonner";
import { Section } from "@/components/settings/SettingsShell";
import { Button } from "@/components/ui/button";
import { Badge, Input, Modal } from "@/components/ui/primitives";
import { addAiKey, clearAiKeyStatus, FAILOVER_CODES, listAiKeys, loadSecret, markAiKey, removeSecret, setActiveAiKey, type AiKeyInfo, type SecretId } from "@/lib/client/vault";
import { timeLabel } from "@/lib/utils";

type TestResult = { ok: boolean; error?: string; latencyMs?: number; model?: string; code?: string };
type Provider = { name: string; baseUrl: string; keysUrl: string };

const STATUS_LABEL: Record<string, string> = {
  rate_limited: "Limit reached",
  billing: "Out of credit",
  invalid_key: "Rejected",
  forbidden: "Not allowed",
};

/**
 * The employee's AI keys. As many as they like; chat uses the key "in use" and automatically moves to
 * the next one when the provider says a key hit its limit, ran out of credit or was rejected.
 */
export function AiKeys({ provider, testBody, onChanged }: { provider: Provider; testBody: () => Record<string, unknown>; onChanged?: () => void }) {
  const keys = useLiveQuery(listAiKeys, []);
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<SecretId | null>(null);
  const [results, setResults] = useState<Record<string, TestResult>>({});
  const [confirm, setConfirm] = useState<AiKeyInfo | null>(null);

  const test = async (id: SecretId) => {
    setTesting(id);
    let key = await loadSecret(id);
    try {
      if (!key) throw new Error("This key can no longer be read. Remove it and add it again.");
      const r = await fetch("/api/connection/test", { method: "POST", headers: { "content-type": "application/json", "x-ai-key": key }, body: JSON.stringify(testBody()) });
      key = null; // drop the plaintext reference
      const j = (await r.json().catch(() => ({ ok: false, error: "Bad response" }))) as TestResult;
      if (j.ok) await clearAiKeyStatus(id);
      // Only provider verdicts about the key itself (not ATIL's own test rate limit) are remembered.
      else if (j.code && FAILOVER_CODES.has(j.code)) await markAiKey(id, { ok: false, code: j.code, message: j.error ?? j.code });
      setResults((s) => ({ ...s, [id]: j }));
    } catch (e) {
      setResults((s) => ({ ...s, [id]: { ok: false, error: (e as Error).message } }));
    } finally {
      setTesting(null);
    }
  };

  const add = async () => {
    setBusy(true);
    try {
      const id = await addAiKey(value);
      setValue("");
      setShow(false);
      setAdding(false);
      toast.success("Key encrypted and saved in this browser");
      onChanged?.();
      void test(id);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const showForm = adding || keys?.length === 0;
  const count = keys?.length ?? 0;

  return (
    <Section
      title={`${provider.name} API keys`}
      description={
        <>
          Create keys at{" "}
          <a href={provider.keysUrl} target="_blank" rel="noreferrer" className="font-medium text-ink underline decoration-line-strong underline-offset-2 hover:decoration-accent">
            {provider.keysUrl.replace(/^https?:\/\//, "")}
          </a>
          . Add as many as you like: when one hits its limit, runs out of credit or is rejected, Rohit AI automatically switches to the next and keeps using the one that works. The
          same keys are used for images.
        </>
      }
      aside={keys === undefined ? null : count ? <Badge tone="ok">{count === 1 ? "1 key" : `${count} keys`}</Badge> : <Badge tone="warn">Not set</Badge>}
    >
      {count > 0 && (
        <ul className="flex flex-col gap-2">
          {keys!.map((k, i) => {
            const r = results[k.id];
            const problem = k.status ? STATUS_LABEL[k.status.code] ?? "Error" : null;
            return (
              <li key={k.id} className="rounded-2xl bg-paper-2 px-4 py-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
                    <KeyRound className="size-4 shrink-0 text-accent" />
                    <span className="text-sm font-medium">Key {i + 1}</span>
                    <span className="font-mono text-sm text-ink-2">{k.hint}</span>
                    {k.active && <Badge tone="accent">In use</Badge>}
                    {problem ? (
                      <Badge tone={k.status!.code === "rate_limited" ? "warn" : "danger"}>
                        <XCircle className="size-3" /> {problem} · {timeLabel(k.status!.at)}
                      </Badge>
                    ) : r?.ok ? (
                      <Badge tone="ok">
                        <CheckCircle2 className="size-3" /> Valid
                      </Badge>
                    ) : null}
                    <span className="text-xs text-muted sm:ml-auto">Added {timeLabel(k.addedAt)}</span>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button variant="outline" size="sm" onClick={() => void test(k.id)} disabled={testing !== null}>
                      {testing === k.id ? <Loader2 className="animate-spin" /> : <Zap />} Test
                    </Button>
                    {!k.active && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          await setActiveAiKey(k.id);
                          toast(`Key ${i + 1} is now in use`);
                        }}
                      >
                        Use this
                      </Button>
                    )}
                    <Button variant="danger-ghost" size="icon-sm" onClick={() => setConfirm(k)} aria-label={`Remove key ${i + 1}`}>
                      <Trash2 />
                    </Button>
                  </div>
                </div>
                {r && !r.ok && <p className="mt-2 text-sm text-danger">{r.error}</p>}
                {r?.ok && <p className="mt-2 text-sm text-ok">{`Connection works — ${r.model} replied in ${r.latencyMs} ms.`}</p>}
              </li>
            );
          })}
        </ul>
      )}

      {showForm ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
          className={count ? "mt-3 flex flex-col gap-2 sm:flex-row" : "flex flex-col gap-2 sm:flex-row"}
        >
          <div className="relative flex-1">
            <Input
              type={show ? "text" : "password"}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={count ? "Paste another API key" : "Paste your API key"}
              autoComplete="off"
              spellCheck={false}
              className="pr-11 font-mono"
              aria-label={`${provider.name} API key`}
              autoFocus={adding}
            />
            <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink" aria-label={show ? "Hide key" : "Show key"}>
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          <Button type="submit" variant="primary" disabled={!value.trim() || busy}>
            {busy ? <Loader2 className="animate-spin" /> : null} Save key
          </Button>
          {count > 0 && (
            <Button
              variant="ghost"
              onClick={() => {
                setAdding(false);
                setValue("");
              }}
            >
              Cancel
            </Button>
          )}
        </form>
      ) : (
        <Button variant="outline" className="mt-3" onClick={() => setAdding(true)}>
          <Plus /> Add another key
        </Button>
      )}

      <Modal
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Remove key ${confirm?.hint ?? ""}?`}
        description="The encrypted key is deleted from this browser. You can add it again any time."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={async () => {
              if (!confirm) return;
              await removeSecret(confirm.id);
              setResults((s) => {
                const n = { ...s };
                delete n[confirm.id];
                return n;
              });
              setConfirm(null);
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
