/**
 * Context-window management (pure functions — unit tested).
 *
 * The full history stays in IndexedDB. Each request sends:
 *   - a rolling summary of the oldest messages (conversation.summary), and
 *   - the newest messages that fit in the token budget, verbatim.
 * Messages that fall out of the budget and are not yet summarized are returned
 * as `toSummarize`, so the caller can fold them into the summary first.
 */

export type CtxMessage = { id: string; role: "user" | "assistant"; content: string; attachmentChars?: number };

export function estimateTokens(chars: number): number {
  return Math.ceil(chars / 3.6) + 4;
}

export function messageTokens(m: CtxMessage): number {
  return estimateTokens(m.content.length + (m.attachmentChars ?? 0));
}

/** The chat API accepts at most 200 messages per request. */
export const MAX_SEND_MESSAGES = 180;

export function planContext(all: CtxMessage[], summarizedCount: number, budget: number) {
  const start = Math.min(Math.max(0, summarizedCount), Math.max(0, all.length - 1));
  const candidates = all.slice(start);
  let used = 0;
  let cut = candidates.length;
  for (let i = candidates.length - 1; i >= 0; i--) {
    const t = messageTokens(candidates[i]);
    // Always keep the latest message, even if it alone exceeds the budget.
    if (i < candidates.length - 1 && (used + t > budget || candidates.length - i > MAX_SEND_MESSAGES)) break;
    used += t;
    cut = i;
  }
  // Start the verbatim window on a user turn when possible, so roles alternate cleanly.
  while (cut < candidates.length - 1 && candidates[cut].role !== "user") cut++;
  const send = candidates.slice(cut);
  const toSummarize = candidates.slice(0, cut);
  return {
    send,
    toSummarize,
    newSummarizedCount: start + cut,
    estimatedTokens: send.reduce((n, m) => n + messageTokens(m), 0),
  };
}

/** Groups by Today / Yesterday / Previous 7 Days / Older. */
export function dateGroup(ts: number, now = Date.now()): string {
  const d = new Date(now);
  const startToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const day = 86_400_000;
  if (ts >= startToday) return "Today";
  if (ts >= startToday - day) return "Yesterday";
  if (ts >= startToday - 7 * day) return "Previous 7 Days";
  return "Older";
}

export const GROUP_ORDER = ["Today", "Yesterday", "Previous 7 Days", "Older"];
