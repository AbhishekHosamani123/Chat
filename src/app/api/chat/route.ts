import { NextResponse } from "next/server";
import { z } from "zod";
import { LIMITS, AI, scaleskusConfig, googleConfig } from "@/lib/server/config";
import { handle, readKeyHeader, rateKey, requireHttps } from "@/lib/server/http";
import { ProviderError, streamCompletion, type OaiMessage, type OaiTool, type OaiToolCall } from "@/lib/server/ai/provider";
import { renderUserContent, systemPrompt, wrapToolResult } from "@/lib/server/ai/prompts";
import { analyzeImages, resolveVisionKey } from "@/lib/server/ai/vision";
import { sseEncode } from "@/lib/server/ai/sse";
import { compactToolResults } from "@/lib/server/ai/compact";
import { readBaseUrl } from "@/lib/server/ai/endpoint";
import { detectIntent } from "@/lib/server/ai/intent";
import { executeTool, listPermittedTools, openSession, type McpSession } from "@/lib/server/mcp/client";
import { toolLabel, type ToolInfo } from "@/lib/server/mcp/policy";
import { builtinLabel, builtinTools, isBuiltinTool, isWebTool, runBuiltinTool, type BuiltinResult } from "@/lib/server/web/tools";
import { readTokens } from "@/lib/server/mcp/token-store";
import { googleHasWriteScope } from "@/lib/server/google/client";
import { readGoogleTokens } from "@/lib/server/google/token-store";
import { googleToolLabel, googleTools, isGoogleTool, runGoogleTool } from "@/lib/server/google/tools";
import { parseBufferToWorkbook, parseCsvTextToWorkbook, WorkbookRegistry } from "@/lib/server/sheets/engine";
import { isSheetTool, runSheetTool, SHEET_TOOLS, sheetToolLabel } from "@/lib/server/sheets/tools";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireEmployee } from "@/lib/server/identity";
import type { StreamEvent } from "@/lib/shared/types";

export const maxDuration = 300;

const Attachment = z.object({
  id: z.string().max(64),
  kind: z.enum(["image", "document"]),
  name: z.string().max(260),
  mime: z.string().max(120),
  text: z.string().max(LIMITS.maxExtractChars).optional(),
  dataUrl: z.string().max(14_000_000).optional(),
  analysis: z.string().max(40_000).optional(),
  fileBase64: z.string().max(21_000_000).optional(),
  driveFile: z
    .object({
      id: z.string().max(140),
      mime: z.string().max(200),
      name: z.string().max(260),
      webViewLink: z.string().max(600).optional(),
    })
    .optional(),
});
const Body = z.object({
  model: z.string().min(1).max(200),
  reasoningEffort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh", "max"]).optional(),
  temperature: z.number().min(0).max(2).optional(),
  customInstructions: z.string().max(4000).optional(),
  summary: z.string().max(20_000).optional(),
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(200_000), attachments: z.array(Attachment).max(10).optional() }))
    .min(1)
    .max(200),
  useTools: z.boolean(),
  useGoogle: z.boolean().optional(),
  googleWrite: z.boolean().optional(),
  /** Web search on (Settings → General). Admins can turn it off for everyone with WEB_SEARCH=off. */
  useWeb: z.boolean().optional(),
  /** Deep Research on (Settings → General); only used with web search. */
  useResearch: z.boolean().optional(),
  research: z.boolean().optional(),
  memories: z.array(z.string().max(400)).max(200).optional(),
  vision: z.object({ baseUrl: z.string().url().max(300), model: z.string().min(1).max(120) }).optional(),
});

export const POST = handle(async (req: Request) => {
  const employee = await requireEmployee();
  requireHttps(req);
  if (!rateLimit(rateKey("chat", employee, req), 40, 60_000)) {
    return NextResponse.json({ error: "Too many requests. Wait a moment.", code: "rate_limited" }, { status: 429 });
  }
  const apiKey = readKeyHeader(req, "x-ai-key");
  if (!apiKey) return NextResponse.json({ error: "Add your AI API key in Settings to start chatting.", code: "no_key" }, { status: 400 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid chat request.", code: "bad_request" }, { status: 400 });
  const body = parsed.data;
  const baseUrl = readBaseUrl(req); // custom provider, or undefined for the default
  const visionKey = resolveVisionKey(req, body.vision?.baseUrl, baseUrl ?? AI.baseUrl);

  // ── MCP: open the employee's ScaleSKUs session before streaming (may refresh the token cookie).
  const sc = scaleskusConfig();
  const scaleskusConnected = sc.enabled && !!(await readTokens(employee.sub));
  let mcp: McpSession | null = null;
  let permitted: ToolInfo[] = [];
  let mcpProblem: string | null = null;
  if (body.useTools && scaleskusConnected) {
    try {
      mcp = await openSession(employee);
      permitted = (await listPermittedTools(mcp)).allowed;
    } catch (e) {
      mcpProblem = (e as Error).message;
      await mcp?.close();
      mcp = null;
    }
  }

  // ── Google Drive & Sheets connection check
  const gc = googleConfig();
  const googleTokens = gc.enabled ? await readGoogleTokens(employee.sub) : null;
  const googleConnected = !!googleTokens;
  const googleActive = googleConnected && body.useGoogle !== false;
  const googleCanWrite = googleActive && body.googleWrite !== false && googleHasWriteScope(googleTokens!);

  const upstream = new AbortController();
  req.signal.addEventListener("abort", () => upstream.abort());

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: StreamEvent) => {
        try {
          controller.enqueue(sseEncode(e));
        } catch {
          /* client went away */
        }
      };
      try {
        if (mcpProblem) send({ type: "status", text: `ScaleSKUs unavailable: ${mcpProblem}` });

        // ── Images in the latest message → vision model (once; the browser caches the analysis).
        const msgs = body.messages;
        const last = msgs[msgs.length - 1];
        const pending = (last.attachments ?? []).filter((a) => a.kind === "image" && a.dataUrl && !a.analysis);
        if (pending.length) {
          if (!body.vision || !visionKey) {
            send({ type: "status", text: "Images need a vision model — add one in Settings → AI Provider." });
          } else {
            send({ type: "status", text: pending.length > 1 ? `Analyzing ${pending.length} images…` : "Analyzing image…" });
            for (const a of pending) {
              try {
                a.analysis = await analyzeImages({
                  apiKey: visionKey,
                  baseUrl: body.vision.baseUrl,
                  model: body.vision.model,
                  question: last.content,
                  images: [{ name: a.name, dataUrl: a.dataUrl! }],
                  signal: upstream.signal,
                });
                send({ type: "image_analysis", attachmentId: a.id, text: a.analysis });
              } catch (e) {
                send({ type: "status", text: `Could not analyze ${a.name}: ${(e as Error).message}` });
              }
            }
          }
        }

        // ── Heavy spreadsheet registry: register any uploaded .xlsx / .csv attachments in this conversation
        const registry = new WorkbookRegistry();
        let hasSpreadsheetAttachment = false;
        let hasDriveAttachment = false;
        for (const m of msgs) {
          for (const a of m.attachments ?? []) {
            if (a.driveFile) hasDriveAttachment = true;
            const lower = a.name.toLowerCase();
            const isXlsx = lower.endsWith(".xlsx") || a.mime.includes("spreadsheetml");
            const isCsv = lower.endsWith(".csv") || a.mime === "text/csv" || a.mime === "application/csv";
            if (!isXlsx && !isCsv) continue;
            hasSpreadsheetAttachment = true;
            try {
              if (a.fileBase64) {
                const buf = Buffer.from(a.fileBase64, "base64");
                const wb = await parseBufferToWorkbook(buf, isCsv ? "csv" : "xlsx", {
                  id: a.id,
                  title: a.name,
                  source: `attachment:${a.name}`,
                });
                registry.register(wb);
              } else if (a.text) {
                const wb = await parseCsvTextToWorkbook(a.text, {
                  id: a.id,
                  title: a.name,
                  source: `attachment:${a.name}`,
                });
                registry.register(wb);
              }
            } catch {
              /* ignore malformed fallback */
            }
          }
        }

        // Web search and Deep Research are settings (off by default). When on, they are used by
        // themselves whenever the question needs them.
        const intent = detectIntent(last.content);
        const webTools = builtinTools({ web: body.useWeb === true, memory: body.memories !== undefined });
        const webAvailable = webTools.some((t) => isWebTool(t.function.name));
        const research = webAvailable && body.useResearch === true && (!!body.research || intent.research);
        const sheetPromptHint = /\b(excel|xlsx|csv|spreadsheet|sheet|pivot|vlookup|xlookup|workbook|google sheet)\b/i.test(last.content);
        const sheetToolsAvailable = hasSpreadsheetAttachment || hasDriveAttachment || googleActive || sheetPromptHint;
        const gTools = googleActive ? googleTools(googleCanWrite) : [];
        const mcpTools: OaiTool[] = permitted
          .filter((t) => !isBuiltinTool(t.name) && !isSheetTool(t.name) && !isGoogleTool(t.name))
          .map((t) => ({
            type: "function",
            function: {
              name: t.name,
              description: (t.description ?? "").slice(0, 1024),
              parameters: (t.inputSchema as Record<string, unknown>) ?? { type: "object", properties: {} },
            },
          }));
        const tools: OaiTool[] = [
          ...webTools,
          ...(sheetToolsAvailable ? SHEET_TOOLS : []),
          ...gTools,
          ...mcpTools,
        ];

        const messages: OaiMessage[] = [
          {
            role: "system",
            content: systemPrompt({
              toolsAvailable: mcpTools.length > 0,
              googleAvailable: googleActive,
              googleConnected,
              googleCanWrite,
              sheetToolsAvailable,
              webAvailable,
              research,
              mustSearch: webAvailable && (intent.web || research),
              webOffButNeeded: !webAvailable && intent.web,
              memories: body.memories,
              scaleskusConnected,
              customInstructions: body.customInstructions,
              summary: body.summary,
              user: { name: employee.name, role: employee.role },
            }),
          },
          ...msgs.map((m, i): OaiMessage =>
            m.role === "user" ? { role: "user", content: renderUserContent(m, i === msgs.length - 1) } : { role: "assistant", content: m.content },
          ),
        ];

        let finishReason = "stop";
        const maxRounds = research ? LIMITS.maxResearchRounds : LIMITS.maxToolRounds;
        if (research) send({ type: "status", text: body.research ? "Planning the research…" : "Deep research started automatically — planning…" });
        for (let round = 0; round <= maxRounds; round++) {
          const lastRound = round === maxRounds;
          if (round > 0) send({ type: "status", text: research ? `Researching — step ${round} of up to ${maxRounds}…` : "Analyzing results…" });
          // Tool results the model has already read in an earlier round are shortened, so each round
          // does not resend every full web page (that quickly hits per-minute token limits).
          if (round > 1) compactToolResults(messages);
          let text = "";
          let calls: OaiToolCall[] = [];
          for await (const c of streamCompletion({
            apiKey,
            baseUrl,
            model: body.model || AI.defaultModel,
            messages,
            tools: tools.length ? tools : undefined,
            toolChoice: lastRound ? "none" : "auto",
            reasoningEffort: body.reasoningEffort,
            temperature: body.temperature,
            signal: upstream.signal,
            onRetry: (secs, attempt, status) =>
              send({ type: "status", text: `${status === 429 ? "AI provider rate limit reached" : "AI provider is busy"} — waiting ${secs}s and retrying (attempt ${attempt})…` }),
          })) {
            if (c.kind === "text") {
              text += c.text;
              send({ type: "delta", text: c.text });
            } else if (c.kind === "tool_calls") calls = c.calls;
            else if (c.kind === "usage") send({ type: "usage", promptTokens: c.prompt, completionTokens: c.completion });
            else if (c.kind === "finish") finishReason = c.reason;
          }
          if (!calls.length) break;

          messages.push({ role: "assistant", content: text || null, tool_calls: calls });
          if (round === 0 && mcp && calls.some((c) => !isBuiltinTool(c.function.name) && !isSheetTool(c.function.name) && !isGoogleTool(c.function.name))) {
            send({ type: "status", text: "Connecting to ScaleSKUs…" });
          }
          // Independent calls (e.g. several searches) run in parallel; results go back in call order.
          const prepared = calls.map((call) => {
            let args: unknown = {};
            try {
              args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
            } catch {
              args = null;
            }
            const name = call.function.name;
            const builtin = isBuiltinTool(name);
            const sheet = isSheetTool(name);
            const google = isGoogleTool(name);
            const label = builtin
              ? builtinLabel(name, args)
              : sheet
                ? sheetToolLabel(name, args)
                : google
                  ? googleToolLabel(name, args)
                  : toolLabel(name);
            const source: StreamEvent["type"] extends never ? never : "web" | "scaleskus" | "google" | "sheets" | "tool" = builtin
              ? isWebTool(name)
                ? "web"
                : "tool"
              : sheet
                ? "sheets"
                : google
                  ? "google"
                  : "scaleskus";
            send({ type: "tool_start", id: call.id, name, label, source });
            return { call, args, builtin, sheet, google };
          });
          const results = await Promise.all(
            prepared.map(async ({ call, args, builtin, sheet, google }) => {
              const objArgs = (args && typeof args === "object" && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
              const r: BuiltinResult =
                args === null
                  ? { ok: false, text: "The tool arguments were not valid JSON." }
                  : builtin
                    ? await runBuiltinTool(call.function.name, args, upstream.signal)
                    : sheet
                      ? await runSheetTool(
                          {
                            registry,
                            employee,
                            googleEnabled: googleActive,
                            onArtifact: (json) => send({ type: "sheet_artifact", json }),
                          },
                          call.function.name,
                          objArgs,
                        )
                      : google
                        ? await runGoogleTool({ employee, registry, allowWrite: googleCanWrite }, call.function.name, objArgs)
                        : mcp
                          ? await executeTool(mcp, employee, permitted, call.function.name, args)
                          : { ok: false, text: `The tool ${call.function.name} is not available.` };
              if (r.memory) send({ type: "memory", action: r.memory.action, text: r.memory.text });
              send({ type: "tool_end", id: call.id, name: call.function.name, ok: r.ok });
              return { call, r };
            }),
          );
          for (const { call, r } of results) {
            messages.push({ role: "tool", tool_call_id: call.id, content: wrapToolResult(call.function.name, r.ok, r.text) });
          }
          if (text) send({ type: "delta", text: "\n\n" });
        }
        send({ type: "done", finishReason });
      } catch (e) {
        if (upstream.signal.aborted) {
          send({ type: "done", finishReason: "aborted" });
        } else if (e instanceof ProviderError) {
          send({ type: "error", message: e.message, code: e.code, retryable: e.retryable });
        } else {
          send({ type: "error", message: `Something went wrong: ${String((e as Error)?.message ?? e).slice(0, 200)}`, retryable: true });
        }
      } finally {
        await mcp?.close();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      upstream.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
});
