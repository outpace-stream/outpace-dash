import {
  Activity,
  ArrowDown,
  ArrowUp,
  Cast,
  ChevronDown,
  Eye,
  MoreHorizontal,
  Network,
  Play,
  Radio,
  Server,
  Users,
} from "lucide-react";
import type * as React from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useHealth } from "@/lib/health";
import { cn } from "@/lib/utils";

interface NavItem {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const sections: NavItem[] = [
  { label: "Streams", icon: Activity },
  { label: "Play", icon: Play },
  { label: "Broadcasts", icon: Radio },
  { label: "Cast", icon: Cast },
  { label: "Network", icon: Network },
  { label: "Engine", icon: Server },
];

const phoneTabs: NavItem[] = [
  { label: "Streams", icon: Activity },
  { label: "Play", icon: Play },
  { label: "Broadcast", icon: Radio },
  { label: "More", icon: MoreHorizontal },
];

const totals: NavItem[] = [
  { label: "Download", icon: ArrowDown },
  { label: "Upload", icon: ArrowUp },
  { label: "Peers", icon: Users },
  { label: "Viewers", icon: Eye },
];

function ServerStatus() {
  const health = useHealth();
  const state = health.isPending ? "checking" : health.isError ? "unreachable" : "online";
  return (
    <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
      <span
        aria-hidden
        className={cn(
          "size-2 rounded-full",
          state === "online" && "bg-success",
          state === "unreachable" && "bg-destructive",
          state === "checking" && "bg-muted-foreground",
        )}
      />
      <span data-testid="server-status">
        Dashboard server {state}
        {health.data ? ` (v${health.data.version})` : ""}
      </span>
    </span>
  );
}

function Logo() {
  return (
    <div className="flex items-center gap-2 font-semibold tracking-tight">
      <span className="grid size-7 place-items-center rounded-lg bg-primary/15 text-primary">
        <Activity className="size-4" />
      </span>
      outpace<span className="text-muted-foreground">dash</span>
    </div>
  );
}

export function App() {
  return (
    <div className="flex min-h-dvh">
      <aside className="hidden w-60 shrink-0 flex-col gap-6 border-r bg-card p-4 md:flex">
        <Logo />
        <nav aria-label="Sections" className="flex flex-col gap-1">
          {sections.map(({ label, icon: Icon }, index) => (
            <a
              key={label}
              href="/"
              aria-current={index === 0 ? "page" : undefined}
              className={cn(
                "flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground",
                index === 0 && "bg-primary/10 text-foreground",
              )}
            >
              <Icon className="size-4" />
              {label}
            </a>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col pb-20 md:pb-0">
        <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <div className="md:hidden">
            <Logo />
          </div>
          <Button variant="outline" size="sm" disabled className="md:ml-0">
            All engines
            <ChevronDown />
          </Button>
          <div className="hidden sm:block">
            <ServerStatus />
          </div>
        </header>

        <main className="flex min-w-0 flex-col gap-4 p-4">
          <section aria-label="Totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {totals.map(({ label, icon: Icon }) => (
              <Card key={label} className="p-4">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Icon className="size-3.5" />
                  {label}
                </div>
                <div className="mt-2 text-xl font-semibold tabular-nums text-muted-foreground">
                  &ndash;
                </div>
              </Card>
            ))}
          </section>

          <Card>
            <CardHeader>
              <CardTitle>Streams</CardTitle>
              <CardDescription>
                No engines are configured yet. Engine configuration and the stream monitor arrive in
                upcoming releases.
              </CardDescription>
            </CardHeader>
            <CardContent className="sm:hidden">
              <ServerStatus />
            </CardContent>
          </Card>
        </main>
      </div>

      <nav
        aria-label="Tabs"
        className="fixed inset-x-0 bottom-0 grid grid-cols-4 border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {phoneTabs.map(({ label, icon: Icon }, index) => (
          <a
            key={label}
            href="/"
            aria-current={index === 0 ? "page" : undefined}
            className={cn(
              "flex flex-col items-center gap-1 py-2 text-xs text-muted-foreground",
              index === 0 && "text-primary",
            )}
          >
            <Icon className="size-5" />
            {label}
          </a>
        ))}
      </nav>
    </div>
  );
}
