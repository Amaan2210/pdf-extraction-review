import type { ReviewRequest, Value } from "@lomi/contracts";
import { useEffect, useState, type ReactNode } from "react";
import { DocumentText, type Earlier } from "./DocumentText";
import { ValueRow } from "./ValueRow";

/** Pending first: that is what needs the reviewer. Then carried over, corrected, approved. */
const order: Record<Value["state"], number> = { pending: 0, carried_over: 1, corrected: 2, approved: 3 };

export const sortValues = (values: Value[]) => [...values].sort((a, b) => order[a.state] - order[b.state]);

/** The reviewer pressed outside the cards: nothing is selected. */
export const NONE = "none";

/**
 * The value shown as selected: the one the reviewer clicked, else the first in the list,
 * so the document opens with a passage already highlighted. NONE selects nothing.
 */
export function selectedValue(values: Value[], pickedId: string | null): Value | null {
  if (pickedId === NONE) return null;
  return values.find((v) => v.id === pickedId) ?? sortValues(values)[0] ?? null;
}

/**
 * The value to select after one is reviewed: the next one still waiting below it, else the first one
 * still waiting, else null (nothing left, so the selection stays where it is).
 */
export function nextWaiting(values: Value[], reviewedId: string): string | null {
  const waiting = sortValues(values).filter((v) => v.state === "pending");
  const at = waiting.findIndex((v) => v.id === reviewedId);
  const rest = [...waiting.slice(at + 1), ...waiting.slice(0, Math.max(at, 0))].filter((v) => v.id !== reviewedId);
  return rest[0]?.id ?? null;
}

/**
 * One version as a split screen: its values as a form, beside the document text as a sheet of paper.
 * Shared by the current and the read-only views.
 */
export function ValueList({
  values,
  text,
  onReview,
  top,
  aside,
  earlier,
}: {
  values: Value[];
  text: string | null;
  /** Leave out for a read-only version. */
  onReview?: (valueId: string, request: ReviewRequest) => Promise<void>;
  /** Shown above the values: messages for this version. */
  top?: ReactNode;
  /** Shown under the document: things about the file, such as its versions. */
  aside?: ReactNode;
  /** An earlier version's text, for "Changes since". */
  earlier?: Earlier | null;
}) {
  const [pickedId, setPickedId] = useState<string | null>(null);
  const picked = values.some((v) => v.id === pickedId);
  const selected = selectedValue(values, pickedId);
  const editable = onReview !== undefined;

  // A press outside every card clears the selection. A press on the document keeps it,
  // so the quote stays highlighted while the reviewer reads or searches the text.
  // Pointerdown, not click: by the time a click reaches here, the page may have changed and its target be gone.
  useEffect(() => {
    function onPress(e: PointerEvent) {
      if (e.target instanceof Element && !e.target.closest(".value-row, .desk")) setPickedId(NONE);
    }
    document.addEventListener("pointerdown", onPress);
    return () => document.removeEventListener("pointerdown", onPress);
  }, []);

  const sorted = sortValues(values);
  const waiting = sorted.filter((v) => v.state === "pending");
  const reviewed = sorted.filter((v) => v.state !== "pending");

  const rows = (list: Value[]) => (
    <ul className="values">
      {list.map((v) => (
        <ValueRow
          key={v.id}
          value={v}
          editable={editable}
          selected={v.id === selected?.id}
          onSelect={() => setPickedId(v.id)}
          onReview={
            onReview &&
            (async (request) => {
              // Worked out before the review lands, while the list still shows what was waiting.
              const next = nextWaiting(values, v.id);
              await onReview(v.id, request);
              // Saved: move on to the next value waiting for review, so the reviewer does not hunt for it.
              setPickedId(next ?? v.id);
            })
          }
        />
      ))}
    </ul>
  );

  return (
    <div className="split">
      <div className="form">
        {top}
        {editable ? (
          <>
            {waiting.length > 0 && <h3>Waiting for you</h3>}
            {waiting.length > 0 && rows(waiting)}
            {reviewed.length > 0 && <h3>Already reviewed</h3>}
            {reviewed.length > 0 && rows(reviewed)}
          </>
        ) : (
          rows(sorted)
        )}
      </div>
      <aside className="desk">
        <div className="desk-in">
          <DocumentText text={text} quote={selected?.quote ?? null} scrollToQuote={picked} earlier={earlier} />
          {aside}
        </div>
      </aside>
    </div>
  );
}
