/**
 * Live capture: the author does the task while sharing the screen and snaps each step, adding a
 * typed note or saying what to do. These helpers turn snaps into plain steps (no AI needed) and
 * share out the spoken words between the snaps. Used by the server and the USB version.
 */

export interface CaptureShotText {
  /** What the author typed for this snap. */
  note: string;
  /** What the author said around this snap (from speech recognition). */
  speech: string;
}

/** Words people say before an action that add nothing to a numbered step: "First, ...", "Then ...", "Finally, ...". */
const LEAD = /^(?:(?:um+|uh+|er+m?|first(?:ly)?|then|next|now|so|okay|ok|right|and|after that|finally|lastly|last)\b[,.\s]*)+/i;

/** "First, from the main menu, click Receiving." -> "From the main menu, click Receiving." */
export function withoutLead(t: string) {
  const out = t.trim().replace(LEAD, '');
  return out ? out.charAt(0).toUpperCase() + out.slice(1) : t.trim();
}

/** Verbs that start most SOP steps; a clause that starts with one makes the best title. */
const ACTION =
  /^(click|double-click|right-click|tap|type|enter|key|scan|select|choose|pick|open|close|go|navigate|log|sign|press|print|put|place|check|verify|confirm|count|compare|match|inspect|record|write|read|save|submit|approve|release|assign|receive|ship|pack|load|unload|wrap|label|chock|lock|unlock|move|drive|lift|lower|push|pull|turn|set|fill|complete|review|wait|stop|start|insert|attach|remove|apply|wear|tell|call|report|take|make|use|find|search|add|delete|update|change|clear|clean|secure|stage|store|sort|weigh|measure|return|leave|hand|give|send|email|upload|download|copy|paste|drag|drop|expand|collapse|refresh|exit|switch|enable|disable)\b/i;

/**
 * A step title from a sentence: the clause that starts with an action (else the first clause),
 * cut before a preposition, at most 7 words.
 * "First, from the main menu, click Receiving." -> "Click Receiving".
 * "Type the purchase order number into the PO number field, then click search." -> "Type the purchase order number".
 */
export function shortTitle(t: string, actionOnly = false) {
  const clauses = t
    .split(/[,:;(]|\. | - | – /)
    .map((c) => c.trim().replace(LEAD, '').replace(/[.\s]+$/, ''))
    .filter(Boolean);
  const clause = clauses.find((c) => ACTION.test(c)) ?? (actionOnly ? '' : clauses[0]) ?? '';
  if (!clause) return '';
  const w = clause.split(/\s+/);
  const cut = w.findIndex((x, i) => i >= 2 && /^(into|onto|on|at|to|from|in|for|with|then|before|after|until|by|using|when|if|so)$/i.test(x));
  const out = (cut > 0 ? w.slice(0, cut) : w).slice(0, 7);
  while (out.length > 2 && /^(and|or|the|a|an|of|that|is|are|was|were|be|been|have|has|had|must|should|will|can)$/i.test(out[out.length - 1])) out.pop();
  const title = out.join(' ');
  return title.charAt(0).toUpperCase() + title.slice(1);
}

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * One step straight from what the author typed and said, without AI.
 * A short note is the title. A note with several lines: the first line is the title, the rest the
 * instructions. A longer note is the instructions, with a title cut from its first clause.
 * Spoken words are added to the instructions; when nothing was typed, a clause of them that starts
 * with an action ("click Receiving") is the title.
 */
export function plainCaptureStep(shot: CaptureShotText, index: number): { title: string; instructions: string } {
  const note = shot.note.trim();
  const said = shot.speech.trim();
  const lines = note.split('\n').map((l) => l.trim()).filter(Boolean);
  let title = '';
  let body = '';
  if (lines.length > 1 && lines[0].split(/\s+/).length <= 8) {
    title = lines[0].replace(/[.:\s]+$/, '');
    body = lines.slice(1).join('\n');
  } else if (note) {
    if (note.split(/\s+/).length <= 6) title = note.replace(/[.\s]+$/, '');
    else {
      title = shortTitle(note);
      body = note;
    }
  }
  if (said) {
    body = [body, withoutLead(said)].filter(Boolean).join('\n\n');
    // Spoken words make the title only when they contain a clear action ("...click Receiving").
    if (!title) title = shortTitle(said, true);
  }
  return { title: capital(title) || `Step ${index + 1}`, instructions: body };
}

/**
 * Shares the transcript out between the snaps. Each snap gets what was said from its click until
 * the next snap (people snap, then explain), with a second of grace for words started just before
 * the click. Words before the first snap belong to the first step.
 */
export function speechByShot(segments: { start: number; end: number; text: string }[], times: number[]): string[] {
  const out = times.map(() => [] as string[]);
  if (!times.length) return [];
  for (const seg of segments) {
    const mid = (seg.start + seg.end) / 2;
    let k = 0;
    for (let i = 0; i < times.length; i++) if (times[i] <= mid + 1) k = i;
    out[k].push(seg.text.trim());
  }
  return out.map((parts) => parts.filter(Boolean).join(' '));
}

/** "m:ss" for a time in seconds. */
export const clockLabel = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
