import type { OaiMessage } from "./provider";

/** Older tool results keep this many characters once the model has read them in full. */
export const COMPACT_TOOL_CHARS = 3_000;

/**
 * Shortens tool results from earlier rounds (everything before the latest assistant tool-call
 * message). The model already read them in full and usually summarised what it needs.
 */
export function compactToolResults(messages: OaiMessage[]) {
  let lastCall = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "assistant" && m.tool_calls?.length) {
      lastCall = i;
      break;
    }
  }
  for (let i = 0; i < lastCall; i++) {
    const m = messages[i];
    if (m.role !== "tool" || m.content.length <= COMPACT_TOOL_CHARS + 200) continue;
    const close = m.content.lastIndexOf("</tool_result>");
    const body = m.content.slice(0, close > 0 ? close : undefined);
    m.content = `${body.slice(0, COMPACT_TOOL_CHARS)}
[…shortened: you read this result in full earlier; call the tool again if you need more of it]
</tool_result>`;
  }
}
