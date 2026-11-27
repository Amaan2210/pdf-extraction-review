// The worker against a real Postgres: claims, lost claims, the final save,
// the checker and retry. Needs TEST_DATABASE_URL (see @lomi/db/testing).
//
// Time limits are scaled down (milliseconds instead of seconds) so the
// tests run quickly. The exact 90 s / 30 s / 3 min limits are tested on a
// fake clock in limits.test.ts.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { requeueFailedVersion, type PrismaClient } from "@lomi/db";
import { connectTestDatabase, emptyTables, testDatabaseConfigured } from "@lomi/db/testing";
import type { ExpectedFields, ValueToSave } from "@lomi/extraction";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GAVE_UP_REASON, runChecker } from "../src/checker.js";
import type { Limits } from "../src/config.js";
import { extractVersion, type ExtractDeps } from "../src/extract.js";
import type { LlmClient } from "../src/llm.js";
import { claimVersion, failVersion, saveExtractionResult } from "../src/versions.js";
import { done, piece, replyWith, scripted, trickle } from "./fake-llm.js";

const expectedFields = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../fixtures/expected-fields.json", import.meta.url)), "utf8"),
) as ExpectedFields;

const INVOICE_TEXT = `MERIDIAN OFFICE SUPPLIES LLC
INVOICE
Invoice Number: INV-2025-0847
Issue Date: 2025-09-14
Due Date: 2025-10-14
Total Due: $5,230.29
`;

const answers = {
  invoice_number: { status: "found", value: "INV-2025-0847", quote: "Invoice Number: INV-2025-0847" },
  issue_date: { status: "found", value: "2025-09-14", quote: "Issue Date: 2025-09-14" },
  due_date: { status: "found", value: "2025-10-14", quote: "Due Date: 2025-10-14" },
  vendor_name: { status: "found", value: "MERIDIAN OFFICE SUPPLIES LLC", quote: "MERIDIAN OFFICE SUPPLIES LLC" },
  total_amount: { status: "found", value: "5230.29", quote: "Total Due: $5,230.29" },
};
const GOOD_REPLY = JSON.stringify(answers);

const LIMITS: Limits = { leaseMs: 300, renewEveryMs: 100, maxTryMs: 1500, firstPieceMs: 900, silenceMs: 300 };

const run = describe.skipIf(!testDatabaseConfigured);
let prisma: PrismaClient;
let logs: string[];

run("worker against Postgres", () => {
  beforeAll(() => {
    prisma = connectTestDatabase("worker");
  });
  afterAll(async () => prisma?.$disconnect());
  beforeEach(async () => {
    await emptyTables(prisma);
    logs = [];
  });

  function deps(llm: LlmClient, extra: Partial<ExtractDeps> = {}): ExtractDeps {
    return {
      prisma,
      expectedFields,
      limits: LIMITS,
      apiKey: "test-key",
      model: "fake-model",
      pauseMs: 0,
      makeLlm: () => llm,
      readPdf: async () => INVOICE_TEXT,
      log: (line) => logs.push(line),
      ...extra,
    };
  }

  /** A document with one queued version. Returns the version id. */
  async function queuedInvoice(id = "doc-test"): Promise<string> {
    const doc = await prisma.document.create({
      data: {
        id,
        type: "invoice",
        title: "Test invoice",
        versions: { create: { versionNumber: 1, pdf: Buffer.from("%PDF-fake"), fileHash: "h" } },
      },
      include: { versions: true },
    });
    return doc.versions[0].id;
  }

  const version = (id: string) => prisma.documentVersion.findUniqueOrThrow({ where: { id } });
  const values = (versionId: string) =>
    prisma.extractedValue.findMany({ where: { versionId }, orderBy: { field: "asc" } });

  it("extracts a version: 5 values, each with its quote, status extracted", async () => {
    const id = await queuedInvoice();
    await extractVersion(deps(replyWith(GOOD_REPLY)), id);
    expect((await version(id)).status).toBe("extracted");
    expect((await version(id)).text).toBe(INVOICE_TEXT);
    const saved = await values(id);
    expect(saved).toHaveLength(5);
    expect(saved.find((v) => v.field === "total_amount")).toMatchObject({ value: "5230.29", quote: "Total Due: $5,230.29" });
    const tries = await prisma.llmTry.findMany({ where: { versionId: id } });
    expect(tries).toHaveLength(1);
    expect(tries[0]).toMatchObject({ model: "fake-model", rawReply: GOOD_REPLY, stopReason: "end_turn", inputTokens: 100 });
    expect(tries[0].prompt).toContain("Total Due: $5,230.29");
  });

  it("two workers claim the same version: exactly one wins", async () => {
    const id = await queuedInvoice();
    const claims = await Promise.all([claimVersion(prisma, id, 30_000), claimVersion(prisma, id, 30_000)]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect((await version(id)).tryCount).toBe(1);
  });

  it("the final save run twice leaves one set of values", async () => {
    const id = await queuedInvoice();
    const claim = (await claimVersion(prisma, id, 30_000))!;
    const rows: ValueToSave[] = [
      { field: "invoice_number", fieldType: "string", value: "X", quote: "X", gapKind: null, gapReason: null },
    ];
    await saveExtractionResult(prisma, claim, "doc-test", rows);
    await expect(saveExtractionResult(prisma, claim, "doc-test", rows)).rejects.toThrow(/lost the claim/);
    expect(await values(id)).toHaveLength(1);
  });

  it("a made-up quote is saved as a gap, never as a value", async () => {
    const id = await queuedInvoice();
    const reply = { ...answers, total_amount: { status: "found", value: "9999", quote: "Total Due: $9,999.00" } };
    await extractVersion(deps(replyWith(JSON.stringify(reply))), id);
    const total = (await values(id)).find((v) => v.field === "total_amount");
    expect(total).toMatchObject({ value: null, quote: null, gapKind: "quote_not_found" });
  });

  it("an empty quote becomes a quote_not_found gap", async () => {
    const id = await queuedInvoice();
    const reply = { ...answers, due_date: { status: "found", value: "2025-10-14", quote: "" } };
    await extractVersion(deps(replyWith(JSON.stringify(reply))), id);
    expect((await values(id)).find((v) => v.field === "due_date")).toMatchObject({ value: null, gapKind: "quote_not_found" });
  });

  it.each([
    ["missing a field", JSON.stringify({ ...answers, total_amount: undefined }), /missing total_amount/],
    ["an unknown field", JSON.stringify({ ...answers, po_number: { status: "not_found", reason: "x" } }), /unknown po_number/],
    ["not JSON", '{"invoice_number": {"status": "fou', /not valid JSON/],
  ])("a reply with %s is thrown away as a failed try", async (_, raw, reason) => {
    const id = await queuedInvoice();
    await extractVersion(deps(replyWith(raw)), id);
    const v = await version(id);
    expect(v.status).toBe("failed");
    expect(v.failureReason).toMatch(reason);
    expect(await values(id)).toHaveLength(0);
    const [llmTry] = await prisma.llmTry.findMany({ where: { versionId: id } });
    expect(llmTry.rawReply).toBe(raw);
  });

  it.each([
    ["max_tokens", /cut off/],
    ["refusal", /refused/],
  ])("a reply that stopped with %s is a failed try", async (stopReason, reason) => {
    const id = await queuedInvoice();
    await extractVersion(deps(replyWith(GOOD_REPLY, stopReason)), id);
    expect(await version(id)).toMatchObject({ status: "failed", failureReason: expect.stringMatching(reason) });
  });

  it("a failing LLM leaves failed with the reason; retry puts it back and the worker claims it again", async () => {
    const id = await queuedInvoice();
    const broken = scripted([{ after: 0, error: new Error("connection reset") }]);
    await extractVersion(deps(broken), id);
    expect(await version(id)).toMatchObject({ status: "failed", failureReason: "connection reset", tryCount: 1 });
    const [failedTry] = await prisma.llmTry.findMany({ where: { versionId: id } });
    expect(failedTry.error).toBe("connection reset");

    // Retry twice quickly: one change.
    const [a, b] = await Promise.all([requeueFailedVersion(prisma, "doc-test"), requeueFailedVersion(prisma, "doc-test")]);
    expect([a, b].filter(Boolean)).toEqual([id]);
    expect(await version(id)).toMatchObject({ status: "queued", tryCount: 0, failureReason: null });

    await extractVersion(deps(replyWith(GOOD_REPLY)), id);
    expect((await version(id)).status).toBe("extracted");
    expect(await values(id)).toHaveLength(5);
    expect(logs.filter((l) => l.includes("claimed ("))).toHaveLength(2);
  });

  it("no API key: failed at once with a clear reason", async () => {
    const id = await queuedInvoice();
    await extractVersion(deps(replyWith(GOOD_REPLY), { apiKey: "" }), id);
    expect(await version(id)).toMatchObject({ status: "failed", failureReason: expect.stringMatching(/No Anthropic API key/) });
  });

  it("a PDF with no text fails at once", async () => {
    const id = await queuedInvoice();
    await extractVersion(deps(replyWith(GOOD_REPLY), { readPdf: async () => "  \n " }), id);
    expect(await version(id)).toMatchObject({ status: "failed", failureReason: expect.stringMatching(/no text/) });
  });

  it("worker A's lease expires, B claims and finishes, then A's write of failed changes nothing", async () => {
    const id = await queuedInvoice();
    const a = (await claimVersion(prisma, id, 1))!;
    await new Promise((r) => setTimeout(r, 20));
    await runChecker(prisma, async () => {}, () => {}); // A looks dead: back to queued
    await extractVersion(deps(replyWith(GOOD_REPLY)), id); // B
    expect(await failVersion(prisma, a, "A woke up late")).toBe(false);
    await expect(saveExtractionResult(prisma, a, "doc-test", [])).rejects.toThrow(/lost the claim/);
    expect(await version(id)).toMatchObject({ status: "extracted", failureReason: null });
    expect(await values(id)).toHaveLength(5);
  });

  it("a second delivery after the first finished: received, claims nothing, value ids unchanged", async () => {
    const id = await queuedInvoice();
    await extractVersion(deps(replyWith(GOOD_REPLY)), id);
    const before = (await values(id)).map((v) => v.id);
    await extractVersion(deps(replyWith(GOOD_REPLY)), id);
    expect(logs.at(-1)).toMatch(/received, claimed nothing/);
    expect((await values(id)).map((v) => v.id)).toEqual(before);
  });

  describe("the checker", () => {
    it("puts an expired lease back to queued, and clears the claim", async () => {
      const id = await queuedInvoice();
      await claimVersion(prisma, id, 1);
      await new Promise((r) => setTimeout(r, 20));
      const result = await runChecker(prisma, async () => {}, () => {});
      expect(result.requeued).toBe(1);
      expect(await version(id)).toMatchObject({ status: "queued", claimId: null, tryCount: 1 });
    });

    it("leaves a live lease alone", async () => {
      const id = await queuedInvoice();
      await claimVersion(prisma, id, 30_000);
      await runChecker(prisma, async () => {}, () => {});
      expect((await version(id)).status).toBe("extracting");
    });

    it("gives up after 3 tries", async () => {
      const id = await queuedInvoice();
      for (let i = 0; i < 3; i++) {
        await claimVersion(prisma, id, 1);
        await new Promise((r) => setTimeout(r, 20));
        await runChecker(prisma, async () => {}, () => {});
      }
      expect(await version(id)).toMatchObject({ status: "failed", failureReason: GAVE_UP_REASON, tryCount: 3 });
    });

    it("adds a note for a queued version that has none", async () => {
      const id = await queuedInvoice();
      const noted: string[] = [];
      await runChecker(prisma, async (v) => void noted.push(v), () => {});
      expect(noted).toEqual([id]);
    });

    it("Redis lost the job mid-extraction: one checker run puts it back and writes its note; the next worker finishes it once", async () => {
      const id = await queuedInvoice();
      await claimVersion(prisma, id, 1); // a worker claimed it, then died; FLUSHALL removed its job
      await new Promise((r) => setTimeout(r, 20));
      const noted: string[] = [];
      const result = await runChecker(prisma, async (v) => void noted.push(v), () => {});
      expect(result.requeued).toBe(1);
      expect(noted).toEqual([id]); // the new note, written from Postgres
      await extractVersion(deps(replyWith(GOOD_REPLY)), noted[0]);
      expect(await version(id)).toMatchObject({ status: "extracted", tryCount: 2 });
      expect(await values(id)).toHaveLength(5);
    });

    it("a worker finishing between the lease running out and the checker's write: stays extracted", async () => {
      const id = await queuedInvoice();
      const claim = (await claimVersion(prisma, id, 1))!;
      await new Promise((r) => setTimeout(r, 20)); // the lease has run out...
      await saveExtractionResult(prisma, claim, "doc-test", []); // ...but the worker finishes first
      const result = await runChecker(prisma, async () => {}, () => {});
      expect(result).toMatchObject({ requeued: 0, gaveUp: 0 });
      expect((await version(id)).status).toBe("extracted");
    });

    it("a finish and the checker racing never leave values on a version that is not extracted", async () => {
      for (let i = 0; i < 10; i++) {
        await emptyTables(prisma);
        const id = await queuedInvoice();
        const claim = (await claimVersion(prisma, id, 1))!;
        await new Promise((r) => setTimeout(r, 5));
        const rows: ValueToSave[] = [
          { field: "invoice_number", fieldType: "string", value: "X", quote: "X", gapKind: null, gapReason: null },
        ];
        await Promise.allSettled([
          saveExtractionResult(prisma, claim, "doc-test", rows),
          runChecker(prisma, async () => {}, () => {}),
        ]);
        const v = await version(id);
        const count = (await values(id)).length;
        expect([`extracted:1`, `queued:0`]).toContain(`${v.status}:${count}`);
      }
    });
  });

  describe("time limits (scaled down)", () => {
    it("a stream that never finishes is aborted at the try limit and saved as failed", async () => {
      const id = await queuedInvoice();
      // A piece every 100 ms: never silent for 300 ms, but never done either.
      await extractVersion(deps(trickle(100)), id);
      expect(await version(id)).toMatchObject({
        status: "failed",
        failureReason: expect.stringMatching(/longer than 3 minutes/),
      });
    });

    it("a first piece that arrives after the lease time still succeeds: the lease is renewed meanwhile", async () => {
      const id = await queuedInvoice();
      const slow = scripted([
        { after: 700, event: piece }, // more than twice the 300 ms lease
        { after: 10, event: done(GOOD_REPLY) },
      ]);
      const extraction = extractVersion(deps(slow), id);
      // The checker runs meanwhile and must find a live lease every time.
      for (let i = 0; i < 6; i++) {
        await new Promise((r) => setTimeout(r, 100));
        await runChecker(prisma, async () => {}, () => {});
      }
      await extraction;
      expect((await version(id)).status).toBe("extracted");
    });

    it("a stream that stops halfway fails after the silence limit", async () => {
      const id = await queuedInvoice();
      const stalls = scripted([
        { after: 10, event: piece },
        { after: 60_000, event: piece },
      ]);
      await extractVersion(deps(stalls), id);
      expect(await version(id)).toMatchObject({ status: "failed", failureReason: expect.stringMatching(/went silent/) });
    });

    it("WORKER_PAUSE_MS waits after the claim, with the lease kept alive", async () => {
      const id = await queuedInvoice();
      const extraction = extractVersion(deps(replyWith(GOOD_REPLY), { pauseMs: 500 }), id);
      await new Promise((r) => setTimeout(r, 400));
      await runChecker(prisma, async () => {}, () => {});
      expect((await version(id)).status).toBe("extracting");
      await extraction;
      expect((await version(id)).status).toBe("extracted");
    });
  });
});
