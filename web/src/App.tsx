import { type AnyRouter, RouterProvider } from "@tanstack/react-router";

import { ThemeProvider } from "@/lib/theme";

export function App({ router }: { router: AnyRouter }) {
  return (
    <ThemeProvider>
      <RouterProvider router={router} />
    </ThemeProvider>
  );
}
