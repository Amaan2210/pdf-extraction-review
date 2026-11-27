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
  return findQuote(quote, text) !== null;
}

/**
 * Find the quote in the text and return the passage as it stands in the
 * text, with the text's own line breaks (R7). Null when it is not there.
 *
 * How: build the spacing-normalised text one character at a time and, for
 * each character, remember where it came from in the original (a position
 * map). Search the normalised text, then map the match's first and last
 * characters back to the original.
 */
export function findQuote(quote: string, text: string): string | null {
  const wanted = normalizeSpacing(quote).trim();
  if (wanted === "") return null;

  let normalized = "";
  const origin: number[] = []; // origin[i] = index in `text` of normalized[i]
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) {
      if (normalized.endsWith(" ")) continue; // part of a run already counted
      normalized += " ";
    } else {
      normalized += text[i];
    }
    origin.push(i);
  }

  const at = normalized.indexOf(wanted);
  if (at === -1) return null;
  const start = origin[at];
  const end = origin[at + wanted.length - 1];
  return text.slice(start, end + 1);
}
