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
import { EngineView } from "@/features/ops/EnginePage";
import { NetworkView } from "@/features/ops/NetworkPage";
import { OpsPage } from "@/features/ops/OpsPage";
import { OriginHlsView } from "@/features/ops/OriginHlsPage";
import { SupportSourcesView } from "@/features/ops/SupportPage";
import { type ScopeSearch, validateScopeSearch } from "@/lib/scope";
import { NotFoundPage, SectionPage } from "@/pages/SectionPage";
import { StreamsPage } from "@/pages/StreamsPage";

const rootRoute = createRootRoute({
  validateSearch: (search: Record<string, unknown>): ScopeSearch => validateScopeSearch(search),
  // The engine scope follows the viewer from section to section.
  search: { middlewares: [retainSearchParams<ScopeSearch>(["engine"])] },
  component: AppShell,
  notFoundComponent: NotFoundPage,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/streams", replace: true });
  },
});

const streamsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/streams",
  component: StreamsPage,
});

const playRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/play",
  component: () => <SectionPage path="/play" />,
});

const broadcastsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/broadcasts",
  // Split out: its dialogs and forms load only when the section is opened.
  component: lazyRouteComponent(() => import("@/pages/BroadcastsPage"), "BroadcastsPage"),
});

const supportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/support",
  component: () => (
    <OpsPage path="/support">
      <SupportSourcesView />
    </OpsPage>
  ),
});

const castRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cast",
  component: () => <SectionPage path="/cast" />,
});

const originHlsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/origin-hls",
  component: () => (
    <OpsPage path="/origin-hls">
      <OriginHlsView />
    </OpsPage>
  ),
});

const networkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/network",
  component: () => (
    <OpsPage path="/network">
      <NetworkView />
    </OpsPage>
  ),
});

const engineRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/engine",
  component: () => (
    <OpsPage path="/engine">
      <EngineView />
    </OpsPage>
  ),
});

const settingsEnginesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/engines",
  component: () => <SectionPage path="/settings/engines" />,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  streamsRoute,
  playRoute,
  broadcastsRoute,
  supportRoute,
  castRoute,
  originHlsRoute,
  networkRoute,
  engineRoute,
  settingsEnginesRoute,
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
}
