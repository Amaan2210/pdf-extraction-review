import { DocumentType, type DocumentListReply } from "@lomi/contracts";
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

/** The same order, as filters. "All" keeps every document, still in that order. */
export const filters = [
  { title: "All", has: () => true },
  { title: "Needs your attention", has: (d: Doc) => attentionOrder(d) <= 1 },
  { title: "In progress", has: (d: Doc) => attentionOrder(d) === 2 },
  { title: "Done", has: (d: Doc) => attentionOrder(d) === 3 },
] as const;

/** The documents left after the filters, in attention order. */
export function filterDocs(docs: Doc[], tab: number, query: string, type: DocumentType | "all"): Doc[] {
  const q = query.trim().toLowerCase();
  return [...docs]
    .sort((a, b) => attentionOrder(a) - attentionOrder(b))
    .filter(filters[tab].has)
    .filter((d) => type === "all" || d.type === type)
    .filter((d) => q === "" || d.title.toLowerCase().includes(q));
}

/** Counts for the summary cards, all from the list the API already sends. */
export function summarize(docs: Doc[]) {
  const extracted = docs.filter((d) => d.status === "extracted");
  const sum = (k: keyof Doc["progress"]) => extracted.reduce((n, d) => n + d.progress[k], 0);
  return {
    toReview: sum("pending"),
    waiting: extracted.filter((d) => d.progress.pending > 0).sort((a, b) => b.progress.pending - a.progress.pending),
    carriedOver: sum("carriedOver"),
    corrected: sum("corrected"),
    approved: sum("approved"),
    total: sum("total"),
    extractedCount: extracted.length,
    failed: docs.filter((d) => d.status === "failed"),
    working: docs.filter((d) => inProgress(d.status)).length,
  };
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
    <>
      <span>
        {p.pending > 0 ? <strong className="todo">{p.pending} to review</strong> : <span className="done">All reviewed</span>}
        <span className="muted"> of {p.total}</span>
        {/* The breakdown sits behind an "i", so the line stays one line however many kinds there are. */}
        {others.length > 0 && (
          <span className="info" tabIndex={0} aria-label={others.join(", ")}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <circle cx="8" cy="8" r="6.5" />
              <path d="M8 7.2v4M8 4.8v.01" />
            </svg>
            <span className="tip" aria-hidden="true">
              {others.join(" · ")}
            </span>
          </span>
        )}
      </span>
      {/* How much of the document is reviewed. The words above say the same. */}
      <span className="bar" aria-hidden="true">
        <span style={{ width: `${p.total === 0 ? 0 : ((p.total - p.pending) / p.total) * 100}%` }} />
      </span>
    </>
  );
}

/** A bar split by count. The legend beside it says the same in words. */
const reviewParts = [
  { key: "toReview", label: "To review", colour: "#ffd236" },
  { key: "carriedOver", label: "Carried over", colour: "#a1a1aa" },
  { key: "corrected", label: "Corrected", colour: "#4189d6" },
  { key: "approved", label: "Approved", colour: "#008138" },
] as const;

function Summary({ docs }: { docs: Doc[] }) {
  const s = summarize(docs);
  return (
    <div className="attention">
      <div className="card sum-you">
        <div className="you-num">
          <span className="cap-l">Waiting for you</span>
          <span className="huge">{s.toReview}</span>
          <span className="of">
            {s.toReview === 0
              ? "Nothing to review"
              : `values to review, in ${s.waiting.length} ${s.waiting.length === 1 ? "document" : "documents"}`}
          </span>
          {s.working > 0 && <span className="of working">{s.working} extracting, updating by itself</span>}
        </div>
        {s.waiting.length > 0 && (
          <ul>
            {s.waiting.slice(0, 3).map((d) => (
              <li key={d.id}>
                <a href={`#/documents/${d.id}`}>
                  <span className="t">
                    <strong>{d.title}</strong>
                    <span>{d.progress.pending} to review</span>
                  </span>
                  <span className="chev" aria-hidden="true">
                    ›
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card sum-box">
        <div className="sum-top">
          <h4>Review progress</h4>
          <span className="big">{s.total}</span>
        </div>
        {s.total === 0 ? (
          <span className="muted">No values yet.</span>
        ) : (
          <>
            <div className="split-bar" aria-hidden="true">
              {reviewParts.map((p) => s[p.key] > 0 && <span key={p.key} style={{ flex: s[p.key], background: p.colour }} />)}
            </div>
            <ul className="legend">
              {reviewParts.map((p) => (
                <li key={p.key}>
                  <span className="dot" style={{ background: p.colour }} />
                  {p.label}
                  <b>{s[p.key]}</b>
                </li>
              ))}
            </ul>
          </>
        )}
        <span className="foot">
          Values in the {s.extractedCount} extracted {s.extractedCount === 1 ? "document" : "documents"}
        </span>
      </div>

      <div className="card sum-box">
        <div className="sum-top">
          <h4>Failed</h4>
          <span className={`big${s.failed.length > 0 ? " red" : ""}`}>{s.failed.length}</span>
        </div>
        {s.failed.length === 0 ? (
          <span className="muted">Nothing failed.</span>
        ) : (
          s.failed.slice(0, 2).map((d) => (
            <div className="fail-row" key={d.id}>
              <a href={`#/documents/${d.id}`}>{d.title}</a>
              <span className="error">{d.failureReason ?? "Failed"}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function DocumentList() {
  const [docs, setDocs] = useState<DocumentListReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState("");
  const [type, setType] = useState<DocumentType | "all">("all");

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

  const shown = filterDocs(docs, tab, query, type);

  return (
    <div className="wrap wide">
      <div className="page-head">
        <div>
          <h2>Documents</h2>
          <p>Every document, and what it needs from you.</p>
        </div>
        {!uploading && (
          <button className="primary" onClick={() => setUploading(true)}>
            <span className="plus" aria-hidden="true">
              +
            </span>
            Upload a document
          </button>
        )}
      </div>

      {uploading && (
        <UploadForm
          docs={docs}
          onClose={() => setUploading(false)}
          onUploaded={(m) => {
            setUploading(false);
            setMessage(m);
            load();
          }}
        />
      )}
      {message && (
        <div className="banner info">
          <span>{message}</span>
          <button className="icon-btn link-btn" aria-label="Close message" onClick={() => setMessage(null)}>
            ×
          </button>
        </div>
      )}

      <Summary docs={docs} />

      {error && <p className="error">{error}</p>}

      <div className="card doc-groups">
        <div className="list-tools">
          <div className="tabs" role="group" aria-label="Show documents">
            {filters.map((f, i) => (
              <button key={f.title} type="button" className="tab" aria-pressed={tab === i} onClick={() => setTab(i)}>
                {f.title}
                <span className="c">{docs.filter(f.has).length}</span>
              </button>
            ))}
          </div>
          <label className="search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input placeholder="Search by title" aria-label="Search by title" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <select aria-label="Document type filter" value={type} onChange={(e) => setType(e.target.value as DocumentType | "all")}>
            <option value="all">All types</option>
            {DocumentType.options.map((t) => (
              <option key={t} value={t}>
                {typeLabel[t]}
              </option>
            ))}
          </select>
        </div>

        <div className="dt head" aria-hidden="true">
          <span />
          <span>Document</span>
          <span>Type</span>
          <span>Version</span>
          <span>Status</span>
          <span>Review</span>
        </div>
        {shown.length === 0 && <p className="none muted">No documents match.</p>}
        <ul className="doc-list">
          {shown.map((d) => (
            <li key={d.id} className="doc dt" data-status={d.status}>
              <span className="sheet-ic" aria-hidden="true" />
              <a className="doc-title" href={`#/documents/${d.id}`}>
                {d.title}
              </a>
              <span>{typeLabel[d.type]}</span>
              <span>v{d.currentVersion}</span>
              <span>
                <span className={`status status-${d.status}`}>{statusLabel[d.status]}</span>
              </span>
              <span className="doc-review">
                <Progress doc={d} />
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
