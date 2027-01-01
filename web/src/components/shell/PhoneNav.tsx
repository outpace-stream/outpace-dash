import { Link, useRouterState } from "@tanstack/react-router";
import { MoreHorizontal } from "lucide-react";
import { useState } from "react";

import { Brand } from "@/components/shell/Brand";
import { EngineSwitcher } from "@/components/shell/EngineSwitcher";
import { FeedStatus } from "@/components/shell/FeedStatus";
import { NowPlayingEntry } from "@/components/shell/NowPlaying";
import { SectionNav } from "@/components/shell/SectionNav";
import { ServerStatus } from "@/components/shell/ServerStatus";
import { ThemeSegmented } from "@/components/shell/ThemeToggle";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useSectionAvailability } from "@/lib/nav";
import { sections } from "@/lib/sections";
import { cn } from "@/lib/utils";

const tabClass =
  "flex min-w-0 flex-col items-center gap-1 rounded-lg py-2 text-[11px] text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring";
const tabActiveClass = "text-primary";

export function PhoneTopBar() {
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b bg-background/90 px-4 py-2.5 backdrop-blur md:hidden">
      <Brand compact />
      <EngineSwitcher variant="compact" />
    </header>
  );
}

export function PhoneTabBar() {
  const [moreOpen, setMoreOpen] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const tabs = sections.filter((section) => section.phoneTab);
  const more = sections.filter((section) => !section.phoneTab);
  const availability = useSectionAvailability();
  // The Now playing page is reached from the More sheet, so More lights up there too.
  const moreActive =
    pathname === "/watch" ||
    more.some((section) => pathname === section.path || pathname.startsWith(`${section.path}/`));

  return (
    <nav
      aria-label="Tabs"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 gap-1 border-t bg-sidebar px-2 pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {tabs.map((section) => {
        const { path, label, shortLabel, icon: Icon } = section;
        const state = availability(section);
        if (state.disabled) {
          return (
            <button
              type="button"
              key={path}
              aria-disabled="true"
              title={state.reason ?? undefined}
              data-section-disabled={path}
              className={cn(tabClass, "cursor-not-allowed opacity-45")}
            >
              <Icon aria-hidden className="size-5" />
              <span className="truncate">{shortLabel ?? label}</span>
              <span className="sr-only">. {state.reason}</span>
            </button>
          );
        }
        return (
          <Link
            key={path}
            to={path}
            className={tabClass}
            activeProps={{ className: tabActiveClass }}
          >
            <Icon aria-hidden className="size-5" />
            <span className="truncate">{shortLabel ?? label}</span>
          </Link>
        );
      })}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetTrigger asChild>
          <button
            type="button"
            aria-current={moreActive ? "page" : undefined}
            className={cn(tabClass, moreActive && tabActiveClass)}
          >
            <MoreHorizontal aria-hidden className="size-5" />
            More
          </button>
        </SheetTrigger>
        <SheetContent
          side="bottom"
          className="max-h-[85dvh] gap-2 rounded-t-2xl bg-panel2 pb-[calc(1rem+env(safe-area-inset-bottom))]"
        >
          <SheetHeader className="pb-0">
            <SheetTitle>More</SheetTitle>
            <SheetDescription className="sr-only">Other sections and preferences</SheetDescription>
          </SheetHeader>
          <NowPlayingEntry onNavigate={() => setMoreOpen(false)} className="px-2" />
          <SectionNav
            label="More sections"
            include={(section) => !section.phoneTab}
            onNavigate={() => setMoreOpen(false)}
            className="overflow-y-auto px-2"
          />
          <div className="flex flex-col gap-3 border-t px-4 pt-3">
            <ThemeSegmented />
            <ServerStatus />
            <FeedStatus />
          </div>
        </SheetContent>
      </Sheet>
    </nav>
  );
}
