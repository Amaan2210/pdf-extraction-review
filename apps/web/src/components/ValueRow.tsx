import type { GapKind, ReviewRequest, Value } from "@lomi/contracts";
import { checkValue } from "@lomi/extraction";
import { useState } from "react";
import { changedSince, describePrior, fieldLabel, showCorrection, showValue } from "../format";

type Props = {
  value: Value;
  /** False on old versions: they are read-only. */
  editable: boolean;
  selected?: boolean;
  onSelect?: () => void;
  onReview?: (request: ReviewRequest) => Promise<void>;
};

const gapText: Record<GapKind, string> = {
  not_found: "Not in the document",
  quote_not_found: "The quote could not be found in the document",
  // This kind keeps its quote, shown below, so the reviewer can type the right value.
  invalid_value: "The LLM's value does not fit this field",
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

/** One extracted value as a form field: what the LLM found, its quote, the review, and what earlier versions had. */
export function ValueRow({ value: v, editable, selected, onSelect, onReview }: Props) {
  const [correcting, setCorrecting] = useState(false);
  /** Approve was pressed on a corrected value: ask first, since only one decision is kept per value. */
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newValue, setNewValue] = useState("");
  const [note, setNote] = useState("");
  /** The API's refusal (for example a 400 on a bad correction), shown in the row. */
  const [error, setError] = useState<string | null>(null);

  const gap = v.gapKind !== null;
  const review = v.review;
  const changedFrom = changedSince(v);
  // Earlier values matter when the value changed, or when it still needs review.
  // On an unchanged carried-over value they would only repeat it.
  const showPrior = changedFrom !== null || v.state === "pending";
  // The same type check the API runs, so a bad value is caught before it is sent.
  const problem = newValue.trim() === "" ? null : checkValue(v.fieldType, newValue.trim());
  // Still waiting for this reviewer: shown as a big box. Everything else is a short one.
  const todo = editable && v.state === "pending";

  async function send(request: ReviewRequest) {
    if (!onReview) return;
    setBusy(true);
    setError(null);
    try {
      await onReview(request);
      setCorrecting(false);
      setConfirming(false);
    } catch (err) {
      // Keep the form open so nothing typed is lost.
      setError(err instanceof Error ? err.message : "The review was not saved");
    } finally {
      setBusy(false);
    }
  }

  // Approving replaces the correction (the latest decision wins), so that is asked first.
  const hasCorrection = review?.decision === "corrected";

  function approve() {
    if (hasCorrection && !confirming) setConfirming(true);
    else send({ decision: "approve" });
  }

  function openCorrection() {
    setConfirming(false);
    setNewValue(v.valueInEffect ?? "");
    setNote(review?.note ?? "");
    setError(null);
    setCorrecting(true);
  }

  return (
    <li
      className={`value-row state-${v.state}${todo ? " waiting" : ""}${selected ? " selected" : ""}`}
      data-state={v.state}
      onClick={onSelect}
    >
      <div className="row-head">
        <span className="field">{fieldLabel(v.field)}</span>
        {changedFrom !== null && <span className="tag changed">Changed since v{changedFrom}</span>}
        <span className={`tag state-${v.state}${editable ? "" : " readonly"}`}>{badge(v, editable)}</span>
      </div>

      {gap ? (
        <>
          <div className="vbox gap">
            <strong>{gapText[v.gapKind!]}</strong>
            {v.gapReason && <span className="reason"> · {v.gapReason}</span>}
          </div>
          {v.quote && <blockquote className="quote">“{v.quote}”</blockquote>}
        </>
      ) : (
        <div className="pair">
          <div className="vbox extracted">
            <span className="label">From the LLM</span>
            <span className="value">{showValue(v.value ?? "", v.fieldType, v.currency)}</span>
          </div>
          {v.quote && <blockquote className="quote">“{v.quote}”</blockquote>}
        </div>
      )}

      {review?.decision === "corrected" && (
        <div className="vbox correction">
          <span className="label">{gap ? "Typed in" : "Correction"}</span>
          <span className="value">{showCorrection(review, v.fieldType, v.currency)}</span>
          {review.note && <span className="note">Note: {review.note}</span>}
        </div>
      )}

      {showPrior && v.previous && (
        <div className="prior">
          <span className="label">Version {v.previous.version} had</span> {describePrior(v.previous, v.fieldType)}
        </div>
      )}
      {showPrior && v.lastReviewed && (
        <div className="prior">
          <span className="label">Last signed off (v{v.lastReviewed.version})</span>{" "}
          {describePrior(v.lastReviewed, v.fieldType)}
        </div>
      )}

      {editable && !correcting && !confirming && (
        <div className="actions">
          <button
            className={todo ? "primary" : undefined}
            disabled={busy || v.state === "approved"}
            onClick={approve}
          >
            {gap ? "Confirm missing" : "Approve"}
          </button>
          <button disabled={busy} onClick={openCorrection}>
            {gap ? "Type in value" : "Correct"}
          </button>
        </div>
      )}

      {editable && confirming && (
        <div className="confirm" role="alert">
          <span>
            {gap
              ? `This removes the value you typed in (${showCorrection(review, v.fieldType, v.currency)}). Confirm it missing instead?`
              : `This replaces your correction (${showCorrection(review, v.fieldType, v.currency)}). Approve the LLM's value instead?`}
          </span>
          <div className="actions">
            <button className="primary" disabled={busy} onClick={approve}>
              {gap ? "Yes, confirm missing" : "Yes, approve"}
            </button>
            <button disabled={busy} onClick={() => setConfirming(false)}>
              Keep my correction
            </button>
          </div>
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
            <input
              className={problem ? "bad" : undefined}
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              autoFocus
              required
            />
          </label>
          <label>
            Note (optional)
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="submit" className="primary" disabled={busy || newValue.trim() === "" || problem !== null}>
            Save correction
          </button>
          <button type="button" onClick={() => setCorrecting(false)}>
            Cancel
          </button>
        </form>
      )}
      {editable && correcting && problem && <div className="row-error error">{problem}</div>}
      {editable && error && <div className="row-error error">{error}</div>}
    </li>
  );
}
