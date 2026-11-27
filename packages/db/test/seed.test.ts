import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { planSeed, sha256, type Manifest } from "../src/seed.js";

const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../fixtures/documents.json", import.meta.url)), "utf8"),
) as Manifest;

describe("planSeed", () => {
  it("seeds the three sample documents with the ids from the manifest", () => {
    expect(planSeed(manifest).map((d) => d.id)).toEqual(["doc-invoice-001", "doc-lease-001", "doc-report-001"]);
  });

  it("seeds only version 1, not the invoice's version 2", () => {
    const invoice = planSeed(manifest).find((d) => d.id === "doc-invoice-001");
    expect(invoice?.file).toBe("documents/invoice-001.pdf");
  });

  it("refuses a manifest entry without a version 1", () => {
    expect(() => planSeed([{ id: "x", type: "lease", title: "X", versions: [{ version: 2, file: "x.pdf" }] }])).toThrow();
  });
});

describe("sha256", () => {
  it("gives the standard hex hash", () => {
    expect(sha256(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("planSeed types", () => {
  it("refuses a document type the database does not know", () => {
    expect(() => planSeed([{ id: "x", type: "receipt", title: "X", versions: [{ version: 1, file: "x.pdf" }] }])).toThrow(
      'unknown type "receipt"',
    );
  });
});
