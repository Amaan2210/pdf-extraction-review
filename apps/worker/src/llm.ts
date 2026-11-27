// The Claude call (C7, C9, C11), behind a small interface so tests use a fake.
//
// The reply is streamed. We never use half a reply: the pieces only prove
// the call is alive, and the complete message is read at the end.

import Anthropic from "@anthropic-ai/sdk";

export type LlmRequest = {
  model: string;
  system: string;
  user: string;
  /** The JSON schema the reply must follow (schema-checked output). */
  schema: Record<string, unknown>;
  signal: AbortSignal;
};

export type LlmReply = {
  /** The reply's text, which should be the JSON object. */
  text: string;
  stopReason: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
};

/** A stream gives "piece" events while Claude writes, then one "done" with the complete reply. */
export type LlmEvent = { type: "piece" } | { type: "done"; reply: LlmReply };

export interface LlmClient {
  stream(request: LlmRequest): AsyncIterable<LlmEvent>;
}

/** The real client. The SDK retries twice by itself on errors at the start of a call. */
export class AnthropicLlm implements LlmClient {
  private readonly client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey, maxRetries: 2 });
  }

  async *stream(request: LlmRequest): AsyncIterable<LlmEvent> {
    const stream = this.client.messages.stream(
      {
        model: request.model,
        max_tokens: 16000,
        system: request.system,
        messages: [{ role: "user", content: request.user }],
        output_config: { effort: "medium", format: { type: "json_schema", schema: request.schema } },
      },
      { signal: request.signal },
    );
    for await (const event of stream) {
      // message_start and ping arrive within a second whatever Claude is
      // doing, so they do not count. A piece is real content being written.
      if (event.type === "content_block_delta") yield { type: "piece" };
    }
    const message = await stream.finalMessage();
    yield {
      type: "done",
      reply: {
        text: message.content.map((block) => (block.type === "text" ? block.text : "")).join(""),
        stopReason: message.stop_reason,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      },
    };
  }
}

/** One of our own time limits was passed (C11). */
export class LimitError extends Error {}

export type CallLimits = {
  firstPieceMs: number;
  silenceMs: number;
  /** The try's hard end (claim + 3 minutes), as a Date.now() time. */
  deadline: number;
};

export type CallResult = { reply: LlmReply; firstPieceMs: number | null };

/**
 * Run one streamed call under the three limits: 90 seconds to the first
 * piece, 30 seconds of silence between pieces, and the try's hard end.
 * Passing one aborts the call and throws LimitError. If `outer` is aborted
 * (the worker lost its claim, or the try's own 3-minute timer fired), the
 * call is aborted and its reason is thrown.
 */
export async function callWithLimits(
  llm: LlmClient,
  request: Omit<LlmRequest, "signal">,
  limits: CallLimits,
  outer: AbortSignal,
): Promise<CallResult> {
  const controller = new AbortController();
  const started = Date.now();
  let firstPieceMs: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Rejects as soon as anything aborts the call, so a stream that ignores
  // its signal cannot keep us waiting.
  let stop!: (reason: unknown) => void;
  const stopped = new Promise<never>((_, reject) => (stop = reject));
  stopped.catch(() => {}); // handled through the race below
  const abort = (reason: unknown) => {
    stop(reason);
    controller.abort(reason);
  };

  const onOuterAbort = () => abort(outer.reason);
  if (outer.aborted) onOuterAbort();
  outer.addEventListener("abort", onOuterAbort);
  const deadlineTimer = setTimeout(
    () => abort(new LimitError("The try took longer than 3 minutes, so it was stopped.")),
    Math.max(0, limits.deadline - Date.now()),
  );
  const arm = (ms: number, message: string) => {
    clearTimeout(timer);
    timer = setTimeout(() => abort(new LimitError(message)), ms);
  };
  arm(limits.firstPieceMs, `Claude sent nothing for ${limits.firstPieceMs / 1000} seconds, so the call was stopped.`);

  const events = llm.stream({ ...request, signal: controller.signal })[Symbol.asyncIterator]();
  try {
    for (;;) {
      const next = await Promise.race([events.next(), stopped]);
      if (next.done) throw new Error("The reply stream ended without a complete message.");
      if (next.value.type === "piece") {
        if (firstPieceMs === null) firstPieceMs = Date.now() - started;
        arm(limits.silenceMs, `Claude went silent for ${limits.silenceMs / 1000} seconds, so the call was stopped.`);
      } else {
        return { reply: next.value.reply, firstPieceMs };
      }
    }
  } finally {
    clearTimeout(timer);
    clearTimeout(deadlineTimer);
    outer.removeEventListener("abort", onOuterAbort);
    if (!controller.signal.aborted) controller.abort();
    void events.return?.().catch(() => {});
  }
}

/**
 * The failure reason for an error, in plain words (C9). Every error ends the
 * try as `failed`. The SDK has already retried temporary ones (rate limit,
 * overloaded, network) twice, and never retries permanent ones (bad key,
 * bad request).
 */
export function failureReason(error: unknown): string {
  if (error instanceof LimitError) return error.message;
  if (error instanceof Anthropic.AuthenticationError) {
    return "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY, recreate the worker, then retry.";
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return `The Anthropic API key may not use this model: ${error.message}`;
  }
  if (error instanceof Anthropic.NotFoundError) {
    return `The model was not found. Check LLM_MODEL: ${error.message}`;
  }
  if (error instanceof Anthropic.BadRequestError || error instanceof Anthropic.UnprocessableEntityError) {
    return `Anthropic rejected the request: ${error.message}`;
  }
  if (error instanceof Anthropic.RateLimitError) {
    return "Anthropic's rate limit was hit, even after 2 retries. Retry later.";
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return `Could not reach Anthropic, even after 2 retries: ${error.message}`;
  }
  if (error instanceof Anthropic.APIError) {
    return `Anthropic returned an error (${error.status ?? "no status"}), even after 2 retries: ${error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}
