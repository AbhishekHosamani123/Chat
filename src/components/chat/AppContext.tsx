"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/client/db";
import { getPrefs } from "@/lib/client/settings";
import type { Me } from "./Sidebar";

export type McpStatus = {
  configured: boolean;
  connected: boolean;
  endpoint: string | null;
  scope: string;
  connectedAt: number | null;
  lastOk: number | null;
  server: { name?: string; version?: string } | null;
};

export type GoogleStatus = {
  configured: boolean;
  readOnlyEnv: boolean;
  connected: boolean;
  canWrite: boolean;
  email: string | null;
  name: string | null;
  scope: string;
  connectedAt: number | null;
  lastOk: number | null;
  expiresAt: number | null;
};

type Ctx = {
  me: Me;
  mcp: McpStatus | null;
  refreshMcp: () => void;
  google: GoogleStatus | null;
  refreshGoogle: () => void;
  hasKey: boolean | undefined;
};

const AppCtx = createContext<Ctx>({ me: null, mcp: null, refreshMcp: () => {}, google: null, refreshGoogle: () => {}, hasKey: undefined });

// The app is open: there is no login, so everyone is the same local guest.
const guestMe: Me = { email: "", name: "Guest", role: "Anonymous" };

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [me] = useState<Me>(guestMe);
  const [mcp, setMcp] = useState<McpStatus | null>(null);
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const hasKey = useLiveQuery(async () => {
    const { providerId } = await getPrefs();
    const rows = await db().vault.toArray();
    return rows.some((r) => !!r.ciphertext && (providerId ? r.id === `prov:${providerId}` : r.id === "ai" || r.id.startsWith("ai:")));
  }, []);
  // Keys from the earlier Inception (Mercury) provider do not work with Coarena: drop them.
  useEffect(() => {
    void db().vault.delete("mercury").catch(() => {});
  }, []);

  const refreshMcp = useCallback(() => {
    fetch("/api/mcp/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setMcp(j))
      .catch(() => {});
  }, []);

  const refreshGoogle = useCallback(() => {
    fetch("/api/google/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setGoogle(j))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshMcp();
    refreshGoogle();
  }, [refreshMcp, refreshGoogle]);

  return <AppCtx.Provider value={{ me, mcp, refreshMcp, google, refreshGoogle, hasKey }}>{children}</AppCtx.Provider>;
}

export const useApp = () => useContext(AppCtx);
