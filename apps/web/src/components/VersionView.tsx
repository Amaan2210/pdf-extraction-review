import type { DocumentListReply, VersionDetailReply, VersionListReply } from "@lomi/contracts";
import { useEffect, useState } from "react";
import { data } from "../data";
import { statusLabel } from "../format";
import { useTitle } from "../useTitle";
import { VersionHistory } from "./DocumentDetail";
import { ValueList } from "./ValueList";

/** An older version, read-only: reviews only happen on the newest one. */
export function VersionView({ id, n }: { id: string; n: number }) {
  const [doc, setDoc] = useState<DocumentListReply[number] | null>(null);
  const [version, setVersion] = useState<VersionDetailReply | null>(null);
  const [versions, setVersions] = useState<VersionListReply>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([data.getDocument(id), data.getVersion(id, n), data.listVersions(id)])
      .then(([d, v, vs]) => {
        setDoc(d);
        setVersion(v);
        setVersions(vs);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load this version"));
  }, [id, n]);

  useTitle(doc ? `${doc.title} (v${n})` : null);

  if (!doc || !version) return <p className="loading">{error ?? "Loading…"}</p>;

  const notice = (
    <div className="banner info">
      Version {n} · {statusLabel[version.status]} · read-only. Reviews are made on the current version.
    </div>
  );
  const history = <VersionHistory id={id} versions={versions} current={doc.currentVersion} />;

  return (
    <>
      <div className="doc-head">
        <div className="doc-head-main">
          <a className="back" href={`#/documents/${id}`}>
            ← Back to the current version (v{doc.currentVersion})
          </a>
          <h2>{doc.title}</h2>
        </div>
      </div>
      {version.values.length > 0 ? (
        <ValueList values={version.values} text={version.text} top={notice} aside={history} />
      ) : (
        <div className="wrap">
          {notice}
          <p className="muted">This version has no values.</p>
          <div className="side-by-side">{history}</div>
        </div>
      )}
    </>
  );
}
