// The currency of an amount, as the document writes it: "$", "€", "£", "C$", "EUR"...
//
// It is read from the checked quote, never from Claude's answer, so it has the
// same evidence as the value. "$" stays "$": the document does not say which
// dollar, so neither do we.

const CODES = "USD|EUR|GBP|CAD|AUD|NZD|CHF|JPY|CNY|INR|SEK|NOK|DKK|PLN|MXN|BRL|ZAR|SGD|HKD";

/** One currency sign or code. Prefixed dollars ("US$", "C$") are one sign. */
export const CURRENCY_MARK = `(?:(?<![A-Za-z])(?:US|CA|C|AU|A|NZ|HK|S|R)\\$|\\$|€|£|¥|₹|\\b(?:${CODES})\\b)`;

/** The different currency signs and codes in a text, in order of first use. */
export function currencyMarks(text: string): string[] {
  return [...new Set([...text.matchAll(new RegExp(CURRENCY_MARK, "g"))].map((m) => m[0]))];
}

/**
 * The currency of an amount: the one sign or code in its quote. When the
 * quote has none, the one the whole document uses. Null when there is none,
 * or more than one to choose from.
 */
export function currencyOf(quote: string, text: string): string | null {
  const inQuote = currencyMarks(quote);
  if (inQuote.length > 0) return inQuote.length === 1 ? inQuote[0] : null;
  const inText = currencyMarks(text);
  return inText.length === 1 ? inText[0] : null;
}
