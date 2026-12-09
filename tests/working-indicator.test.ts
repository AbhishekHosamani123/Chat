import { describe, expect, it } from "vitest";
import { activityLabel } from "@/components/chat/WorkingIndicator";
import type { ToolTrace } from "@/lib/client/db";

const t = (name: string, label: string, ok?: boolean, source: ToolTrace["source"] = "web"): ToolTrace => ({ id: name + label, name, label, ok, source });

describe("working indicator label", () => {
  it("says what is happening in a few words, hiding search details", () => {
    expect(activityLabel([], undefined, false)).toBe("Thinking");
    expect(activityLabel([], undefined, true)).toBe("Writing");
    expect(activityLabel([t("web_search", "Searching the web: “fresher jobs”")], undefined, false)).toBe("Searching the web");
    expect(activityLabel([t("web_search", "a"), t("web_search", "b")], undefined, false)).toBe("Searching the web (2 searches)");
    expect(activityLabel([t("web_search", "a", true), t("fetch_url", "Reading linkedin.com")], undefined, false)).toBe("Reading linkedin.com");
    expect(activityLabel([t("get_profile", "x", undefined, "scaleskus")], undefined, false)).toBe("Fetching your ScaleSKUs data");
    expect(activityLabel([t("web_search", "a", true)], "Analyzing results…", false)).toBe("Analysing the results");
    expect(activityLabel([], "Researching — step 3 of up to 30…", false)).toBe("Researching — step 3 of up to 30");
  });
});

import { readFileSync } from "node:fs";

describe("working indicator styles", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const block = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf("}", css.indexOf(`${sel} {`)));

  it("uses animation longhands (the minifier turned a name-less shorthand into 'animation: none')", () => {
    for (const sel of [".think-orb-core", ".think-orb-arm", ".think-orb-drop"]) {
      const b = block(sel);
      expect(b, sel).toContain("animation-duration");
      expect(b, sel).toContain("animation-iteration-count: infinite");
      expect(b, sel).not.toMatch(/\banimation:/);
    }
  });

  it("keeps table cells from breaking words mid-way", () => {
    const cells = block(".prose-atil th, .prose-atil td");
    expect(cells).toContain("overflow-wrap: break-word");
    expect(cells).not.toContain("anywhere");
  });
});
