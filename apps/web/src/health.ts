import { HealthReply } from "@lomi/contracts";

/** How often the banner checks, whatever the page is doing. */
export const HEALTH_EVERY_MS = 5000;

/** What a failed request says when no answer came from the API (network error, 502, 504). */
export const NO_ANSWER = "The API did not answer";

const askers = new Set<() => void>();

/** Run `check` whenever a request finds the API not answering. Returns the undo. */
export function onHealthCheckAsked(check: () => void): () => void {
  askers.add(check);
  return () => askers.delete(check);
}

/** A request got no answer from the API: check health now, not at the next 5-second tick. */
export function askHealthCheck() {
  askers.forEach((check) => check());
}

/** Ask the API for /health. The browser calls /api; nginx passes it to the API. */
export async function fetchHealth(): Promise<HealthReply> {
  // No answer within 4 s counts as no answer, before the next check starts. nginx can wait
  // up to a minute to connect to a stopped API, and checks would pile up meanwhile.
  const res = await fetch("/api/health", { signal: AbortSignal.timeout(HEALTH_EVERY_MS - 1000) });
  // 503 still carries a health body saying which part is down.
  return HealthReply.parse(await res.json());
}

/** One line for the page. */
export function describeHealth(health: HealthReply): string {
  if (health.ok && health.redis) return "OK: Postgres and Redis are reachable";
  if (health.ok) return "Warning: Redis unreachable. Uploads are saved; extraction waits until it is back";
  const down = [!health.postgres && "Postgres", !health.redis && "Redis"].filter(Boolean);
  return `Not OK: ${down.join(" and ")} unreachable`;
}
