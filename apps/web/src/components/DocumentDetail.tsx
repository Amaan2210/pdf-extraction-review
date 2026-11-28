import type { DocumentDetailReply, Progress, ReviewRequest, VersionListReply } from "@lomi/contracts";
import { useCallback, useEffect, useState } from "react";
import { data, OutOfDateError } from "../data";
import { statusLabel, typeLabel, when } from "../format";
import { applyReview } from "../progress";
import { inProgress, usePoll } from "../usePoll";
import { useTitle } from "../useTitle";
import type { Earlier } from "./DocumentText";
import { ValueList } from "./ValueList";

const errorText = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong");

export function ProgressLine({ p }: { p: Progress }) {
  return (
    <div className="progress-line">
      {p.pending > 0 ? <strong className="todo">{p.pending} to review</strong> : <strong className="done">All reviewed</strong>}
      {/* How much is reviewed. The counts below say the same in words. */}
      <span className="bar" aria-hidden="true">
        <span style={{ width: `${p.total === 0 ? 0 : ((p.total - p.pending) / p.total) * 100}%` }} />
      </span>
      <div className="progress-counts">
        <span>{p.carriedOver} carried over</span>
        <span>{p.corrected} corrected</span>
        <span>{p.approved} approved</span>
        <span className="muted">{p.total} values</span>
      </div>
    </div>
  );
}

/** Upload a new version of this document. */
function NewVersion({ id, onDone }: { id: string; onDone: (message: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) return;
    const form = e.currentTarget;
    setBusy(true);
    try {
      const { isNew } = await data.uploadVersion(id, file);
      form.reset();
      setFile(null);
      // This message stays on screen, so it only says what stays true; the banner below shows the extraction status.
      onDone(isNew ? "New version uploaded." : "That file is the same as the current version. Nothing changed.");
    } catch (err) {
      onDone(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card upload" onSubmit={submit}>
      <strong>Upload a new version</strong>
      <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required />
      <button type="submit" className="primary" disabled={!file || busy}>
        {busy ? "Uploading…" : "Upload"}
      </button>
    </form>
  );
}

export function VersionHistory({ id, versions, current }: { id: string; versions: VersionListReply; current: number }) {
  return (
    <div className="card history">
      <strong>Versions</strong>
      <ul>
        {[...versions].reverse().map((v) => (
          <li key={v.version}>
            {v.version === current ? (
              <a href={`#/documents/${id}`}>v{v.version} (current)</a>
            ) : (
              <a href={`#/documents/${id}/versions/${v.version}`}>v{v.version}</a>
            )}{" "}
            <span className={`status status-${v.status}`}>{statusLabel[v.status]}</span>{" "}
            <span className="muted small">{when(v.createdAt)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The newest version of one document, where reviews happen. */
export function DocumentDetail({ id }: { id: string }) {
  const [doc, setDoc] = useState<DocumentDetailReply | null>(null);
  const [versions, setVersions] = useState<VersionListReply>([]);
  const [text, setText] = useState<string | null>(null);
  const [earlier, setEarlier] = useState<Earlier | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [d, vs] = await Promise.all([data.getDocument(id), data.listVersions(id)]);
    // The detail reply has no text, so the text comes from the version route.
    const t = d.status === "extracted" ? (await data.getVersion(id, d.currentVersion)).text : null;
    // "Changes since" compares with the newest earlier version that finished extracting.
    const before = vs.filter((v) => v.version < d.currentVersion && v.status === "extracted").at(-1);
    const old = t !== null && before ? (await data.getVersion(id, before.version)).text : null;
    setDoc(d);
    setVersions(vs);
    setText(t);
    setEarlier(before && old !== null ? { version: before.version, text: old } : null);
  }, [id]);

  const reload = useCallback(() => {
    load().catch((err: unknown) => setMessage(errorText(err)));
  }, [load]);

  useEffect(reload, [reload]);
  useTitle(doc?.title ?? null);
  usePoll(doc ? inProgress(doc.status) : false, reload);

  /** The reply is the reviewed value: swap it in and count again. Reload only on a 409. */
  async function review(valueId: string, request: ReviewRequest) {
    try {
      const updated = await data.review(valueId, request);
      setDoc((d) => (d ? applyReview(d, updated) : d));
      setMessage(null);
    } catch (err) {
      // Other errors (such as a 400 on a bad correction) are shown in the value's own row.
      if (!(err instanceof OutOfDateError)) throw err;
      // A newer version arrived, so every row changed: this is the one case for a full reload.
      setMessage("This document has a newer version, so that review was not saved. Showing the newest version now.");
      await load();
    }
  }

  async function retry() {
    try {
      await data.retry(id);
      setMessage(null);
    } catch (err) {
      setMessage(errorText(err));
    }
    reload();
  }

  if (!doc) return <p className="loading">{message ?? "Loading…"}</p>;

  const notice = message && <div className="banner warn">{message}</div>;
  // Things about the file, not about its values. They sit under the document when it is shown.
  const fileBoxes = (
    <>
      <VersionHistory id={id} versions={versions} current={doc.currentVersion} />
      <NewVersion
        id={id}
        onDone={(m) => {
          setMessage(m);
          reload();
        }}
      />
    </>
  );

  return (
    <>
      <div className="doc-head">
        <div className="doc-head-main">
          <a className="back" href="#/">
            ← All documents
          </a>
          <h2>{doc.title}</h2>
          <div className="meta">
            {typeLabel[doc.type]} · version {doc.currentVersion} ·{" "}
            <span className={`status status-${doc.status}`}>{statusLabel[doc.status]}</span>
          </div>
        </div>
        {doc.status === "extracted" && <ProgressLine p={doc.progress} />}
      </div>

      {doc.status === "extracted" ? (
        <ValueList values={doc.values} text={text} onReview={review} top={notice} aside={fileBoxes} earlier={earlier} />
      ) : (
        <div className="wrap">
          {notice}
          {doc.status === "failed" && (
            <div className="banner error state">
              <span>Extraction failed: {doc.failureReason ?? "no reason given"}</span>
              <button className="primary" onClick={retry}>
                Retry
              </button>
            </div>
          )}
          {inProgress(doc.status) && (
            <div className="banner info state">
              <span className="spin" aria-hidden="true" />
              <span>
                {statusLabel[doc.status]} version {doc.currentVersion}. This page updates by itself.
              </span>
            </div>
          )}
          <div className="side-by-side">{fileBoxes}</div>
        </div>
      )}
    </>
  );
}
