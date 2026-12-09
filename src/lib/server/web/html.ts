/** Small, dependency-free HTML → readable text helpers for the web tools (runs on Node and Workers). */

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™",
  rupee: "₹", euro: "€", pound: "£", times: "×",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

export function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

export type JobPosting = {
  title?: string;
  company?: string;
  location?: string;
  salary?: string;
  employmentType?: string;
  experience?: string;
  datePosted?: string;
  validThrough?: string;
  url?: string;
};

type Json = Record<string, unknown>;

function str(v: unknown): string | undefined {
  if (v == null) return undefined;
  if (typeof v === "string") return stripTags(v) || undefined;
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join(", ") || undefined;
  if (typeof v === "object") {
    const o = v as Json;
    return str(o.name ?? o["@value"] ?? o.value);
  }
  return undefined;
}

function place(v: unknown): string | undefined {
  const items = Array.isArray(v) ? v : [v];
  const parts = items
    .map((it) => {
      const a = ((it as Json)?.address ?? it) as Json | string | undefined;
      if (!a) return undefined;
      if (typeof a === "string") return a;
      return [a.addressLocality, a.addressRegion, a.addressCountry].map(str).filter(Boolean).join(", ");
    })
    .filter(Boolean);
  return parts.join(" | ") || undefined;
}

function salary(v: unknown): string | undefined {
  if (!v || typeof v !== "object") return str(v);
  const o = v as Json;
  const cur = str(o.currency) ?? "";
  const val = (o.value ?? {}) as Json;
  const unit = str(val.unitText ?? o.unitText) ?? "";
  const min = val.minValue ?? val.value ?? o.minValue;
  const max = val.maxValue ?? o.maxValue;
  const range = [min, max].filter((x) => x != null && x !== "").join("–");
  return [cur, range, unit && `per ${unit.toLowerCase()}`].filter(Boolean).join(" ") || undefined;
}

function walk(node: unknown, out: JobPosting[]) {
  if (!node || typeof node !== "object" || out.length >= 40) return;
  if (Array.isArray(node)) {
    for (const n of node) walk(n, out);
    return;
  }
  const o = node as Json;
  const type = o["@type"];
  if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) {
    const exp = o.experienceRequirements as Json | string | undefined;
    out.push({
      title: str(o.title),
      company: str(o.hiringOrganization),
      location: place(o.jobLocation) ?? (o.jobLocationType === "TELECOMMUTE" ? "Remote" : undefined),
      salary: salary(o.baseSalary ?? o.estimatedSalary),
      employmentType: str(o.employmentType),
      experience: typeof exp === "object" && exp ? str(exp.monthsOfExperience ? `${exp.monthsOfExperience} months` : exp.description) : str(exp),
      datePosted: str(o.datePosted),
      validThrough: str(o.validThrough),
      url: str(o.url),
    });
    return;
  }
  for (const k of ["@graph", "itemListElement", "item", "mainEntity"]) if (o[k]) walk(o[k], out);
}

/** schema.org JobPosting entries from JSON-LD blocks (most job boards publish these for Google Jobs). */
export function extractJobPostings(html: string): JobPosting[] {
  const out: JobPosting[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      walk(JSON.parse(m[1].trim()), out);
    } catch {
      /* malformed JSON-LD */
    }
  }
  return out;
}

export function extractTitle(html: string): string {
  const og = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i.exec(html);
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return stripTags((t?.[1] || og?.[1] || "").slice(0, 400));
}

export function extractDescription(html: string): string {
  const d = /<meta[^>]+(?:name|property)=["'](?:og:)?description["'][^>]+content=["']([^"']*)["']/i.exec(html);
  return d ? stripTags(d[1]).slice(0, 600) : "";
}

/**
 * Readable text with structure kept: headings as #, list items as -, table cells separated by |,
 * and links as "text (url)" so the model can cite or open them.
 */
export function htmlToText(html: string, baseUrl?: string): string {
  let h = html;
  // Prefer the main content when the page marks it.
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(h) ?? /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(h);
  if (main && main[1].length > 1500) h = main[1];
  h = h
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|canvas|head|form|select|button)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(nav|footer)\b[\s\S]*?<\/\1>/gi, " ");

  h = h.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
    const text = stripTags(inner);
    if (!text) return " ";
    let url = decodeEntities(href.trim());
    if (/^(javascript|mailto|tel|data):|^#/i.test(url)) return ` ${text} `;
    try {
      url = new URL(url, baseUrl).toString();
    } catch {
      return ` ${text} `;
    }
    if (text.length < 3 || text.length > 200 || url.length > 300) return ` ${text} `;
    return ` [${text}](${url}) `;
  });

  h = h
    .replace(/<h([1-6])\b[^>]*>/gi, (_m, n: string) => `\n\n${"#".repeat(Number(n))} `)
    .replace(/<\/h[1-6]>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(td|th)\b[^>]*>/gi, " | ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|section|article|header|ul|ol|table|tr|dl|dt|dd|blockquote|pre|figure|figcaption|main|aside)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  // Compact: drop empty headings / bullets and lines that repeat the previous line or its link label
  // (job boards print each title twice: as a link and again as a heading).
  const out: string[] = [];
  let prev = "";
  for (const raw of decodeEntities(h).replace(/[ \t\f\v ]+/g, " ").split("\n")) {
    const l = raw.trim();
    if (!l || /^(#{1,6}|-|\|)$/.test(l)) {
      if (out.length && out[out.length - 1] !== "") out.push("");
      continue;
    }
    const bare = l.replace(/^(#{1,6}|-)\s+/, "");
    if (bare === prev) continue;
    out.push(l);
    prev = bare.replace(/^\[([^\]]*)\]\([^)]*\)$/, "$1");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
