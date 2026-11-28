/**
 * What changed between two versions of a document's text, word by word, for the "Changes since" view.
 * Lines are matched first, then the words inside the lines that changed, so a long document stays fast.
 */

export type DiffPiece = { text: string; kind: "same" | "removed" | "added" };

/** Longest common subsequence of two lists, as pairs of matching indexes. */
function commonPairs<T>(a: T[], b: T[]): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  // lengths[i][j] = LCS length of a[i..] and b[j..], kept as one flat array.
  const lengths = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lengths[i * (m + 1) + j] =
        a[i] === b[j]
          ? lengths[(i + 1) * (m + 1) + j + 1] + 1
          : Math.max(lengths[(i + 1) * (m + 1) + j], lengths[i * (m + 1) + j + 1]);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (lengths[(i + 1) * (m + 1) + j] >= lengths[i * (m + 1) + j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** Above this many word pairs a changed block is shown as removed then added, without the word detail. */
const MAX_WORD_CELLS = 400_000;

function push(out: DiffPiece[], kind: DiffPiece["kind"], text: string) {
  if (text === "") return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) last.text += text;
  else out.push({ text, kind });
}

/** Word-level difference of one changed block. Spaces stay with the words, so the text keeps its layout. */
function diffWords(oldText: string, newText: string, out: DiffPiece[]) {
  const a = oldText.split(/(\s+)/).filter((t) => t !== "");
  const b = newText.split(/(\s+)/).filter((t) => t !== "");
  if (a.length * b.length > MAX_WORD_CELLS) {
    push(out, "removed", oldText);
    push(out, "added", newText);
    return;
  }
  let i = 0;
  let j = 0;
  for (const [pi, pj] of commonPairs(a, b)) {
    push(out, "removed", a.slice(i, pi).join(""));
    push(out, "added", b.slice(j, pj).join(""));
    push(out, "same", a[pi]);
    i = pi + 1;
    j = pj + 1;
  }
  push(out, "removed", a.slice(i).join(""));
  push(out, "added", b.slice(j).join(""));
}

/** The new text as pieces, with the old text's removed words placed where they were. */
export function diffText(oldText: string, newText: string): DiffPiece[] {
  // Each line keeps its line break, so joining the pieces gives the text back.
  const lines = (t: string) => t.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const a = lines(oldText);
  const b = lines(newText);
  // Lines that match at the start and the end need no search.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);

  const out: DiffPiece[] = [];
  push(out, "same", a.slice(0, head).join(""));
  if (midA.length * midB.length > MAX_WORD_CELLS) {
    // Too much changed to match line by line: show the middle as removed, then added.
    push(out, "removed", midA.join(""));
    push(out, "added", midB.join(""));
  } else {
    let i = 0;
    let j = 0;
    for (const [pi, pj] of [...commonPairs(midA, midB), [midA.length, midB.length] as [number, number]]) {
      if (pi > i || pj > j) diffWords(midA.slice(i, pi).join(""), midB.slice(j, pj).join(""), out);
      if (pi < midA.length) push(out, "same", midA[pi]);
      i = pi + 1;
      j = pj + 1;
    }
  }
  push(out, "same", a.slice(a.length - tail).join(""));

  // A change that is only spaces is not worth showing: a removed one is dropped, an added one kept as plain text.
  const clean: DiffPiece[] = [];
  for (const p of out) {
    if (p.kind === "same" || p.text.trim() !== "") push(clean, p.kind, p.text);
    else if (p.kind === "added") push(clean, "same", p.text);
  }
  return clean;
}

/** How many separate changes there are: a removal next to an addition counts as one. */
export function countChanges(pieces: DiffPiece[]): number {
  let count = 0;
  let inChange = false;
  for (const p of pieces) {
    if (p.kind === "same") inChange = false;
    else if (!inChange) {
      count++;
      inChange = true;
    }
  }
  return count;
}
