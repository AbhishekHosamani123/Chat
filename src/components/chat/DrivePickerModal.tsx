"use client";
import { useCallback, useEffect, useState } from "react";
import { FileSpreadsheet, FileText, Folder, Loader2, Search } from "lucide-react";
import { Input, Modal } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type DrivePickerFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
};

type Kind = "all" | "spreadsheets" | "documents";

export function DrivePickerModal({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onPick: (file: DrivePickerFile) => void;
}) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind>("spreadsheets");
  const [files, setFiles] = useState<DrivePickerFile[]>([]);
  const [nextToken, setNextToken] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (query: string, k: Kind, pageToken?: string) => {
    setLoading(true);
    setError(null);
    try {
      const u = new URL("/api/google/files", window.location.origin);
      if (query.trim()) u.searchParams.set("q", query.trim());
      u.searchParams.set("kind", k);
      if (pageToken) u.searchParams.set("pageToken", pageToken);
      const r = await fetch(u.toString());
      const j = (await r.json().catch(() => ({}))) as { files?: DrivePickerFile[]; nextPageToken?: string; error?: string };
      if (!r.ok) throw new Error(j.error ?? "Failed to list Google Drive files.");
      setFiles((prev) => (pageToken ? [...prev, ...(j.files ?? [])] : (j.files ?? [])));
      setNextToken(j.nextPageToken);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void load(q, kind), 180);
    return () => clearTimeout(t);
  }, [open, q, kind, load]);

  const iconFor = (mime: string, name: string) => {
    if (mime.includes("spreadsheet") || mime === "text/csv" || /\.(xlsx|csv)$/i.test(name)) {
      return <FileSpreadsheet className="size-4 text-[#1d6f42] dark:text-[#33c481]" />;
    }
    if (mime.includes("folder")) return <Folder className="size-4 text-accent" />;
    return <FileText className="size-4 text-[#2b579a] dark:text-[#6ea2f0]" />;
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Attach from Google Drive"
      description="Select a Google Sheet, Excel (.xlsx), CSV, Doc, or PDF to analyze in this chat."
      className="max-w-xl"
    >
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Drive files by name…" className="pl-10" autoFocus />
        </div>

        <div className="flex gap-1.5">
          {(
            [
              ["spreadsheets", "Sheets & Excel"],
              ["documents", "Docs & PDFs"],
              ["all", "All files"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-medium transition",
                kind === k ? "bg-accent text-accent-ink" : "bg-paper-2 text-muted hover:text-ink",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="max-h-72 overflow-y-auto rounded-2xl border border-line bg-paper/40">
          {error && <p className="p-4 text-sm text-danger">{error}</p>}
          {!error && !loading && files.length === 0 && <p className="p-6 text-center text-sm text-muted">No matching files found.</p>}
          {files.map((f) => {
            const isFolder = f.mimeType.includes("folder");
            return (
              <button
                key={f.id}
                type="button"
                disabled={isFolder}
                onClick={() => {
                  onPick(f);
                  onOpenChange(false);
                }}
                className="flex w-full items-center gap-3 border-b border-line px-3.5 py-2.5 text-left text-sm transition last:border-b-0 hover:bg-paper-2 disabled:opacity-50"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-surface">{iconFor(f.mimeType, f.name)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{f.name}</span>
                  <span className="block text-xs text-muted">
                    {f.modifiedTime ? `Modified ${f.modifiedTime.slice(0, 10)}` : ""}
                    {f.size ? ` · ${Math.max(1, Math.round(Number(f.size) / 1024))} KB` : ""}
                  </span>
                </span>
              </button>
            );
          })}
          {loading && (
            <div className="flex items-center justify-center gap-2 p-4 text-xs text-muted">
              <Loader2 className="size-4 animate-spin" /> Loading Drive files…
            </div>
          )}
        </div>

        {nextToken && !loading && (
          <Button variant="outline" size="sm" onClick={() => void load(q, kind, nextToken)}>
            Load more
          </Button>
        )}
      </div>
    </Modal>
  );
}
