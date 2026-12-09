import { afterEach, describe, expect, it } from "vitest";
import { resolveVisionKey } from "@/lib/server/ai/vision";

const ORIGINAL = process.env.AI_BASE_URL;
afterEach(() => {
  process.env.AI_BASE_URL = ORIGINAL;
});

const req = (h: Record<string, string>) => new Request("https://chat.example.test/api/chat", { headers: h });
const MAIN = "coa_main_test_key_000000";
const OWN = "sk_vision_test_key_00000";

describe("vision key resolution", () => {
  it("prefers a separate vision key", () => {
    expect(resolveVisionKey(req({ "x-ai-key": MAIN, "x-vision-key": OWN }), "https://api.other.test/v1")).toBe(OWN);
  });

  it("reuses the AI key only when the vision model is on the same provider host", () => {
    delete process.env.AI_BASE_URL; // default https://coarena.ai/api/v1
    expect(resolveVisionKey(req({ "x-ai-key": MAIN }), "https://coarena.ai/api/v1")).toBe(MAIN);
    expect(resolveVisionKey(req({ "x-ai-key": MAIN }), "https://api.other.test/v1")).toBeNull();
    expect(resolveVisionKey(req({ "x-ai-key": MAIN }), "not a url")).toBeNull();
    expect(resolveVisionKey(req({ "x-ai-key": MAIN }), undefined)).toBeNull();
  });

  it("follows AI_BASE_URL when the provider is changed", () => {
    process.env.AI_BASE_URL = "https://llm.example.test/v1";
    expect(resolveVisionKey(req({ "x-ai-key": MAIN }), "https://coarena.ai/api/v1")).toBeNull();
    expect(resolveVisionKey(req({ "x-ai-key": MAIN }), "https://llm.example.test/v1")).toBe(MAIN);
  });
});
