"use client";
import { useEffect, useState } from "react";
import { Database, Download, KeyRound, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageTitle, Row, Section } from "@/components/settings/SettingsShell";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/primitives";
import { db } from "@/lib/client/db";
import { clearAllHistory, downloadText, exportConversation, storageEstimate } from "@/lib/client/repo";
import { wipeVault } from "@/lib/client/vault";
import { formatBytes } from "@/lib/client/files";

type Stats = Awaited<ReturnType<typeof storageEstimate>>;

export default function PrivacySettings() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [confirm, setConfirm] = useState<"history" | "keys" | null>(null);
  const refresh = () => void storageEstimate().then(setStats);
  useEffect(refresh, []);

  const exportAll = async () => {
    const convs = await db().conversations.toArray();
    const all = [];
    for (const c of convs) all.push(JSON.parse((await exportConversation(c.id, "json")).data));
    downloadText(`atil-ai-history-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(all, null, 2), "application/json");
  };

  return (
    <>
      <PageTitle title="Privacy & Data" description="Where your data lives and how to remove it." />

      <Section title="How Rohit AI handles your data">
        <ul className="space-y-3 text-sm text-ink-2">
          {[
            [Database, "Chat history, attachments and extracted text are stored only in this browser (IndexedDB). ATIL has no server copy and no transcript database."],
            [KeyRound, "Your API keys are encrypted with a non-extractable AES-GCM key from Web Crypto and only decrypted for the request that uses them."],
            [ShieldCheck, "Uploaded documents are processed in memory on ATIL's server and discarded immediately — nothing is written to disk."],
            [ShieldCheck, "ScaleSKUs and Google Drive/Sheets OAuth tokens are sealed in encrypted httpOnly cookies and tool calls are audit-logged without chat content, arguments, results or secrets."],
          ].map(([Icon, t], i) => {
            const I = Icon as typeof Database;
            return (
              <li key={i} className="flex gap-3">
                <I className="mt-0.5 size-4 shrink-0 text-accent" />
                <span>{t as string}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 rounded-2xl bg-paper-2 p-3 text-xs text-muted">
          Local encryption protects keys at rest. It cannot protect against a compromised browser, malicious extensions or malicious scripts running on this site. Use a work device and keep your browser up to date.
        </p>
      </Section>

      <Section title="Local storage">
        <Row label="Conversations" hint={stats ? `${stats.messages} messages · ${stats.attachments} attachments` : undefined}>
          <span className="text-sm tabular-nums">{stats?.conversations ?? "—"}</span>
        </Row>
        <Row label="Browser storage used" hint="Includes this app's IndexedDB and caches.">
          <span className="text-sm tabular-nums text-muted">{stats?.usage != null ? `${formatBytes(stats.usage)}${stats.quota ? ` of ${formatBytes(stats.quota)}` : ""}` : "—"}</span>
        </Row>
        <Row label="Export all conversations" hint="Download everything as one JSON file.">
          <Button variant="outline" size="sm" onClick={() => void exportAll()} disabled={!stats?.conversations}>
            <Download /> Export
          </Button>
        </Row>
      </Section>

      <Section title="Danger zone">
        <Row label="Clear all chat history" hint="Deletes every conversation and attachment from this browser. Cannot be undone.">
          <Button variant="danger-ghost" size="sm" onClick={() => setConfirm("history")}>
            <Trash2 /> Clear history
          </Button>
        </Row>
        <Row label="Remove all saved API keys" hint="Deletes your encrypted keys and the local encryption key.">
          <Button variant="danger-ghost" size="sm" onClick={() => setConfirm("keys")}>
            <Trash2 /> Remove keys
          </Button>
        </Row>
      </Section>

      <Modal
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === "history" ? "Clear all chat history?" : "Remove all API keys?"}
        description={confirm === "history" ? "All conversations and attachments in this browser will be permanently deleted." : "You will need to add your keys again to chat."}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={async () => {
              if (confirm === "history") await clearAllHistory();
              else await wipeVault();
              toast(confirm === "history" ? "Chat history cleared" : "API keys removed");
              setConfirm(null);
              refresh();
            }}
          >
            Delete
          </Button>
        </div>
      </Modal>
    </>
  );
}
