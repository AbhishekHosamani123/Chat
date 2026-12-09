# ATIL AI — private AI workspace for ATIL employees

A ChatGPT-style assistant where each employee **brings their own API key** (Coarena, OpenAI-compatible),
connects **their own ScaleSKUs account over MCP**, uploads documents, and keeps **all chat history in
their own browser**. ATIL pays for no AI usage and stores no transcripts.

Design language follows the ATIL wedding template: warm cream paper / ink black / electric orange
(`#ff5400`) / blush, MD Nichrome display + Neue Montreal text, pill buttons, springy back-out easing,
masked word-rise headings and floating glow orbs. Light and dark mode, desktop → mobile.

---

## Quick start (local)

```powershell
cd atil-ai
npm install
Copy-Item .env.example .env.local   # then edit it (see below)
npm run dev                          # http://localhost:3000
```

Minimum `.env.local` for local development:

```
APP_URL=http://localhost:3000
SESSION_SECRET=<48+ random chars>     # node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
AUTH_MODE=dev                         # local only — refused in production builds
SCALESKUS_BASE_URL=https://scaleskus.com
```

Then: sign in → **Settings → AI Provider** → paste your Coarena key → **Test** → start chatting.

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build && npm start` | Production build / server |
| `npm test` | Vitest suite (47 tests) |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |
| `node scripts/mock-mercury.mjs` | Local mock of an OpenAI-compatible API for UI work (key `mock-key`; set `AI_BASE_URL=http://localhost:4010/v1`). Never use in production. |

---

## What an employee can do

1. Sign in with company SSO.
2. Add their own Coarena key (encrypted in the browser) and test it live.
3. Start unlimited conversations; history is grouped Today / Yesterday / Previous 7 Days / Older,
   searchable, renamable, deletable, exportable (Markdown / JSON), and survives browser restarts.
4. Attach PNG / JPG / WebP / PDF / DOCX / TXT / CSV / XLSX (drag & drop, paste, or 📎) with previews and progress.
5. Get streaming answers with Markdown, tables, highlighted code, copy, regenerate, stop, edit-and-resend, retry.
6. Connect ScaleSKUs (their own login) and ask: *“Show my active Amazon advertising campaigns”*,
   *“Analyze campaign performance over the last 30 days”*, *“Find products with declining sales”* …
   Tool calls show live in the chat (“Retrieving campaign information…”).
7. Ask anything that needs the internet — *“Based on my resume, find fresher jobs in Bangalore above ₹30,000/month”*,
   news, prices, docs. The AI runs several **web searches** in parallel, **opens and reads pages** (including
   structured job postings), and answers with cited links. Toggle it with the **Web** button in the composer.
   No key needed; for production set `TAVILY_API_KEY` (or Brave / Serper / SearXNG) — see `.env.example`.
8. **Web search and Deep Research** (Settings → General, off by default; once on, used by itself when a question needs it), **memory across chats** (Settings → Memory), **live HTML/React/SVG
   previews**, **Mermaid diagrams**, **LaTeX maths**, a **calculator** tool, **voice dictation** and **read aloud**.
   Full comparison with ChatGPT and Claude: [FEATURES.md](FEATURES.md).

---

## Architecture

```
Browser (Next.js client)                       ATIL backend (Next.js route handlers)            External
──────────────────────────                    ──────────────────────────────────────          ───────────────────────────
IndexedDB (Dexie): conversations, messages,   /api/chat  ── stream ──►  AI client  ─────► coarena.ai/api/v1
  attachments, rolling summaries                 │  tool loop (max 6 rounds)
Web Crypto vault: AES-GCM encrypted keys         └─► MCP client (official SDK) ───────────────► scaleskus.com/mcp
localStorage: theme, sidebar only               /api/files/process (in-memory parse)              (OAuth 2.1 + PKCE,
                                                /api/files/ocr, /api/summarize, /api/models        per-employee token)
  key sent per request in `x-ai-key` ───────►   /api/connection/test, /api/mcp/*                ► vision provider (optional)
```

### Routes

Pages: `/` (new chat), `/c/[id]` (conversation), `/login`, `/settings`, `/settings/ai`, `/settings/mcp`, `/settings/privacy`.

| API | Purpose |
|---|---|
| `POST /api/chat` | SSE stream: status, deltas, tool start/end, image analysis, usage, errors |
| `GET /api/models` | Live model list from `GET /v1/models` with the employee's key |
| `POST /api/connection/test` | Validates the AI (or vision) key with a real tiny request |
| `POST /api/summarize` | Titles and rolling conversation summaries (stateless) |
| `GET /api/mcp/connect` · `/api/mcp/callback` | Start / finish the employee's ScaleSKUs OAuth sign-in |
| `GET /api/mcp/status` · `POST /api/mcp/test` · `GET /api/mcp/tools` | Connection state, live test, permitted tool discovery |
| `POST /api/mcp/execute` | Run one permitted read-only tool |
| `POST /api/mcp/disconnect` | Revoke + forget the employee's ScaleSKUs token |
| `POST /api/files/process` · `POST /api/files/ocr` | Temporary document extraction / OCR of scanned PDFs |
| `/api/auth/*` | SSO login/callback, passcode, dev login, logout, me |

No endpoint stores conversation transcripts.

---

## AI provider: Coarena (verified 2026-12-04 against coarena.ai/api/v1)

- One provider for chat **and** vision. Each employee creates a key at **https://coarena.ai/account/api**
  and pastes it in Settings → AI Provider. The same key is reused for images when the vision model is on
  the same host; a vision model on another host needs its own key (a key is never sent to a different provider).
- Base URL `https://coarena.ai/api/v1`, `Authorization: Bearer <key>`, `POST /chat/completions` (OpenAI-compatible),
  `GET /models` (adds per-model `capabilities` — vision, tools, reasoning efforts, max images — and `pricing`).
  The Settings model picker loads the live list with prices; the reasoning options come from the selected model.
- Streaming via SSE (`stream: true`, `[DONE]`, `stream_options.include_usage`), native tool calling,
  `reasoning_effort` none | minimal | low | medium | high | xhigh | max (validated per model), `max_completion_tokens`.
- Change provider with `AI_BASE_URL`, `AI_DEFAULT_MODEL`, `AI_PROVIDER_NAME`, `AI_KEYS_URL` (any OpenAI-compatible API).
- **Your own providers:** in Settings → AI Provider, employees can add any OpenAI-compatible API (OpenAI, OpenRouter,
  Google Gemini, Anthropic, Groq, DeepSeek, Mistral, xAI, Together, self-hosted) with a base URL and their own key.
  The model list is fetched from `{baseUrl}/models` automatically (or a model ID can be typed in), and the models
  appear grouped by provider in the model picker. The browser sends the base URL per request in `x-ai-base-url`;
  the server only accepts public https endpoints (`CUSTOM_PROVIDERS=off` disables it,
  `CUSTOM_PROVIDER_HOSTS` restricts it to a host list).

**Recommended models** (tested on a ScaleSKUs-style campaign analysis with tool calls; USD per 1M tokens in/out):

| Use | Model | Price | Notes |
|---|---|---|---|
| Chat (default) | `deepseek-v4-1-flash-1017`, reasoning **Off** | $0.18 / $0.72 | Best analysis per cost: correct ACoS, totals, caught a budget-cap breach. ~3.6 s, ≈ $0.0005 per answer. |
| Chat, harder questions | `gemini-3-8-flash` | $0.45 / $2.25 | Excellent quality, ≈ 5× the cost. |
| Chat, cheapest | `gpt-6-luna` | $0.06 / $0.30 | Fine for short questions; shallower analysis. |
| Vision (default) | `gpt-6-luna` | $0.06 / $0.30 | Accurate text reading in screenshots, up to 1,500 images per request. |

Turning reasoning up (High/Max) on DeepSeek makes answers ~4× slower and spends thousands of extra tokens;
use it only for complex multi-step analysis. Titles and summaries always use the model's lowest effort.

### Context-window management
Full history stays in IndexedDB. Each request sends the employee's custom instructions, a **rolling summary**
of older turns, and the **newest messages that fit the token budget** (Settings → General: 8K / 24K / 64K / 128K).
Messages that fall out of the window are folded into the summary first (`/api/summarize`), so nothing is silently lost.
Older attachments are trimmed; the latest turn's attachments are sent in full (up to 200K chars).

---

## ScaleSKUs MCP

Findings from the ScaleSKUs codebase (`D:\amazon-ads-platform\amazon-ads-platform`) and the live server:

| Item | Finding |
|---|---|
| Endpoint | `POST/GET /mcp` (`routes/mcp.php` → `McpController`), Streamable HTTP, JSON-RPC incl. batches |
| Auth | Laravel Passport, **OAuth 2.1 auth-code + PKCE (S256)**, RFC 9728/8414 discovery, Dynamic Client Registration at `/oauth/register` (5/hour/IP), revocation at `/oauth/revoke` |
| Scopes | `mcp:read`, `mcp:client` (client-safe subset), `mcp:actions` (writes) |
| Tenancy | Tenant bound from the token's `organization_id` (`ResolvesTenantFromToken`); per-account control modes; daily data allowance; trial gating |
| Tools | ~140 tools with `readOnlyHint` / `destructiveHint` annotations (analytics, ads, listings, automation, memory, sheets) |
| Ads writes | Queued as tasks needing human approval; unverified OAuth clients need `mcp:actions` to write |

Verified live (read-only GETs): `https://scaleskus.com/.well-known/oauth-protected-resource/mcp` and
`/.well-known/oauth-authorization-server` respond as above; `POST /mcp` without a token returns 401.

**How ATIL AI connects:** each employee clicks *Connect ScaleSKUs*, signs in on ScaleSKUs' own consent
screen, and ATIL AI receives a token **for that employee only**. ScaleSKUs' existing authorization and tenant
boundaries therefore apply unchanged — an employee can never see another employee's or another org's data.

**Read-only by construction (defence in depth):**
1. The token requests only `mcp:read` (`SCALESKUS_SCOPES`) — never `mcp:actions`.
2. Only tools annotated `readOnlyHint: true` and not `destructiveHint` are exposed to the model.
3. Write-looking tool names (`create_*`, `update_*`, `set_*`, `apply_*`, `delete_*`, …) are blocked even if mis-annotated.
4. Optional `MCP_TOOL_ALLOWLIST` / `MCP_TOOL_DENYLIST`.
5. Every call is re-checked server-side against the live catalog; arguments must be a bounded JSON object.

**Token storage:** encrypted (A256GCM JWE) httpOnly cookies bound to the employee's session subject; refreshed
automatically; revoked on disconnect. No server database. Tokens are never shown to the browser JS or passed to tools.

**Audit log:** one JSON line per tool call on stdout (`kind: "mcp.tool_call"`, employee, tool, argument *keys*,
outcome, ms). No chat content, argument values, results, tokens or keys.

**Orchestration:** the chat models support native OpenAI-style tool calling, so ATIL AI passes the permitted tool schemas,
executes returned `tool_calls` through the MCP client, wraps results in `<tool_result>` (treated as untrusted data),
and loops (max 6 rounds, last round forces a text answer). The system prompt forbids inventing business numbers;
failures and empty results are reported as such.

**Before production use with ScaleSKUs:**
- Register ATIL AI's redirect URI `${APP_URL}/api/mcp/callback`. Either let ATIL AI self-register via DCR once
  (the client id is cached in `.data/`), or pre-register and set `SCALESKUS_OAUTH_CLIENT_ID` (recommended for multi-instance deployments).
- Consider adding ATIL AI's host to ScaleSKUs `oauth.verified_redirect_hosts` only if ATIL later wants write tools — not needed for read-only.
- Write operations are intentionally not implemented. Adding them later requires a human-confirmation step in the UI
  plus the `mcp:actions` scope; ScaleSKUs still queues Amazon changes for approval.
- End-to-end MCP calls were **not** exercised against a live ScaleSKUs account during development (that needs a real employee sign-in).

---

## Security notes

- **BYOK:** keys are entered by the employee, encrypted with a random **non-extractable AES-GCM-256 key** (Web Crypto),
  stored as ciphertext in IndexedDB, decrypted only to make a request, sent in an `x-ai-key` header over HTTPS
  (enforced in production), used once, never logged, never persisted server-side. **There is no ATIL fallback key** —
  without a key the app shows *“Add your AI API key in Settings to start chatting.”*
- **Limits of local encryption:** it protects keys at rest (disk, backups, other profiles). It does **not** protect
  against a compromised browser/OS, malicious extensions, or malicious JavaScript running on this origin (XSS or a
  compromised dependency) — such code could ask the browser to decrypt. Mitigations in place: strict CSP with
  per-request script nonces and `strict-dynamic`, `connect-src 'self'`, `frame-ancestors 'none'`, no raw HTML in
  Markdown, remote images in model output are not loaded, pinned lockfile. Keep dependencies reviewed (`npm audit`).
- **Authentication:** by default (`AUTH_MODE=anonymous`) every page and API is open — no session, no login; chat history, settings, and API keys stay in the visitor's browser (IndexedDB). Setting `AUTH_MODE` to `password`/`oidc`/`passcode` puts every page and API back behind the employee session (`src/middleware.ts`).
- **Uploads:** size limits (15 MB, images 10 MB), magic-byte + extension + MIME agreement, PDF launch-action / embedded-file
  rejection, macro (`vbaProject.bin`) / zip-bomb / path-traversal checks, optional ClamAV (`CLAMAV_HOST`).
  Files are processed **in memory only** (never written to disk) and zeroed after parsing. Extracted text is wrapped in
  `<untrusted_document>` tags with tag-neutralisation to limit prompt injection.
- **Logging:** route errors log only messages; request headers/bodies are never logged.

---

## Employee authentication

| `AUTH_MODE` | Use |
|---|---|
| `anonymous` (used on chat.atil.ltd) | Open access: no login required. Everyone lands straight in the workspace; chats, settings, and API keys stay in the visitor's browser (IndexedDB). Anonymous requests are rate-limited by IP. |
| `password` | Team accounts: username + password. Users live in the `AUTH_USERS` secret as PBKDF2-SHA256 hashes (100k iterations, Workers-compatible) — never in the repo. Manage them in `team.local.json` (git-ignored) and run `npm run users:hash`. Rate-limited per IP and per account; unknown usernames take the same time as wrong passwords. |
| `oidc` | Company SSO via any OpenID Connect IdP — Google Workspace, Microsoft Entra ID, Okta… Set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, register redirect `${APP_URL}/api/auth/callback`, and restrict with `ALLOWED_EMAIL_DOMAINS`. PKCE + nonce + JWKS-verified ID token. |
| `passcode` | Interim only: work email on `ALLOWED_EMAIL_DOMAINS` + shared `EMPLOYEE_ACCESS_CODE` (rate-limited). Weaker than SSO. |
| `dev` | Local development; ignored in production builds. |

If no mode or `SESSION_SECRET` is configured, nobody can sign in. Sessions are 12-hour signed httpOnly cookies.

---

## Environment variables

See [`.env.example`](.env.example) for the full annotated list: `APP_URL`, `SESSION_SECRET`, `AUTH_MODE`,
`ALLOWED_EMAIL_DOMAINS`, `AUTH_USERS`, `OIDC_*`, `EMPLOYEE_ACCESS_CODE`, `AI_BASE_URL`, `AI_DEFAULT_MODEL`, `AI_PROVIDER_NAME`, `AI_KEYS_URL`,
`VISION_ALLOWED_HOSTS`, `SCALESKUS_BASE_URL`, `SCALESKUS_SCOPES`, `SCALESKUS_OAUTH_CLIENT_ID`,
`SCALESKUS_TIMEOUT_MS`, `MCP_TOOL_ALLOWLIST`, `MCP_TOOL_DENYLIST`, `MAX_UPLOAD_MB`, `CLAMAV_HOST`, `CLAMAV_PORT`.
No AI keys belong in env files.

## Deploying to Cloudflare (chat.atil.ltd)

See [DEPLOY.md](DEPLOY.md).

## Branding

Replace `public/brand/logo-mark.svg` (the current mark is a placeholder) and edit `src/config/brand.ts`.
Colours live in `src/app/globals.css` (`--accent`, `--paper`, …). Fonts in `src/fonts/` come from the wedding
template — **MD Nichrome is a trial (“Test”) font; license it (or swap it) before production.**

## Tests

`tests/api-key-handling` (vault encryption, non-extractable key, IV freshness, header validation) ·
`tests/chat-persistence` (restore after reopen, search, rename, delete cascade, export, context planning, date groups) ·
`tests/mcp-authorization` (read-only policy, allow/deny lists, arg validation, sealed per-employee tokens, tool-result injection containment) ·
`tests/file-processing` (signature validation, PDF/ZIP scanning, PDF/XLSX/CSV/TXT extraction, OCR detection) ·
`tests/provider-stream` (SSE parsing, fragmented parallel tool calls, error mapping, key redaction, temperature) ·
`tests/vision-key` (vision key reuse only on the same provider host).
