import { Link } from "@tanstack/react-router";

import { type SectionAvailability, useSectionAvailability } from "@/lib/nav";
import { type Section, sectionGroups, sections } from "@/lib/sections";
import { cn } from "@/lib/utils";

export const navLinkClass =
  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring";
export const navLinkActiveClass = "bg-primary/15 text-foreground hover:bg-primary/20";
const navDisabledClass =
  "flex w-full cursor-not-allowed text-left items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground/45";

/**
 * One section entry: a link, or, when the selected engine has the feature off, a disabled entry
 * that says why (a focusable button marked aria-disabled, so keyboard and screen reader users
 * get the reason too).
 */
export function SectionEntry({
  section,
  availability,
  onNavigate,
}: {
  section: Section;
  availability: SectionAvailability;
  onNavigate?: () => void;
}) {
  const { path, label, icon: Icon } = section;
  if (availability.disabled) {
    return (
      <button
        type="button"
        aria-disabled="true"
        title={availability.reason ?? undefined}
        data-section-disabled={path}
        className={navDisabledClass}
      >
        <Icon aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="sr-only">. {availability.reason}</span>
        <span aria-hidden className="shrink-0 text-[10px] uppercase tracking-wide">
          off
        </span>
      </button>
    );
  }
  return (
    <Link
      to={path}
      onClick={onNavigate}
      className={navLinkClass}
      activeProps={{ className: navLinkActiveClass }}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      {label}
    </Link>
  );
}

/** Every section, in its Watch, Broadcast & seed and System groups. */
export function SectionNav({
  label,
  include = () => true,
  onNavigate,
  className,
}: {
  label: string;
  include?: (section: Section) => boolean;
  onNavigate?: () => void;
  className?: string;
}) {
  const availability = useSectionAvailability();
  return (
    <nav aria-label={label} className={cn("flex flex-col gap-3", className)}>
      {sectionGroups.map((group) => {
        const items = sections.filter((section) => section.group === group.id && include(section));
        if (items.length === 0) return null;
        const headingId = `nav-${label.replace(/\W+/g, "-").toLowerCase()}-${group.id}`;
        return (
          <div key={group.id} className="flex flex-col gap-0.5">
            <span
              id={headingId}
              className="px-3 pb-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70"
            >
              {group.label}
            </span>
            <ul aria-labelledby={headingId} className="flex flex-col gap-0.5">
              {items.map((section) => (
                <li key={section.path}>
                  <SectionEntry
                    section={section}
                    availability={availability(section)}
                    onNavigate={onNavigate}
                  />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
