import { Link } from "@tanstack/react-router";

import { Brand } from "@/components/shell/Brand";
import { EngineSwitcher } from "@/components/shell/EngineSwitcher";
import { FeedStatus } from "@/components/shell/FeedStatus";
import { ServerStatus } from "@/components/shell/ServerStatus";
import { ThemeMenu } from "@/components/shell/ThemeToggle";
import { sections } from "@/lib/sections";

export const navLinkClass =
  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring";
export const navLinkActiveClass = "bg-primary/15 text-foreground hover:bg-primary/20";

export function Sidebar() {
  const main = sections.filter((section) => section.path !== "/settings/engines");
  const settings = sections.filter((section) => section.path === "/settings/engines");
  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-4 border-r bg-card px-3 py-4 md:flex">
      <div className="px-2">
        <Brand />
      </div>
      <nav aria-label="Sections" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        {main.map(({ path, label, icon: Icon }) => (
          <Link
            key={path}
            to={path}
            className={navLinkClass}
            activeProps={{ className: navLinkActiveClass }}
          >
            <Icon aria-hidden className="size-4 shrink-0" />
            {label}
          </Link>
        ))}
        <div className="my-2 h-px bg-border" />
        {settings.map(({ path, label, icon: Icon }) => (
          <Link
            key={path}
            to={path}
            className={navLinkClass}
            activeProps={{ className: navLinkActiveClass }}
          >
            <Icon aria-hidden className="size-4 shrink-0" />
            {label}
          </Link>
        ))}
      </nav>
      {/* The status labels get the full width; the engine switcher shares a row with the theme. */}
      <div className="flex flex-col gap-1 border-t pt-3">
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
