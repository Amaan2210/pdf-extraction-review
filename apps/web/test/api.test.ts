import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/data/api";
import { onHealthCheckAsked } from "../src/health";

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
    await expect(api.createDocument(pdf(), "invoice")).rejects.toThrow(
      "The upload did not go through. The file may be too large, or the API did not answer.",
    );
  });
});

describe("no answer from the API", () => {
  let asked = 0;
  let stop = () => {};
  beforeEach(() => {
    asked = 0;
    stop = onHealthCheckAsked(() => asked++);
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
  });

  it("a network error says the API did not answer and asks for a health check at once", async () => {
    nextFetch(new TypeError("Failed to fetch"));
    await expect(api.listDocuments()).rejects.toThrow("The API did not answer");
    expect(asked).toBe(1);
  });

  it("so do 502 and 504 from nginx", async () => {
    for (const status of [502, 504]) {
      nextFetch(new Response("<html>Bad Gateway</html>", { status }));
      await expect(api.getDocument("doc-1")).rejects.toThrow("The API did not answer");
    }
    expect(asked).toBe(2);
  });

  it("an upload cut off also asks for a health check", async () => {
    nextFetch(new TypeError("Failed to fetch"));
    await expect(api.uploadVersion("doc-1", pdf())).rejects.toThrow();
    expect(asked).toBe(1);
  });

  it("an answer from the API keeps its own message and asks for nothing", async () => {
    nextFetch(Response.json({ error: "Document not found" }, { status: 404 }));
    await expect(api.getDocument("doc-1")).rejects.toThrow("Document not found");
    nextFetch(new Response("oops", { status: 500 }));
    await expect(api.getDocument("doc-1")).rejects.toThrow("The server answered 500");
    expect(asked).toBe(0);
  });
});
