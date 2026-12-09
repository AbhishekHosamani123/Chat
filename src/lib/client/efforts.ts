import { EFFORT_ORDER, type ReasoningEffort } from "@/lib/shared/types";

export const sortEfforts = (e: ReasoningEffort[]) => [...e].sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b));
