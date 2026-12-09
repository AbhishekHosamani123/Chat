"use client";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

/**
 * Masked word-rise reveal — the template's SplitText heading effect:
 * each word slides up from behind a mask with a springy back-out and a short stagger.
 */
export function SplitWords({ text, className, delay = 0, stagger = 0.07, as: Tag = "h1" }: { text: string; className?: string; delay?: number; stagger?: number; as?: "h1" | "h2" | "p" }) {
  const reduce = useReducedMotion();
  const words = text.split(" ");
  return (
    <Tag className={cn("flex flex-wrap justify-center gap-x-[0.28em]", className)} aria-label={text}>
      {words.map((w, i) => (
        <span key={i} className="inline-block overflow-hidden pb-[0.08em] align-bottom" aria-hidden>
          <motion.span
            className="inline-block will-change-transform"
            initial={reduce ? false : { y: "110%", rotate: 4 }}
            animate={{ y: "0%", rotate: 0 }}
            transition={{ duration: 0.9, delay: delay + i * stagger, ease: [0.34, 1.56, 0.64, 1] }}
          >
            {/[?!.]$/.test(w) ? (
              <>
                {w.slice(0, -1)}
                <span className="text-accent">{w.slice(-1)}</span>
              </>
            ) : (
              w
            )}
          </motion.span>
        </span>
      ))}
    </Tag>
  );
}
