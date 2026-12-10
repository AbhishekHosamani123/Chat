"use client";
import { useId } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { ToolTrace } from "@/lib/client/db";

/**
 * "Liquid thought": a glowing core pulses while two droplets orbit it in opposite directions,
 * drifting out and melting back in. An SVG goo filter (blur + alpha threshold) makes nearby shapes
 * merge like liquid.
 */
export function ThinkingOrb({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className={`think-orb ${className ?? ""}`} viewBox="0 0 48 48" aria-hidden focusable="false">
      <defs>
        <filter id={`goo-${id}`} x="-50%" y="-50%" width="200%" height="200%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="2.6" result="blur" />
          <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8" result="goo" />
          <feComposite in="SourceGraphic" in2="goo" operator="atop" />
        </filter>
        <radialGradient id={`fill-${id}`} cx="38%" cy="32%" r="75%">
          <stop offset="0%" className="think-orb-hi" />
          <stop offset="100%" className="think-orb-lo" />
        </radialGradient>
      </defs>
      <g filter={`url(#goo-${id})`} fill={`url(#fill-${id})`}>
        <circle className="think-orb-core" cx="24" cy="24" r="8.5" />
        <g className="think-orb-arm think-orb-arm-a">
          <circle className="think-orb-drop" cx="24" cy="24" r="5.2" />
        </g>
        <g className="think-orb-arm think-orb-arm-b">
          <circle className="think-orb-drop think-orb-drop-b" cx="24" cy="24" r="4.2" />
        </g>
      </g>
    </svg>
  );
}

/** A short, plain description of what the assistant is doing right now. */
export function activityLabel(tools: ToolTrace[], status: string | undefined, hasText: boolean): string {
  const running = tools.filter((t) => t.ok === undefined);
  const t = running.at(-1);
  if (t) {
    const same = running.filter((r) => r.name === t.name).length;
    if (t.name === "web_search") return same > 1 ? `Searching the web (${same} searches)` : "Searching the web";
    if (t.name === "fetch_url") return same > 1 ? `Reading ${same} pages` : t.label.replace(/^Reading /, "Reading ");
    if (t.name === "calculate") return "Calculating";
    if (t.name === "get_current_time") return "Checking the date and time";
    if (t.name === "save_memory" || t.name === "forget_memory") return "Updating memory";
    if (t.source === "scaleskus") return "Fetching your ScaleSKUs data";
    if (t.source === "google" || t.source === "sheets") return t.label.length > 60 ? `${t.label.slice(0, 57)}…` : t.label;
    return t.label.length > 60 ? `${t.label.slice(0, 57)}…` : t.label;
  }
  if (status) {
    if (/^Analy[sz]ing results/i.test(status)) return "Analysing the results";
    if (/^Researching — step/i.test(status)) return status.replace(/…$/, "");
    if (/^(Searching|Reading|Calculating|Checking|Saving|Updating)/.test(status)) return status.length > 60 ? `${status.slice(0, 57)}…` : status;
    return status.replace(/…$/, "");
  }
  return hasText ? "Writing" : "Thinking";
}

export function WorkingIndicator({ label }: { label: string }) {
  return (
    <div className="flex h-7 items-center gap-2.5 text-sm" role="status" aria-live="polite">
      <ThinkingOrb />
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={label}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18 }}
          className="shimmer truncate font-medium"
        >
          {label}…
        </motion.span>
      </AnimatePresence>
    </div>
  );
}
