import { afterEach, describe, expect, it, vi } from "vitest";
import { describeHealth, fetchHealth } from "../src/health";

describe("describeHealth", () => {
  it("says OK when both are reachable", () => {
    expect(describeHealth({ ok: true, postgres: true, redis: true })).toBe("OK: Postgres and Redis are reachable");
  });

  it("names the part that is down", () => {
    expect(describeHealth({ ok: true, postgres: true, redis: false })).toBe(
      "Warning: Redis unreachable. Uploads are saved; extraction waits until it is back",
    );
    expect(describeHealth({ ok: false, postgres: false, redis: true })).toBe("Not OK: Postgres unreachable");
    expect(describeHealth({ ok: false, postgres: false, redis: false })).toBe(
      "Not OK: Postgres and Redis unreachable",
    );
  });
});

describe("fetchHealth", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Real time: fake timers do not reach AbortSignal.timeout.
  it("gives up after 4 seconds, before the next check", { timeout: 6000 }, async () => {
    const t0 = Date.now();
    // A fetch that never answers until it is aborted, like nginx waiting on a stopped API.
    vi.stubGlobal(
      "fetch",
      (_url: string, init: RequestInit) =>
        new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
    );
    await expect(fetchHealth()).rejects.toThrow();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(3900);
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});
