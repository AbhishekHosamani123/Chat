"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { ArrowRight, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import { Wordmark } from "@/components/brand/Logo";
import { SplitWords } from "@/components/motion/SplitWords";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/primitives";

type Cfg = { mode: "oidc" | "password" | "passcode" | "dev" | "anonymous" | null; providerName: string; problem: string | null };

function safeNext(n?: string) {
  return n && n.startsWith("/") && !n.startsWith("//") ? n : "/";
}

export function LoginCard({ error, next }: { error?: string; next?: string }) {
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(error ?? null);

  useEffect(() => {
    fetch("/api/auth/config")
      .then((r) => r.json())
      .then(setCfg)
      .catch(() => setErr("Could not reach the server."));
  }, []);

  const passcode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/auth/passcode", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, code }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) window.location.href = safeNext(next);
    else setErr(j.error ?? "Sign-in failed.");
  };

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/auth/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      setPassword("");
      window.location.href = safeNext(next);
      return;
    }
    setBusy(false);
    setErr(j.error ?? "Sign-in failed.");
  };

  const dev = async () => {
    setBusy(true);
    const r = await fetch("/api/auth/dev", { method: "POST" });
    if (r.ok) window.location.href = safeNext(next);
    else {
      setBusy(false);
      setErr("Development sign-in is not available.");
    }
  };

  return (
    <div className="relative grid min-h-dvh place-items-center overflow-hidden bg-paper px-4 grain">
      <div aria-hidden className="orb pointer-events-none absolute -left-24 top-10 size-[30rem] rounded-full bg-[radial-gradient(circle,var(--accent-soft)_0%,transparent_65%)] blur-2xl" />
      <div aria-hidden className="orb pointer-events-none absolute -right-20 bottom-0 size-[26rem] rounded-full bg-[radial-gradient(circle,var(--blush)_0%,transparent_70%)] blur-2xl [animation-delay:-4s]" />

      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.8, ease: [0.34, 1.56, 0.64, 1] }}
        className="relative z-10 w-full max-w-[420px] rounded-[32px] border border-line bg-surface/90 p-8 shadow-lift backdrop-blur"
      >
        <Wordmark />
        <SplitWords as="h1" text="Welcome back." className="mt-8 justify-start font-display text-4xl tracking-wide" />
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.4 }} className="mt-2 text-sm text-muted">
          The AI workspace for the ScaleSKUs client accounts team. Sign in to continue.
        </motion.p>

        <div className="mt-7 space-y-3">
          {!cfg && (
            <div className="flex h-12 items-center justify-center">
              <Loader2 className="size-5 animate-spin text-muted" />
            </div>
          )}
          {cfg?.problem && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-ink-2">
              <p className="font-medium">Sign-in is not configured yet</p>
              <p className="mt-1 text-muted">{cfg.problem} See README → “Employee authentication”.</p>
            </div>
          )}
          {cfg?.mode === "oidc" && (
            <a href={`/api/auth/login?next=${encodeURIComponent(safeNext(next))}`} className="block">
              <Button variant="ink" size="lg" className="w-full">
                <ShieldCheck /> Continue with {cfg.providerName}
                <ArrowRight className="ml-auto" />
              </Button>
            </a>
          )}
          {cfg?.mode === "password" && (
            <form onSubmit={signIn} className="space-y-3">
              <Input
                required
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                aria-label="Username"
              />
              <Input type="password" required autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Password" />
              <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <LockKeyhole />} Sign in
              </Button>
              <p className="text-center text-xs text-muted">Forgot your password? Ask your team lead to reset it.</p>
            </form>
          )}
          {cfg?.mode === "passcode" && (
            <form onSubmit={passcode} className="space-y-3">
              <Input type="email" required autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Work email" />
              <Input type="password" required autoComplete="current-password" placeholder="Employee access code" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Access code" />
              <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <LockKeyhole />} Sign in
              </Button>
            </form>
          )}
          {cfg?.mode === "dev" && (
            <>
              <Button variant="primary" size="lg" className="w-full" onClick={dev} disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <ArrowRight />} Continue (local development)
              </Button>
              <p className="text-center text-xs text-muted">AUTH_MODE=dev — disabled automatically in production builds.</p>
            </>
          )}
          {cfg?.mode === "anonymous" && (
            <>
              <div className="rounded-2xl border border-line bg-surface/70 p-4 text-sm text-ink-2">
                <p className="font-medium">You are browsing without an account</p>
                <p className="mt-1 text-muted">Your chats and API keys stay in this browser — no sign-in needed.</p>
              </div>
              <Link href="/" className="block">
                <Button variant="primary" size="lg" className="w-full">
                  Go to the workspace
                  <ArrowRight className="ml-auto" />
                </Button>
              </Link>
            </>
          )}
          {err && (
            <motion.p initial={{ x: 0 }} animate={{ x: [0, -6, 6, -3, 3, 0] }} className="rounded-2xl bg-danger/10 px-4 py-2.5 text-sm text-danger" role="alert">
              {err}
            </motion.p>
          )}
        </div>
      </motion.div>
    </div>
  );
}
