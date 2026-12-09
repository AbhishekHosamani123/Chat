import "server-only";
import type { OaiTool } from "../ai/provider";
import { fetchPage } from "./fetch-page";
import { webSearch, webSearchEnabled } from "./search";
import { evaluate, formatResult } from "../tools/calc";

/**
 * Built-in tools every chat gets (independent of ScaleSKUs): live web search and page reading.
 * They run on the ATIL server, read public pages only, and their output is wrapped as untrusted
 * <tool_result> data before the model sees it.
 */

export const BUILTIN_TOOLS: OaiTool[] = [
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Search the live internet. Use for anything current or real-world: job openings, news, prices, companies, people, products, events, documentation, facts you are unsure of. Returns titles, URLs and snippets. Run several focused searches (different phrasings, sites or angles) for research tasks, then open the most promising results with fetch_url.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "The search query. Use search operators when useful, e.g. site:linkedin.com/jobs, quotes for exact phrases." },
          max_results: { type: "integer", minimum: 1, maximum: 15, description: "Number of results (default 8)." },
          recency: { type: "string", enum: ["d", "w", "m", "y"], description: "Only pages from the past day, week, month or year. Use for jobs, news and anything time-sensitive." },
          country: { type: "string", description: "Two-letter country code to bias results, e.g. in, us, gb." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description:
        "Open a web page (or PDF) and read its text, with links kept as [text](url). Also extracts structured job postings (title, company, location, salary, date) when the page publishes them. Use it to read search results, verify details, or follow links. Some sites block automated reading; if one fails, try another result.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Full http(s) URL." },
          max_chars: { type: "integer", minimum: 2000, maximum: 40000, description: "Maximum characters of page text to return (default 12000; raise it only when you need more of a long page)." },
        },
        required: ["url"],
      },
    },
  },
];

/** Always-available utility tools. */
export const UTILITY_TOOLS: OaiTool[] = [
  {
    type: "function",
    function: {
      name: "calculate",
      description:
        "Evaluate an arithmetic expression exactly. Use it for ANY non-trivial calculation (totals, percentages, growth, EMI, conversions, statistics) instead of doing maths in your head. Supports + - * / ^ %, parentheses, 18% (=0.18), \"18% of 500\", sqrt, abs, round(x, digits), floor, ceil, ln, log, log(x, base), exp, sin/cos/tan, min, max, sum, avg, pow, fact or n!, pi, e. Pass several expressions separated by semicolons to compute them in one call.",
      parameters: {
        type: "object",
        properties: { expression: { type: "string", description: 'e.g. "(45000 - 30000) / 30000 * 100; round(1250000 / 12, 2)"' } },
        required: ["expression"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_current_time",
      description: "Current date and time in a time zone (default Asia/Kolkata). Use for questions about today, now, deadlines, ages and day-of-week.",
      parameters: { type: "object", properties: { timezone: { type: "string", description: "IANA time zone, e.g. Asia/Kolkata, America/New_York, Europe/London." } } },
    },
  },
];

/** Long-term memory across chats (stored in the user's browser, sent with each request). */
export const MEMORY_TOOLS: OaiTool[] = [
  {
    type: "function",
    function: {
      name: "save_memory",
      description:
        "Save a durable fact about the user to long-term memory so you remember it in future chats: their name, role, location, goals, preferences, skills, ongoing projects, or anything they ask you to remember. Write one short self-contained sentence in the third person (e.g. \"Is a 2026 B.Tech CSE graduate looking for data analyst roles in Bangalore\"). Do not save secrets, passwords, one-off details or things already in memory. Call it quietly alongside your answer; do not ask permission.",
      parameters: { type: "object", properties: { fact: { type: "string", maxLength: 300 } }, required: ["fact"] },
    },
  },
  {
    type: "function",
    function: {
      name: "forget_memory",
      description: "Remove a saved memory when the user asks you to forget something or a saved fact is no longer true. Pass the memory text (or a close paraphrase).",
      parameters: { type: "object", properties: { fact: { type: "string", maxLength: 300 } }, required: ["fact"] },
    },
  },
];

const NAMES = new Set([...BUILTIN_TOOLS, ...UTILITY_TOOLS, ...MEMORY_TOOLS].map((t) => t.function.name));
export const isBuiltinTool = (name: string) => NAMES.has(name);

export function builtinTools(opts: boolean | { web: boolean; memory?: boolean }): OaiTool[] {
  const o = typeof opts === "boolean" ? { web: opts, memory: false } : opts;
  return [...(o.web && webSearchEnabled() ? BUILTIN_TOOLS : []), ...UTILITY_TOOLS, ...(o.memory ? MEMORY_TOOLS : [])];
}

export function isWebTool(name: string) {
  return name === "web_search" || name === "fetch_url";
}

/** Friendly progress label for the chat, e.g. Searching the web: "fresher jobs bangalore". */
export function builtinLabel(name: string, args: unknown): string {
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  if (name === "web_search") return `Searching the web: “${String(a.query ?? "").slice(0, 80)}”`;
  if (name === "fetch_url") {
    try {
      return `Reading ${new URL(String(a.url)).hostname.replace(/^www\./, "")}`;
    } catch {
      return "Reading a web page";
    }
  }
  if (name === "calculate") return `Calculating ${String(a.expression ?? "").slice(0, 60)}`;
  if (name === "get_current_time") return "Checking the time";
  if (name === "save_memory") return "Saving to memory";
  if (name === "forget_memory") return "Updating memory";
  return name;
}

export type BuiltinResult = { ok: boolean; text: string; memory?: { action: "save" | "forget"; text: string } };

export async function runBuiltinTool(name: string, args: unknown, signal?: AbortSignal): Promise<BuiltinResult> {
  const a = (args && typeof args === "object" && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
  try {
    if (name === "calculate") {
      const exprs = String(a.expression ?? "").split(";").map((s) => s.trim()).filter(Boolean).slice(0, 30);
      if (!exprs.length) return { ok: false, text: "No expression given." };
      const lines = exprs.map((e) => {
        try {
          return `${e} = ${formatResult(evaluate(e))}`;
        } catch (err) {
          return `${e} → error: ${(err as Error).message}`;
        }
      });
      return { ok: !lines.every((l) => l.includes("→ error")), text: lines.join("\n") };
    }
    if (name === "get_current_time") {
      let tz = typeof a.timezone === "string" && a.timezone ? a.timezone : "Asia/Kolkata";
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
      } catch {
        tz = "Asia/Kolkata";
      }
      const now = new Date();
      const local = now.toLocaleString("en-US", { timeZone: tz, weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" });
      return { ok: true, text: `${local} (${tz}). UTC: ${now.toISOString()}` };
    }
    if (name === "save_memory" || name === "forget_memory") {
      const fact = String(a.fact ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
      if (!fact) return { ok: false, text: "Nothing to remember." };
      return { ok: true, text: name === "save_memory" ? `Saved to memory: ${fact}` : `Removed from memory: ${fact}`, memory: { action: name === "save_memory" ? "save" : "forget", text: fact } };
    }
    if (name === "web_search") {
      const recency = ["d", "w", "m", "y"].includes(String(a.recency)) ? (a.recency as "d" | "w" | "m" | "y") : undefined;
      const country = typeof a.country === "string" && /^[a-z]{2}$/i.test(a.country) ? a.country.toLowerCase() : undefined;
      const r = await webSearch(String(a.query ?? ""), { max: Number(a.max_results) || 8, recency, country, signal });
      const lines = r.results.map((x, i) => `${i + 1}. ${x.title}\n   URL: ${x.url}${x.date ? `\n   Date: ${x.date}` : ""}${x.snippet ? `\n   ${x.snippet}` : ""}`);
      return { ok: true, text: `Search results for "${r.query}" (via ${r.provider}, ${new Date().toISOString().slice(0, 10)}):\n\n${lines.join("\n\n")}` };
    }
    if (name === "fetch_url") {
      const p = await fetchPage(String(a.url ?? ""), { signal, maxChars: Number(a.max_chars) || undefined });
      const head = [`URL: ${p.url}`, `HTTP status: ${p.status}`, p.title && `Title: ${p.title}`, p.description && `Description: ${p.description}`].filter(Boolean).join("\n");
      const jobs = p.jobPostings.length
        ? `\n\nStructured job postings found on this page (${p.jobPostings.length}):\n${p.jobPostings
            .map(
              (j, i) =>
                `${i + 1}. ${[j.title, j.company && `at ${j.company}`].filter(Boolean).join(" ")}` +
                [
                  j.location && `Location: ${j.location}`,
                  j.salary && `Salary: ${j.salary}`,
                  j.employmentType && `Type: ${j.employmentType}`,
                  j.experience && `Experience: ${j.experience}`,
                  j.datePosted && `Posted: ${j.datePosted}`,
                  j.validThrough && `Apply by: ${j.validThrough}`,
                  j.url && `Link: ${j.url}`,
                ]
                  .filter(Boolean)
                  .map((s) => `\n   ${s}`)
                  .join(""),
            )
            .join("\n")}`
        : "";
      const blocked = p.status >= 400 ? `\n\nNote: the site answered HTTP ${p.status}; it may block automated reading. Try a different source.` : "";
      const thin = p.text.length < 400 && !p.jobPostings.length ? "\n\nNote: very little text — the page probably needs JavaScript. Try a different source." : "";
      return {
        ok: p.status < 400,
        text: `${head}${jobs}\n\nPage text${p.truncated ? " (truncated)" : ""}:\n${p.text || "(empty)"}${blocked}${thin}`,
      };
    }
    return { ok: false, text: `Unknown tool ${name}.` };
  } catch (e) {
    if (signal?.aborted) throw e;
    const msg = (e as Error)?.name === "TimeoutError" ? "The site took too long to respond." : String((e as Error)?.message ?? e).slice(0, 300);
    return { ok: false, text: `${name} failed: ${msg}` };
  }
}
