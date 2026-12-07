import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  type RouterHistory,
  redirect,
  retainSearchParams,
} from "@tanstack/react-router";
import { AppShell } from "@/components/shell/AppShell";
import { validateWatchSearch } from "@/lib/play/search";
import { type ScopeSearch, validateScopeSearch } from "@/lib/scope";
import { validateSettingsSearch } from "@/lib/settings-search";
import { NotFoundPage } from "@/pages/SectionPage";

const rootRoute = createRootRoute({
  validateSearch: (search: Record<string, unknown>): ScopeSearch => validateScopeSearch(search),
  // The engine scope follows the viewer from section to section.
  search: { middlewares: [retainSearchParams<ScopeSearch>(["engine"])] },
  component: AppShell,
  notFoundComponent: NotFoundPage,
});

// Every section page is split out of the main chunk and loads when it is first opened.

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/overview", replace: true });
  },
});

const overviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/overview",
  component: lazyRouteComponent(() => import("@/pages/OverviewPage"), "OverviewPage"),
});

const playRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/play",
  component: lazyRouteComponent(() => import("@/pages/PlayPage"), "PlayPage"),
});

/** The stream playing in the browser, with the docked player. Not a section of its own. */
const watchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/watch",
  validateSearch: validateWatchSearch,
  component: lazyRouteComponent(() => import("@/pages/WatchPage"), "WatchPage"),
});

const searchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/search",
  component: lazyRouteComponent(() => import("@/pages/SearchPage"), "SearchPage"),
});

const broadcastsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/broadcasts",
  component: lazyRouteComponent(() => import("@/pages/BroadcastsPage"), "BroadcastsPage"),
});

const supportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/support",
  component: lazyRouteComponent(() => import("@/features/ops/SupportPage"), "SupportPage"),
});

const castRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cast",
  component: lazyRouteComponent(() => import("@/features/cast/CastPage"), "CastPage"),
});

const originHlsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/origin-hls",
  component: lazyRouteComponent(() => import("@/features/ops/OriginHlsPage"), "OriginHlsPage"),
});

const networkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/network",
  component: lazyRouteComponent(() => import("@/features/ops/NetworkPage"), "NetworkPage"),
});

const engineRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/engine",
  component: lazyRouteComponent(() => import("@/features/ops/EnginePage"), "EnginePage"),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  validateSearch: validateSettingsSearch,
  component: lazyRouteComponent(() => import("@/features/settings/SettingsPage"), "SettingsPage"),
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  overviewRoute,
  playRoute,
  watchRoute,
  searchRoute,
  broadcastsRoute,
  supportRoute,
  castRoute,
  originHlsRoute,
  networkRoute,
  engineRoute,
  settingsRoute,
]);

/**
 * Search params stay plain strings. The router's default parser JSON-decodes values, which would
 * turn a valid engine id such as `2` into a number (and write it back as `%222%22`).
 */
export function parseSearch(searchStr: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(searchStr));
}

export function stringifySearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value !== undefined && value !== null) params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, history, defaultPreload: false, parseSearch, stringifySearch });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
  interface HistoryState {
    /** Set when closing the player on `/watch` goes back to Play: focus its stream input. */
    focusPlayInput?: boolean;
  }
}
