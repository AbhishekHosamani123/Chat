import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Every page in ATIL AI is dynamic and per-user (chat history lives in the browser),
// so no incremental cache (R2/KV) is needed.
export default defineCloudflareConfig({});
