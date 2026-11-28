import type { Value } from "@lomi/contracts";
import { describe, expect, it } from "vitest";
import { nextWaiting } from "../src/components/ValueList";

const v = (id: string, state: Value["state"]) => ({ id, state }) as Value;

describe("nextWaiting: the value selected after a review", () => {
  const values = [v("a", "pending"), v("b", "approved"), v("c", "pending"), v("d", "pending")];

  it("picks the next value still waiting", () => {
    expect(nextWaiting(values, "a")).toBe("c");
    expect(nextWaiting(values, "c")).toBe("d");
  });

  it("goes back to the first one waiting after the last", () => {
    expect(nextWaiting(values, "d")).toBe("a");
  });

  it("picks the first one waiting when an already reviewed value is changed", () => {
    expect(nextWaiting(values, "b")).toBe("a");
  });

  it("gives null when nothing else is waiting", () => {
    expect(nextWaiting([v("a", "pending"), v("b", "approved")], "a")).toBeNull();
  });
});
