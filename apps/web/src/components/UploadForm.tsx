import { DocumentType } from "@lomi/contracts";
import { useState } from "react";
import { data } from "../data";
import { typeLabel } from "../format";

/** Upload a new document: a PDF, its type, and an optional title. */
export function UploadForm({ onUploaded }: { onUploaded: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [type, setType] = useState<DocumentType>("invoice");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) return;
    const form = e.currentTarget;
    setBusy(true);
    setError(null);
    try {
      await data.createDocument(file, type, title.trim() || undefined);
      form.reset();
      setFile(null);
      setTitle("");
      onUploaded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card upload" onSubmit={submit}>
      <strong>Upload a document</strong>
      <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required />
      <select value={type} onChange={(e) => setType(e.target.value as DocumentType)}>
        {DocumentType.options.map((t) => (
          <option key={t} value={t}>
            {typeLabel[t]}
          </option>
        ))}
      </select>
      <input placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
      <button type="submit" className="primary" disabled={!file || busy}>
        {busy ? "Uploading…" : "Upload"}
      </button>
      {error && <span className="error">{error}</span>}
    </form>
  );
}
