import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DocumentDetailReply, DocumentType, FieldType, ReviewRequest, VersionParams } from "../src/index.js";

const expectedFields = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../fixtures/expected-fields.json", import.meta.url)), "utf8"),
) as Record<string, { field: string; type: string }[]>;

describe("names match Lomi's fixtures", () => {
  it("document types are the keys of expected-fields.json", () => {
    expect([...DocumentType.options].sort()).toEqual(Object.keys(expectedFields).sort());
  });

  it("every field type in expected-fields.json is a known field type", () => {
    const used = new Set(Object.values(expectedFields).flatMap((fields) => fields.map((f) => f.type)));
    for (const type of used) expect(FieldType.options).toContain(type);
  });
});

describe("ReviewRequest", () => {
  it("accepts an approval", () => {
    expect(ReviewRequest.parse({ decision: "approve" })).toEqual({ decision: "approve" });
  });

  it("accepts a correction with a value and a note", () => {
    const body = { decision: "correct", value: "5320.29", note: "typo on the PDF" };
    expect(ReviewRequest.parse(body)).toEqual(body);
  });

  it("refuses a correction without a value", () => {
    expect(ReviewRequest.safeParse({ decision: "correct" }).success).toBe(false);
    expect(ReviewRequest.safeParse({ decision: "correct", value: "  " }).success).toBe(false);
  });

  it("refuses an unknown decision", () => {
    expect(ReviewRequest.safeParse({ decision: "reject" }).success).toBe(false);
  });
});

describe("VersionParams", () => {
  it("turns the version number in the path into a number", () => {
    expect(VersionParams.parse({ id: "doc-invoice-001", n: "2" })).toEqual({ id: "doc-invoice-001", n: 2 });
  });

  it("refuses version 0", () => {
    expect(VersionParams.safeParse({ id: "doc-invoice-001", n: "0" }).success).toBe(false);
  });
});

describe("DocumentDetailReply", () => {
  it("accepts a document with a gap and a carried-over value", () => {
    const review = {
      decision: "approved",
      correctedValue: null,
      correctedCurrency: null,
      note: null,
      carriedOver: true,
      carriedFromVersion: 1,
      reviewedAt: "2026-11-27T10:00:00.000Z",
    };
    const doc = {
      id: "doc-invoice-001",
      title: "Invoice — Meridian Office Supplies",
      type: "invoice",
      currentVersion: 2,
      status: "extracted",
      failureReason: null,
      progress: { pending: 0, approved: 0, corrected: 0, carriedOver: 1, total: 2 },
      values: [
        {
          id: "v1",
          field: "invoice_number",
          fieldType: "string",
          value: "INV-2025-0042",
          quote: "Invoice Number: INV-2025-0042",
          gapKind: null,
          gapReason: null,
          currency: null,
          state: "carried_over",
          valueInEffect: "INV-2025-0042",
          review,
          previous: null,
          lastReviewed: null,
        },
        {
          id: "v2",
          field: "due_date",
          fieldType: "date",
          value: null,
          quote: null,
          gapKind: "not_found",
          gapReason: "No due date in the document",
          currency: null,
          state: "pending",
          valueInEffect: null,
          review: null,
          previous: { version: 1, value: "2025-10-14", quote: "Due Date: 2025-10-14", currency: null, review: null },
          lastReviewed: null,
        },
      ],
    };
    expect(DocumentDetailReply.safeParse(doc).success).toBe(true);
  });

  it("refuses a document without values", () => {
    const doc = {
      id: "doc-lease-001",
      title: "Lease",
      type: "lease",
      currentVersion: 1,
      status: "queued",
      failureReason: null,
      progress: { pending: 0, approved: 0, corrected: 0, carriedOver: 0, total: 0 },
    };
    expect(DocumentDetailReply.safeParse(doc).success).toBe(false);
  });
});
