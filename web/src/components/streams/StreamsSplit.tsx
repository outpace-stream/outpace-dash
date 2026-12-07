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
  const containerRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const paneId = useId();

  const commit = useCallback((next: number) => {
    const value = clamp(next);
    setCap(value);
    writePreference(SPLIT_KEY, String(value));
  }, []);

  /** Where the separator is now: the pane may be shorter than its cap (few rows). */
  const shown = () => {
    const container = containerRef.current?.getBoundingClientRect().height ?? 0;
    const pane = paneRef.current?.getBoundingClientRect().height ?? 0;
    if (container <= 0 || pane <= 0) return cap;
    return Math.min(cap, (pane / container) * 100);
  };

  const fromPointer = (clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    commit(((clientY - rect.top) / rect.height) * 100);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, () => number> = {
      ArrowUp: () => shown() - STEP,
      ArrowDown: () => shown() + STEP,
      PageUp: () => shown() - STEP * 3,
      PageDown: () => shown() + STEP * 3,
      Home: () => SPLIT_MIN,
      End: () => SPLIT_MAX,
    };
    const next = keys[event.key];
    if (!next) return;
    event.preventDefault();
    commit(next());
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    dragging.current = true;
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) fromPointer(event.clientY);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    dragging.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col">
      <div
        ref={paneRef}
        style={{ maxHeight: `${cap}%` }}
        className="flex min-h-24 shrink-0 flex-col overflow-hidden rounded-xl border bg-card"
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
      {detail}
    </div>
  );
}
