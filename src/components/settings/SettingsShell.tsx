"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { ArrowLeft, Brain, HardDrive, KeyRound, Plug, Shield, SlidersHorizontal } from "lucide-react";
import { AppProvider } from "@/components/chat/AppContext";
import { Wordmark } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/settings", label: "General", icon: SlidersHorizontal },
  { href: "/settings/ai", label: "AI Provider", icon: KeyRound },
  { href: "/settings/memory", label: "Memory", icon: Brain },
  { href: "/settings/google", label: "Google Drive & Sheets", icon: HardDrive },
  { href: "/settings/mcp", label: "MCP Connections", icon: Plug },
  { href: "/settings/privacy", label: "Privacy & Data", icon: Shield },
];

export function SettingsShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <AppProvider>
      <div className="h-dvh overflow-y-auto bg-paper">
        <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 md:flex-row md:gap-10 md:px-8 md:py-10">
          <aside className="shrink-0 md:sticky md:top-10 md:h-fit md:w-56">
            <Link href="/" className="mb-6 inline-flex items-center gap-2 rounded-full px-2 py-1 text-sm text-muted transition hover:-translate-x-0.5 hover:text-ink">
              <ArrowLeft className="size-4" /> Back to chat
            </Link>
            <div className="mb-5 hidden px-2 md:block">
              <Wordmark />
            </div>
            <nav className="flex gap-1 overflow-x-auto md:flex-col" aria-label="Settings">
              {NAV.map((n) => {
                const active = path === n.href;
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    className={cn(
                      "relative flex shrink-0 items-center gap-2.5 rounded-full px-3.5 py-2 text-sm transition-colors",
                      active ? "text-ink" : "text-muted hover:text-ink",
                    )}
                  >
                    {active && (
                      <motion.span layoutId="settings-pill" className="absolute inset-0 rounded-full bg-paper-3" transition={{ type: "spring", stiffness: 420, damping: 34 }} />
                    )}
                    <n.icon className="relative size-4" />
                    <span className="relative">{n.label}</span>
                  </Link>
                );
              })}
            </nav>
          </aside>
          <motion.main key={path} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.34, 1.3, 0.64, 1] }} className="min-w-0 flex-1 pb-16">
            {children}
          </motion.main>
        </div>
      </div>
    </AppProvider>
  );
}

export function PageTitle({ title, description }: { title: string; description?: string }) {
  return (
    <div className="mb-8">
      <h1 className="font-display text-3xl tracking-wide md:text-4xl">{title}</h1>
      {description && <p className="mt-2 max-w-2xl text-sm text-muted">{description}</p>}
    </div>
  );
}

export function Section({ title, description, children, aside }: { title: string; description?: React.ReactNode; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="mb-6 rounded-3xl border border-line bg-surface p-5 md:p-6">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {description && <div className="mt-1 text-sm text-muted">{description}</div>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-t border-line py-4 first:border-t-0 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
