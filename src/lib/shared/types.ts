/** Types shared by the browser and the backend. */

/** reasoning_effort values; which ones a model accepts comes from the provider's model list. */
export const EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffort = (typeof EFFORT_ORDER)[number];

export type WireAttachment = {
  id: string;
  kind: "image" | "document";
  name: string;
  mime: string;
  /** Extracted text (documents) — already processed by /api/files/process. */
  text?: string;
  /** base64 data URL (images only), sent only when the image still needs analysis. */
  dataUrl?: string;
  /** Cached vision analysis of an image from an earlier turn. */
  analysis?: string;
};

export type WireMessage = {
  role: "user" | "assistant";
  content: string;
  attachments?: WireAttachment[];
};

export type ChatRequest = {
  model: string;
  reasoningEffort?: ReasoningEffort;
  temperature?: number;
  customInstructions?: string;
  /** Rolling summary of older turns that are no longer sent verbatim. */
  summary?: string;
  messages: WireMessage[];
  useTools: boolean;
  /** Built-in web search + page reading (default on). */
  useWeb?: boolean;
  /** Deep Research allowed (Settings); used only together with useWeb. */
  useResearch?: boolean;
  /** Deep Research for this message: many searches and pages, then a cited report. */
  research?: boolean;
  /** Long-term memories about the user (from this browser); undefined = memory off. */
  memories?: string[];
  vision?: { baseUrl: string; model: string };
};

export type StreamEvent =
  | { type: "status"; text: string }
  | { type: "delta"; text: string }
  | { type: "tool_start"; id: string; name: string; label: string; source?: "web" | "scaleskus" | "tool" }
  | { type: "tool_end"; id: string; name: string; ok: boolean }
  | { type: "memory"; action: "save" | "forget"; text: string }
  | { type: "image_analysis"; attachmentId: string; text: string }
  | { type: "usage"; promptTokens?: number; completionTokens?: number }
  | { type: "error"; message: string; code?: string; retryable?: boolean }
  | { type: "done"; finishReason?: string };

export type SummarizeRequest = {
  kind: "title" | "summary";
  model: string;
  previousSummary?: string;
  messages: WireMessage[];
};
