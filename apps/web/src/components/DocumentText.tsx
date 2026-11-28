import { useEffect, useMemo, useRef, useState } from "react";
import { countChanges, diffText } from "../diff";
import { findAll, findQuote, pieces } from "../format";

const SearchIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.5 10.5 14 14" />
  </svg>
);

const ChangesIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M3 5h10M3 11h10" />
    <path d="M10 2l3 3-3 3M6 8l-3 3 3 3" />
  </svg>
);

/** An earlier version's text, to show what changed since it. */
export type Earlier = { version: number; text: string };

/**
 * The version's text as a sheet of paper, with the chosen value's quote highlighted in blue.
 * The search box marks every match in yellow, so a reviewer can check a gap before confirming it missing.
 * "Changes since" shows, in one view, the earlier version's words struck through in red and the new words in green.
 */
export function DocumentText({
  text,
  quote,
  scrollToQuote = true,
  earlier = null,
}: {
  text: string | null;
  quote: string | null;
  /** False for the value selected when the page opens: the page should not move by itself. */
  scrollToQuote?: boolean;
  /** Leave out where there is nothing to compare with, such as version 1. */
  earlier?: Earlier | null;
}) {
  const quoteMark = useRef<HTMLElement>(null);
  const firstHit = useRef<HTMLElement>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [showChanges, setShowChanges] = useState(false);
  const changes = useMemo(() => (showChanges && text && earlier ? diffText(earlier.text, text) : null), [showChanges, text, earlier]);

  const found = text && quote ? findQuote(text, quote) : null;
  const hits = text && searching ? findAll(text, query) : [];

  useEffect(() => {
    if (scrollToQuote) quoteMark.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [found?.start, scrollToQuote]);

  useEffect(() => {
    firstHit.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [query, searching]);

  if (!text) return <p className="muted">No document text for this version.</p>;

  function closeSearch() {
    setSearching(false);
    setQuery("");
  }

  let quoteSeen = false;
  let hitSeen = false;

  return (
    <>
      <div className="desk-head">
        <div className="desk-tools">
          {earlier && (
            <button
              type="button"
              className={`tool-btn${showChanges ? " on" : ""}`}
              aria-pressed={showChanges}
              onClick={() => {
                setShowChanges(!showChanges);
                closeSearch();
              }}
            >
              <ChangesIcon />
              Changes since v{earlier.version}
            </button>
          )}
          {!searching && !showChanges && (
            <button type="button" className="icon-btn" aria-label="Search the document" onClick={() => setSearching(true)}>
              <SearchIcon />
            </button>
          )}
        </div>
        {/* The search box opens in the same line, where its button was. */}
        {searching && (
          <div className="find">
            <SearchIcon />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && closeSearch()}
              placeholder="Search the document"
              aria-label="Search the document"
              autoFocus
            />
            {query.trim() !== "" && (
              <span className="label" role="status">
                {hits.length === 0 ? "No match" : hits.length === 1 ? "1 match" : `${hits.length} matches`}
              </span>
            )}
            <button type="button" className="icon-btn" aria-label="Close search" onClick={closeSearch}>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M3 3l8 8M11 3l-8 8" />
              </svg>
            </button>
          </div>
        )}
      </div>

      {changes && (
        <div className="diff-key" role="status">
          <span>
            <del>Red, struck through</del> only in v{earlier!.version}
          </span>
          <span>
            <ins>Green</ins> new in this version
          </span>
          <span className="muted">
            {countChanges(changes) === 1 ? "1 change" : `${countChanges(changes)} changes`} · press the button again to go back to quotes
          </span>
        </div>
      )}

      <div className="doc-text">
        <pre>
          {changes
            ? changes.map((p, i) =>
                p.kind === "same" ? p.text : p.kind === "removed" ? <del key={i}>{p.text}</del> : <ins key={i}>{p.text}</ins>,
              )
            : pieces(text, found, hits).map((p, i) => {
                if (!p.quote && !p.hit) return p.text;
                // The first piece of each kind is the one to scroll to.
                const ref = p.hit ? (hitSeen ? undefined : firstHit) : quoteSeen ? undefined : quoteMark;
                if (p.hit) hitSeen = true;
                else quoteSeen = true;
                return (
                  <mark key={i} ref={ref} className={p.hit ? "hit" : undefined}>
                    {p.text}
                  </mark>
                );
              })}
        </pre>
      </div>
    </>
  );
}
