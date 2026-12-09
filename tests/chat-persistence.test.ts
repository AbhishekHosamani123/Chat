import { beforeEach, describe, expect, it } from "vitest";
import { AtilDB, setDb, db, uid } from "@/lib/client/db";
import {
  clearAllHistory,
  createConversation,
  deleteConversation,
  exportConversation,
  getMessages,
  renameConversation,
  searchConversations,
} from "@/lib/client/repo";
import { dateGroup, MAX_SEND_MESSAGES, planContext, type CtxMessage } from "@/lib/client/context";

let name = "";
let n = 0;
beforeEach(() => {
  name = `test-chat-${n++}`;
  setDb(new AtilDB(name));
});

async function addMsg(cid: string, role: "user" | "assistant", content: string, at: number) {
  await db().messages.add({ id: uid(), conversationId: cid, role, content, createdAt: at, attachmentIds: [], status: "complete" });
}

describe("local chat persistence (IndexedDB)", () => {
  it("restores conversations and ordered messages after the app is reopened", async () => {
    const c = await createConversation("deepseek-v4-1-flash-1017");
    await addMsg(c.id, "user", "Hello", 1);
    await addMsg(c.id, "assistant", "Hi there", 2);
    await addMsg(c.id, "user", "Second", 3);
    db().close();

    const reopened = new AtilDB(name); // simulates a browser restart
    setDb(reopened);
    const convs = await reopened.conversations.toArray();
    expect(convs).toHaveLength(1);
    expect(convs[0].model).toBe("deepseek-v4-1-flash-1017");
    const msgs = await getMessages(c.id);
    expect(msgs.map((m) => m.content)).toEqual(["Hello", "Hi there", "Second"]);
  });

  it("supports many conversations", async () => {
    for (let i = 0; i < 150; i++) await createConversation("deepseek-v4-1-flash-1017");
    expect(await db().conversations.count()).toBe(150);
  });

  it("renames, searches and deletes conversations with their messages and attachments", async () => {
    const c = await createConversation("deepseek-v4-1-flash-1017");
    await addMsg(c.id, "user", "Quarterly ACoS for brand Zeta", 1);
    await db().attachments.add({ id: uid(), conversationId: c.id, name: "a.pdf", mime: "application/pdf", kind: "document", size: 1, createdAt: 1, text: "x" });
    await renameConversation(c.id, "  Ads review  ");
    expect((await db().conversations.get(c.id))?.title).toBe("Ads review");
    expect((await db().conversations.get(c.id))?.titleAuto).toBe(false);

    expect((await searchConversations("acos")).map((h) => h.id)).toContain(c.id);
    expect((await searchConversations("ads review")).map((h) => h.id)).toContain(c.id);
    expect(await searchConversations("nothing-matches")).toHaveLength(0);

    await deleteConversation(c.id);
    expect(await db().conversations.get(c.id)).toBeUndefined();
    expect(await db().messages.where("conversationId").equals(c.id).count()).toBe(0);
    expect(await db().attachments.where("conversationId").equals(c.id).count()).toBe(0);
  });

  it("exports Markdown and JSON", async () => {
    const c = await createConversation("deepseek-v4-1-flash-1017");
    await renameConversation(c.id, "Export me");
    await addMsg(c.id, "user", "Question?", 1);
    await addMsg(c.id, "assistant", "**Answer**", 2);
    const md = await exportConversation(c.id, "md");
    expect(md.filename).toBe("Export me.md");
    expect(md.data).toContain("# Export me");
    expect(md.data).toContain("**Answer**");
    const js = JSON.parse((await exportConversation(c.id, "json")).data);
    expect(js.messages).toHaveLength(2);
    expect(js.messages[0].role).toBe("user");
  });

  it("clears all history", async () => {
    const c = await createConversation("deepseek-v4-1-flash-1017");
    await addMsg(c.id, "user", "x", 1);
    await clearAllHistory();
    expect(await db().conversations.count()).toBe(0);
    expect(await db().messages.count()).toBe(0);
  });
});

describe("context-window management", () => {
  const msgs = (count: number, size: number): CtxMessage[] =>
    Array.from({ length: count }, (_, i) => ({ id: String(i), role: i % 2 === 0 ? "user" : "assistant", content: "x".repeat(size) }));

  it("sends everything when it fits", () => {
    const p = planContext(msgs(6, 100), 0, 10_000);
    expect(p.send).toHaveLength(6);
    expect(p.toSummarize).toHaveLength(0);
  });

  it("keeps only the newest messages within budget and summarizes the rest", () => {
    const p = planContext(msgs(40, 3600), 0, 5_000); // ~1000 tokens each
    expect(p.send.length).toBeLessThan(40);
    expect(p.send.length).toBeGreaterThan(0);
    expect(p.send.at(-1)!.id).toBe("39");
    expect(p.send[0].role).toBe("user");
    expect(p.toSummarize.length + p.send.length).toBe(40);
    expect(p.newSummarizedCount).toBe(p.toSummarize.length);
  });

  it("never re-summarizes messages already in the summary", () => {
    const p = planContext(msgs(40, 3600), 30, 5_000);
    expect(p.toSummarize.every((m) => Number(m.id) >= 30)).toBe(true);
  });

  it("always keeps the latest message even if it exceeds the budget", () => {
    const p = planContext(msgs(3, 100_000), 0, 1000);
    expect(p.send.map((m) => m.id)).toEqual(["2"]);
  });

  it("never sends more messages than the chat API accepts, however large the budget", () => {
    const p = planContext(msgs(500, 40), 0, 1_000_000);
    expect(p.send.length).toBeLessThanOrEqual(MAX_SEND_MESSAGES);
    expect(p.send.at(-1)!.id).toBe("499");
    expect(p.toSummarize.length + p.send.length).toBe(500);
  });

  it("groups by date", () => {
    const now = new Date(2026, 11, 2, 15).getTime();
    expect(dateGroup(now - 1000, now)).toBe("Today");
    expect(dateGroup(now - 86_400_000, now)).toBe("Yesterday");
    expect(dateGroup(now - 4 * 86_400_000, now)).toBe("Previous 7 Days");
    expect(dateGroup(now - 40 * 86_400_000, now)).toBe("Older");
  });
});
