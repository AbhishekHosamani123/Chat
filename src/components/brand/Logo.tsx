import { BRAND } from "@/config/brand";
import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={BRAND.markSrc} alt="" aria-hidden className={cn("size-8 shrink-0 select-none", className)} draggable={false} />;
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="font-display text-[19px] leading-none tracking-wide">
        {BRAND.company}
        <span className="text-accent"> AI</span>
      </span>
    </span>
  );
}
