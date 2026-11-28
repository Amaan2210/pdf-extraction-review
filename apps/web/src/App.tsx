import { useEffect, useState } from "react";
import { DocumentDetail } from "./components/DocumentDetail";
import { DocumentList } from "./components/DocumentList";
import { VersionView } from "./components/VersionView";
import { usingSample } from "./data";
import { describeHealth, fetchHealth, HEALTH_EVERY_MS, onHealthCheckAsked } from "./health";

/**
 * Shown only when the API is not fully healthy: a warning if only Redis is down, an error otherwise.
 * Checked when the page opens, every 5 seconds after that, and at once when a request gets no answer.
 */
function HealthBanner() {
  const [problem, setProblem] = useState<{ text: string; warning: boolean } | null>(null);
  useEffect(() => {
    const check = () =>
      fetchHealth()
        .then((h) => setProblem(h.ok && h.redis ? null : { text: describeHealth(h), warning: h.ok }))
        .catch(() => setProblem({ text: "Not OK: the API did not answer", warning: false }));
    check();
    const timer = setInterval(check, HEALTH_EVERY_MS);
    const stopAsking = onHealthCheckAsked(check);
    return () => {
      clearInterval(timer);
      stopAsking();
    };
  }, []);
  if (!problem) return null;
  return (
    <div className="health">
      <div className={`banner ${problem.warning ? "warn" : "error"}`}>{problem.text}</div>
    </div>
  );
}

/** Pages live in the URL hash: #/, #/documents/:id, #/documents/:id/versions/:n. No router needed. */
function useHash() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  const match = /^#\/documents\/([^/]+)(?:\/versions\/(\d+))?$/.exec(hash);

  let page = <DocumentList />;
  if (match && match[2]) page = <VersionView key={hash} id={match[1]} n={Number(match[2])} />;
  else if (match) page = <DocumentDetail key={match[1]} id={match[1]} />;

  return (
    <>
      <header className="top">
        <div className="top-in">
          <a className="app-name" href="#/">
            Document review
          </a>
          {usingSample && <span className="sample-flag">Sample data</span>}
        </div>
      </header>
      {!usingSample && <HealthBanner />}
      <main>{page}</main>
    </>
  );
}
