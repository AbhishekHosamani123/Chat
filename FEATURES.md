# ATIL AI vs ChatGPT and Claude — feature comparison

Last updated 2026-12-06. ChatGPT and Claude features are listed from their public consumer
apps (chatgpt.com, claude.ai); exact availability varies by plan.

**Legend:** ✅ in ATIL AI · 🆕 added in this release · ⏭️ possible next step · ⛔ not planned (reason given)

## 1. Conversation basics

| Capability | ChatGPT | Claude | ATIL AI |
|---|:-:|:-:|---|
| Streaming answers, stop, regenerate | ✓ | ✓ | ✅ |
| Edit a message and re-send | ✓ | ✓ | ✅ |
| Version arrows between edits/regenerations (branching) | ✓ | ✓ | ⏭️ edits currently replace the later messages |
| Chat history, rename, delete, search | ✓ | ✓ | ✅ (stored only in your browser) |
| Export chats | ✓ | ✓ | ✅ Markdown / JSON |
| Share a chat by public link | ✓ | ✓ | ⛔ needs server-side transcript storage, which ATIL AI avoids for privacy |
| Temporary / incognito chat | ✓ | ✓ | ⏭️ |
| Projects / folders with shared instructions and files | ✓ | ✓ | ⏭️ |
| Custom instructions / personalisation | ✓ | ✓ | ✅ |
| Response styles (concise, formal, explanatory) | ✓ | ✓ | ✅ via custom instructions |
| Model picker, reasoning ("thinking") level | ✓ | ✓ | ✅ any model your provider offers, plus reasoning effort |
| Several API keys with automatic failover | – | – | ✅ ATIL-only |
| Bring your own provider (any OpenAI-compatible base URL + key, models listed automatically) | – | – | ✅ ATIL-only |
| Long chats condensed automatically | ✓ | ✓ | ✅ rolling summary |

## 2. Knowledge and research

| Capability | ChatGPT | Claude | ATIL AI |
|---|:-:|:-:|---|
| Live web search with citations | ✓ | ✓ | ✅ several searches in parallel, cited links |
| Read any web page / PDF from a link | ✓ | ✓ | ✅ including structured job postings (title, company, salary, date) |
| **Deep Research** (multi-step report with sources) | ✓ | ✓ | 🆕 turn on in Settings → General (off by default); then it starts by itself for research / comparison questions: up to 30 rounds of searching and reading, then a cited report |
| Memory across chats | ✓ | ✓ | 🆕 the AI saves and forgets facts itself; you can view, edit, add and delete them in Settings → Memory; kept only in your browser |
| Company data connectors (MCP) | ✓ | ✓ | ✅ ScaleSKUs (Amazon Ads, Seller/Vendor Central), read-only |
| Exact maths (calculator / code for numbers) | ✓ | ✓ | 🆕 `calculate` tool (percentages, EMI-style formulas, statistics) |
| Current date/time in any time zone | ✓ | ✓ | 🆕 `get_current_time` tool |

## 3. Files and output

| Capability | ChatGPT | Claude | ATIL AI |
|---|:-:|:-:|---|
| Upload PDF, Word, Excel, CSV, text | ✓ | ✓ | ✅ |
| Image understanding (vision) | ✓ | ✓ | ✅ via a vision model |
| Scanned PDFs (OCR) | ✓ | ✓ | ✅ |
| Create Excel files | ✓ | ✓ | ✅ with formulas, multiple sheets, preview |
| Create Word / PDF documents | ✓ | ✓ | ✅ side-panel viewer, download as .docx / .pdf |
| Download any table as Excel | – | – | ✅ ATIL-only |
| **Live previews of HTML / React / SVG** (Canvas, Artifacts) | ✓ | ✓ | 🆕 **Preview** button opens a sandboxed live view with Preview / Code tabs, reload, copy and download; React supports TypeScript, npm imports and Tailwind |
| Diagrams (flowcharts, sequence, mind maps, Gantt) | ✓ | ✓ | 🆕 Mermaid diagrams drawn in the chat, downloadable as SVG |
| Maths formulas (LaTeX) | ✓ | ✓ | 🆕 rendered with KaTeX |
| Syntax-highlighted code with copy | ✓ | ✓ | ✅ |
| Image generation | ✓ | – | ⏭️ needs an image model on the AI provider |
| Run Python on uploaded data (Code Interpreter / Analysis) | ✓ | ✓ | ⏭️ planned with an in-browser Python runtime (Pyodide); calculator and spreadsheet formulas cover common cases today |

## 4. Voice and accessibility

| Capability | ChatGPT | Claude | ATIL AI |
|---|:-:|:-:|---|
| Dictation (speak your message) | ✓ | ✓ | 🆕 microphone button (browser speech recognition, Chrome/Edge/Safari) |
| Read answers aloud | ✓ | ✓ | 🆕 speaker button on every answer (runs on your device) |
| Real-time two-way voice conversation | ✓ | ✓ | ⏭️ |
| Light / dark theme, mobile layout | ✓ | ✓ | ✅ |

## 5. Agents and automation

| Capability | ChatGPT | Claude | ATIL AI |
|---|:-:|:-:|---|
| Tool use in a loop (agentic answers) | ✓ | ✓ | ✅ up to 12 tool rounds, 30 in Research mode, independent calls in parallel |
| Browser agent that clicks and types on websites | ✓ | ✓ | ⛔ needs a hosted browser; out of scope |
| Scheduled tasks / reminders | ✓ | – | ⏭️ |
| Custom GPTs / custom assistants | ✓ | ✓ (Projects) | ⏭️ |

## 6. Privacy and security (where ATIL AI goes further)

| | ChatGPT | Claude | ATIL AI |
|---|:-:|:-:|---|
| Chats stored on the vendor's servers | yes | yes | **no**: chats, files and memory stay in your browser |
| Bring your own API key, encrypted locally | – | – | ✅ |
| Company sign-in (password / SSO), rate limits | team plans | team plans | ✅ |
| Web content treated as untrusted data (prompt-injection guard) | ✓ | ✓ | ✅ wrapped and neutralised |
| Page reading blocks private/internal addresses | ✓ | ✓ | ✅ every redirect re-checked |
| Live previews isolated from the app | ✓ | ✓ | ✅ opaque-origin sandbox, no access to cookies, keys or storage |
| Read-only company connectors with audit log | – | – | ✅ |

## How to use the new features

- **Web search and Deep Research:** both are off by default — turn them on in **Settings → General**. Once on, there are no buttons: ask for anything current ("find recent jobs in Bangalore with apply links", "latest news on…") and it searches the web; ask to research or compare ("compare … in depth") and it runs Deep Research. While it works you see one short status line ("Searching the web…", "Reading naukri.com…", "Analysing the results…"); afterwards "Used N sources" shows what it read.
- **Memory:** tell it about yourself or say "remember that…". Manage it in **Settings → Memory**. Say "forget…" to remove a fact.
- **Previews:** ask for "a landing page", "an EMI calculator", "a React dashboard" or "a chart of …", then press **Preview** on the code block.
- **Diagrams and maths:** ask for "a flowchart of …" or "the formula for …".
- **Voice:** press the microphone to dictate; press the speaker under an answer to hear it.
- **Your own AI provider:** Settings → AI Provider → **Add provider**. Pick a preset (OpenAI, OpenRouter, Gemini, Groq …) or paste any OpenAI-compatible base URL, add your key, and its models load automatically. Choose one in the model picker.

## Configuration

| Setting | Where | Notes |
|---|---|---|
| `TAVILY_API_KEY` / `BRAVE_SEARCH_API_KEY` / `SERPER_API_KEY` / `SEARXNG_URL` | server env (Cloudflare secret) | Recommended for production web search; free keyless search may be rate-limited. |
| `WEB_SEARCH=off` | server env | Turns web tools off for everyone. |
| Web search, Deep Research | Settings → General | Off by default, per user. When on, used by itself when a question needs it. `WEB_SEARCH=off` disables web search for everyone. |
| Memory on/off | Settings → Memory | Per user, stored in the browser. |
| `CUSTOM_PROVIDERS=off` / `CUSTOM_PROVIDER_HOSTS` | server env | Turn off, or restrict to listed hosts, the "your own provider" option. |

Live previews load libraries from public CDNs (jsdelivr, esm.sh, Tailwind CDN), so the browser
needs internet access to them.
