// One job: extract one version (walkthrough steps 2 to 5).
//
// claim → (pause, for checks only) → read the PDF → save the text → ask
// Claude → check the reply → check the quotes → save everything in one save.
// Anything that goes wrong after the claim ends as `failed` with a reason,
// through the guarded write. A worker that lost its claim writes nothing.

import type { PrismaClient } from "@lomi/db";
import { buildPrompt, buildReplySchema, buildValues, fieldsFor, parseReply, type ExpectedFields } from "@lomi/extraction";
import type { Limits } from "./config.js";
import { callWithLimits, LimitError, sortError, type CallResult, type LlmClient } from "./llm.js";
import { readPdfText } from "./pdf.js";
import {
  claimVersion,
  failVersion,
  LostClaimError,
  renewLease,
  saveExtractionResult,
  saveText,
  type Claim,
} from "./versions.js";

export type ExtractDeps = {
  prisma: PrismaClient;
  expectedFields: ExpectedFields;
  limits: Limits;
  apiKey: string;
  model: string;
  /** WORKER_PAUSE_MS: wait after the claim, so checks can interrupt a try (S6). */
  pauseMs: number;
  /** Make the LLM client for a key. Tests pass a fake. */
  makeLlm: (apiKey: string) => LlmClient;
  readPdf?: (pdf: Uint8Array) => Promise<string>;
  log: (line: string) => void;
};

/** A failure that ends the try as `failed` with this reason. */
class TryFailed extends Error {}

export async function extractVersion(deps: ExtractDeps, versionId: string): Promise<void> {
  const claim = await claimVersion(deps.prisma, versionId, deps.limits.leaseMs);
  if (!claim) {
    deps.log(`job ${versionId}: received, claimed nothing (not queued), dropped`);
    return;
  }
  deps.log(`job ${versionId}: claimed (claim ${claim.claimId.slice(0, 8)})`);

  const controller = new AbortController();
  const stopKeepAlive = keepAlive(deps, claim, controller);
  try {
    await runTry(deps, claim, controller.signal);
    deps.log(`job ${versionId}: extracted`);
  } catch (error) {
    if (error instanceof LostClaimError) {
      deps.log(`job ${versionId}: ${error.message}, wrote nothing`);
      return;
    }
    const reason = error instanceof TryFailed ? error.message : sortError(error).reason;
    const saved = await failVersion(deps.prisma, claim, reason);
    deps.log(saved ? `job ${versionId}: failed: ${reason}` : `job ${versionId}: lost the claim, did not write failed`);
  } finally {
    stopKeepAlive();
  }
}

/**
 * The lease renewal, on its own 10-second timer (R11), and the try's hard
 * 3-minute limit (S2). Renewal stops at the limit; the limit aborts the try.
 * A renewal that changes no row means the claim is gone: abort.
 */
function keepAlive(deps: ExtractDeps, claim: Claim, controller: AbortController): () => void {
  const { leaseMs, renewEveryMs, maxTryMs } = deps.limits;
  const renew = setInterval(() => {
    if (Date.now() - claim.claimedAt >= maxTryMs) return;
    renewLease(deps.prisma, claim, leaseMs).then(
      (ok) => {
        if (!ok) controller.abort(new LostClaimError(claim.versionId));
      },
      (error) => deps.log(`job ${claim.versionId}: lease renewal failed: ${(error as Error).message}`),
    );
  }, renewEveryMs);
  const hardStop = setTimeout(
    () => controller.abort(new LimitError("The try took longer than 3 minutes, so it was stopped.")),
    maxTryMs,
  );
  return () => {
    clearInterval(renew);
    clearTimeout(hardStop);
  };
}

async function runTry(deps: ExtractDeps, claim: Claim, signal: AbortSignal): Promise<void> {
  const { prisma } = deps;
  if (deps.pauseMs > 0) {
    deps.log(`job ${claim.versionId}: pausing ${deps.pauseMs} ms (WORKER_PAUSE_MS)`);
    await sleep(deps.pauseMs, signal);
  }

  const version = await prisma.documentVersion.findUniqueOrThrow({
    where: { id: claim.versionId },
    select: { pdf: true, documentId: true, document: { select: { type: true } } },
  });
  signal.throwIfAborted();

  // Step 3: read the PDF and save its text.
  let text: string;
  try {
    text = await (deps.readPdf ?? readPdfText)(version.pdf);
  } catch (error) {
    throw new TryFailed(`The PDF could not be read: ${(error as Error).message}`);
  }
  if (text.trim() === "") throw new TryFailed("The PDF has no text in it (it may be a scanned image).");
  await saveText(prisma, claim, text);
  signal.throwIfAborted();

  const fields = fieldsFor(deps.expectedFields, version.document.type);
  const prompt = buildPrompt(version.document.type, fields, text);
  const llmTry = await prisma.llmTry.create({
    data: {
      versionId: claim.versionId,
      claimId: claim.claimId,
      model: deps.model,
      prompt: `${prompt.system}\n\n---\n\n${prompt.user}`,
    },
  });
  const started = Date.now();

  // Ask Claude. Every try is recorded, whatever happens (C9).
  let result: CallResult;
  try {
    if (!deps.apiKey) {
      throw new TryFailed("No Anthropic API key is set. Put ANTHROPIC_API_KEY in .env, recreate the worker, then retry.");
    }
    result = await callWithLimits(
      deps.makeLlm(deps.apiKey),
      { model: deps.model, system: prompt.system, user: prompt.user, schema: buildReplySchema(fields) },
      {
        firstPieceMs: deps.limits.firstPieceMs,
        silenceMs: deps.limits.silenceMs,
        deadline: claim.claimedAt + deps.limits.maxTryMs,
      },
      signal,
    );
  } catch (error) {
    const reason =
      error instanceof TryFailed || error instanceof LostClaimError ? error.message : sortError(error).reason;
    await prisma.llmTry.update({
      where: { id: llmTry.id },
      data: { error: reason, durationMs: Date.now() - started, finishedAt: new Date() },
    });
    throw error;
  }

  const { reply } = result;
  await prisma.llmTry.update({
    where: { id: llmTry.id },
    data: {
      rawReply: reply.text,
      stopReason: reply.stopReason,
      inputTokens: reply.inputTokens,
      outputTokens: reply.outputTokens,
      durationMs: Date.now() - started,
      firstPieceMs: result.firstPieceMs,
      finishedAt: new Date(),
    },
  });
  deps.log(`job ${claim.versionId}: Claude replied (first piece after ${result.firstPieceMs} ms, stop ${reply.stopReason})`);

  // Step 4: check the stop reason first, then the reply's shape, then the quotes.
  const stopProblem = describeStopReason(reply.stopReason);
  if (stopProblem) return failWithTry(prisma, llmTry.id, stopProblem);

  const parsed = parseReply(reply.text, fields);
  if (!parsed.ok) return failWithTry(prisma, llmTry.id, `Claude's reply was unusable: ${parsed.error}`);

  const values = buildValues(fields, parsed.answers, text);

  // Step 5: one save, all or nothing.
  signal.throwIfAborted();
  await saveExtractionResult(prisma, claim, version.documentId, values);
}

/** Null when the reply is complete. Cut off and refused both count as failed tries (C7). */
function describeStopReason(stopReason: string | null): string | null {
  switch (stopReason) {
    case "end_turn":
      return null;
    case "max_tokens":
      return "Claude's reply was cut off before it was complete.";
    case "refusal":
      return "Claude refused to answer.";
    default:
      return `Claude's reply ended in an unexpected way (${stopReason ?? "no stop reason"}).`;
  }
}

/** Record the problem on the LLM try, then end the try as failed. */
async function failWithTry(prisma: PrismaClient, llmTryId: string, reason: string): Promise<never> {
  await prisma.llmTry.update({ where: { id: llmTryId }, data: { error: reason } });
  throw new TryFailed(reason);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
