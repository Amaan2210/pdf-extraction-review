import { useEffect, useState } from "react";
import { DocumentDetail } from "./components/DocumentDetail";
import { DocumentList } from "./components/DocumentList";
import { VersionView } from "./components/VersionView";
import { usingSample } from "./data";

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
    <main>
      <h1>
        <a href="#/">Document review</a>
        {usingSample && <span className="sample-flag">Sample data</span>}
      </h1>
      {page}
    </main>
  );
}
