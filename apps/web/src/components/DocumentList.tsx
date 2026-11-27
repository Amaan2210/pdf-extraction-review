import type { DocumentListReply } from "@lomi/contracts";
import { useCallback, useEffect, useState } from "react";
import { data } from "../data";
import { statusLabel, typeLabel } from "../format";
import { inProgress, usePoll } from "../usePoll";
import { UploadForm } from "./UploadForm";

type Doc = DocumentListReply[number];

/** Failed first, then documents with values to review, then in progress, then done. */
function attentionOrder(d: Doc): number {
  if (d.status === "failed") return 0;
  if (d.status === "extracted" && d.progress.pending > 0) return 1;
  if (inProgress(d.status)) return 2;
  return 3;
}

function Progress({ doc }: { doc: Doc }) {
  if (doc.status === "failed") return <span className="error">{doc.failureReason ?? "Failed"}</span>;
  if (doc.status !== "extracted") return <span className="muted">Values appear when extraction finishes</span>;
  const p = doc.progress;
  const others = [
    p.carriedOver && `${p.carriedOver} carried over`,
    p.corrected && `${p.corrected} corrected`,
    p.approved && `${p.approved} approved`,
  ].filter(Boolean);
  return (
    <span>
      {p.pending > 0 ? <strong className="todo">{p.pending} to review</strong> : <span className="done">All reviewed</span>}
      <span className="muted">
        {" "}
        of {p.total}
        {others.length > 0 && ` · ${others.join(" · ")}`}
      </span>
    </span>
  );
}

export function DocumentList() {
  const [docs, setDocs] = useState<DocumentListReply | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    data
      .listDocuments()
      .then((list) => {
        setDocs(list);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load documents"));
  }, []);

  useEffect(load, [load]);
  usePoll(docs?.some((d) => inProgress(d.status)) ?? false, load);

  if (!docs) return <p>{error ?? "Loading…"}</p>;

  const toReview = docs.reduce((sum, d) => sum + (d.status === "extracted" ? d.progress.pending : 0), 0);
  const failed = docs.filter((d) => d.status === "failed").length;
  const working = docs.filter((d) => inProgress(d.status)).length;
  const sorted = [...docs].sort((a, b) => attentionOrder(a) - attentionOrder(b));

  return (
    <>
      <div className="attention">
        {toReview + failed === 0 ? (
          <span className="done">Nothing needs your attention</span>
        ) : (
          <>
            {toReview > 0 && <strong className="todo">{toReview} values to review</strong>}
            {failed > 0 && <strong className="error">{failed} failed</strong>}
          </>
        )}
        {working > 0 && <span className="muted">{working} extracting, updating by itself</span>}
      </div>

      {error && <p className="error">{error}</p>}

      <table className="doc-list">
        <thead>
          <tr>
            <th>Document</th>
            <th>Type</th>
            <th>Status</th>
            <th>Version</th>
            <th>Review</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((d) => (
            <tr key={d.id} className={`status-${d.status}`}>
              <td>
                <a href={`#/documents/${d.id}`}>{d.title}</a>
              </td>
              <td>{typeLabel[d.type]}</td>
              <td>
                <span className={`status status-${d.status}`}>{statusLabel[d.status]}</span>
              </td>
              <td>v{d.currentVersion}</td>
              <td>
                <Progress doc={d} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <UploadForm onUploaded={load} />
    </>
  );
}
