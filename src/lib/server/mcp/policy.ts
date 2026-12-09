/**
 * Tool-level permission policy for ScaleSKUs MCP tools.
 *
 * Phase 1 is strictly read-only. A tool is exposed to the model only when ALL hold:
 *  - the server annotates it `readOnlyHint: true`,
 *  - its name does not look like a write operation (defence in depth if an annotation is wrong),
 *  - it is not on MCP_TOOL_DENYLIST, and (when MCP_TOOL_ALLOWLIST is set) it is on that list.
 * The OAuth token itself is also minted without the `mcp:actions` scope.
 */

export type ToolAnnotations = {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  title?: string;
};

export type ToolInfo = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: ToolAnnotations;
};

const WRITE_NAME = /^(create|update|delete|remove|set|add|apply|execute|harvest|run_workflow|schedule|share|edit|generate|memory_remember|memory_forget|send|post|put|patch|pause|enable|disable|archive|upload)(_|$)/i;

function csv(v: string | undefined) {
  return new Set(
    (v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export function toolDecision(tool: ToolInfo, env: Record<string, string | undefined> = process.env): { allowed: boolean; reason?: string } {
  const deny = csv(env.MCP_TOOL_DENYLIST);
  const allow = csv(env.MCP_TOOL_ALLOWLIST);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(tool.name)) return { allowed: false, reason: "invalid tool name" };
  if (deny.has(tool.name)) return { allowed: false, reason: "denied by ATIL policy" };
  if (allow.size > 0 && !allow.has(tool.name)) return { allowed: false, reason: "not on ATIL allowlist" };
  if (tool.annotations?.readOnlyHint !== true) return { allowed: false, reason: "not marked read-only by the server" };
  if (tool.annotations?.destructiveHint === true) return { allowed: false, reason: "destructive" };
  if (WRITE_NAME.test(tool.name)) return { allowed: false, reason: "write operation (requires human confirmation; not enabled)" };
  return { allowed: true };
}

export function filterTools(tools: ToolInfo[], env?: Record<string, string | undefined>) {
  const allowed: ToolInfo[] = [];
  const blocked: { name: string; reason: string }[] = [];
  for (const t of tools) {
    const d = toolDecision(t, env);
    if (d.allowed) allowed.push(t);
    else blocked.push({ name: t.name, reason: d.reason ?? "blocked" });
  }
  return { allowed, blocked };
}

/** Validate tool arguments are a plain JSON object of bounded size before forwarding. */
export function validateArgs(args: unknown): Record<string, unknown> {
  if (args === undefined || args === null || args === "") return {};
  if (typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be a JSON object.");
  const json = JSON.stringify(args);
  if (json.length > 20_000) throw new Error("Tool arguments are too large.");
  return args as Record<string, unknown>;
}

/** Friendly progress label for a tool call, shown in the chat. */
export function toolLabel(name: string): string {
  const n = name.toLowerCase();
  if (n.includes("campaign")) return "Retrieving campaign information…";
  if (n.includes("profile")) return "Looking up your ScaleSKUs accounts…";
  if (n.includes("keyword") || n.includes("search_term")) return "Pulling keyword and search-term data…";
  if (n.includes("product") || n.includes("sales") || n.includes("inventory")) return "Retrieving product performance…";
  if (n.includes("budget") || n.includes("profit")) return "Checking spend and budgets…";
  return "Querying ScaleSKUs…";
}
