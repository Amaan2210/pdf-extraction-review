// One real call to Claude, to prove the account can use the model (C7, R11),
// and to see when each kind of stream event arrives (C11, hand check 8).
//
//   docker compose exec worker node apps/worker/dist/probe.js [path/to.pdf] [type]
//
// Prints each event type with the seconds since the call started. Never
// prints the key.

import { readFile } from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import { buildPrompt, buildReplySchema, fieldsFor, parseReply } from "@lomi/extraction";
import { loadExpectedFields, readSettings } from "./config.js";
import { readPdfText } from "./pdf.js";

const settings = readSettings();
if (!settings.apiKey) {
  console.log("probe: ANTHROPIC_API_KEY is not set in the worker container.");
  process.exit(1);
}
const file = process.argv[2] ?? "/app/fixtures/documents/invoice-001.pdf";
const type = process.argv[3] ?? "invoice";

const text = await readPdfText(new Uint8Array(await readFile(file)));
const fields = fieldsFor(loadExpectedFields(), type);
const prompt = buildPrompt(type, fields, text);
const client = new Anthropic({ apiKey: settings.apiKey, maxRetries: 0 });

const started = Date.now();
const at = () => ((Date.now() - started) / 1000).toFixed(2).padStart(6);
let last = "";
try {
  const stream = client.messages.stream({
    model: settings.model,
    max_tokens: 16000,
    system: prompt.system,
    messages: [{ role: "user", content: prompt.user }],
    output_config: { effort: "medium", format: { type: "json_schema", schema: buildReplySchema(fields) } },
  });
  for await (const event of stream) {
    const kind =
      event.type === "content_block_delta"
        ? `content_block_delta/${event.delta.type}`
        : event.type === "content_block_start"
          ? `content_block_start/${event.content_block.type}`
          : event.type;
    // Print each change of event kind, not every text piece.
    if (kind !== last) console.log(`${at()}s  ${kind}`);
    last = kind;
  }
  const message = await stream.finalMessage();
  console.log(`${at()}s  done: model ${message.model}, stop ${message.stop_reason}, tokens in ${message.usage.input_tokens} out ${message.usage.output_tokens}`);
  const replyText = message.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const parsed = parseReply(replyText, fields);
  console.log(parsed.ok ? "reply: passes the shape check" : `reply: ${parsed.error}`);
  console.log(replyText);
} catch (error) {
  // The SDK's error message names the problem, never the key.
  console.log(`probe: call failed after ${at()}s: ${(error as Error).constructor.name}: ${(error as Error).message}`);
  process.exit(1);
}
