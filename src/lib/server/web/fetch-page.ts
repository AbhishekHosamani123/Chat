import "server-only";
import { BROWSER_UA } from "./search";
import { extractDescription, extractJobPostings, extractTitle, htmlToText, type JobPosting } from "./html";

/**
 * Reads one public web page for the chat's built-in `fetch_url` tool.
 * Only http(s) to public hosts: private, loopback, link-local and metadata addresses are refused,
 * and every redirect hop is checked again. Responses are size- and time-capped.
 */

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;
export const DEFAULT_PAGE_CHARS = 12_000;

export type Page = {
  url: string;
  status: number;
  title: string;
  description: string;
  contentType: string;
  text: string;
  truncated: boolean;
  jobPostings: JobPosting[];
};

function ipv4Private(h: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

/** Throws if the URL is not a public http(s) address. */
export function assertPublicUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("That is not a valid URL.");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Only http and https pages can be opened.");
  if (u.username || u.password) throw new Error("URLs with credentials are not allowed.");
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const blocked =
    (!host.includes(".") && !host.includes(":")) ||
    host === "localhost" ||
    /\.(localhost|local|internal|intranet|lan|home|corp|test|invalid)$/.test(host) ||
    host === "metadata.google.internal" ||
    ipv4Private(host) ||
    /^\d+$/.test(host) || // decimal-encoded IPv4
    /^0x/i.test(host) ||
    (host.includes(":") && (host === "::" || host === "::1" || /^f[cd]/i.test(host) || /^fe[89ab]/i.test(host) || /^::ffff:/i.test(host)));
  if (blocked) throw new Error("Private or internal addresses cannot be opened.");
  if (u.port && !["80", "443", "8080", "8443"].includes(u.port)) throw new Error("Only standard web ports can be opened.");
  return u;
}

async function readCapped(res: Response, signal: AbortSignal): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < MAX_BYTES) {
      if (signal.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(Math.min(total, MAX_BYTES));
  let off = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, out.length - off);
    out.set(c.subarray(0, take), off);
    off += take;
    if (off >= out.length) break;
  }
  return out;
}

function charsetOf(ct: string, head: string) {
  return (/charset=["']?([\w-]+)/i.exec(ct)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8").toLowerCase();
}

function decode(bytes: Uint8Array, ct: string): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  try {
    return new TextDecoder(charsetOf(ct, head)).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export async function fetchPage(rawUrl: string, opts: { signal?: AbortSignal; maxChars?: number } = {}): Promise<Page> {
  const maxChars = Math.min(60_000, Math.max(2000, opts.maxChars ?? DEFAULT_PAGE_CHARS));
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let url = assertPublicUrl(rawUrl.trim());
  let res: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    res = await fetch(url, {
      redirect: "manual",
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,application/pdf;q=0.7,*/*;q=0.5",
        "Accept-Language": "en-IN,en;q=0.9",
      },
      signal,
    });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      void res.body?.cancel().catch(() => {});
      url = assertPublicUrl(new URL(loc, url).toString());
      continue;
    }
    break;
  }
  if (!res) throw new Error("No response.");
  if (res.status >= 300 && res.status < 400) throw new Error("Too many redirects.");

  const ct = (res.headers.get("content-type") ?? "").toLowerCase();
  const bytes = await readCapped(res, signal);
  const page: Page = { url: url.toString(), status: res.status, title: "", description: "", contentType: ct.split(";")[0] || "unknown", text: "", truncated: false, jobPostings: [] };

  if (ct.includes("application/pdf") || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) {
    const { getDocumentProxy, extractText } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    page.text = String(text).replace(/\s+\n/g, "\n").trim();
    page.contentType = "application/pdf";
  } else if (/^image\/|^video\/|^audio\/|octet-stream|zip/.test(ct)) {
    throw new Error(`This link is a ${ct.split(";")[0]} file, not a readable page.`);
  } else {
    const body = decode(bytes, ct);
    if (ct.includes("html") || /^\s*<(!doctype|html|head|body)/i.test(body)) {
      page.title = extractTitle(body);
      page.description = extractDescription(body);
      page.jobPostings = extractJobPostings(body);
      page.text = htmlToText(body, page.url);
    } else if (ct.includes("json")) {
      try {
        page.text = JSON.stringify(JSON.parse(body), null, 1);
      } catch {
        page.text = body;
      }
    } else {
      page.text = body;
    }
  }
  if (page.text.length > maxChars) {
    page.text = page.text.slice(0, maxChars);
    page.truncated = true;
  }
  return page;
}
