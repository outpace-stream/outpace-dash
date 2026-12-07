import { Brand } from "@/components/shell/Brand";
import { EngineSwitcher } from "@/components/shell/EngineSwitcher";
import { FeedStatus } from "@/components/shell/FeedStatus";
import { NowPlayingEntry } from "@/components/shell/NowPlaying";
import { SectionNav } from "@/components/shell/SectionNav";
import { ServerStatus } from "@/components/shell/ServerStatus";
import { ThemeMenu } from "@/components/shell/ThemeToggle";

export function Sidebar() {
  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-4 border-r bg-card px-3 py-4 md:flex">
      <div className="px-2">
        <Brand />
      </div>
      <SectionNav label="Sections" className="min-h-0 flex-1 overflow-y-auto" />
      {/* The status labels get the full width; the engine switcher shares a row with the theme. */}
      <div className="flex flex-col gap-1 border-t pt-3">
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
    </aside>
  );
}
