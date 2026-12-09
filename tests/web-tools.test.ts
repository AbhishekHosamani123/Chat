import { afterEach, describe, expect, it, vi } from "vitest";
import { extractJobPostings, htmlToText } from "@/lib/server/web/html";
import { parseBing, parseDuckDuckGo, unwrapBing, webSearch } from "@/lib/server/web/search";
import { assertPublicUrl, fetchPage } from "@/lib/server/web/fetch-page";
import { builtinLabel, runBuiltinTool } from "@/lib/server/web/tools";
import { systemPrompt } from "@/lib/server/ai/prompts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const html = (s: string, status = 200, headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" }) => new Response(s, { status, headers });

describe("search result parsing", () => {
  it("parses DuckDuckGo HTML results and unwraps redirect links", () => {
    const page = `
      <div class="result results_links results_links_deep web-result ">
        <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fin.linkedin.com%2Fjobs%2Ffresher-jobs-bengaluru&amp;rut=x">Fresher Jobs in <b>Bengaluru</b> &amp; more</a></h2>
        <a class="result__snippet" href="#">3,000+ open roles for freshers.</a>
      </div>
      <div class="result results_links web-result ">
        <a class="result__a" href="https://www.naukri.com/fresher-jobs-in-bangalore">Naukri</a>
        <div class="result__snippet">Apply to fresher jobs</div>
      </div>`;
    const r = parseDuckDuckGo(page);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({ title: "Fresher Jobs in Bengaluru & more", url: "https://in.linkedin.com/jobs/fresher-jobs-bengaluru", snippet: "3,000+ open roles for freshers." });
    expect(r[1].url).toBe("https://www.naukri.com/fresher-jobs-in-bangalore");
  });

  it("parses Bing results and decodes /ck/a links", () => {
    const target = "https://www.foundit.in/jobs";
    const enc = Buffer.from(target).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    const href = `https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=a1${enc}&amp;ntb=1`;
    expect(unwrapBing(href)).toBe(target);
    const r = parseBing(`<li class="b_algo"><h2><a href="${href}">Foundit jobs</a></h2><div class="b_caption"><p>Find jobs now</p></div></li>`);
    expect(r).toEqual([{ title: "Foundit jobs", url: target, snippet: "Find jobs now" }]);
  });

  it("falls back to the next provider when one fails", async () => {
    vi.stubEnv("TAVILY_API_KEY", "");
    vi.stubEnv("BRAVE_SEARCH_API_KEY", "");
    vi.stubEnv("SERPER_API_KEY", "");
    vi.stubEnv("SEARXNG_URL", "");
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url).includes("bing.com")) return html("<html>captcha</html>");
      return html(`<div class="result"><a class="result__a" href="https://example.com/a">A</a><div class="result__snippet">snippet</div></div>`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const r = await webSearch("test query");
    expect(r.provider).toBe("DuckDuckGo");
    expect(r.results[0].url).toBe("https://example.com/a");
  });

  it("uses a configured API provider first and never leaks the key into the URL", async () => {
    vi.stubEnv("TAVILY_API_KEY", "tvly-secret");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ results: [{ title: "T", url: "https://x.com/1", content: "c" }] }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await webSearch("q");
    expect(r.provider).toBe("Tavily");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.tavily.com/search");
    expect(url).not.toContain("tvly-secret");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tvly-secret");
  });
});

describe("page reading", () => {
  it("refuses private and internal addresses", () => {
    for (const u of ["http://localhost:3000", "http://127.0.0.1/", "http://10.0.0.5", "http://192.168.1.1", "http://169.254.169.254/latest", "http://[::1]/", "http://intranet/", "http://2130706433/", "file:///etc/passwd", "http://a.internal/", "https://user:pw@example.com"]) {
      expect(() => assertPublicUrl(u), u).toThrow();
    }
    expect(assertPublicUrl("https://in.linkedin.com/jobs/view/123").hostname).toBe("in.linkedin.com");
  });

  it("re-checks every redirect hop", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } }));
    await expect(fetchPage("https://example.com/")).rejects.toThrow(/Private or internal/);
  });

  it("turns HTML into readable text with links and drops scripts", () => {
    const t = htmlToText(
      `<html><head><title>x</title><style>.a{}</style></head><body><nav>menu</nav><h1>Jobs</h1><script>alert(1)</script><ul><li><a href="/jobs/view/1">Software Engineer – Fresher</a></li></ul><p>Salary &#8377;4 LPA</p></body></html>`,
      "https://in.linkedin.com/jobs",
    );
    expect(t).toContain("# Jobs");
    expect(t).toContain("[Software Engineer – Fresher](https://in.linkedin.com/jobs/view/1)");
    expect(t).toContain("Salary ₹4 LPA");
    expect(t).not.toContain("alert");
    expect(t).not.toContain("menu");
  });

  it("extracts schema.org JobPosting data", () => {
    const ld = {
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: "Junior Data Analyst",
      hiringOrganization: { "@type": "Organization", name: "Acme" },
      jobLocation: { "@type": "Place", address: { addressLocality: "Bengaluru", addressRegion: "KA", addressCountry: "IN" } },
      baseSalary: { "@type": "MonetaryAmount", currency: "INR", value: { minValue: 30000, maxValue: 45000, unitText: "MONTH" } },
      datePosted: "2026-12-01",
      employmentType: "FULL_TIME",
    };
    const jobs = extractJobPostings(`<script type="application/ld+json">${JSON.stringify({ "@graph": [ld] })}</script>`);
    expect(jobs).toEqual([
      expect.objectContaining({ title: "Junior Data Analyst", company: "Acme", location: "Bengaluru, KA, IN", salary: "INR 30000–45000 per month", datePosted: "2026-12-01" }),
    ]);
  });

  it("fetch_url returns title, job postings and text; failures are reported, not thrown", async () => {
    vi.stubGlobal("fetch", async () =>
      html(`<html><head><title>Acme careers</title><script type="application/ld+json">{"@type":"JobPosting","title":"Trainee","hiringOrganization":"Acme"}</script></head><body><main><h2>Open roles</h2><p>${"Join us. ".repeat(80)}</p></main></body></html>`),
    );
    const ok = await runBuiltinTool("fetch_url", { url: "https://acme.example.com/careers" });
    expect(ok.ok).toBe(true);
    expect(ok.text).toContain("Title: Acme careers");
    expect(ok.text).toContain("1. Trainee at Acme");
    expect(ok.text).toContain("## Open roles");

    const bad = await runBuiltinTool("fetch_url", { url: "http://localhost/secret" });
    expect(bad.ok).toBe(false);
    expect(bad.text).toMatch(/Private or internal/);
  });

  it("labels tool calls for the chat", () => {
    expect(builtinLabel("web_search", { query: "fresher jobs bangalore" })).toBe("Searching the web: “fresher jobs bangalore”");
    expect(builtinLabel("fetch_url", { url: "https://www.naukri.com/x" })).toBe("Reading naukri.com");
  });
});

describe("system prompt with web access", () => {
  it("tells the model it can browse, and how to search for jobs", () => {
    const p = systemPrompt({ toolsAvailable: false, webAvailable: true, scaleskusConnected: false });
    expect(p).toContain("LIVE INTERNET ACCESS");
    expect(p).toContain("Job searches");
    expect(systemPrompt({ toolsAvailable: false, scaleskusConnected: false })).not.toContain("LIVE INTERNET ACCESS");
  });
});
