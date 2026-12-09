"use client";
import { useSyncExternalStore } from "react";

/** What the side panel shows: a spreadsheet or a document from an answer (like ChatGPT's canvas). */
export type PanelContent =
  | { kind: "sheet"; json: string }
  | { kind: "doc"; md: string }
  /** Live preview of an html / svg / React code block (like Claude Artifacts). */
  | { kind: "preview"; lang: "html" | "svg" | "react"; code: string };

let current: PanelContent | null = null;
const listeners = new Set<() => void>();

export function openPanel(c: PanelContent) {
  current = c;
  listeners.forEach((l) => l());
}
export function closePanel() {
  current = null;
  listeners.forEach((l) => l());
}
export function usePanel(): PanelContent | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => null,
  );
}
/** True when the panel already shows this exact content (so its card can say "Open" vs "Showing"). */
export function isShowing(c: PanelContent, p: PanelContent | null) {
  if (!p || p.kind !== c.kind) return false;
  if (c.kind === "sheet") return (p as { json: string }).json === c.json;
  if (c.kind === "doc") return (p as { md: string }).md === c.md;
  return (p as { code: string }).code === c.code;
}
