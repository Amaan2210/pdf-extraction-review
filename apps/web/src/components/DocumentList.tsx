import type { DocumentListReply } from "@lomi/contracts";
import { useCallback, useEffect, useState } from "react";
import { data } from "../data";
import { statusLabel, typeLabel } from "../format";
import { inProgress, usePoll } from "../usePoll";
import { useTitle } from "../useTitle";
import { UploadForm } from "./UploadForm";

type Doc = DocumentListReply[number];

/** Failed first, then documents with values to review, then in progress, then done. */
function attentionOrder(d: Doc): number {
  if (d.status === "failed") return 0;
  if (d.status === "extracted" && d.progress.pending > 0) return 1;
  if (inProgress(d.status)) return 2;
  return 3;
}

/** The same order, said in words. A heading is left out when its group is empty. */
const groups = [
  { title: "Needs your attention", has: (d: Doc) => attentionOrder(d) <= 1 },
  { title: "In progress", has: (d: Doc) => attentionOrder(d) === 2 },
  { title: "Done", has: (d: Doc) => attentionOrder(d) === 3 },
];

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
    <>
      <span>
        {p.pending > 0 ? <strong className="todo">{p.pending} to review</strong> : <span className="done">All reviewed</span>}
        <span className="muted">
          {" "}
          of {p.total}
          {others.length > 0 && ` · ${others.join(" · ")}`}
        </span>
      </span>
      {/* How much of the document is reviewed. The words above say the same. */}
      <span className="bar" aria-hidden="true">
        <span style={{ width: `${p.total === 0 ? 0 : ((p.total - p.pending) / p.total) * 100}%` }} />
      </span>
    </>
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
  useTitle("All documents");
  usePoll(docs?.some((d) => inProgress(d.status)) ?? false, load);

  if (!docs) return <p className="loading">{error ?? "Loading…"}</p>;

  const toReview = docs.reduce((sum, d) => sum + (d.status === "extracted" ? d.progress.pending : 0), 0);
  const failed = docs.filter((d) => d.status === "failed").length;
  const working = docs.filter((d) => inProgress(d.status)).length;
  const sorted = [...docs].sort((a, b) => attentionOrder(a) - attentionOrder(b));

  return (
    <div className="wrap">
      <div className="attention">
        {toReview + failed === 0 && <div className="card tile done">Nothing needs your attention</div>}
        {toReview > 0 && (
          <div className="card tile todo">
            <span className="num">{toReview}</span> values to review
          </div>
        )}
        {failed > 0 && (
          <div className="card tile error">
            <span className="num">{failed}</span> failed
          </div>
        )}
        {working > 0 && (
          <div className="card tile muted">
            <span className="num">{working}</span> extracting, updating by itself
          </div>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      <UploadForm onUploaded={load} />

      <div className="doc-groups">
        {groups.map((g) => {
          const members = sorted.filter(g.has);
          if (members.length === 0) return null;
          return (
            <section className="doc-group" key={g.title}>
              <h3>{g.title}</h3>
              <ul className="doc-list">
                {members.map((d) => (
                  <li key={d.id} className="card doc" data-status={d.status}>
                    <span className="sheet-ic" aria-hidden="true" />
                    <div>
                      <a className="doc-title" href={`#/documents/${d.id}`}>
                        {d.title}
                      </a>
                      <span className="doc-sub">
                        {typeLabel[d.type]} · v{d.currentVersion}
                      </span>
                    </div>
                    <div>
                      <span className={`status status-${d.status}`}>{statusLabel[d.status]}</span>
                    </div>
                    <div className="doc-review">
                      <Progress doc={d} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
