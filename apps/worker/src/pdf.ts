// Read the text out of a PDF (C5: unpdf, kept after a test on the samples).
// Line breaks are kept, so quotes can be checked against the text as printed.

import { extractText, getDocumentProxy } from "unpdf";

export async function readPdfText(pdf: Uint8Array): Promise<string> {
  // unpdf takes ownership of the buffer it is given, so pass a copy.
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  const { text } = await extractText(doc, { mergePages: true });
  return text;
}
