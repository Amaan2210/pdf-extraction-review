import { describe, expect, it } from "vitest";
import { describeHealth } from "../src/health";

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
