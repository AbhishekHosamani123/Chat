"use client";
import { ChevronDown, Cpu } from "lucide-react";
import { toast } from "sonner";
import { Tip } from "@/components/ui/primitives";
import { encodeChoice, decodeChoice } from "@/lib/client/providers";
import { selectModel, testModel, useModelGroups } from "@/lib/client/models";
import { usePrefs } from "@/lib/client/settings";
import { cn } from "@/lib/utils";

/** Model switcher in the message box: shows the model in use and its provider; lists every model of every provider. */
export function ModelPicker({ disabled }: { disabled?: boolean }) {
  const prefs = usePrefs();
  const { groups, defaultProvider } = useModelGroups();
  if (!prefs) return null;
  const providerId = prefs.providerId ?? "";
  const group = groups.find((g) => g.providerId === providerId);
  const name = group?.models.find((m) => m.id === prefs.model)?.name ?? prefs.model;
  const providerName = group?.provider ?? (providerId ? "Custom provider" : defaultProvider);
  const value = encodeChoice(providerId, prefs.model);
  const listed = !!group?.models.some((m) => m.id === prefs.model);

  const choose = async (v: string) => {
    const { providerId: pid, model } = decodeChoice(v);
    await selectModel(pid, model);
    const g = groups.find((x) => x.providerId === pid);
    const label = `${g?.models.find((m) => m.id === model)?.name ?? model} (${g?.provider ?? "provider"})`;
    const id = toast.loading(`Switched to ${label} — checking it works…`);
    const r = await testModel(pid, model);
    if (r.ok) toast.success(`Now using ${label}`, { id });
    else toast.error(`${label} did not respond: ${r.error ?? "unknown error"} Pick another model.`, { id, duration: 9000 });
  };

  return (
    <Tip label={`Model: ${name} · ${providerName}`}>
      <label
        className={cn(
          "relative flex h-9 max-w-[16rem] cursor-pointer items-center gap-1.5 rounded-full border border-line px-3 text-[13px] font-medium text-ink-2 transition hover:text-ink",
          disabled && "pointer-events-none opacity-60",
        )}
      >
        <Cpu className="size-3.5 shrink-0" />
        <span className="truncate">{name}</span>
        <span className="hidden truncate text-muted md:inline">· {providerName}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted" />
        <select
          value={value}
          onChange={(e) => void choose(e.target.value)}
          disabled={disabled}
          aria-label="Choose the AI model"
          className="absolute inset-0 cursor-pointer opacity-0"
        >
          {!listed && <option value={value}>{name}</option>}
          {groups.map((g) => (
            <optgroup key={g.providerId || "default"} label={g.providerId ? g.provider : `${g.provider} (default)`}>
              {g.models.map((m) => (
                <option key={m.id} value={encodeChoice(g.providerId, m.id)}>
                  {m.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
    </Tip>
  );
}
