"use client";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { PanelLeftOpen, SquarePen } from "lucide-react";
import { ui } from "@/lib/client/settings";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/primitives";
import { LogoMark } from "@/components/brand/Logo";
import { Sidebar } from "./Sidebar";
import { AppProvider, useApp } from "./AppContext";
import { ArtifactPanel } from "./ArtifactPanel";
import { closePanel, usePanel } from "@/lib/client/panel";

export function ChatShell({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <ShellInner>{children}</ShellInner>
    </AppProvider>
  );
}

function ShellInner({ children }: { children: React.ReactNode }) {
  const params = useParams<{ id?: string }>();
  const router = useRouter();
  const { me } = useApp();
  const [open, setOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const panel = usePanel();
  // A file from one chat should not stay open in another.
  useEffect(() => closePanel(), [params.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore persisted UI state after hydration
    setOpen(ui.get("sidebarOpen", true));
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        router.push("/");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  const toggle = (v: boolean) => {
    setOpen(v);
    ui.set("sidebarOpen", v);
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-paper">
      {/* Desktop sidebar */}
      <motion.aside
        initial={false}
        animate={{ width: open ? 272 : 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 36 }}
        className="hidden shrink-0 overflow-hidden border-r border-line md:block"
      >
        <div className="h-full w-[272px]">
          <Sidebar activeId={params.id ?? null} onCollapse={() => toggle(false)} me={me} />
        </div>
      </motion.aside>

      {/* Mobile drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              className="fixed inset-0 z-40 bg-ink/35 md:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              className="fixed inset-y-0 left-0 z-50 w-[84vw] max-w-[300px] shadow-lift md:hidden"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", stiffness: 380, damping: 36 }}
            >
              <Sidebar activeId={params.id ?? null} onCollapse={() => setMobileOpen(false)} onNavigate={() => setMobileOpen(false)} me={me} />
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <main className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-1 px-2.5">
          <div className="md:hidden">
            <Button variant="ghost" size="icon" onClick={() => setMobileOpen(true)} aria-label="Open sidebar">
              <PanelLeftOpen />
            </Button>
          </div>
          <AnimatePresence>
            {!open && (
              <motion.div className="hidden items-center gap-1 md:flex" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }}>
                <Tip label="Open sidebar" side="bottom">
                  <Button variant="ghost" size="icon" onClick={() => toggle(true)} aria-label="Open sidebar">
                    <PanelLeftOpen />
                  </Button>
                </Tip>
                <Tip label="New chat" side="bottom">
                  <Button variant="ghost" size="icon" onClick={() => router.push("/")} aria-label="New chat">
                    <SquarePen />
                  </Button>
                </Tip>
              </motion.div>
            )}
          </AnimatePresence>
          <div className="flex items-center gap-2 px-2 md:hidden">
            <LogoMark className="size-6" />
            <span className="font-display tracking-wide">Rohit AI</span>
          </div>
          <div id="chat-header-slot" className="ml-auto flex items-center gap-1" />
          <div className="md:hidden">
            <Button variant="ghost" size="icon" onClick={() => router.push("/")} aria-label="New chat">
              <SquarePen />
            </Button>
          </div>
        </header>
        {children}
      </main>
      <AnimatePresence>{panel && <ArtifactPanel key={`${panel.kind}:${panel.kind === "sheet" ? panel.json.length : panel.kind === "doc" ? panel.md.length : panel.code.length}`} content={panel} />}</AnimatePresence>
    </div>
  );
}
