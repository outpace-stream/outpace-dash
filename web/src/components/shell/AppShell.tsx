import { Outlet } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";

import { PlayerProvider } from "@/components/player/PlayerProvider";
import { PhoneTabBar, PhoneTopBar } from "@/components/shell/PhoneNav";
import { Sidebar } from "@/components/shell/Sidebar";
import { useEngines } from "@/lib/engines";
import { saveScope, useEngineScope } from "@/lib/scope";

/**
 * Remembers an engine scope opened by URL (a shared link) once the engine is known, and shows
 * All engines for an id that is not configured, without forgetting the viewer's saved choice
 * (the engine may only be missing for one poll after a config reload). Choices made in the
 * switcher are saved by `setScope`.
 */
function useScopeSync() {
  const engines = useEngines();
  const { engineId, setScope } = useEngineScope();
  const known = engines.data?.engines.some((engine) => engine.id === engineId) ?? false;

  useEffect(() => {
    if (engineId !== null && known) saveScope(engineId);
  }, [engineId, known]);

  useEffect(() => {
    if (engineId !== null && engines.data && !known) {
      setScope(null, { replace: true, persist: false });
    }
  }, [engineId, engines.data, known, setScope]);
}

function ConfigBanner() {
  const engines = useEngines();
  const error = engines.data?.configError;
  if (!error) return null;
  return (
    <div
      role="alert"
      className="mb-4 flex shrink-0 items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm"
    >
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="min-w-0">
        <p className="font-medium">The engine config file is invalid</p>
        <p className="break-words text-muted-foreground">
          {error}. The dashboard keeps using the last valid config.
        </p>
      </div>
    </div>
  );
}

/** The shell, with the shared player above the pages so playback survives navigation. */
export function AppShell() {
  return (
    <PlayerProvider>
      <ShellLayout />
    </PlayerProvider>
  );
}

function ShellLayout() {
  useScopeSync();
  return (
    <div className="flex min-h-dvh md:h-dvh md:overflow-hidden">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:min-h-0 md:pb-0">
        <PhoneTopBar />
        {/* On tablets and desktops the main area, not the window, is the page's scroll container. */}
        <main
          id="main"
          tabIndex={-1}
          className="flex min-w-0 flex-1 flex-col p-4 outline-none md:min-h-0 md:overflow-y-auto md:px-6 md:py-5"
        >
          <ConfigBanner />
          <Outlet />
        </main>
      </div>
      <PhoneTabBar />
    </div>
  );
}
