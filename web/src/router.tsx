import {
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
  redirect,
  retainSearchParams,
} from "@tanstack/react-router";
import { AppShell } from "@/components/shell/AppShell";
import { TotalsStrip } from "@/components/TotalsStrip";
import { type ScopeSearch, validateScopeSearch } from "@/lib/scope";
import { NotFoundPage, SectionPage } from "@/pages/SectionPage";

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
  component: () => (
    <SectionPage path="/streams">
      <TotalsStrip />
    </SectionPage>
  ),
});

const playRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/play",
  component: () => <SectionPage path="/play" />,
});

const broadcastsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/broadcasts",
  component: () => <SectionPage path="/broadcasts" />,
});

const supportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/support",
  component: () => <SectionPage path="/support" />,
});

const castRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cast",
  component: () => <SectionPage path="/cast" />,
});

const originHlsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/origin-hls",
  component: () => <SectionPage path="/origin-hls" />,
});

const networkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/network",
  component: () => <SectionPage path="/network" />,
});

const engineRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/engine",
  component: () => <SectionPage path="/engine" />,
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

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, history, defaultPreload: false });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
