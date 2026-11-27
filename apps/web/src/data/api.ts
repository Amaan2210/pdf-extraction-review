import {
  DocumentDetailReply,
  DocumentListReply,
  DocumentReply,
  ErrorReply,
  ReviewReply,
  VersionDetailReply,
  VersionListReply,
} from "@lomi/contracts";
import { OutOfDateError, type DataSource } from "./source";

/** Any contracts schema: we only need its `parse`. */
type Schema<T> = { parse(data: unknown): T };

/** Call the API (the browser calls /api; nginx or the Vite proxy passes it on) and check the reply's shape. */
async function call<T>(schema: Schema<T>, path: string, init?: RequestInit): Promise<{ body: T; status: number }> {
  const res = await fetch(`/api${path}`, init);
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message = ErrorReply.safeParse(json).data?.error ?? `The server answered ${res.status}`;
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
