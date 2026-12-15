/** Word-level text diff for the revision comparison (longest common subsequence over words). */

export type DiffPart = { kind: 'same' | 'added' | 'removed'; text: string };

const tokenize = (s: string): string[] => s.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];

/** The largest table worth building; past it the texts are compared line by line. */
const MAX_CELLS = 2_500_000;

export function diffWords(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ kind: 'same', text: before }] : [];
  let a = tokenize(before);
  let b = tokenize(after);
  if (a.length * b.length > MAX_CELLS) {
    a = before.split(/(?<=\n)/);
    b = after.split(/(?<=\n)/);
    if (a.length * b.length > MAX_CELLS) return [{ kind: 'removed', text: before }, { kind: 'added', text: after }];
  }
  // Common start and end are cheap to strip before the table.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;
  // lcs[i][j] = length of the LCS of midA[i:] and midB[j:]
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = midA[i] === midB[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const parts: DiffPart[] = [];
  const push = (kind: DiffPart['kind'], text: string) => {
    const last = parts[parts.length - 1];
    if (last?.kind === kind) last.text += text;
    else parts.push({ kind, text });
  };
  if (start) push('same', a.slice(0, start).join(''));
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && midA[i] === midB[j]) {
      push('same', midA[i]);
      i++;
      j++;
    } else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) {
      push('added', midB[j++]);
    } else {
      push('removed', midA[i++]);
    }
  }
  if (endA < a.length) push('same', a.slice(endA).join(''));
  return tidy(parts);
}

/**
 * A run of changes reads better as one block ("old words" → "new words") than interleaved word by
 * word, so spaces between changes are folded into the run on both sides.
 */
function tidy(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  let k = 0;
  while (k < parts.length) {
    if (parts[k].kind === 'same') {
      out.push({ ...parts[k++] });
      continue;
    }
    let removed = '';
    let added = '';
    let hasRemoved = false;
    let hasAdded = false;
    for (; k < parts.length; k++) {
      const p = parts[k];
      if (p.kind === 'removed') {
        removed += p.text;
        hasRemoved = true;
      } else if (p.kind === 'added') {
        added += p.text;
        hasAdded = true;
      } else if (/^\s+$/.test(p.text) && parts[k + 1] && parts[k + 1].kind !== 'same') {
        removed += p.text;
        added += p.text;
      } else break;
    }
    if (hasRemoved) out.push({ kind: 'removed', text: removed });
    if (hasAdded) out.push({ kind: 'added', text: added });
  }
  return out;
}

/** List items: which were removed, kept or added (by exact text). */
export function diffList(before: string[], after: string[]) {
  const a = new Set(before);
  const b = new Set(after);
  return {
    removed: before.filter((x) => !b.has(x)),
    kept: after.filter((x) => a.has(x)),
    added: after.filter((x) => !a.has(x)),
  };
}
