"use client";
import * as React from "react";
import { Dialog as D, DropdownMenu as M, Tooltip as T, Switch as S } from "radix-ui";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/* ── Tooltip ─────────────────────────────────────────── */
export function Tip({ label, children, side = "top" }: { label: string; children: React.ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <T.Provider delayDuration={350}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content
            side={side}
            sideOffset={6}
            className="z-50 rounded-full bg-ink px-2.5 py-1 text-xs font-medium text-paper shadow-lift data-[state=delayed-open]:animate-[tip-in_.25s_var(--ease-spring)]"
          >
            {label}
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}

/* ── Dropdown ────────────────────────────────────────── */
export const Menu = M.Root;
export const MenuTrigger = M.Trigger;
export function MenuContent({ className, align = "start", ...p }: React.ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        sideOffset={6}
        className={cn(
          "z-50 min-w-48 origin-[var(--radix-dropdown-menu-content-transform-origin)] rounded-2xl border border-line bg-surface p-1.5 shadow-lift",
          "data-[state=open]:animate-[pop-in_.28s_var(--ease-spring)]",
          className,
        )}
        {...p}
      />
    </M.Portal>
  );
}
export function MenuItem({ className, danger, ...p }: React.ComponentProps<typeof M.Item> & { danger?: boolean }) {
  return (
    <M.Item
      className={cn(
        "flex cursor-pointer select-none items-center gap-2.5 rounded-xl px-3 py-2 text-sm outline-none transition-colors [&_svg]:size-4",
        danger ? "text-danger data-[highlighted]:bg-danger/10" : "text-ink data-[highlighted]:bg-paper-2",
        className,
      )}
      {...p}
    />
  );
}
export const MenuSeparator = () => <M.Separator className="my-1 h-px bg-line" />;

/* ── Dialog ──────────────────────────────────────────── */
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-ink/30 backdrop-blur-[2px] data-[state=open]:animate-[fade-in_.2s_ease-out]" />
        <D.Content
          className={cn(
            "fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-line bg-surface p-6 shadow-lift",
            "data-[state=open]:animate-[modal-in_.38s_var(--ease-spring)]",
            className,
          )}
        >
          <D.Title className="font-display text-xl tracking-wide">{title}</D.Title>
          {description && <D.Description className="mt-1.5 text-sm text-muted">{description}</D.Description>}
          <div className="mt-5">{children}</div>
          <D.Close className="absolute right-4 top-4 rounded-full p-1.5 text-muted transition hover:bg-paper-2 hover:text-ink" aria-label="Close">
            <X className="size-4" />
          </D.Close>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/* ── Switch ──────────────────────────────────────────── */
export function Toggle({ checked, onCheckedChange, id, disabled }: { checked: boolean; onCheckedChange: (v: boolean) => void; id?: string; disabled?: boolean }) {
  return (
    <S.Root
      id={id}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
      className="relative h-6 w-11 shrink-0 rounded-full bg-paper-3 transition-colors duration-300 data-[state=checked]:bg-accent disabled:opacity-50"
    >
      <S.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white shadow transition-transform duration-300 ease-[var(--ease-spring)] data-[state=checked]:translate-x-[22px]" />
    </S.Root>
  );
}

/* ── Inputs ──────────────────────────────────────────── */
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input
    ref={ref}
    className={cn(
      "h-11 w-full rounded-2xl border border-line-strong bg-surface px-4 text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent-soft",
      className,
    )}
    {...p}
  />
));
Input.displayName = "Input";

export const TextArea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "w-full rounded-2xl border border-line-strong bg-surface px-4 py-3 text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent-soft",
      className,
    )}
    {...p}
  />
));
TextArea.displayName = "TextArea";

export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "ok" | "warn" | "danger" | "accent"; children: React.ReactNode; className?: string }) {
  const tones = {
    neutral: "bg-paper-2 text-ink-2",
    ok: "bg-ok/12 text-ok",
    warn: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    danger: "bg-danger/12 text-danger",
    accent: "bg-accent-soft text-accent",
  };
  return <span className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium", tones[tone], className)}>{children}</span>;
}
