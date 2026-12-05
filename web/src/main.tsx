import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "@/App";
import { withSavedScope } from "@/lib/scope";
import { createAppRouter } from "@/router";
import "@/index.css";

// With no `?engine=` in the URL, reopen the viewer's last engine scope.
const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
const restored = withSavedScope(current);
if (restored !== current) {
  window.history.replaceState(window.history.state, "", restored);
}

const queryClient = new QueryClient();
const router = createAppRouter();

const root = document.getElementById("root");
if (!root) {
  throw new Error("missing #root element");
}

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
