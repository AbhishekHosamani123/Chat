"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Download,
  FileJson,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Search,
  Settings,
  SquarePen,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { db } from "@/lib/client/db";
import { GROUP_ORDER, dateGroup } from "@/lib/client/context";
import { deleteConversation, downloadText, exportConversation, renameConversation, searchConversations } from "@/lib/client/repo";
import { useTheme } from "@/lib/client/theme";
import { Wordmark } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Modal, Tip } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export type Me = { email: string; name: string; role?: string | null } | null;

export function Sidebar({ activeId, onCollapse, onNavigate, me }: { activeId: string | null; onCollapse: () => void; onNavigate?: () => void; me: Me }) {
  const router = useRouter();
  const conversations = useLiveQuery(() => db().conversations.orderBy("updatedAt").reverse().toArray(), []);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: string; snippet?: string }[] | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      if (!q.trim()) setHits(null);
      else void searchConversations(q).then(setHits);
    }, q.trim() ? 150 : 0);
    return () => clearTimeout(t);
  }, [q]);

  const groups = useMemo(() => {
    const list = conversations ?? [];
    const filtered = hits ? list.filter((c) => hits.some((h) => h.id === c.id)) : list;
    const map = new Map<string, typeof list>();
    for (const c of filtered) {
      const g = dateGroup(c.updatedAt);
      map.set(g, [...(map.get(g) ?? []), c]);
    }
    return GROUP_ORDER.filter((g) => map.has(g)).map((g) => ({ label: g, items: map.get(g)! }));
  }, [conversations, hits]);

  const doExport = async (id: string, f: "md" | "json") => {
    const e = await exportConversation(id, f);
    downloadText(e.filename, e.data, e.mime);
  };

  return (
    <div className="flex h-full w-full flex-col bg-paper-2">
      <div className="flex items-center justify-between px-3 pb-2 pt-3">
        <Link href="/" onClick={onNavigate} className="rounded-full px-2 py-1.5 transition hover:opacity-80">
          <Wordmark />
        </Link>
        <Tip label="Close sidebar" side="bottom">
          <Button variant="ghost" size="icon" onClick={onCollapse} aria-label="Close sidebar">
            <PanelLeftClose />
          </Button>
        </Tip>
      </div>

      <div className="px-3">
        <Button
          variant="ink"
          size="md"
          className="w-full justify-start gap-2.5"
          onClick={() => {
            router.push("/");
            onNavigate?.();
          }}
        >
          <SquarePen />
          New chat
          <kbd className="ml-auto hidden rounded-md border border-paper/20 px-1.5 text-[10px] font-normal text-paper/60 md:inline">Ctrl ⇧ O</kbd>
        </Button>
        <label className="group mt-2.5 flex h-10 items-center gap-2 rounded-full border border-transparent bg-paper-3/60 px-3.5 text-sm transition focus-within:border-accent focus-within:bg-surface focus-within:ring-4 focus-within:ring-accent-soft">
          <Search className="size-4 text-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search chats"
            className="w-full bg-transparent outline-none placeholder:text-muted"
            aria-label="Search conversations"
          />
          {q && (
            <button onClick={() => setQ("")} aria-label="Clear search" className="rounded-full p-0.5 text-muted hover:text-ink">
              <X className="size-3.5" />
            </button>
          )}
        </label>
      </div>

      <nav className="mt-3 flex-1 overflow-y-auto px-2 pb-4" aria-label="Conversations">
        {conversations && conversations.length === 0 && (
          <p className="px-3 py-6 text-center text-sm text-muted">Your conversations will appear here. They are stored only in this browser.</p>
        )}
        {hits && groups.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted">No chats match “{q}”.</p>}
        {groups.map((g) => (
          <div key={g.label} className="mb-3">
            <div className="sticky top-0 z-10 bg-paper-2 px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">{g.label}</div>
            <AnimatePresence initial={false}>
              {g.items.map((c) => (
                <motion.div
                  key={c.id}
                  layout
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -14, height: 0 }}
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  className="group relative"
                >
                  {renaming === c.id ? (
                    <RenameField
                      initial={c.title}
                      onDone={async (v) => {
                        setRenaming(null);
                        if (v !== null) await renameConversation(c.id, v);
                      }}
                    />
                  ) : (
                    <Link
                      href={`/c/${c.id}`}
                      onClick={onNavigate}
                      className={cn(
                        "flex flex-col rounded-xl px-3 py-2 pr-9 text-sm transition-[background-color,transform] duration-300 ease-[var(--ease-spring)] hover:translate-x-0.5 hover:bg-paper-3/70",
                        activeId === c.id && "bg-paper-3 font-medium",
                      )}
                    >
                      <span className="truncate">{c.title}</span>
                      {hits?.find((h) => h.id === c.id)?.snippet && (
                        <span className="mt-0.5 truncate text-xs text-muted">{hits.find((h) => h.id === c.id)!.snippet}</span>
                      )}
                    </Link>
                  )}
                  {renaming !== c.id && (
                    <Menu>
                      <MenuTrigger asChild>
                        <button
                          aria-label={`Options for ${c.title}`}
                          className={cn(
                            "absolute right-1.5 top-1.5 rounded-lg p-1 text-muted opacity-0 transition hover:bg-paper-2 hover:text-ink focus:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100",
                            activeId === c.id && "opacity-100",
                          )}
                        >
                          <MoreHorizontal className="size-4" />
                        </button>
                      </MenuTrigger>
                      <MenuContent align="start">
                        <MenuItem onSelect={() => setRenaming(c.id)}>
                          <Pencil /> Rename
                        </MenuItem>
                        <MenuItem onSelect={() => void doExport(c.id, "md")}>
                          <Download /> Export as Markdown
                        </MenuItem>
                        <MenuItem onSelect={() => void doExport(c.id, "json")}>
                          <FileJson /> Export as JSON
                        </MenuItem>
                        <MenuSeparator />
                        <MenuItem danger onSelect={() => setConfirmDelete(c.id)}>
                          <Trash2 /> Delete
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  )}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        ))}
      </nav>

      <ProfileMenu me={me} />

      <Modal
        open={!!confirmDelete}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title="Delete chat?"
        description="This permanently removes the conversation and its attachments from this browser. It cannot be undone."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={async () => {
              const id = confirmDelete!;
              setConfirmDelete(null);
              await deleteConversation(id);
              toast("Chat deleted");
              if (id === activeId) router.push("/");
            }}
          >
            Delete
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function RenameField({ initial, onDone }: { initial: string; onDone: (v: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      defaultValue={initial}
      autoFocus
      maxLength={120}
      aria-label="Chat title"
      className="w-full rounded-xl border border-accent bg-surface px-3 py-2 text-sm outline-none ring-4 ring-accent-soft"
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone(e.currentTarget.value);
        if (e.key === "Escape") onDone(null);
      }}
      onBlur={(e) => onDone(e.currentTarget.value)}
    />
  );
}

function ProfileMenu({ me }: { me: Me }) {
  const [theme, setTheme] = useTheme();
  const router = useRouter();
  const initials = (me?.name || me?.email || "?")
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase())
    .join("");
  return (
    <div className="border-t border-line p-2">
      <Menu>
        <MenuTrigger asChild>
          <button className="flex w-full items-center gap-3 rounded-2xl p-2 text-left transition hover:bg-paper-3/70">
            <span className="grid size-9 place-items-center rounded-full bg-accent text-sm font-medium text-accent-ink">{initials}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{me?.name ?? "…"}</span>
              <span className="block truncate text-xs text-muted">{me?.role || me?.email || "ScaleSKUs Team"}</span>
            </span>
            <Settings className="size-4 text-muted" />
          </button>
        </MenuTrigger>
        <MenuContent align="start" side="top" className="w-64">
          <MenuItem onSelect={() => router.push("/settings")}>
            <Settings /> Settings
          </MenuItem>
          <MenuSeparator />
          <div className="flex gap-1 p-1">
            {(
              [
                ["light", Sun, "Light"],
                ["dark", Moon, "Dark"],
                ["system", Monitor, "System"],
              ] as const
            ).map(([t, Icon, label]) => (
              <button
                key={t}
                onClick={() => setTheme(t)}
                className={cn(
                  "flex flex-1 flex-col items-center gap-1 rounded-xl py-2 text-xs transition",
                  theme === t ? "bg-accent-soft text-accent" : "text-muted hover:bg-paper-2 hover:text-ink",
                )}
              >
                <Icon className="size-4" />
                {label}
              </button>
            ))}
          </div>
          <MenuSeparator />
          <MenuItem
            onSelect={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              window.location.href = "/login";
            }}
          >
            <LogOut /> Sign out
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}
