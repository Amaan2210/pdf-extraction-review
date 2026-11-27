// Settings, from the environment (set through the compose file, T5).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ExpectedFields } from "@lomi/extraction";

export type Limits = {
  /** How long a claim lasts without renewal (B1). */
  leaseMs: number;
  /** How often the lease is renewed, on its own timer (R11). */
  renewEveryMs: number;
  /** Hard limit for one try, from the claim (S2). */
  maxTryMs: number;
  /** Longest wait for Claude's first piece (C11). */
  firstPieceMs: number;
  /** Longest silence between pieces after the first (C11). */
  silenceMs: number;
};

export const LIMITS: Limits = {
  leaseMs: 30_000,
  renewEveryMs: 10_000,
  maxTryMs: 3 * 60_000,
  firstPieceMs: 90_000,
  silenceMs: 30_000,
};

/** The checker gives up on a version after this many claims (R2). */
export const MAX_TRIES = 3;

export function readSettings() {
  return {
    redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
    // Compose passes an empty string when no key is set.
    apiKey: process.env.ANTHROPIC_API_KEY?.trim() ?? "",
    model: process.env.LLM_MODEL?.trim() || "claude-opus-5-5",
    pauseMs: Number(process.env.WORKER_PAUSE_MS ?? 0) || 0,
  };
}

/** fixtures/expected-fields.json, found from this file like the seed does. */
export function loadExpectedFields(): ExpectedFields {
  const dir = process.env.FIXTURES_DIR ?? fileURLToPath(new URL("../../../fixtures", import.meta.url));
  return JSON.parse(readFileSync(`${dir}/expected-fields.json`, "utf8")) as ExpectedFields;
}
