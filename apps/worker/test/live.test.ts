// The real prompt and the real model on the real invoice pair (B4).
// Costs two small Claude calls, so it runs only when asked:
//
//   docker compose exec -e LIVE_LLM=1 worker sh -c "cd apps/worker && pnpm vitest run test/live.test.ts"
//
// It needs ANTHROPIC_API_KEY, which the worker container already has. It
// never prints the key, only the quotes Claude chose.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildPrompt, buildReplySchema, buildValues, fieldsFor, isUnchanged, parseReply } from "@lomi/extraction";
import { describe, expect, it } from "vitest";
import { LIMITS, loadExpectedFields, readSettings } from "../src/config.js";
import { AnthropicLlm, callWithLimits } from "../src/llm.js";
import { readPdfText } from "../src/pdf.js";

const settings = readSettings();
const run = describe.skipIf(process.env.LIVE_LLM !== "1" || !settings.apiKey);
const fields = fieldsFor(loadExpectedFields(), "invoice");
const docs = fileURLToPath(new URL("../../../fixtures/documents/", import.meta.url));

async function extractFile(file: string) {
  const text = await readPdfText(new Uint8Array(await readFile(`${docs}${file}`)));
  const prompt = buildPrompt("invoice", fields, text);
  const { reply } = await callWithLimits(
    new AnthropicLlm(settings.apiKey),
    { model: settings.model, system: prompt.system, user: prompt.user, schema: buildReplySchema(fields) },
    { firstPieceMs: LIMITS.firstPieceMs, silenceMs: LIMITS.silenceMs, deadline: Date.now() + LIMITS.maxTryMs },
    new AbortController().signal,
  );
  expect(reply.stopReason).toBe("end_turn");
  const parsed = parseReply(reply.text, fields);
  if (!parsed.ok) throw new Error(parsed.error);
  return { text, values: buildValues(fields, parsed.answers, text) };
}

run("the real model on the real invoice pair", () => {
  it("the issue date's quote leaves out the due-date line, and exactly due_date and total_amount change", async () => {
    const [v1, v2] = await Promise.all([extractFile("invoice-001.pdf"), extractFile("invoice-001.v2.pdf")]);
    for (const [name, version] of [["v1", v1], ["v2", v2]] as const) {
      for (const v of version.values) console.log(`${name} ${v.field}: ${JSON.stringify(v.value)} quote ${JSON.stringify(v.quote)}`);
      const issue = version.values.find((v) => v.field === "issue_date")!;
      expect(issue.value).toBe("2025-09-14");
      expect(issue.quote).not.toMatch(/Due Date/);
    }
    const changed = v2.values.filter((after, i) => !isUnchanged(after.fieldType, v1.values[i], after, v2.text)).map((v) => v.field);
    expect(changed.sort()).toEqual(["due_date", "total_amount"]);
  }, 400_000);
});
