import { useEffect } from "react";

/**
 * Call `tick` every 2 seconds, but only while `active` (something is queued or extracting).
 * Polling is enough here: extraction takes seconds, and nothing else changes on its own (C8).
 * The health banner keeps its own 5-second check, so it is not tied to this.
 */
export function usePoll(active: boolean, tick: () => void) {
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(tick, 2000);
    return () => clearInterval(timer);
  }, [active, tick]);
}

export const inProgress = (status: string) => status === "queued" || status === "extracting";
