import type { DocumentDetailReply, Progress, Value } from "@lomi/contracts";

/** The review counts: how many values are in each state. The same counting the API does. */
export function progressOf(values: Value[]): Progress {
  const count = (state: Value["state"]) => values.filter((v) => v.state === state).length;
  return {
    pending: count("pending"),
    approved: count("approved"),
    corrected: count("corrected"),
    carriedOver: count("carried_over"),
    total: values.length,
  };
}

/**
 * After a review: put the value the API sent back in place of the old one and count again.
 * No reload, so two quick clicks can never show an older picture.
 */
export function applyReview(doc: DocumentDetailReply, updated: Value): DocumentDetailReply {
  const values = doc.values.map((v) => (v.id === updated.id ? updated : v));
  return { ...doc, values, progress: progressOf(values) };
}
