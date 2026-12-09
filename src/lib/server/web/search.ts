import "server-only";
import { decodeEntities, stripTags } from "./html";

/**
 * Web search for the chat's built-in `web_search` tool.
 *
 * Providers, first configured one wins (keys are company-level server secrets, never sent to the browser):
 *   TAVILY_API_KEY        https://tavily.com           (best for LLM use: clean snippets)
 *   BRAVE_SEARCH_API_KEY  https://brave.com/search/api
 *   SERPER_API_KEY        https://serper.dev           (Google results)
 *   SEARXNG_URL           a self-hosted SearXNG instance with JSON output enabled
 * With none configured it uses keyless Bing, then DuckDuckGo (HTML endpoint). Both are best-effort:
 * they rate-limit or challenge busy IPs (often cloud IPs), so set one API key for production.
 * If a keyed provider fails, the keyless ones are tried so search keeps working.
 */

export type SearchResult = { title: string; url: string; snippet: string; date?: string };
export type SearchResponse = { provider: string; query: string; results: SearchResult[] };
export type SearchOpts = {
  max?: number;
  /** Restrict to recent pages: d = day, w = week, m = month, y = year. */
  recency?: "d" | "w" | "m" | "y";
  /** Two-letter country code to bias results (e.g. "in"). */
  country?: string;
  signal?: AbortSignal;
};

export const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const TIMEOUT_MS = 15_000;

function sig(o: SearchOpts) {
  const t = AbortSignal.timeout(TIMEOUT_MS);
  return o.signal ? AbortSignal.any([o.signal, t]) : t;
}

const clamp = (n: number | undefined) => Math.min(15, Math.max(1, Math.floor(n ?? 8)));

function dedupe(results: SearchResult[], max: number): SearchResult[] {
  const seen = new Set<string>();
  const out: SearchResult[] = [];
  for (const r of results) {
    if (!/^https?:\/\//i.test(r.url)) continue;
    const key = r.url.replace(/[#?].*$/, "").replace(/\/+$/, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...r, title: r.title.trim().slice(0, 300), snippet: r.snippet.trim().slice(0, 600) });
    if (out.length >= max) break;
  }
  return out;
}

async function tavily(q: string, o: SearchOpts, key: string): Promise<SearchResult[]> {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      query: q,
      max_results: clamp(o.max),
      search_depth: "advanced",
      ...(o.recency ? { time_range: { d: "day", w: "week", m: "month", y: "year" }[o.recency] } : {}),
      ...(o.country ? { country: o.country } : {}),
    }),
    signal: sig(o),
  });
  if (!res.ok) throw new Error(`Tavily ${res.status}`);
  const j = (await res.json()) as { results?: { title?: string; url?: string; content?: string; published_date?: string }[] };
  return (j.results ?? []).map((r) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.content ?? "", date: r.published_date }));
}

async function brave(q: string, o: SearchOpts, key: string): Promise<SearchResult[]> {
  const u = new URL("https://api.search.brave.com/res/v1/web/search");
  u.searchParams.set("q", q);
  u.searchParams.set("count", String(clamp(o.max)));
  if (o.recency) u.searchParams.set("freshness", `p${o.recency}`);
  if (o.country) u.searchParams.set("country", o.country.toUpperCase());
  const res = await fetch(u, { headers: { Accept: "application/json", "X-Subscription-Token": key }, signal: sig(o) });
  if (!res.ok) throw new Error(`Brave ${res.status}`);
  const j = (await res.json()) as { web?: { results?: { title?: string; url?: string; description?: string; age?: string }[] } };
  return (j.web?.results ?? []).map((r) => ({ title: stripTags(r.title ?? ""), url: r.url ?? "", snippet: stripTags(r.description ?? ""), date: r.age }));
}

async function serper(q: string, o: SearchOpts, key: string): Promise<SearchResult[]> {
  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-KEY": key },
    body: JSON.stringify({ q, num: clamp(o.max), ...(o.recency ? { tbs: `qdr:${o.recency}` } : {}), ...(o.country ? { gl: o.country } : {}) }),
    signal: sig(o),
  });
  if (!res.ok) throw new Error(`Serper ${res.status}`);
  const j = (await res.json()) as { organic?: { title?: string; link?: string; snippet?: string; date?: string }[] };
  return (j.organic ?? []).map((r) => ({ title: r.title ?? "", url: r.link ?? "", snippet: r.snippet ?? "", date: r.date }));
}

async function searxng(q: string, o: SearchOpts, base: string): Promise<SearchResult[]> {
  const u = new URL(`${base.replace(/\/+$/, "")}/search`);
  u.searchParams.set("q", q);
  u.searchParams.set("format", "json");
  if (o.recency) u.searchParams.set("time_range", { d: "day", w: "week", m: "month", y: "year" }[o.recency]);
  const res = await fetch(u, { headers: { Accept: "application/json" }, signal: sig(o) });
  if (!res.ok) throw new Error(`SearXNG ${res.status}`);
  const j = (await res.json()) as { results?: { title?: string; url?: string; content?: string; publishedDate?: string }[] };
  return (j.results ?? []).map((r) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.content ?? "", date: r.publishedDate ?? undefined }));
}

/** DuckDuckGo's no-JavaScript HTML endpoint. Result links may be wrapped in a /l/?uddg= redirect. */
export function parseDuckDuckGo(html: string): SearchResult[] {
  const out: SearchResult[] = [];
  const blocks = html.split(/<div[^>]+class="[^"]*\bresult\b[^"]*"/i).slice(1);
  for (const b of blocks) {
    if (/result--ad\b/.test(b.slice(0, 200))) continue;
    const a = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(b);
    if (!a) continue;
    let url = decodeEntities(a[1]);
    const wrapped = /[?&]uddg=([^&]+)/.exec(url);
    if (wrapped) url = decodeURIComponent(wrapped[1]);
    if (url.startsWith("//")) url = `https:${url}`;
    if (/duckduckgo\.com\/y\.js/.test(url)) continue; // ad click-through
    const s = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/i.exec(b);
    out.push({ title: stripTags(a[2]), url, snippet: s ? stripTags(s[1]) : "" });
  }
  return out;
}

async function duckduckgo(q: string, o: SearchOpts): Promise<SearchResult[]> {
  const form = new URLSearchParams({ q });
  if (o.recency) form.set("df", o.recency);
  if (o.country) form.set("kl", `${o.country.toLowerCase()}-en`);
  const res = await fetch("https://html.duckduckgo.com/html/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": BROWSER_UA, Accept: "text/html", "Accept-Language": "en-US,en;q=0.9" },
    body: form,
    signal: sig(o),
  });
  if (!res.ok) throw new Error(`DuckDuckGo ${res.status}`);
  const results = parseDuckDuckGo(await res.text());
  if (!results.length) throw new Error("DuckDuckGo returned no results");
  return results;
}

/** Bing wraps result links in /ck/a?…&u=a1<base64url>; decode them back to the real URL. */
export function unwrapBing(href: string): string {
  const url = decodeEntities(href);
  const m = /[?&]u=a1([^&]+)/.exec(url);
  if (!m) return url;
  try {
    const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
    return Buffer.from(b64 + "=".repeat((4 - (b64.length % 4)) % 4), "base64").toString("utf8");
  } catch {
    return url;
  }
}

export function parseBing(html: string): SearchResult[] {
  const out: SearchResult[] = [];
  for (const b of html.split(/<li class="b_algo"/i).slice(1)) {
    const a = /<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(b);
    if (!a) continue;
    const s = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(b) ?? /class="b_caption"[^>]*>([\s\S]*?)<\/div>/i.exec(b);
    out.push({ title: stripTags(a[2]), url: unwrapBing(a[1]), snippet: s ? stripTags(s[1]).replace(/^Web\s*/, "") : "" });
  }
  return out;
}

async function bing(q: string, o: SearchOpts): Promise<SearchResult[]> {
  const u = new URL("https://www.bing.com/search");
  u.searchParams.set("q", q);
  u.searchParams.set("setlang", "en");
  u.searchParams.set("count", String(clamp(o.max) + 5));
  if (o.country) u.searchParams.set("cc", o.country.toUpperCase());
  if (o.recency) u.searchParams.set("filters", `ex1:"ez${{ d: 1, w: 2, m: 3, y: 5 }[o.recency]}"`);
  const res = await fetch(u, { headers: { "User-Agent": BROWSER_UA, Accept: "text/html", "Accept-Language": "en-US,en;q=0.9" }, signal: sig(o) });
  if (!res.ok) throw new Error(`Bing ${res.status}`);
  const results = parseBing(await res.text());
  if (!results.length) throw new Error("Bing returned no results");
  return results;
}

type Provider = { name: string; run: (q: string, o: SearchOpts) => Promise<SearchResult[]> };

export function searchProviders(env: Record<string, string | undefined> = process.env): Provider[] {
  const list: Provider[] = [];
  if (env.TAVILY_API_KEY) list.push({ name: "Tavily", run: (q, o) => tavily(q, o, env.TAVILY_API_KEY!) });
  if (env.BRAVE_SEARCH_API_KEY) list.push({ name: "Brave", run: (q, o) => brave(q, o, env.BRAVE_SEARCH_API_KEY!) });
  if (env.SERPER_API_KEY) list.push({ name: "Google (Serper)", run: (q, o) => serper(q, o, env.SERPER_API_KEY!) });
  if (env.SEARXNG_URL) list.push({ name: "SearXNG", run: (q, o) => searxng(q, o, env.SEARXNG_URL!) });
  list.push({ name: "Bing", run: bing }, { name: "DuckDuckGo", run: duckduckgo });
  return list;
}

export function webSearchEnabled(env: Record<string, string | undefined> = process.env) {
  return (env.WEB_SEARCH ?? "on").toLowerCase() !== "off";
}

export async function webSearch(query: string, o: SearchOpts = {}): Promise<SearchResponse> {
  const q = query.replace(/\s+/g, " ").trim().slice(0, 400);
  if (!q) throw new Error("The search query is empty.");
  const errors: string[] = [];
  for (const p of searchProviders()) {
    if (o.signal?.aborted) throw o.signal.reason ?? new Error("aborted");
    try {
      const results = dedupe(await p.run(q, o), clamp(o.max));
      if (results.length) return { provider: p.name, query: q, results };
      errors.push(`${p.name}: no results`);
    } catch (e) {
      errors.push(`${p.name}: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
    }
  }
  throw new Error(`Web search failed (${errors.join("; ")}).`);
}
