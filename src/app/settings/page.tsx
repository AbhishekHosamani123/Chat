"use client";
import { useEffect, useState } from "react";
import { LogOut, Monitor, Moon, Sun } from "lucide-react";
import { toast } from "sonner";
import { PageTitle, Row, Section } from "@/components/settings/SettingsShell";
import { useApp } from "@/components/chat/AppContext";
import { Button } from "@/components/ui/button";
import { TextArea, Toggle } from "@/components/ui/primitives";
import { setPrefs, usePrefs } from "@/lib/client/settings";
import { useTheme } from "@/lib/client/theme";
import { cn } from "@/lib/utils";

const BUDGETS = [
  { v: 24_000, label: "Lean · 24K" },
  { v: 64_000, label: "Balanced · 64K" },
  { v: 128_000, label: "Long · 128K" },
  { v: 400_000, label: "Max · 400K" },
];

export default function GeneralSettings() {
  const { me } = useApp();
  const [theme, setTheme] = useTheme();
  const prefs = usePrefs();
  const [instr, setInstr] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load saved value once
    if (prefs) setInstr(prefs.customInstructions);
  }, [prefs?.customInstructions]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageTitle title="General" description="Your profile, appearance and how ATIL AI responds." />
      <Section title="Profile">
        <Row label="Signed in as" hint={[me?.name, me?.role || me?.email].filter(Boolean).join(" · ")}>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              window.location.href = "/login";
            }}
          >
            <LogOut /> Sign out
          </Button>
        </Row>
      </Section>

      <Section title="Appearance">
        <Row label="Theme" hint="Light, dark, or follow your system.">
          <div className="flex rounded-full bg-paper-2 p-1">
            {(
              [
                ["light", Sun, "Light"],
                ["dark", Moon, "Dark"],
                ["system", Monitor, "System"],
              ] as const
            ).map(([t, Icon, label]) => (
              <button
                key={t}
                onClick={() => setTheme(t)}
                className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm transition", theme === t ? "bg-surface text-ink shadow-soft" : "text-muted hover:text-ink")}
              >
                <Icon className="size-3.5" /> {label}
              </button>
            ))}
          </div>
        </Row>
      </Section>

      <Section
        title="Web search & research"
        description="Off by default. When on, ATIL AI decides by itself when to use them from your question — no buttons in the chat."
      >
        <Row label="Web search" hint="Searches the internet and reads pages for current information: jobs, news, prices, links. Answers include sources.">
          <Toggle checked={!!prefs?.useWeb} onCheckedChange={(v) => void setPrefs(v ? { useWeb: true } : { useWeb: false, useResearch: false })} />
        </Row>
        <Row
          label="Deep Research"
          hint={prefs?.useWeb ? "For research and comparison questions: many searches and pages, then a cited report. Slower and uses more API credits." : "Turn on Web search first."}
        >
          <Toggle checked={!!prefs?.useWeb && !!prefs?.useResearch} disabled={!prefs?.useWeb} onCheckedChange={(v) => void setPrefs({ useResearch: v })} />
        </Row>
      </Section>

      <Section title="Custom instructions" description="Added to every conversation — e.g. your role, preferred tone or output format. Stored only in this browser.">
        <TextArea rows={5} maxLength={4000} value={instr} onChange={(e) => setInstr(e.target.value)} placeholder="I manage Amazon ads for ATIL clients. Prefer concise answers with tables." />
        <div className="mt-3 flex items-center justify-between">
          <span className="text-xs text-muted">{instr.length}/4000</span>
          <Button
            variant="ink"
            size="sm"
            disabled={!prefs || instr === prefs.customInstructions}
            onClick={async () => {
              await setPrefs({ customInstructions: instr });
              toast.success("Instructions saved");
            }}
          >
            Save
          </Button>
        </div>
      </Section>

      <Section
        title="Context window"
        description="Your full history stays in this browser. Each message sends a rolling summary plus the most recent messages up to this budget — larger budgets remember more verbatim but use more of your API credits."
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {BUDGETS.map((b) => (
            <button
              key={b.v}
              onClick={() => void setPrefs({ contextBudget: b.v })}
              className={cn(
                "rounded-2xl border px-3 py-3 text-sm transition duration-300 ease-[var(--ease-spring)] hover:-translate-y-0.5",
                prefs?.contextBudget === b.v ? "border-accent bg-accent-soft font-medium text-accent" : "border-line hover:border-line-strong",
              )}
            >
              {b.label}
            </button>
          ))}
        </div>
      </Section>
    </>
  );
}
