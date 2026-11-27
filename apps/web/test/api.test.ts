import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/data/api";

const pdf = () => new File(["%PDF-"], "big.pdf", { type: "application/pdf" });

/** Make the next `fetch` answer with this, or fail if given an Error. */
function nextFetch(answer: Response | Error) {
  vi.stubGlobal("fetch", () => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)));
}

describe("upload errors", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the API's own message when the API refuses the file (over 10 MB)", async () => {
    nextFetch(Response.json({ error: "The PDF is larger than 10 MB." }, { status: 413 }));
    await expect(api.createDocument(pdf(), "invoice")).rejects.toThrow("The PDF is larger than 10 MB.");
  });

  it("says the file is too large when nginx refuses it before the API (413, not the API's shape)", async () => {
    nextFetch(new Response("<html>413 Request Entity Too Large</html>", { status: 413 }));
    await expect(api.createDocument(pdf(), "invoice")).rejects.toThrow("That file is too large.");
    nextFetch(new Response("<html>413 Request Entity Too Large</html>", { status: 413 }));
    await expect(api.uploadVersion("doc-1", pdf())).rejects.toThrow("That file is too large.");
  });

  it("says so when the connection is cut during an upload", async () => {
    nextFetch(new TypeError("Failed to fetch"));
    await expect(api.createDocument(pdf(), "invoice")).rejects.toThrow("The file may be too large.");
  });

  it("leaves other failed requests as they are", async () => {
    nextFetch(new TypeError("Failed to fetch"));
    await expect(api.listDocuments()).rejects.toThrow("Failed to fetch");
    nextFetch(new Response("<html>Bad Gateway</html>", { status: 502 }));
    await expect(api.listDocuments()).rejects.toThrow("The server answered 502");
  });
});
