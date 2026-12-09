import { describe, expect, it } from "vitest";
import { detectIntent } from "@/lib/server/ai/intent";
import { systemPrompt } from "@/lib/server/ai/prompts";

describe("automatic web search / research", () => {
  it("turns web search on for questions that need live information", () => {
    for (const q of [
      "Find the related to the job for me in banglore with a salary package more than 30000 and find the recent jobs",
      "Find the new jobs and give me its direct link to apply",
      "according to my resume find the best suitable job for me in Bangalore as a fresher",
      "what's the latest news on the RBI repo rate",
      "iPhone 18 price in India",
      "weather in Belagavi tomorrow",
    ]) expect(detectIntent(q).web, q).toBe(true);
  });

  it("does not force a search for writing, code or file-only tasks", () => {
    for (const q of ["Write a cover letter for a backend role", "fix this TypeScript error: Type 'string' is not assignable", "summarize this document", "what is 18% of 45250", "explain recursion simply"])
      expect(detectIntent(q).web, q).toBe(false);
  });

  it("switches Deep Research on for research and comparison tasks", () => {
    expect(detectIntent("Do an in-depth research on the Indian EV market").research).toBe(true);
    expect(detectIntent("compare Naukri, LinkedIn and Wellfound for fresher developer jobs").research).toBe(true);
    expect(detectIntent("find jobs in bangalore").research).toBe(false);
  });

  it("tells the model to search first when the request needs it", () => {
    const p = systemPrompt({ toolsAvailable: false, webAvailable: true, mustSearch: true, scaleskusConnected: false });
    expect(p).toContain("THIS REQUEST NEEDS LIVE INFORMATION");
    expect(systemPrompt({ toolsAvailable: false, webAvailable: true, scaleskusConnected: false })).not.toContain("THIS REQUEST NEEDS LIVE INFORMATION");
  });
});
