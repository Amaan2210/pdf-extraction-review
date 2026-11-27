// The three time limits on a Claude call (C11), on a fake clock.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callWithLimits, LimitError } from "../src/llm.js";
import { done, piece, scripted, trickle } from "./fake-llm.js";

const request = { model: "fake", system: "s", user: "u", schema: {} };
const SECOND = 1000;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Start a call with the real limits: 90 s first piece, 30 s silence, 3 min in all. */
function start(llm: Parameters<typeof callWithLimits>[0], outer = new AbortController().signal) {
  const call = callWithLimits(
    llm,
    request,
    { firstPieceMs: 90 * SECOND, silenceMs: 30 * SECOND, deadline: Date.now() + 180 * SECOND },
    outer,
  );
  // Collect the outcome without an unhandled rejection while time moves.
  return call.then(
    (r) => ({ ok: true as const, r, at: Date.now() }),
    (e: Error) => ({ ok: false as const, e, at: Date.now() }),
  );
}

describe("callWithLimits", () => {
  it("aborts a stream that sends a piece every 25 seconds and never finishes, at 3 minutes", async () => {
    const t0 = Date.now();
    const outcome = start(trickle(25 * SECOND));
    await vi.advanceTimersByTimeAsync(181 * SECOND);
    const result = await outcome;
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.e).toBeInstanceOf(LimitError);
    expect(result.e.message).toMatch(/longer than 3 minutes/);
    expect(result.at - t0).toBe(180 * SECOND);
  });

  it("still succeeds when the first piece arrives after 45 seconds", async () => {
    const outcome = start(
      scripted([
        { after: 45 * SECOND, event: piece },
        { after: 1 * SECOND, event: done("{}") },
      ]),
    );
    await vi.advanceTimersByTimeAsync(47 * SECOND);
    const result = await outcome;
    expect(result.ok && result.r.firstPieceMs).toBe(45 * SECOND);
  });

  it("aborts when nothing arrives for 90 seconds", async () => {
    const t0 = Date.now();
    const outcome = start(scripted([{ after: 10 * 60 * SECOND, event: piece }]));
    await vi.advanceTimersByTimeAsync(91 * SECOND);
    const result = await outcome;
    expect(!result.ok && result.e.message).toMatch(/sent nothing for 90 seconds/);
    expect(result.at - t0).toBe(90 * SECOND);
  });

  it("fails a stream that stops halfway, 30 seconds after its last piece", async () => {
    const t0 = Date.now();
    const outcome = start(
      scripted([
        { after: 5 * SECOND, event: piece },
        { after: 1 * SECOND, event: piece },
        { after: 10 * 60 * SECOND, event: piece },
      ]),
    );
    await vi.advanceTimersByTimeAsync(40 * SECOND);
    const result = await outcome;
    expect(!result.ok && result.e.message).toMatch(/silent for 30 seconds/);
    expect(result.at - t0).toBe(36 * SECOND);
  });

  it("stops with the outer reason when the worker loses its claim", async () => {
    const outer = new AbortController();
    const outcome = start(trickle(5 * SECOND), outer.signal);
    await vi.advanceTimersByTimeAsync(12 * SECOND);
    outer.abort(new Error("lost the claim"));
    await vi.advanceTimersByTimeAsync(0);
    const result = await outcome;
    expect(!result.ok && result.e.message).toBe("lost the claim");
  });

  it("passes an API error through", async () => {
    const outcome = start(scripted([{ after: 1 * SECOND, error: new Error("overloaded") }]));
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    const result = await outcome;
    expect(!result.ok && result.e.message).toBe("overloaded");
  });
});
