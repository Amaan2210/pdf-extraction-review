import { useEffect } from "react";

/** Sent on every poll, so the health banner checks again too. */
export const POLL_EVENT = "poll";

/**
 * Call `tick` every 2 seconds, but only while `active` (something is queued or extracting).
 * Polling is enough here: extraction takes seconds, and nothing else changes on its own (C8).
 * Each tick also tells the health banner to check again: while something waits to extract
 * is exactly when "Redis is down" explains why.
 */
export function usePoll(active: boolean, tick: () => void) {
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      tick();
      window.dispatchEvent(new Event(POLL_EVENT));
    }, 2000);
    return () => clearInterval(timer);
  }, [active, tick]);
}

export const inProgress = (status: string) => status === "queued" || status === "extracting";
