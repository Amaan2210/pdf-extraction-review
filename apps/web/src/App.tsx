import { useEffect, useState } from "react";
import { describeHealth, fetchHealth } from "./health";

// Placeholder page: shows the API's health. The review page replaces it later.
export function App() {
  const [line, setLine] = useState("Checking…");

  useEffect(() => {
    fetchHealth()
      .then((health) => setLine(describeHealth(health)))
      .catch(() => setLine("Not OK: the API did not answer"));
  }, []);

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "2rem" }}>
      <h1>Document review</h1>
      <p>
        API health: <strong data-testid="health">{line}</strong>
      </p>
    </main>
  );
}
