import { Outlet, useNavigate, useSearch } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";

import { PlayerProvider } from "@/components/player/PlayerProvider";
import { PhoneTabBar, PhoneTopBar } from "@/components/shell/PhoneNav";
import { Sidebar } from "@/components/shell/Sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useEngines } from "@/lib/engines";
import { type ScopeSearch, saveScope, useEngineScope } from "@/lib/scope";

/**
 * Remembers an engine opened by URL (a shared link) once it is known, and drops an `engine` param
 * that names no configured engine so the fallback shows, without forgetting the viewer's saved
 * choice (the engine may only be missing for one poll after a config reload). Choices made in the
 * switcher are saved by `setScope`.
 */
function useScopeSync() {
  const search = useSearch({ strict: false }) as ScopeSearch;
  const navigate = useNavigate();
  const { engine } = useEngineScope();
  const requested = search.engine ?? null;
  const shown = engine?.id ?? null;

  useEffect(() => {
    if (requested === null || shown === null) return;
    if (requested === shown) {
      saveScope(shown);
      return;
    }
    void navigate({
      to: ".",
      search: (prev: ScopeSearch) => ({ ...prev, engine: undefined }),
      replace: true,
    });
  }, [requested, shown, navigate]);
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
      <TooltipProvider delayDuration={200}>
        <ShellLayout />
      </TooltipProvider>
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
        {/* On tablets and desktops the main area, not the window, is the page's scroll container.
            `relative` makes it the containing block of absolutely positioned descendants (such as
            `sr-only` labels), so it clips them instead of letting them stretch the document. */}
        <main
          id="main"
          tabIndex={-1}
          className="relative flex min-w-0 flex-1 flex-col p-4 outline-none md:min-h-0 md:overflow-y-auto md:[scrollbar-gutter:stable] md:px-6 md:py-5"
        >
          <ConfigBanner />
          <Outlet />
        </main>
      </div>
      <PhoneTabBar />
    </div>
  );
}
