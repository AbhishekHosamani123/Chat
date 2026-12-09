// Local mock of the Inception (OpenAI-compatible) API for UI development and E2E checks.
// Usage: node scripts/mock-mercury.mjs   then set AI_BASE_URL=http://localhost:4010/v1
// Accepts only the API key "mock-key". Never use in production.
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT ?? 4010);
const ANSWER = `Here's a quick overview of what I can help with:

## Capabilities
- **Analyze documents** — PDFs, Word, Excel and CSV
- **Answer questions** about your *ScaleSKUs* data
- Write and review \`code\`

| Metric | Value |
|---|---|
| Spend | ₹12,400 |
| ACoS | 14.2% |

\`\`\`ts
const greet = (name: string) => \`Hello, \${name}!\`;
\`\`\`

> Tip: attach a spreadsheet and ask me to summarize it.`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

http
  .createServer(async (req, res) => {
    const auth = req.headers.authorization ?? "";
    if (auth !== "Bearer mock-key") {
      res.writeHead(401, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "Invalid API key", type: "authentication_error" } }));
    }
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({
          data: [
            { id: "mercury-3", name: "Inception: Mercury 3", context_length: 1000000, supported_endpoints: ["chat.completions"], supported_features: ["tools"], input_modalities: ["text"] },
            { id: "mercury-2", name: "Inception: Mercury 2", context_length: 128000, supported_endpoints: ["chat.completions"], supported_features: ["tools"], input_modalities: ["text"] },
          ],
        }),
      );
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      let body = "";
      for await (const c of req) body += c;
      const j = JSON.parse(body);
      const last = j.messages.at(-1)?.content ?? "";
      if (!j.stream) {
        const text = /title/i.test(last) ? "Capabilities overview" : /summary/i.test(last) ? "- Earlier discussion summary" : "OK";
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: text } }], usage: { prompt_tokens: 10, completion_tokens: 2 } }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const parts = ANSWER.match(/[\s\S]{1,18}/g);
      for (const p of parts) {
        if (res.destroyed) return;
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: p } }] })}\n\n`);
        await sleep(45);
      }
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 120 } })}\n\n`);
      res.end("data: [DONE]\n\n");
      return;
    }
    res.writeHead(404).end();
  })
  .listen(PORT, () => console.log(`mock mercury on http://localhost:${PORT}/v1`));
