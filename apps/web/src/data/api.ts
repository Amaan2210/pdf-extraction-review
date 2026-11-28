import {
  DocumentDetailReply,
  DocumentListReply,
  DocumentReply,
  ErrorReply,
  ReviewReply,
  VersionDetailReply,
  VersionListReply,
} from "@lomi/contracts";
import { askHealthCheck, NO_ANSWER } from "../health";
import { OutOfDateError, type DataSource } from "./source";

/** Any contracts schema: we only need its `parse`. */
type Schema<T> = { parse(data: unknown): T };

/** Call the API (the browser calls /api; nginx or the Vite proxy passes it on) and check the reply's shape. */
async function call<T>(schema: Schema<T>, path: string, init?: RequestInit): Promise<{ body: T; status: number }> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch (err) {
    // No answer at all, so the banner checks health at once and says which part is down.
    askHealthCheck();
    // nginx can also cut the connection on a file over its own limit, before any reply arrives.
    if (init?.body instanceof FormData)
      throw new Error("The upload did not go through. The file may be too large, or the API did not answer.", { cause: err });
    throw new Error(NO_ANSWER, { cause: err });
  }
  // 502 and 504 come from nginx: the API is down or too slow, so it did not answer either.
  if (res.status === 502 || res.status === 504) {
    askHealthCheck();
    throw new Error(NO_ANSWER);
  }
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    // The API's own message comes first ("The PDF is larger than 10 MB."). nginx refuses a much
    // larger file itself (413) with a reply that is not in the API's shape, so say it plainly here.
    const fallback = res.status === 413 ? "That file is too large." : `The server answered ${res.status}`;
    const message = ErrorReply.safeParse(json).data?.error ?? fallback;
    if (res.status === 409) throw new OutOfDateError(message);
    throw new Error(message);
  }
  return { body: schema.parse(json), status: res.status };
}

const post = (body?: FormData | object): RequestInit =>
  body instanceof FormData
    ? { method: "POST", body }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) };

export const api: DataSource = {
  async listDocuments() {
    return (await call(DocumentListReply, "/documents")).body;
  },

  async getDocument(id) {
    return (await call(DocumentDetailReply, `/documents/${id}`)).body;
  },

  async createDocument(file, type, title) {
    const form = new FormData();
    form.append("file", file);
    form.append("type", type);
    if (title) form.append("title", title);
    return (await call(DocumentReply, "/documents", post(form))).body;
  },

  async uploadVersion(id, file) {
    const form = new FormData();
    form.append("file", file);
    const { body, status } = await call(DocumentReply, `/documents/${id}/versions`, post(form));
    return { document: body, isNew: status === 201 };
  },

  async retry(id) {
    return (await call(DocumentReply, `/documents/${id}/retry`, post())).body;
  },

  async review(valueId, request) {
    return (await call(ReviewReply, `/values/${valueId}/review`, post(request))).body;
  },

  async listVersions(id) {
    return (await call(VersionListReply, `/documents/${id}/versions`)).body;
  },

  async getVersion(id, version) {
    return (await call(VersionDetailReply, `/documents/${id}/versions/${version}`)).body;
  },
};
