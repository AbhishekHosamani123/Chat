import "server-only";

/**
 * Execution audit log for MCP tool calls. One JSON line per event on stdout,
 * for the host's log pipeline. Records WHO ran WHICH tool, outcome and timing —
 * never chat content, tool arguments' values, results, tokens or API keys.
 */
export function auditToolCall(e: {
  employee: string;
  tool: string;
  argKeys: string[];
  outcome: "ok" | "error" | "blocked" | "timeout";
  ms: number;
  reason?: string;
}) {
  const line = {
    at: new Date().toISOString(),
    kind: "mcp.tool_call",
    employee: e.employee,
    tool: e.tool,
    arg_keys: e.argKeys.slice(0, 20),
    outcome: e.outcome,
    ms: e.ms,
    ...(e.reason ? { reason: e.reason.slice(0, 200) } : {}),
  };
  console.info(JSON.stringify(line));
}

export function auditEvent(kind: string, employee: string, detail?: string) {
  console.info(JSON.stringify({ at: new Date().toISOString(), kind, employee, ...(detail ? { detail: detail.slice(0, 200) } : {}) }));
}
