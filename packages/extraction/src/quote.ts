// The quote check (design notes B3).
//
// A quote counts as "in the text" when it appears there exactly, with one
// allowance: any run of spaces or line breaks counts as one space, on both
// sides. Capitals, commas and digits must all match.

/** Turn every run of spaces or line breaks into one space. */
export function normalizeSpacing(text: string): string {
  // \s covers spaces, tabs, line breaks (\n and \r) and non-breaking spaces.
  return text.replace(/\s+/g, " ");
}

/**
 * Is this quote in this text?
 * An empty quote, or one that is only spaces or line breaks, is never in it.
 */
export function quoteInText(quote: string, text: string): boolean {
  const wanted = normalizeSpacing(quote).trim();
  if (wanted === "") return false;
  return normalizeSpacing(text).includes(wanted);
}
