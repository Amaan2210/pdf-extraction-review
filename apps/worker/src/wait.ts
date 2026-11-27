/** A named check, for example "postgres" → can we reach it? */
export type Check = { name: string; reachable: () => Promise<boolean> };

export type WaitOptions = {
  attempts: number;
  delayMs: number;
  log: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
};

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Wait until every check passes, trying again after a pause.
 * Throws after `attempts` tries so a container that can never connect exits
 * with an error instead of hanging silently. (Compose has no restart policy
 * yet, so it stays stopped.)
 */
export async function waitForServices(checks: Check[], options: WaitOptions): Promise<void> {
  const sleep = options.sleep ?? realSleep;
  for (let attempt = 1; attempt <= options.attempts; attempt++) {
    const results = await Promise.all(checks.map(async (c) => ({ name: c.name, ok: await c.reachable() })));
    const failing = results.filter((r) => !r.ok).map((r) => r.name);
    if (failing.length === 0) return;
    options.log(`worker: waiting for ${failing.join(" and ")} (try ${attempt} of ${options.attempts})`);
    if (attempt < options.attempts) await sleep(options.delayMs);
  }
  throw new Error("worker: could not reach its services");
}
