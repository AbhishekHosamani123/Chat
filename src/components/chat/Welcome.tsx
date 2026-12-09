"use client";
import Link from "next/link";
import { motion } from "motion/react";
import { BarChart3, FileSearch, KeyRound, Megaphone, PenLine, TrendingDown } from "lucide-react";
import { SplitWords } from "@/components/motion/SplitWords";

const SUGGESTIONS = [
  { icon: Megaphone, title: "Review a client's campaigns", prompt: "List my client accounts, then show the active campaigns for the client I pick.", tools: true },
  { icon: BarChart3, title: "Client performance, last 30 days", prompt: "Analyze a client's ad performance over the last 30 days: spend, sales, ACoS, ROAS and the key trends.", tools: true },
  { icon: TrendingDown, title: "Find wasted ad spend", prompt: "Find search terms and keywords with high spend and no sales for a client, and suggest negatives to review.", tools: true },
  { icon: FileSearch, title: "Summarize a client report", prompt: "Summarize the attached client report in 5 bullet points, then list the action items.", tools: false },
  { icon: PenLine, title: "Draft a client update", prompt: "Draft a concise, professional email to a client explaining this week's campaign results and next steps.", tools: false },
];

export function Welcome({ name, hasKey, onPick }: { name?: string; hasKey: boolean | undefined; onPick: (prompt: string) => void }) {
  const first = name?.split(/[\s@.]/)[0];
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center px-4 pb-4">
      {/* floating glow orb (template hero) */}
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-[18%] -z-0 size-[28rem] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,var(--accent-soft)_0%,transparent_65%)] blur-2xl orb" />
      <div aria-hidden className="pointer-events-none absolute left-[62%] top-[30%] -z-0 size-64 rounded-full bg-[radial-gradient(circle,var(--blush)_0%,transparent_70%)] blur-2xl orb [animation-delay:-3s]" />

      <div className="relative z-10 flex flex-col items-center text-center">
        {first && (
          <motion.p
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="mb-3 rounded-full border border-line bg-surface/70 px-3.5 py-1 text-sm text-muted backdrop-blur"
          >
            Hi {first[0].toUpperCase() + first.slice(1)} <span className="inline-block origin-[70%_70%] animate-[wave_2.4s_ease-in-out_1s_2]">👋</span>
          </motion.p>
        )}
        <SplitWords text="How can I help you today?" className="font-display text-[2.1rem] leading-[1.05] tracking-wide sm:text-5xl" delay={0.1} />

        {hasKey === false && (
          <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.6, type: "spring", stiffness: 300, damping: 20 }} className="mt-6">
            <Link
              href="/settings/ai"
              className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-paper transition duration-300 ease-[var(--ease-spring)] hover:-translate-y-0.5 hover:shadow-lift"
            >
              <KeyRound className="size-4" />
              Add your AI API key in Settings to start chatting.
            </Link>
          </motion.div>
        )}
      </div>

      <div className="relative z-10 mt-8 flex max-w-3xl flex-wrap justify-center gap-2">
        {SUGGESTIONS.map((s, i) => (
          <motion.button
            key={s.title}
            initial={{ opacity: 0, y: 16, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ delay: 0.45 + i * 0.06, type: "spring", stiffness: 380, damping: 18 }}
            whileHover={{ y: -3 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => onPick(s.prompt)}
            className="flex items-center gap-2 rounded-full border border-line bg-surface/80 px-4 py-2 text-sm text-ink-2 shadow-[0_1px_0_var(--line)] backdrop-blur transition-colors hover:border-accent/40 hover:text-ink"
          >
            <s.icon className="size-4 text-accent" />
            {s.title}
          </motion.button>
        ))}
      </div>
    </div>
  );
}
