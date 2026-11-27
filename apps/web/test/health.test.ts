import { describe, expect, it } from "vitest";
import { describeHealth } from "../src/health";

describe("describeHealth", () => {
  it("says OK when both are reachable", () => {
    expect(describeHealth({ ok: true, postgres: true, redis: true })).toBe("OK: Postgres and Redis are reachable");
  });

  it("names the part that is down", () => {
    expect(describeHealth({ ok: false, postgres: true, redis: false })).toBe("Not OK: Redis unreachable");
    expect(describeHealth({ ok: false, postgres: false, redis: false })).toBe(
      "Not OK: Postgres and Redis unreachable",
    );
  });
});
