"use client";
import { useEffect, useState } from "react";
import { ui } from "./settings";

export type Theme = "light" | "dark" | "system";

/** Light unless the user picks Dark or System in Settings → General. */
export const DEFAULT_THEME: Theme = "light";

function apply(t: Theme) {
  const dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(DEFAULT_THEME);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync from localStorage after hydration
    setTheme(ui.get<Theme>("theme", DEFAULT_THEME));
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => apply(ui.get<Theme>("theme", DEFAULT_THEME));
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return [
    theme,
    (t) => {
      ui.set("theme", t);
      setTheme(t);
      apply(t);
    },
  ];
}
