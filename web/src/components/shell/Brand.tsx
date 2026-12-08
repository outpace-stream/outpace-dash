import outpaceMark from "@/assets/outpace-mark.svg";

/**
 * The Outpace logo mark and wordmark. The mark is generated from the vendored logo in
 * `web/brand/` by `web/scripts/build-brand-assets.py`; it is decorative, the wordmark carries
 * the accessible name. `compact` hides "Dashboard" visually below 400 px (screen readers still
 * hear it); `markOnly` hides the whole wordmark visually, for the collapsed sidebar rail.
 */
export function Brand({
  compact = false,
  markOnly = false,
}: {
  compact?: boolean;
  markOnly?: boolean;
}) {
  return (
    <span className="flex shrink-0 items-center gap-2 whitespace-nowrap font-semibold tracking-tight">
      <img
        src={outpaceMark}
        alt=""
        aria-hidden="true"
        width={28}
        height={28}
        className="size-7 shrink-0"
        data-testid="brand-mark"
      />
      <span className={markOnly ? "sr-only" : undefined}>
        Outpace
        {/* In the phone top bar, narrow screens give the engine name the room instead. */}
        <span className={compact ? "max-[399px]:sr-only" : undefined}>
          {" "}
          <span className="font-medium text-muted-foreground">Dashboard</span>
        </span>
      </span>
    </span>
  );
}
