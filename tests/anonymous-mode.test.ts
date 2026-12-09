import { describe, it, expect } from "vitest";

import { requireEmployee, guestEmployee, whoIs, GUEST_SUB } from "@/lib/server/identity";

describe("open app (no login)", () => {
  it("requireEmployee always returns the guest identity", async () => {
    const e = await requireEmployee();
    expect(e).toEqual(guestEmployee());
    expect(e.sub).toBe(GUEST_SUB);
  });

  it("guest identity has no email and an Anonymous role", () => {
    const g = guestEmployee();
    expect(g.email).toBe("");
    expect(g.name).toBe("Guest");
    expect(g.role).toBe("Anonymous");
  });

  it("whoIs falls back to the sub when there is no email", () => {
    expect(whoIs(guestEmployee())).toBe(GUEST_SUB);
  });
});
