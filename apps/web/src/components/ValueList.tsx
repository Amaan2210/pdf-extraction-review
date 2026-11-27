import type { ReviewRequest, Value } from "@lomi/contracts";
import { useState } from "react";
import { DocumentText } from "./DocumentText";
import { ValueRow } from "./ValueRow";

/** Pending first: that is what needs the reviewer. Then carried over, corrected, approved. */
const order: Record<Value["state"], number> = { pending: 0, carried_over: 1, corrected: 2, approved: 3 };

export const sortValues = (values: Value[]) => [...values].sort((a, b) => order[a.state] - order[b.state]);

/** The values of one version beside the document text. Shared by the current and the read-only views. */
export function ValueList({
  values,
  text,
  onReview,
}: {
  values: Value[];
  text: string | null;
  /** Leave out for a read-only version. */
  onReview?: (valueId: string, request: ReviewRequest) => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = values.find((v) => v.id === selectedId) ?? null;

  return (
    <div className="columns">
      <ul className="values">
        {sortValues(values).map((v) => (
          <ValueRow
            key={v.id}
            value={v}
            editable={onReview !== undefined}
            selected={v.id === selectedId}
            onSelect={() => setSelectedId(v.id)}
            onReview={onReview && ((request) => onReview(v.id, request))}
          />
        ))}
      </ul>
      <DocumentText text={text} quote={selected?.quote ?? null} />
    </div>
  );
}
