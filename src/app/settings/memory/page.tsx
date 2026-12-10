"use client";
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Brain, Check, Pencil, Plus, Sparkles, Trash2, User, X } from "lucide-react";
import { toast } from "sonner";
import { PageTitle, Row, Section } from "@/components/settings/SettingsShell";
import { Button } from "@/components/ui/button";
import { Input, Modal, Toggle } from "@/components/ui/primitives";
import { addMemory, clearMemory, forgetMemory, MAX_MEMORIES, setMemoryEnabled, updateMemory, useMemory } from "@/lib/client/memory";
import { timeLabel } from "@/lib/utils";

export default function MemorySettings() {
  const mem = useMemory();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const add = async () => {
    const t = draft.trim();
    if (!t) return;
    if (await addMemory(t, "user")) {
      setDraft("");
      toast.success("Added to memory");
    } else toast.message("Rohit AI already remembers that.");
  };

  return (
    <>
      <PageTitle
        title="Memory"
        description="Rohit AI remembers useful facts about you across chats — your role, goals, skills and preferences — so answers get more personal over time. Memories are stored only in this browser."
      />

      <Section title="Use memory">
        <Row label="Remember things across chats" hint="When on, the AI saves facts you share (or that you ask it to remember) and uses them in every chat. Say “forget …” in a chat to remove one.">
          <Toggle checked={mem?.enabled ?? true} onCheckedChange={(v) => void setMemoryEnabled(v)} />
        </Row>
      </Section>

      <Section
        title={`Saved memories${mem ? ` (${mem.items.length})` : ""}`}
        description={`Up to ${MAX_MEMORIES}. Edit or delete anything; changes apply to your next message.`}
        aside={
          mem && mem.items.length > 0 ? (
            <Button variant="danger-ghost" size="sm" onClick={() => setConfirmClear(true)}>
              <Trash2 className="size-3.5" /> Clear all
            </Button>
          ) : null
        }
      >
        <form
          className="mb-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={300} placeholder="Add a memory, e.g. “I prefer answers in bullet points”" aria-label="New memory" />
          <Button type="submit" variant="ink" disabled={!draft.trim()}>
            <Plus className="size-4" /> Add
          </Button>
        </form>

        {mem && mem.items.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-2xl bg-paper-2 px-4 py-10 text-center text-sm text-muted">
            <Brain className="size-7 text-accent" />
            Nothing saved yet. Tell Rohit AI about yourself in a chat — or say “remember that …”.
          </div>
        )}

        <ul className="divide-y divide-line">
          <AnimatePresence initial={false}>
            {[...(mem?.items ?? [])].reverse().map((m) => (
              <motion.li key={m.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 20 }} className="group flex items-start gap-3 py-3">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-paper-2 text-muted" title={m.source === "ai" ? "Saved by the AI" : "Added by you"}>
                  {m.source === "ai" ? <Sparkles className="size-3.5 text-accent" /> : <User className="size-3.5" />}
                </span>
                {editing?.id === m.id ? (
                  <form
                    className="flex flex-1 gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void updateMemory(m.id, editing.text).then(() => setEditing(null));
                    }}
                  >
                    <Input autoFocus value={editing.text} maxLength={300} onChange={(e) => setEditing({ id: m.id, text: e.target.value })} aria-label="Edit memory" />
                    <Button type="submit" variant="ghost" size="icon-sm" aria-label="Save">
                      <Check className="size-4" />
                    </Button>
                    <Button variant="ghost" size="icon-sm" onClick={() => setEditing(null)} aria-label="Cancel">
                      <X className="size-4" />
                    </Button>
                  </form>
                ) : (
                  <>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm">{m.text}</p>
                      <p className="mt-0.5 text-xs text-muted">{timeLabel(m.createdAt)}</p>
                    </div>
                    <div className="flex opacity-60 transition group-hover:opacity-100">
                      <Button variant="ghost" size="icon-sm" onClick={() => setEditing({ id: m.id, text: m.text })} aria-label="Edit memory">
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button variant="danger-ghost" size="icon-sm" onClick={() => void forgetMemory(m.id)} aria-label="Delete memory">
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </>
                )}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </Section>

      <Modal open={confirmClear} onOpenChange={setConfirmClear} title="Clear all memories?" description="Rohit AI will forget everything it has saved about you. This cannot be undone.">
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmClear(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() =>
              void clearMemory().then(() => {
                setConfirmClear(false);
                toast.success("Memory cleared");
              })
            }
          >
            Clear all
          </Button>
        </div>
      </Modal>
    </>
  );
}
