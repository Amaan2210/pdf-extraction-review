// The fields to ask for, per document type, from fixtures/expected-fields.json.

export type FieldType = "string" | "date" | "money" | "number" | "percent";
export type FieldSpec = { field: string; type: FieldType };

/** The parsed contents of fixtures/expected-fields.json. */
export type ExpectedFields = Record<string, FieldSpec[]>;

/** The field list for one document type. Throws for a type the file does not list. */
export function fieldsFor(expected: ExpectedFields, documentType: string): FieldSpec[] {
  const fields = expected[documentType];
  if (!fields) throw new Error(`No fields are listed for document type "${documentType}"`);
  return fields;
}
