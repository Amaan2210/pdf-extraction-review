import { describe, expect, it } from "vitest";
import { waitForServices } from "../src/wait.js";

const noSleep = async () => {};

describe("waitForServices", () => {
  it("returns at once when every service is reachable", async () => {
    const lines: string[] = [];
    await waitForServices([{ name: "postgres", reachable: async () => true }], {
      attempts: 3,
      delayMs: 0,
      log: (l) => lines.push(l),
      sleep: noSleep,
    });
    expect(lines).toEqual([]);
  });

  it("keeps trying until a slow service comes up, and names what it waits for", async () => {
    let calls = 0;
    const lines: string[] = [];
    await waitForServices(
      [
        { name: "postgres", reachable: async () => true },
        { name: "redis", reachable: async () => ++calls >= 3 },
      ],
      { attempts: 5, delayMs: 0, log: (l) => lines.push(l), sleep: noSleep },
    );
    expect(lines).toEqual(["worker: waiting for redis (try 1 of 5)", "worker: waiting for redis (try 2 of 5)"]);
  });

  it("gives up after the last try", async () => {
    await expect(
      waitForServices([{ name: "redis", reachable: async () => false }], {
        attempts: 2,
        delayMs: 0,
        log: () => {},
        sleep: noSleep,
      }),
    ).rejects.toThrow("could not reach");
  });
});
