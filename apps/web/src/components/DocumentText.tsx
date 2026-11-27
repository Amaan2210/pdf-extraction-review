import { useEffect, useRef } from "react";
import { findQuote } from "../format";

/** The version's text, with the chosen value's quote highlighted. */
export function DocumentText({ text, quote }: { text: string | null; quote: string | null }) {
  const mark = useRef<HTMLElement>(null);
  const found = text && quote ? findQuote(text, quote) : null;

  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [found?.start]);

  if (!text) return <p className="muted">No document text for this version.</p>;

  return (
    <div className="doc-text">
      <div className="muted small">Click a value to see its quote here.</div>
      <pre>
        {found ? (
          <>
            {text.slice(0, found.start)}
            <mark ref={mark}>{text.slice(found.start, found.end)}</mark>
            {text.slice(found.end)}
          </>
        ) : (
          text
        )}
      </pre>
    </div>
  );
}
