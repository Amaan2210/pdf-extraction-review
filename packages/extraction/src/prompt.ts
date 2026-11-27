// The prompt sent to Claude (design notes B3).

import type { FieldSpec, FieldType } from "./fields.js";

export type Prompt = { system: string; user: string };

const HOW_TO_WRITE: Record<FieldType, string> = {
  string: "text, copied exactly as printed, capitals included",
  date: "a date, written as YYYY-MM-DD",
  money: "an amount of money, written as a plain number without the currency sign or commas, for example 5230.29",
  number: "a number, written in digits, for example 24",
  percent: "a percentage, written as a plain number without the % sign, for example 4.2",
};

export const SYSTEM_PROMPT = `You extract fields from business documents for a human reviewer.

For every field you are asked for, reply with one of two answers:
- "found": the field's value, and a quote. The quote is the shortest complete passage of the document that states this one field, copied character for character from the document. When the document gives the field a label, include the label in the quote, for example "Due Date: 2025-10-14". Never include the line of a neighbouring field.
- "not_found": the document does not state this field. Give a short reason. Never guess, and never work a value out from other numbers.

Text values are copied exactly as printed, capitals included. Answer every field you are asked for exactly once.`;

/** Build the prompt for one version: the field list for its type, then its text. */
export function buildPrompt(documentType: string, fields: FieldSpec[], text: string): Prompt {
  const list = fields.map((f) => `- ${f.field}: ${HOW_TO_WRITE[f.type]}`).join("\n");
  const user = `Document type: ${documentType}

Fields to extract:
${list}

The document's text:
<document>
${text}
</document>`;
  return { system: SYSTEM_PROMPT, user };
}
