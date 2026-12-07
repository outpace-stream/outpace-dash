import { useCallback, useEffect, useRef, useState } from "react";

import type { Engine } from "@/lib/engines";
import { type StartOutcome, startStream } from "@/lib/play/api";
import { DEFAULT_NETWORK } from "@/lib/play/selector";

/** A stream to open on an engine. */
export interface StreamTarget {
  engine: Engine;
  selector: string;
  /** Provider network; the default one unless a link named another. */
  network?: string;
  /** A name for the player's header and the Now playing entry, when one is known. */
  title?: string;
}

/**
 * A headless start (`POST /streams/<network>/<id>`) and its outcome, for a page's start panel.
 * One start at a time: a newer start, `abandon` or leaving the page abandons the one in flight,
 * so its answer can no longer land on a newer view.
 */
export function useHeadlessStart() {
  const [started, setStarted] = useState<StreamTarget | null>(null);
  const [outcome, setOutcome] = useState<StartOutcome | null>(null);
  const [pending, setPending] = useState(false);
  const startRef = useRef<AbortController | null>(null);
  useEffect(() => () => startRef.current?.abort(), []);

  /** Abandons the start in flight and hides the start panel. */
  const abandon = useCallback(() => {
    startRef.current?.abort();
    startRef.current = null;
    setPending(false);
    setStarted(null);
  }, []);

  const start = useCallback(async (target: StreamTarget) => {
    startRef.current?.abort();
    const controller = new AbortController();
    startRef.current = controller;
    setStarted(target);
    setOutcome(null);
    setPending(true);
    let result: StartOutcome;
    try {
      result = await startStream(
        target.engine.id,
        target.network ?? DEFAULT_NETWORK,
        target.selector,
        controller.signal,
      );
    } catch {
      return; // Abandoned.
    }
    if (startRef.current !== controller) return;
    startRef.current = null;
    setOutcome(result);
    setPending(false);
  }, []);

  return { started, outcome, pending, start, abandon };
}
