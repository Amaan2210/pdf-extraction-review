import type { ReviewRequest, Value } from "@lomi/contracts";
import { useState } from "react";
import { describePrior, fieldLabel, showValue } from "../format";

type Props = {
  value: Value;
  /** False on old versions: they are read-only. */
  editable: boolean;
  selected?: boolean;
  onSelect?: () => void;
  onReview?: (request: ReviewRequest) => Promise<void>;
};

const gapText = {
  not_found: "Not in the document",
  quote_not_found: "The quote could not be found in the document",
};

/** The short tag at the top right of a row. Text, not only colour. */
function badge(v: Value, editable: boolean): string {
  const gap = v.gapKind !== null;
  switch (v.state) {
    case "pending":
      return editable ? "Needs review" : "Not reviewed";
    case "approved":
      return gap ? "Confirmed missing" : "Approved";
    case "corrected":
      return gap ? "Value typed in" : "Corrected";
    case "carried_over": {
      const decision = v.review?.decision === "corrected" ? (gap ? "value typed in" : "corrected") : gap ? "confirmed missing" : "approved";
      return `Carried over from v${v.review?.carriedFromVersion ?? "?"} · ${decision}`;
    }
  }
}

/** One extracted value: what the LLM found, its quote, the review, and what earlier versions had. */
export function ValueRow({ value: v, editable, selected, onSelect, onReview }: Props) {
  const [correcting, setCorrecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newValue, setNewValue] = useState("");
  const [note, setNote] = useState("");

  const gap = v.gapKind !== null;
  const review = v.review;

  async function send(request: ReviewRequest) {
    if (!onReview) return;
    setBusy(true);
    try {
      await onReview(request);
      setCorrecting(false);
    } catch {
      // The page shows the error; keep the form open so nothing typed is lost.
    } finally {
      setBusy(false);
    }
  }

  function openCorrection() {
    setNewValue(v.valueInEffect ?? "");
    setNote(review?.note ?? "");
    setCorrecting(true);
  }

  return (
    <li className={`value-row state-${v.state}${selected ? " selected" : ""}`} data-state={v.state} onClick={onSelect}>
      <div className="row-head">
        <span className="field">{fieldLabel(v.field)}</span>
        {v.previous && <span className="tag changed">Changed since v{v.previous.version}</span>}
        <span className={`tag state-${v.state}`}>{badge(v, editable)}</span>
      </div>

      {gap ? (
        <div className="gap">
          <strong>{gapText[v.gapKind!]}</strong>
          {v.gapReason && <span className="reason"> · {v.gapReason}</span>}
        </div>
      ) : (
        <div className="extracted">
          <span className="label">From the LLM</span>
          <span className="value">{showValue(v.value ?? "", v.fieldType)}</span>
        </div>
      )}

      {v.quote && <blockquote className="quote">“{v.quote}”</blockquote>}

      {review?.decision === "corrected" && (
        <div className="correction">
          <span className="label">{gap ? "Typed in" : "Correction"}</span>
          <span className="value">{showValue(review.correctedValue ?? "", v.fieldType)}</span>
          {review.note && <span className="note">Note: {review.note}</span>}
        </div>
      )}

      {v.previous && (
        <div className="prior">
          <span className="label">Version {v.previous.version} had</span> {describePrior(v.previous, v.fieldType)}
        </div>
      )}
      {v.lastReviewed && (
        <div className="prior">
          <span className="label">Last signed off (v{v.lastReviewed.version})</span>{" "}
          {describePrior(v.lastReviewed, v.fieldType)}
        </div>
      )}

      {editable && !correcting && (
        <div className="actions">
          <button disabled={busy || v.state === "approved"} onClick={() => send({ decision: "approve" })}>
            {gap ? "Confirm missing" : "Approve"}
          </button>
          <button disabled={busy} onClick={openCorrection}>
            {gap ? "Type in value" : "Correct"}
          </button>
        </div>
      )}

      {editable && correcting && (
        <form
          className="correct-form"
          onSubmit={(e) => {
            e.preventDefault();
            send({ decision: "correct", value: newValue.trim(), note: note.trim() || undefined });
          }}
        >
          <label>
            Correct value
            <input value={newValue} onChange={(e) => setNewValue(e.target.value)} autoFocus required />
          </label>
          <label>
            Note (optional)
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="submit" disabled={busy || newValue.trim() === ""}>
            Save correction
          </button>
          <button type="button" onClick={() => setCorrecting(false)}>
            Cancel
          </button>
        </form>
      )}
    </li>
  );
}
