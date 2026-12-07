import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useId,
  useRef,
  useState,
} from "react";

import { readPreference, writePreference } from "@/lib/storage";

export const SPLIT_KEY = "outpace-dash:streams-split";
/** Bounds and default of the table pane's cap, in percent of the split's height. */
export const SPLIT_MIN = 15;
export const SPLIT_MAX = 70;
export const SPLIT_DEFAULT = 40;
const STEP = 5;
/** The detail's minimum height and the separator's height, kept in step with their classes. */
export const DETAIL_MIN = "10rem";
const SEPARATOR = "0.75rem";

function clamp(value: number): number {
  return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Math.round(value)));
}

/** The saved cap, or the default when it is missing, unreadable or out of range. */
export function readSplit(): number {
  const saved = Number(readPreference(SPLIT_KEY));
  if (!Number.isFinite(saved) || saved < SPLIT_MIN || saved > SPLIT_MAX) return SPLIT_DEFAULT;
  return Math.round(saved);
}

/**
 * The desktop Streams layout: the streams table above, the selected stream's detail below, each
 * scrolling on its own. The table pane is as tall as its rows up to a cap that the separator
 * moves (pointer or keyboard) and that is remembered per browser. The detail takes the rest.
 */
export function StreamsSplit({ table, detail }: { table: ReactNode; detail: ReactNode }) {
  const [cap, setCap] = useState(readSplit);
  // The latest cap for the pointer handlers, which save it once a drag ends.
  const capRef = useRef(cap);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const paneId = useId();

  const update = useCallback((next: number) => {
    const value = clamp(next);
    capRef.current = value;
    setCap(value);
    return value;
  }, []);
  const save = useCallback((value: number) => writePreference(SPLIT_KEY, String(value)), []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Steps move the cap that aria-valuenow reports, so the value and the keys always agree.
    const keys: Record<string, () => number> = {
      ArrowUp: () => cap - STEP,
      ArrowDown: () => cap + STEP,
      PageUp: () => cap - STEP * 3,
      PageDown: () => cap + STEP * 3,
      Home: () => SPLIT_MIN,
      End: () => SPLIT_MAX,
    };
    const next = keys[event.key];
    if (!next) return;
    event.preventDefault();
    save(update(next()));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    dragging.current = true;
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    update(((event.clientY - rect.top) / rect.height) * 100);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) save(capRef.current);
    dragging.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col">
      <div
        // The cap never squeezes the detail below its minimum, so a short window still fits.
        style={{ maxHeight: `min(${cap}%, 100% - ${DETAIL_MIN} - ${SEPARATOR})` }}
        className="flex min-h-20 shrink-0 flex-col overflow-hidden rounded-xl border bg-card"
      >
        <section
          id={paneId}
          aria-label="Streams table"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll region needs a tab stop for keyboard scrolling
          tabIndex={0}
          data-scroll="streams-table"
          className="min-h-0 flex-1 overflow-y-auto rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
        >
          {table}
        </section>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: an <hr> cannot take focus or pointer drags */}
      <div
        role="separator"
        tabIndex={0}
        aria-label="Resize the streams table"
        aria-orientation="horizontal"
        aria-controls={paneId}
        aria-valuemin={SPLIT_MIN}
        aria-valuemax={SPLIT_MAX}
        aria-valuenow={cap}
        aria-valuetext={`Streams table up to ${cap}% of the height`}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="group flex h-3 shrink-0 cursor-row-resize touch-none items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span
          aria-hidden
          className="h-1 w-10 rounded-full bg-border transition-colors group-hover:bg-muted-foreground group-focus-visible:bg-primary"
        />
      </div>
      {/* min-h-40 is DETAIL_MIN: room for the detail's header and tab row. */}
      <div className="flex min-h-40 flex-1 flex-col">{detail}</div>
    </div>
  );
}
