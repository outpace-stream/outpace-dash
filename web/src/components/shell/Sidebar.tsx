import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { Brand } from "@/components/shell/Brand";
import { EngineSwitcher } from "@/components/shell/EngineSwitcher";
import { FeedStatus } from "@/components/shell/FeedStatus";
import { NowPlayingEntry } from "@/components/shell/NowPlaying";
import { RailTooltip } from "@/components/shell/RailTooltip";
import { navLinkClass, navRailClass, SectionNav } from "@/components/shell/SectionNav";
import { ServerStatus } from "@/components/shell/ServerStatus";
import { ThemeMenu } from "@/components/shell/ThemeToggle";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSidebarCollapsed } from "@/lib/sidebar";
import { cn } from "@/lib/utils";

const NAV_ID = "sidebar-sections";

/** The status lines in the collapsed rail: their dots, opening the full lines on click or tap. */
function RailStatus() {
  return (
    <Popover>
      <RailTooltip label="Status">
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex size-10 shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring"
          >
            <ServerStatus dot />
            <FeedStatus dot />
          </button>
        </PopoverTrigger>
      </RailTooltip>
      <PopoverContent side="right" align="end" className="flex w-auto flex-col gap-1.5 p-3">
        <ServerStatus />
        <FeedStatus />
      </PopoverContent>
    </Popover>
  );
}

/**
 * The tablet and desktop navigation. It collapses to an icon rail (labels become tooltips and stay
 * accessible names) and remembers that per browser. Phones use the top bar and tab bar instead.
 */
export function Sidebar() {
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <aside
      data-collapsed={collapsed}
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col gap-4 border-r bg-sidebar px-3 py-4 md:flex",
        collapsed ? "w-16 items-center" : "w-60",
      )}
    >
      <div className={cn("flex shrink-0", !collapsed && "px-2")}>
        <Brand markOnly={collapsed} />
      </div>
      <SectionNav
        label="Sections"
        rail={collapsed}
        id={NAV_ID}
        className="min-h-0 w-full flex-1 overflow-y-auto"
      />
      {collapsed ? (
        <div className="flex w-full shrink-0 flex-col items-center gap-2 border-t pt-3">
          <NowPlayingEntry rail className="w-full" />
          <RailStatus />
          <EngineSwitcher variant="rail" />
          <ThemeMenu rail />
        </div>
      ) : (
        // The status labels get the full width; the engine switcher shares a row with the theme.
        <div className="flex shrink-0 flex-col gap-1 border-t pt-3">
          {/* The stream playing in the browser, right above the status, while there is one. */}
          <NowPlayingEntry className="mb-1" />
          <div className="flex flex-col gap-1 pl-2">
            <ServerStatus />
            <FeedStatus />
          </div>
          <div className="mt-1 flex min-w-0 items-center gap-1">
            <EngineSwitcher variant="sidebar" />
            <ThemeMenu />
          </div>
        </div>
      )}
      {/* Last, at the same place in both states, so it keeps focus when pressed. */}
      <RailTooltip show={collapsed} label={toggleLabel}>
        <button
          type="button"
          aria-label={toggleLabel}
          aria-expanded={!collapsed}
          aria-controls={NAV_ID}
          onClick={() => setCollapsed(!collapsed)}
          className={cn(navLinkClass, "-mt-2 shrink-0 py-1.5", collapsed && navRailClass, "w-full")}
        >
          <ToggleIcon aria-hidden className="size-4 shrink-0" />
          {collapsed ? null : <span aria-hidden>Collapse</span>}
        </button>
      </RailTooltip>
    </aside>
  );
}
