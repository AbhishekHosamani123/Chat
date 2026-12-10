"use client";
import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, FileSpreadsheet, HardDrive, Loader2, Lock, Plug, PlugZap, ShieldCheck, Unplug, Zap } from "lucide-react";
import { toast } from "sonner";
import { PageTitle, Row, Section } from "@/components/settings/SettingsShell";
import { useApp } from "@/components/chat/AppContext";
import { Button } from "@/components/ui/button";
import { Badge, Toggle } from "@/components/ui/primitives";
import { setPrefs, usePrefs } from "@/lib/client/settings";
import { cn, timeLabel } from "@/lib/utils";

const CAPABILITIES = [
  { name: "Drive Search & Read", desc: "Search files and read Google Sheets, .xlsx, .csv, Google Docs, PDFs, and Word files from Drive." },
  { name: "Sheets Read & Formulas", desc: "Inspect tabs, read ranges, and inspect live formulas across any Google Sheet." },
  { name: "Sheets Create & Update", desc: "Create multi-tab Google Sheets, append/update rows with formulas, format headers, and auto-resize." },
  { name: "Heavy Excel Engine", desc: "Run exact filtering, pivot tables, VLOOKUP/joins, currency cleaning, and 20k-row exports." },
];

export default function GoogleSettingsPage() {
  return (
    <Suspense>
      <GoogleSettings />
    </Suspense>
  );
}

function GoogleSettings() {
  const { google, refreshGoogle } = useApp();
  const prefs = usePrefs();
  const sp = useSearchParams();
  const router = useRouter();
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; error?: string; latencyMs?: number; email?: string | null; canWrite?: boolean } | null>(null);
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "http://localhost:3000",
  );

  useEffect(() => {
    const err = sp.get("error");
    if (err) toast.error(err, { duration: 8000 });
    if (sp.get("connected")) toast.success("Google Drive & Sheets connected");
    if (err || sp.get("connected")) {
      refreshGoogle();
      router.replace("/settings/google");
    }
  }, [sp, router, refreshGoogle]);

  const runTest = async () => {
    setTesting(true);
    const r = await fetch("/api/google/test", { method: "POST" });
    const j = await r.json().catch(() => ({ ok: false, error: "Bad response" }));
    setTest(j);
    setTesting(false);
    refreshGoogle();
  };

  const disconnect = async () => {
    await fetch("/api/google/disconnect", { method: "POST" });
    setTest(null);
    refreshGoogle();
    toast("Google Drive & Sheets disconnected");
  };

  const status = !google ? null : !google.configured ? "unconfigured" : google.connected ? "connected" : "disconnected";

  return (
    <>
      <PageTitle
        title="Google Drive & Sheets"
        description="Connect your Google account so Rohit AI can browse Google Drive, analyze large Google Sheets & Excel files, run pivot tables and VLOOKUP joins, and create or update Google Sheets."
      />

      <Section
        title="Google Account"
        description="OAuth 2.0 + PKCE · tokens stay encrypted in your httpOnly session cookie"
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
            <p className="font-medium">Google OAuth credentials are not configured on the server yet.</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-xs text-muted">
              <li>
                In <strong>Google Cloud Console</strong>, enable <strong>Google Drive API</strong> and <strong>Google Sheets API</strong>.
              </li>
              <li>
                Create an <strong>OAuth 2.0 Client ID</strong> (Web application) and add this Authorized redirect URI:
                <div className="mt-1">
                  <code className="rounded bg-paper-3 px-2 py-0.5 text-ink">{origin}/api/google/callback</code>
                </div>
              </li>
              <li>
                Set <code className="rounded bg-paper-3 px-1">GOOGLE_CLIENT_ID</code> and <code className="rounded bg-paper-3 px-1">GOOGLE_CLIENT_SECRET</code> in <code className="rounded bg-paper-3 px-1">.env.local</code> (or Cloudflare Workers secrets) and restart the server.
              </li>
            </ol>
          </div>
        )}

        {google?.configured && (
          <>
            {google.connected && (
              <>
                <Row label="Connected account" hint={google.connectedAt ? `Connected ${timeLabel(google.connectedAt)}` : undefined}>
                  <span className="text-sm font-medium">{google.email || google.name || "Google User"}</span>
                </Row>
                <Row label="Access level" hint="Controls whether Rohit AI can create and edit Google Sheets.">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-paper-2 px-3 py-1 text-xs">
                    {google.canWrite ? <ShieldCheck className="size-3.5 text-ok" /> : <Lock className="size-3.5" />}
                    {google.canWrite ? "Drive Read + Sheets Read/Write" : "Read-only"}
                  </span>
                </Row>
                <Row label="Last verified">
                  <span className="text-sm text-muted">{google.lastOk ? timeLabel(google.lastOk) : "—"}</span>
                </Row>
                <Row label="Use Google Drive & Sheets in chats" hint="When on, Rohit AI can search your Drive and read/analyze your Google Sheets.">
                  <Toggle checked={prefs?.useGoogle !== false} onCheckedChange={(v) => void setPrefs({ useGoogle: v })} />
                </Row>
                {google.canWrite && (
                  <Row label="Allow creating & editing Google Sheets" hint="When off, Rohit AI can only read your Drive and Sheets (read-only mode).">
                    <Toggle checked={prefs?.googleWrite !== false} onCheckedChange={(v) => void setPrefs({ googleWrite: v })} />
                  </Row>
                )}
              </>
            )}

            <div className="mt-5 flex flex-wrap gap-2">
              {!google.connected ? (
                <>
                  <a href="/api/google/connect">
                    <Button variant="primary">
                      <Plug /> Connect Google Drive & Sheets
                    </Button>
                  </a>
                  {!google.readOnlyEnv && (
                    <a href="/api/google/connect?mode=readonly">
                      <Button variant="outline">
                        <Lock /> Connect Read-Only
                      </Button>
                    </a>
                  )}
                </>
              ) : (
                <>
                  <Button variant="primary" onClick={() => void runTest()} disabled={testing}>
                    {testing ? <Loader2 className="animate-spin" /> : <Zap />} Test connection
                  </Button>
                  <a href="/api/google/connect">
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
                  {test.ok ? `Connected as ${test.email ?? "Google user"} in ${test.latencyMs} ms.` : test.error}
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}
      </Section>

      <Section
        title="Heavy Excel & Sheets Capabilities"
        description="Built-in deterministic spreadsheet engine that works on both Google Sheets and uploaded .xlsx / .csv files."
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {CAPABILITIES.map((c) => (
            <div key={c.name} className="rounded-2xl border border-line p-3.5">
              <div className="flex items-center gap-2 text-sm font-medium">
                {c.name.includes("Excel") ? <FileSpreadsheet className="size-4 text-accent" /> : <HardDrive className="size-4 text-accent" />}
                <span>{c.name}</span>
                <CheckCircle2 className="ml-auto size-3.5 text-ok" />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">{c.desc}</p>
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}
