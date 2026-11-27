import { HealthReply } from "@lomi/contracts";

/** Ask the API for /health. The browser calls /api; nginx passes it to the API. */
export async function fetchHealth(): Promise<HealthReply> {
  const res = await fetch("/api/health");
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
