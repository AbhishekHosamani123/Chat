import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { scaleskusConfig } from "../config";
import { whoIs, type Employee } from "../identity";
import { auditToolCall } from "./audit";
import { refresh } from "./oauth";
import { filterTools, toolDecision, validateArgs, type ToolInfo } from "./policy";
import { readTokens, writeTokens, type McpTokens } from "./token-store";

export class McpNotConnected extends Error {
  constructor(msg = "ScaleSKUs is not connected. Connect it in Settings → MCP Connections.") {
    super(msg);
  }
}

/** Returns valid tokens for the employee, refreshing them if they are about to expire. */
export async function freshTokens(employee: Employee): Promise<McpTokens> {
  const t = await readTokens(employee.sub);
  if (!t) throw new McpNotConnected();
  const soon = Math.floor(Date.now() / 1000) + 60;
  if (t.expires_at && t.expires_at < soon) {
    if (!t.refresh_token) throw new McpNotConnected("Your ScaleSKUs session expired. Reconnect in Settings → MCP Connections.");
    try {
      const nt = await refresh(t.refresh_token, t.client_id);
      const updated: McpTokens = {
        ...t,
        access_token: nt.access_token,
        refresh_token: nt.refresh_token ?? t.refresh_token,
        expires_at: nt.expires_in ? Math.floor(Date.now() / 1000) + nt.expires_in : undefined,
      };
      await writeTokens(updated);
      return updated;
    } catch {
      throw new McpNotConnected("Your ScaleSKUs session expired. Reconnect in Settings → MCP Connections.");
    }
  }
  return t;
}

export type McpSession = {
  client: Client;
  tokens: McpTokens;
  close: () => Promise<void>;
};

/** Open an MCP session (initialize handshake) as this employee. Caller must close(). */
export async function openSession(employee: Employee): Promise<McpSession> {
  const c = scaleskusConfig();
  if (!c.enabled) throw new McpNotConnected("ScaleSKUs is not configured on this server (SCALESKUS_BASE_URL).");
  const tokens = await freshTokens(employee);
  const transport = new StreamableHTTPClientTransport(new URL(c.mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}`, "User-Agent": "ATIL-AI/1.0 (MCP client)" } },
  });
  const client = new Client({ name: "atil-ai", version: "1.0.0" }, { capabilities: {} });
  try {
    await client.connect(transport, { timeout: c.timeoutMs });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/401|unauthori[sz]ed/i.test(msg)) throw new McpNotConnected("ScaleSKUs rejected the session. Reconnect in Settings → MCP Connections.");
    throw new Error(`Could not reach ScaleSKUs MCP: ${msg.slice(0, 200)}`);
  }
  return {
    client,
    tokens,
    close: async () => {
      try {
        await client.close();
      } catch {
        /* ignore */
      }
    },
  };
}

export async function listPermittedTools(s: McpSession) {
  const all: ToolInfo[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await s.client.listTools(cursor ? { cursor } : undefined, { timeout: scaleskusConfig().timeoutMs });
    all.push(...(r.tools as ToolInfo[]));
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return filterTools(all);
}

function isTransient(e: unknown) {
  const m = String((e as Error)?.message ?? e);
  return /ECONNRESET|ETIMEDOUT|fetch failed|socket hang up|503|502/i.test(m);
}

/**
 * Execute a permitted (read-only) tool. Re-checks the policy against the server's
 * current tool list so the model cannot call anything outside it.
 * Read-only tools are retried once on transient network errors.
 */
export async function executeTool(
  s: McpSession,
  employee: Employee,
  permitted: ToolInfo[],
  name: string,
  rawArgs: unknown,
): Promise<{ ok: boolean; text: string }> {
  const start = Date.now();
  const tool = permitted.find((t) => t.name === name);
  if (!tool || !toolDecision(tool).allowed) {
    auditToolCall({ employee: whoIs(employee), tool: name, argKeys: [], outcome: "blocked", ms: 0, reason: "not permitted" });
    return { ok: false, text: `Tool "${name}" is not permitted for Rohit AI (read-only access only).` };
  }
  let args: Record<string, unknown>;
  try {
    args = validateArgs(rawArgs);
  } catch (e) {
    return { ok: false, text: (e as Error).message };
  }
  const timeout = scaleskusConfig().timeoutMs;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await s.client.callTool({ name, arguments: args }, undefined, { timeout });
      const content = (r.content ?? []) as Array<{ type: string; text?: string }>;
      const text = content
        .map((c) => (c.type === "text" ? c.text ?? "" : `[${c.type} content omitted]`))
        .join("\n")
        .slice(0, 60_000);
      const ok = !r.isError;
      auditToolCall({ employee: whoIs(employee), tool: name, argKeys: Object.keys(args), outcome: ok ? "ok" : "error", ms: Date.now() - start });
      return { ok, text: text || (ok ? "(The tool returned no data.)" : "(The tool reported an error without details.)") };
    } catch (e) {
      if (attempt === 0 && isTransient(e)) continue;
      const msg = String((e as Error)?.message ?? e);
      const timedOut = /timeout|timed out/i.test(msg);
      auditToolCall({ employee: whoIs(employee), tool: name, argKeys: Object.keys(args), outcome: timedOut ? "timeout" : "error", ms: Date.now() - start, reason: msg });
      return { ok: false, text: timedOut ? "ScaleSKUs did not respond in time." : `ScaleSKUs tool error: ${msg.slice(0, 300)}` };
    }
  }
  return { ok: false, text: "ScaleSKUs tool failed." };
}
