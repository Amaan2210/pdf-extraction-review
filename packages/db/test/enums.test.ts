import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DocumentType, FieldType } from "@prisma/client";
import { describe, expect, it } from "vitest";

const expectedFields = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../fixtures/expected-fields.json", import.meta.url)), "utf8"),
) as Record<string, { field: string; type: string }[]>;

describe("database enums match Lomi's fixtures", () => {
  it("DocumentType has exactly the keys of expected-fields.json", () => {
    expect(Object.values(DocumentType).sort()).toEqual(Object.keys(expectedFields).sort());
  });

  it("FieldType covers every field type in expected-fields.json", () => {
    const used = new Set(Object.values(expectedFields).flatMap((fields) => fields.map((f) => f.type)));
    for (const type of used) expect(Object.values(FieldType)).toContain(type);
  });
});
