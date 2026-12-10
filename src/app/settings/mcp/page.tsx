"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, ChevronDown, Loader2, Lock, Plug, PlugZap, RefreshCw, ShieldAlert, Unplug, Zap } from "lucide-react";
import { toast } from "sonner";
import { PageTitle, Row, Section } from "@/components/settings/SettingsShell";
import { useApp } from "@/components/chat/AppContext";
import { Button } from "@/components/ui/button";
import { Badge, Toggle } from "@/components/ui/primitives";
import { setPrefs, usePrefs } from "@/lib/client/settings";
import { cn, timeLabel } from "@/lib/utils";

type Tools = { tools: { name: string; title: string | null; description: string }[]; blocked: { name: string; reason: string }[] };

export default function McpSettingsPage() {
  return (
    <Suspense>
      <McpSettings />
    </Suspense>
  );
}

function McpSettings() {
  const { mcp, refreshMcp } = useApp();
  const prefs = usePrefs();
  const sp = useSearchParams();
  const router = useRouter();
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; error?: string; latencyMs?: number; permittedCount?: number; blockedCount?: number } | null>(null);
  const [tools, setTools] = useState<Tools | null>(null);
  const [toolsErr, setToolsErr] = useState<string | null>(null);
  const [loadingTools, setLoadingTools] = useState(false);
  const [showBlocked, setShowBlocked] = useState(false);

  useEffect(() => {
    const err = sp.get("error");
    if (err) toast.error(err, { duration: 8000 });
    if (sp.get("connected")) toast.success("ScaleSKUs connected");
    if (err || sp.get("connected")) router.replace("/settings/mcp");
  }, [sp, router]);

  const runTest = async () => {
    setTesting(true);
    const r = await fetch("/api/mcp/test", { method: "POST" });
    const j = await r.json().catch(() => ({ ok: false, error: "Bad response" }));
    setTest(j);
    setTesting(false);
    refreshMcp();
    if (j.ok) void loadTools();
  };

  const loadTools = async () => {
    setLoadingTools(true);
    setToolsErr(null);
    const r = await fetch("/api/mcp/tools");
    const j = await r.json().catch(() => ({}));
    if (r.ok) setTools(j);
    else setToolsErr(j.error ?? "Could not list tools.");
    setLoadingTools(false);
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch tools when connection becomes known
    if (mcp?.connected && !tools) void loadTools();
  }, [mcp?.connected]); // eslint-disable-line react-hooks/exhaustive-deps

  const disconnect = async () => {
    await fetch("/api/mcp/disconnect", { method: "POST" });
    setTools(null);
    setTest(null);
    refreshMcp();
    toast("ScaleSKUs disconnected");
  };

  const status = !mcp ? null : !mcp.configured ? "unconfigured" : mcp.connected ? "connected" : "disconnected";

  return (
    <>
      <PageTitle
        title="MCP Connections"
        description="Connect Rohit AI to ScaleSKUs through the Model Context Protocol. You sign in to your own ScaleSKUs account, so you only ever see the Amazon accounts you already have access to."
      />

      <Section
        title="ScaleSKUs"
        description="Amazon Ads, Seller Central and Vendor Central data · read-only access"
        aside={
          status === "connected" ? (
            <Badge tone="ok">
              <span className="relative flex size-2">
                <span className="absolute inset-0 animate-ping rounded-full bg-ok/60" />
                <span className="relative size-2 rounded-full bg-ok" />
              </span>
              Connected
            </Badge>
          ) : status === "disconnected" ? (
            <Badge tone="neutral">Disconnected</Badge>
          ) : status === "unconfigured" ? (
            <Badge tone="warn">Not configured</Badge>
          ) : (
            <Loader2 className="size-4 animate-spin text-muted" />
          )
        }
      >
        {status === "unconfigured" && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-ink-2">
            <p className="font-medium">The server has no ScaleSKUs endpoint configured.</p>
            <p className="mt-1 text-muted">
              An administrator must set <code className="rounded bg-paper-3 px-1">SCALESKUS_BASE_URL</code> (for example the ScaleSKUs app URL; the MCP endpoint is <code className="rounded bg-paper-3 px-1">/mcp</code>) and restart Rohit AI. See README → “ScaleSKUs MCP”.
            </p>
          </div>
        )}

        {mcp?.configured && (
          <>
            <Row label="Endpoint" hint="Streamable HTTP · OAuth 2.1 + PKCE">
              <code className="rounded-full bg-paper-2 px-3 py-1 text-xs">{mcp.endpoint}</code>
            </Row>
            <Row label="Permissions requested" hint="Rohit AI never requests write access (mcp:actions).">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-paper-2 px-3 py-1 text-xs">
                <Lock className="size-3" /> {mcp.scope}
              </span>
            </Row>
            {mcp.connected && (
              <>
                <Row label="Server" hint={mcp.connectedAt ? `Connected ${timeLabel(mcp.connectedAt)}` : undefined}>
                  <span className="text-sm text-muted">{mcp.server?.name ? `${mcp.server.name} ${mcp.server.version ?? ""}` : "Run a test to load server info"}</span>
                </Row>
                <Row label="Last successful connection">
                  <span className="text-sm text-muted">{mcp.lastOk ? timeLabel(mcp.lastOk) : "—"}</span>
                </Row>
                <Row label="Use ScaleSKUs in chats" hint="When on, the AI can decide to call ScaleSKUs tools to answer your questions.">
                  <Toggle checked={!!prefs?.useScaleskus} onCheckedChange={(v) => void setPrefs({ useScaleskus: v })} />
                </Row>
              </>
            )}

            <div className="mt-5 flex flex-wrap gap-2">
              {!mcp.connected ? (
                <a href="/api/mcp/connect">
                  <Button variant="primary">
                    <Plug /> Connect ScaleSKUs
                  </Button>
                </a>
              ) : (
                <>
                  <Button variant="primary" onClick={() => void runTest()} disabled={testing}>
                    {testing ? <Loader2 className="animate-spin" /> : <Zap />} Test connection
                  </Button>
                  <a href="/api/mcp/connect">
                    <Button variant="outline">
                      <PlugZap /> Reconnect
                    </Button>
                  </a>
                  <Button variant="danger-ghost" onClick={() => void disconnect()}>
                    <Unplug /> Disconnect
                  </Button>
                </>
              )}
            </div>

            <AnimatePresence>
              {test && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className={cn("mt-4 overflow-hidden rounded-2xl px-4 py-3 text-sm", test.ok ? "bg-ok/10 text-ok" : "bg-danger/10 text-danger")}
                >
                  {test.ok ? `Connected in ${test.latencyMs} ms — ${test.permittedCount} read-only tools available, ${test.blockedCount} blocked by ATIL policy.` : test.error}
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}
      </Section>

      {mcp?.connected && (
        <Section
          title="Available tools"
          description="Discovered from ScaleSKUs. Only tools the server marks read-only are enabled; anything that could change campaigns, budgets or listings is blocked."
          aside={
            <Button variant="ghost" size="icon-sm" onClick={() => void loadTools()} aria-label="Refresh tools">
              {loadingTools ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            </Button>
          }
        >
          {toolsErr && <p className="text-sm text-danger">{toolsErr}</p>}
          {!tools && !toolsErr && <p className="text-sm text-muted">Loading tools…</p>}
          {tools && (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                {tools.tools.map((t, i) => (
                  <motion.div
                    key={t.name}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: Math.min(i * 0.015, 0.4) }}
                    className="rounded-2xl border border-line p-3 transition hover:border-line-strong"
                    title={t.description}
                  >
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="size-3.5 shrink-0 text-ok" />
                      <span className="truncate font-mono text-xs font-medium">{t.name}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-muted">{t.title ?? t.description}</p>
                  </motion.div>
                ))}
              </div>
              {tools.blocked.length > 0 && (
                <div className="mt-4">
                  <button onClick={() => setShowBlocked((s) => !s)} className="flex items-center gap-2 text-sm text-muted hover:text-ink">
                    <ShieldAlert className="size-4" /> {tools.blocked.length} tools blocked by ATIL policy
                    <ChevronDown className={cn("size-4 transition", showBlocked && "rotate-180")} />
                  </button>
                  <AnimatePresence>
                    {showBlocked && (
                      <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="mt-2 overflow-hidden text-xs text-muted">
                        {tools.blocked.map((b) => (
                          <li key={b.name} className="flex justify-between gap-4 border-t border-line py-1.5">
                            <span className="font-mono">{b.name}</span>
                            <span>{b.reason}</span>
                          </li>
                        ))}
                      </motion.ul>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </>
          )}
        </Section>
      )}
    </>
  );
}
