import { DocumentType, type DocumentListReply } from "@lomi/contracts";
import { useState } from "react";
import { data } from "../data";
import { typeLabel } from "../format";

type Doc = DocumentListReply[number];

/** The title the API gives a new document: the one typed, else the file's name without ".pdf". */
export const titleFor = (typed: string, file: File | null) => typed.trim() || (file ? file.name.replace(/\.pdf$/i, "") : "");

/** An existing document with the same title, if any. Capitals and outer spaces do not count. */
export function sameTitle(docs: Doc[], title: string): Doc | null {
  const t = title.trim().toLowerCase();
  return t === "" ? null : (docs.find((d) => d.title.trim().toLowerCase() === t) ?? null);
}

/**
 * Upload from the list page, opened by the "Upload a document" button.
 * The file becomes a new document, or a new version of one already listed (the same route as
 * "Upload a new version" inside the document, so reviews carry over the same way).
 */
export function UploadForm({
  docs,
  onUploaded,
  onClose,
}: {
  docs: Doc[];
  onUploaded: (message: string) => void;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"new" | "version">("new");
  const [type, setType] = useState<DocumentType>("invoice");
  const [title, setTitle] = useState("");
  const [target, setTarget] = useState(docs[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const twin = mode === "new" ? sameTitle(docs, titleFor(title, file)) : null;
  const targetDoc = docs.find((d) => d.id === target);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "version" && targetDoc) {
        const { isNew } = await data.uploadVersion(targetDoc.id, file);
        onUploaded(
          isNew
            ? `New version of "${targetDoc.title}" uploaded.`
            : `That file is the same as the current version of "${targetDoc.title}". Nothing changed.`,
        );
      } else {
        await data.createDocument(file, type, title.trim() || undefined);
        onUploaded("Document uploaded.");
      }
    } catch (err) {
      // The panel stays open, so nothing chosen is lost.
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card upload up-panel" onSubmit={submit}>
      <div className="up-head">
        <strong>Upload a document</strong>
        <span className="muted">PDF only, up to 10 MB</span>
      </div>
      <input type="file" accept="application/pdf" aria-label="PDF file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required />

      <div className="up-grid" role="radiogroup" aria-label="Add the file as">
        <label className={`choice${mode === "new" ? " on" : ""}`}>
          <input type="radio" name="upload-as" checked={mode === "new"} onChange={() => setMode("new")} />
          <span className="body">
            <b>A new document</b>
            {mode === "new" && (
              <span className="inline">
                <select aria-label="Document type" value={type} onChange={(e) => setType(e.target.value as DocumentType)}>
                  {DocumentType.options.map((t) => (
                    <option key={t} value={t}>
                      {typeLabel[t]}
                    </option>
                  ))}
                </select>
                <input placeholder="Title (optional)" aria-label="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
              </span>
            )}
            <span className="help">Starts at version 1, with nothing reviewed.</span>
          </span>
        </label>
        <label className={`choice${mode === "version" ? " on" : ""}`}>
          <input type="radio" name="upload-as" checked={mode === "version"} onChange={() => setMode("version")} disabled={docs.length === 0} />
          <span className="body">
            <b>A new version of a document</b>
            {mode === "version" && (
              <span className="inline">
                <select aria-label="Which document" value={target} onChange={(e) => setTarget(e.target.value)}>
                  {docs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} (now v{d.currentVersion})
                    </option>
                  ))}
                </select>
              </span>
            )}
            <span className="help">
              {targetDoc && mode === "version"
                ? `Becomes v${targetDoc.currentVersion + 1} of this document. Values whose quote did not change keep their review.`
                : "Values whose quote did not change keep their review."}
            </span>
          </span>
        </label>
      </div>

      {twin && (
        <div className="banner warn twin">
          <span>A document called "{twin.title}" already exists. Is this a new version of it?</span>
          <button
            type="button"
            onClick={() => {
              setMode("version");
              setTarget(twin.id);
            }}
          >
            Add as a new version instead
          </button>
        </div>
      )}

      <div className="up-foot">
        <span className="grow muted">A new version here is the same as "Upload a new version" inside the document.</span>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!file || busy || (mode === "version" && !targetDoc)}>
          {busy ? "Uploading…" : "Upload"}
        </button>
      </div>
      {error && <span className="error">{error}</span>}
    </form>
  );
}
