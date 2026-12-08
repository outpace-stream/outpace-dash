import { Link } from "@tanstack/react-router";

import { RailTooltip } from "@/components/shell/RailTooltip";
import { type SectionAvailability, useSectionAvailability } from "@/lib/nav";
import { type Section, sectionGroups, sections } from "@/lib/sections";
import { cn } from "@/lib/utils";

export const navLinkClass =
  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring";
export const navLinkActiveClass = "bg-primary/15 text-foreground hover:bg-primary/20";
const navDisabledClass =
  "flex w-full cursor-not-allowed text-left items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground/45";
/** An entry in the collapsed sidebar rail: the icon alone, centred in a square. */
export const navRailClass = "justify-center px-0";

/**
 * One section entry: a link, or, when the selected engine has the feature off, a disabled entry
 * that says why (a focusable button marked aria-disabled, so keyboard and screen reader users
 * get the reason too). In the collapsed rail (`rail`) the label is visually hidden and shows as a
 * tooltip; it stays the entry's accessible name.
 */
export function SectionEntry({
  section,
  availability,
  onNavigate,
  rail = false,
}: {
  section: Section;
  availability: SectionAvailability;
  onNavigate?: () => void;
  rail?: boolean;
}) {
  const { path, label, icon: Icon } = section;
  if (availability.disabled) {
    return (
      <RailTooltip show={rail} label={`${label}. ${availability.reason}`}>
        <button
          type="button"
          aria-disabled="true"
          title={rail ? undefined : (availability.reason ?? undefined)}
          data-section-disabled={path}
          className={cn(navDisabledClass, rail && navRailClass)}
        >
          <Icon aria-hidden className="size-4 shrink-0" />
          <span className={rail ? "sr-only" : "min-w-0 flex-1 truncate"}>{label}</span>
          <span className="sr-only">. {availability.reason}</span>
          {rail ? null : (
            <span aria-hidden className="shrink-0 text-[10px] uppercase tracking-wide">
              off
            </span>
          )}
        </button>
      </RailTooltip>
    );
  }
  return (
    <RailTooltip show={rail} label={label}>
      <Link
        to={path}
        onClick={onNavigate}
        className={cn(navLinkClass, rail && navRailClass)}
        activeProps={{ className: navLinkActiveClass }}
      >
        <Icon aria-hidden className="size-4 shrink-0" />
        {rail ? <span className="sr-only">{label}</span> : label}
      </Link>
    </RailTooltip>
  );
}

/**
 * Every section, in its System, Watch and Broadcast & seed groups. In the collapsed rail the group
 * headings are visually hidden (they still name their lists) and a rule separates the groups.
 */
export function SectionNav({
  label,
  include = () => true,
  onNavigate,
  rail = false,
  id,
  className,
}: {
  id?: string;
  label: string;
  include?: (section: Section) => boolean;
  onNavigate?: () => void;
  rail?: boolean;
  className?: string;
}) {
  const availability = useSectionAvailability();
  return (
    <nav id={id} aria-label={label} className={cn("flex flex-col gap-3", className)}>
      {sectionGroups.map((group) => {
        const items = sections.filter((section) => section.group === group.id && include(section));
        if (items.length === 0) return null;
        const headingId = `nav-${label.replace(/\W+/g, "-").toLowerCase()}-${group.id}`;
        return (
          <div
            key={group.id}
            className={cn(
              "flex flex-col gap-0.5",
              rail && "border-t pt-3 first:border-t-0 first:pt-0",
            )}
          >
            <span
              id={headingId}
              className={
                rail
                  ? "sr-only"
                  : "px-3 pb-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70"
              }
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
                    rail={rail}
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
