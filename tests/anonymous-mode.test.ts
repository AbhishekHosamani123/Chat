import { describe, it, expect, vi, beforeEach } from "vitest";

// No session cookie for any test: get() always returns undefined.
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));

import { authConfig } from "@/lib/server/config";
import { requireEmployee, guestEmployee, GUEST_SUB } from "@/lib/server/session";

beforeEach(() => {
  delete process.env.AUTH_MODE;
});

describe("AUTH_MODE=anonymous", () => {
  it("parses the anonymous mode", () => {
    process.env.AUTH_MODE = "anonymous";
    expect(authConfig().mode).toBe("anonymous");
  });

  it("still rejects unknown modes", () => {
    process.env.AUTH_MODE = "nope";
    expect(authConfig().mode).toBeNull();
  });

  it("requireEmployee falls back to the guest identity without a session", async () => {
    process.env.AUTH_MODE = "anonymous";
    const e = await requireEmployee();
    expect(e).toEqual(guestEmployee());
    expect(e.sub).toBe(GUEST_SUB);
  });

  it("requireEmployee still 401s when login is enforced", async () => {
    try {
      await requireEmployee();
      expect.unreachable("expected a 401");
    } catch (e) {
      expect(e).toBeInstanceOf(Response);
      expect((e as Response).status).toBe(401);
    }
  });
});
