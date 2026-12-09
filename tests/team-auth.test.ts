import { afterEach, describe, expect, it } from "vitest";
import { checkLogin, hashPassword, teamUsers, verifyPassword } from "@/lib/server/passwords";

const ORIGINAL = process.env.AUTH_USERS;
afterEach(() => {
  process.env.AUTH_USERS = ORIGINAL;
});

describe("team password sign-in", () => {
  it("hashes with PBKDF2 within the Cloudflare Workers iteration cap and verifies", async () => {
    const h = await hashPassword("Correct@123", 1000);
    expect(h).toMatch(/^pbkdf2:sha256:1000:/);
    expect(h).not.toContain("Correct@123");
    expect(await verifyPassword("Correct@123", h)).toBe(true);
    expect(await verifyPassword("correct@123", h)).toBe(false);
    expect(await verifyPassword("Correct@123", "garbage")).toBe(false);
  });

  it("refuses hashes above the 100k iteration cap", async () => {
    expect(await verifyPassword("x", "pbkdf2:sha256:999999:AAAA:AAAA")).toBe(false);
  });

  it("logs in by case-insensitive username and case-sensitive password", async () => {
    process.env.AUTH_USERS = JSON.stringify([{ username: "Testuser", name: "Test User", role: "Account Manager", hash: await hashPassword("Sample-Pass-42", 1000) }]);
    expect(teamUsers()[0].username).toBe("testuser");
    expect((await checkLogin("TESTUSER ", "Sample-Pass-42"))?.name).toBe("Test User");
    expect(await checkLogin("testuser", "sample-pass-42")).toBeNull();
    expect(await checkLogin("nobody", "Sample-Pass-42")).toBeNull();
  });

  it("treats malformed AUTH_USERS as no users", async () => {
    process.env.AUTH_USERS = "{not json";
    expect(teamUsers()).toEqual([]);
    expect(await checkLogin("a", "b")).toBeNull();
  });
});
