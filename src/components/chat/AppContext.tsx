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

type Ctx = { me: Me; mcp: McpStatus | null; refreshMcp: () => void; hasKey: boolean | undefined };

const AppCtx = createContext<Ctx>({ me: null, mcp: null, refreshMcp: () => {}, hasKey: undefined });

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me>(null);
  const [mcp, setMcp] = useState<McpStatus | null>(null);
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

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => {
        if (r.status === 401) window.location.href = "/login";
        return r.ok ? r.json() : null;
      })
      .then((j) => j && setMe(j))
      .catch(() => {});
    refreshMcp();
  }, [refreshMcp]);

  return <AppCtx.Provider value={{ me, mcp, refreshMcp, hasKey }}>{children}</AppCtx.Provider>;
}

export const useApp = () => useContext(AppCtx);
