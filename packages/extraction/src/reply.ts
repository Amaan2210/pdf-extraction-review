// The shape of Claude's reply, and the check every reply goes through (R8).
//
// The reply is one JSON object with exactly one key per field of the
// document type. Each field is either
//   { "status": "found", "value": "...", "quote": "..." }
// or
//   { "status": "not_found", "reason": "..." }.

import { z } from "zod";
import type { FieldSpec } from "./fields.js";

/** The JSON schema sent to Claude as the required output format. Built per document type. */
export function buildReplySchema(fields: FieldSpec[]): Record<string, unknown> {
  const answer = {
    anyOf: [
      {
        type: "object",
        properties: {
          status: { type: "string", const: "found" },
          value: { type: "string" },
          quote: { type: "string" },
        },
        required: ["status", "value", "quote"],
        additionalProperties: false,
      },
      {
        type: "object",
        properties: {
          status: { type: "string", const: "not_found" },
          reason: { type: "string" },
        },
        required: ["status", "reason"],
        additionalProperties: false,
      },
    ],
  };
  return {
    type: "object",
    properties: Object.fromEntries(fields.map((f) => [f.field, answer])),
    required: fields.map((f) => f.field),
    additionalProperties: false,
  };
}

const Answer = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("found"), value: z.string(), quote: z.string() }),
  z.strictObject({ status: z.literal("not_found"), reason: z.string() }),
]);
export type Answer = z.infer<typeof Answer>;

export type ParsedReply = { ok: true; answers: Record<string, Answer> } | { ok: false; error: string };

/**
 * Parse Claude's raw reply text. The worker uses this exact function.
 *
 * The set of keys must equal the type's field list: a missing or an unknown
 * key makes the whole reply unusable. A key repeated in the raw text cannot
 * be seen here (JSON.parse keeps the last one); that still leaves one answer
 * per field, and its quote is still checked (S4).
 */
export function parseReply(raw: string, fields: FieldSpec[]): ParsedReply {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "The reply is not valid JSON." };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { ok: false, error: "The reply is not a JSON object." };
  }

  const expected = new Set(fields.map((f) => f.field));
  const keys = Object.keys(data);
  const missing = [...expected].filter((k) => !keys.includes(k));
  const unknown = keys.filter((k) => !expected.has(k));
  if (missing.length || unknown.length) {
    const parts = [];
    if (missing.length) parts.push(`missing ${missing.join(", ")}`);
    if (unknown.length) parts.push(`unknown ${unknown.join(", ")}`);
    return { ok: false, error: `The reply's fields do not match the document type: ${parts.join("; ")}.` };
  }

  const answers: Record<string, Answer> = {};
  for (const field of expected) {
    const parsed = Answer.safeParse((data as Record<string, unknown>)[field]);
    if (!parsed.success) return { ok: false, error: `The reply's answer for ${field} has the wrong shape.` };
    answers[field] = parsed.data;
  }
  return { ok: true, answers };
}
