// A fake Claude for tests. It honours the abort signal like the real SDK.

import type { LlmClient, LlmEvent, LlmReply, LlmRequest } from "../src/llm.js";

export type Step = { after: number; event: LlmEvent } | { after: number; error: Error };

/** A stream that plays the steps in order, each after `after` ms. */
export function scripted(steps: Step[] | (() => Step[]), onRequest?: (r: LlmRequest) => void): LlmClient {
  return {
    async *stream(request) {
      onRequest?.(request);
      for (const step of typeof steps === "function" ? steps() : steps) {
        await wait(step.after, request.signal);
        if ("error" in step) throw step.error;
        yield step.event;
      }
    },
  };
}

/** A stream that sends a piece every `every` ms and never finishes. */
export function trickle(every: number): LlmClient {
  return {
    async *stream(request) {
      for (;;) {
        await wait(every, request.signal);
        yield { type: "piece" };
      }
    },
  };
}

export const piece: LlmEvent = { type: "piece" };
export function done(text: string, stopReason = "end_turn"): LlmEvent {
  const reply: LlmReply = { text, stopReason, inputTokens: 100, outputTokens: 50 };
  return { type: "done", reply };
}

/** Reply right away with this raw text. */
export function replyWith(text: string, stopReason = "end_turn"): LlmClient {
  return scripted([
    { after: 0, event: piece },
    { after: 0, event: done(text, stopReason) },
  ]);
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason);
    }, { once: true });
  });
}
