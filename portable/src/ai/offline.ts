/**
 * The offline engine behind server/src/services/ai.ts in the USB version: the same jobs as the
 * Claude version (notes, narrated recordings, old documents, translation, quiz questions), done by
 * small open models on the PC. They cannot see pictures, so recordings are written from the
 * narration and screenshots are matched to steps by time; old documents are read as text.
 */
import type { AppSettings, Category, LanguageOption, TranslatedContent } from '../../../shared/types';
import type { AiProgress, CaptureShot, FrameInput, GeneratedSop, GenerationContext, LocalAiEngine, QuizSuggestion } from '../../../server/src/services/ai';
import { plainCaptureStep, shortTitle, withoutLead } from '../../../shared/capture';
import { pdfPagesText } from '../server/documents';
import { aiConfig, offlineChosen, writerPack } from './config';
import { writeJson, type WriteOptions } from './engines';
import { installedPacks } from './store';
import { translateOffline } from './translate';

/** About 3,500 tokens of material: leaves room for the instructions and the SOP in 8k. */
const MAX_CHARS = 14000;
const CALLOUTS = ['none', 'danger', 'warning', 'caution', 'note', 'tip'] as const;
type Callout = (typeof CALLOUTS)[number];

function needWriter() {
  const pack = writerPack();
  if (!pack) throw new Error('No offline writer on this stick yet. Download one under Admin → AI.');
  return pack;
}

function limit(text: string, max = MAX_CHARS) {
  const t = text.trim();
  if (t.length <= max) return { text: t, cut: false };
  const cut = t.slice(0, max);
  return { text: cut.slice(0, Math.max(cut.lastIndexOf('\n'), max - 400)), cut: true };
}

const addNote = (notes: string, line: string) => [notes.trim(), line].filter(Boolean).join('\n\n');

/** Job progress from `from` to `to` percent while the writer reads, then writes. */
function span(progress: AiProgress | undefined, from: number, to: number): WriteOptions['progress'] {
  if (!progress) return undefined;
  return (phase, share, message) => {
    const f = phase === 'loading' ? 0 : phase === 'reading' ? share * 0.35 : 0.35 + share * 0.65;
    progress(from + (to - from) * f, `${message} (offline AI)`);
  };
}

function system(settings: AppSettings): string {
  const extra = settings.ai.extraInstructions.trim();
  return `You write Standard Operating Procedures (SOPs) for warehouse and distribution-centre work: computer systems (WMS, ERP), receiving, put-away, picking, shipping, trailers and docks, inventory and safety. Readers are frontline associates, some reading in a second language.

Rules:
- One action per step. Start each step's instructions with a verb. Step titles are 2 to 6 words; the instructions add the detail and do not repeat the title.
- Put exact screen labels (buttons, fields, menus) in **bold**.
- Use only facts from the material. Do not invent names, values or steps. If something is missing or unclear, say what to check in "notes".
- callout_type: "danger" or "warning" for a risk of injury, "caution" for a risk of damage or mistakes, "note" for important information, "tip" for a shortcut. Otherwise "none" with an empty callout_text. Most steps have no callout. A callout names the specific hazard or tip; never what the step is for.
- "safety": PPE and hazards for physical work. Empty for computer-only tasks.
- "tools": equipment, devices and software used.
- "tags": 2 to 6 short lowercase keywords.
- purpose, scope and responsibilities: one short sentence each.

House style: ${styleWithoutExamples(settings.ai.writingStyle)}${extra ? `\n\nInstructions from the administrator:\n${extra}` : ''}`;
}

/** Small models copy quoted examples into the SOP ("Scan the pallet label" became a step), so they are left out. */
const styleWithoutExamples = (style: string) => style.replace(/\s*\((?:e\.g\.,?\s*)?["“'][^)]*\)/g, '').trim();

const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const SMALL_WORD = /^(a|an|and|at|by|for|if|in|is|of|on|or|the|to|up|via)$/i;

/** Small models sometimes write titles in capitals: "CHECK DOCK LOCK" -> "Check dock lock" (WMS, LPN stay). */
function unshout(t: string, titleCase = false) {
  if (/[a-z]/.test(t) || !/[A-Z]{4}/.test(t)) return t;
  return t
    .split(/(\s+)/)
    .map((w, i) => {
      if (/^\s*$/.test(w)) return w;
      const bare = w.replace(/[^A-Za-z]/g, '');
      if (bare.length <= 3 && !SMALL_WORD.test(bare)) return w; // probably an acronym
      const lower = w.toLowerCase();
      return i === 0 || (titleCase && !SMALL_WORD.test(bare)) ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join('');
}

/** Small models fill callouts with what the step is for ("This step ensures the dock is safe"): not a callout. */
const isFillerCallout = (t: string) => /^(this|the) step\b/i.test(t) || /^(ensures?|to ensure)\b/i.test(t);

/** Callout text without a leading "Warning:" (the box already says so). */
const calloutText = (t: string) => t.replace(/^\s*(danger|warning|caution|note|tip|important)\s*[:!-]\s*/i, '').trim();

function contextLines(c: GenerationContext): string {
  const lines = [
    c.systemName && `- System / equipment: ${c.systemName}`,
    c.processName && `- Process: ${c.processName}`,
    c.audience && `- Performed by: ${c.audience}`,
    c.notes && `- Notes from the author: ${c.notes}`,
  ].filter(Boolean);
  return lines.length ? lines.join('\n') : '- (none)';
}

const s = { type: 'string' };
const list = (max: number) => ({ type: 'array', items: s, maxItems: max });

function sopSchema(stepExtra: Record<string, unknown> = {}, topExtra: Record<string, unknown> = {}, exactSteps?: number) {
  const step = { title: s, instructions: s, callout_type: { type: 'string', enum: CALLOUTS }, callout_text: s, ...stepExtra };
  const props = {
    title: s,
    purpose: s,
    scope: s,
    responsibilities: s,
    safety: list(8),
    tools: list(8),
    steps: { type: 'array', minItems: exactSteps ?? 1, maxItems: exactSteps ?? 40, items: { type: 'object', additionalProperties: false, required: Object.keys(step), properties: step } },
    notes: s,
    tags: list(6),
    ...topExtra,
  };
  return { type: 'object', additionalProperties: false, required: Object.keys(props), properties: props };
}

interface Draft {
  title: string;
  purpose: string;
  scope: string;
  responsibilities: string;
  safety: string[];
  tools: string[];
  steps: { title: string; instructions: string; callout_type: string; callout_text: string; frame?: number }[];
  notes: string;
  tags: string[];
}

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const cleanList = (v: unknown) => (Array.isArray(v) ? v.map(clean).filter(Boolean) : []);

/** "STANDARD OPERATING PROCEDURE - Trailer Pre-Load Inspection" -> "Trailer Pre-Load Inspection". */
const titleWithoutPrefix = (t: string) => t.replace(/^(standard operating procedure|sop)\s*[:\-–—]\s*/i, '').trim() || t;

/** Small models sometimes get stuck and write the same step again and again. */
function withoutRepeats<T extends { title: string; instructions: string }>(steps: T[]): T[] {
  return steps.filter((st, i) => i === 0 || norm(`${st.title} ${st.instructions}`) !== norm(`${steps[i - 1].title} ${steps[i - 1].instructions}`));
}

/** The steps that make it into the SOP (cleaned, empty ones and repeats dropped), with any extra fields. */
function keptSteps(d: Draft) {
  return withoutRepeats((d.steps ?? []).map((st) => ({ ...st, title: clean(st.title), instructions: clean(st.instructions) }))).filter((st) => st.title || st.instructions);
}

/** A written step, cleaned of the small models' usual slips. */
function tidyStep(st: Draft['steps'][number]): GeneratedSop['steps'][number] {
  const type = (CALLOUTS as readonly string[]).includes(st.callout_type) ? (st.callout_type as Callout) : 'none';
  const raw = calloutText(clean(st.callout_text));
  const text = isFillerCallout(raw) ? '' : raw;
  let title = unshout(clean(st.title));
  const instructions = clean(st.instructions);
  // Small models often repeat the whole instruction as the title, or write a sentence there.
  if (title && (norm(title) === norm(instructions) || title.split(/\s+/).length > 9)) title = shortTitle(instructions || title);
  return { kind: 'step', title, instructions, callout_type: text ? type : 'none', callout_text: type === 'none' ? '' : text, images: [], highlight: null };
}

function toGenerated(d: Draft): GeneratedSop {
  return {
    title: unshout(titleWithoutPrefix(clean(d.title)), true),
    purpose: clean(d.purpose),
    scope: clean(d.scope),
    responsibilities: clean(d.responsibilities),
    safety: cleanList(d.safety),
    tools: cleanList(d.tools),
    notes: clean(d.notes),
    tags: [...new Set(cleanList(d.tags).map((t) => t.toLowerCase()))].slice(0, 6),
    steps: keptSteps(d).map(tidyStep),
    categoryCode: '',
    original: null,
  };
}

async function write(settings: AppSettings, user: string, schema: Record<string, unknown>, progress: AiProgress | undefined, from: number, to: number, maxTokens = 3000) {
  const r = await writeJson({ pack: needWriter(), useGpu: aiConfig().gpu, system: system(settings), user, schema, maxTokens, progress: span(progress, from, to) });
  console.log(`[offline AI] ${r.gpu ? 'graphics card' : 'processor'}: ${r.promptTokens} in, ${r.outputTokens} out, ${r.seconds.toFixed(0)} s, ${r.tokensPerSecond.toFixed(1)} tokens/s`);
  return r.json as Draft & Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Matching screenshots and pictures to steps
// ---------------------------------------------------------------------------

const seconds = (label: string) => {
  const m = label.match(/(\d+):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

/** Steps keep the frames they picked when those go forward in time; the rest get a free frame in between. */
function fillFrames(picked: number[], frameCount: number): number[] {
  const out = picked.map((f) => (Number.isInteger(f) && f >= 0 && f < frameCount ? f : -1));
  let last = -1;
  for (let i = 0; i < out.length; i++) {
    if (out[i] <= last) out[i] = -1;
    else last = out[i];
  }
  const used = new Set(out.filter((f) => f >= 0));
  for (let i = 0; i < out.length; i++) {
    if (out[i] >= 0) continue;
    const prev = Math.max(-1, ...out.slice(0, i).filter((f) => f >= 0));
    const nextAll = out.slice(i + 1).filter((f) => f >= 0);
    const next = nextAll.length ? nextAll[0] : frameCount;
    const free = [];
    for (let f = prev + 1; f < next; f++) if (!used.has(f)) free.push(f);
    if (free.length) {
      out[i] = free[0];
      used.add(free[0]);
    }
  }
  return out;
}

const clock = (t: string) => {
  const m = t.match(/(\d+):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

/**
 * Narrated recordings: each step gets the screenshot that was on screen when the author said it.
 * The step is matched to the transcript line it shares most words with; steps from one line share
 * its time in order. More reliable than asking a small model to compare timestamps.
 */
function framesByNarration(narration: string, frameLabels: string[], steps: { title: string; instructions: string }[]): number[] {
  const lines = narration
    .split('\n')
    .map((l) => l.match(/^\[(\d+:\d{2})\s*[–-]\s*(\d+:\d{2})\]\s*(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ start: clock(m[1]), end: clock(m[2]), words: words(m[3]) }));
  const times = frameLabels.map(clock);
  const out = steps.map(() => -1);
  if (!lines.length || !times.length || times.some(Number.isNaN)) return out;
  const hit = steps.map((st) => {
    const sw = words(`${st.title} ${st.instructions}`);
    let best = -1;
    let bestScore = 0;
    lines.forEach((l, i) => {
      let n = 0;
      for (const w of sw) if (l.words.has(w)) n++;
      const score = n / Math.max(sw.size, 1);
      if (n >= 2 && score > bestScore) {
        best = i;
        bestScore = score;
      }
    });
    return best;
  });
  let last = -1;
  steps.forEach((_, i) => {
    const li = hit[i];
    if (li < 0) return;
    const same = hit.flatMap((h, j) => (h === li ? [j] : []));
    const line = lines[li];
    const t = line.start + ((line.end - line.start) * (same.indexOf(i) + 0.5)) / same.length;
    let f = 0;
    times.forEach((ft, fi) => {
      if (ft <= t + 1) f = fi; // the last screenshot taken by then
    });
    if (f <= last) return; // same screen as the step before: no second copy (a wrong picture is worse)
    out[i] = f;
    last = f;
  });
  return out;
}

/**
 * Imports are conversions, but small models pad them with plausible steps the original never had
 * ("Verify trailer identification"). Steps whose words are mostly not in the document are left out,
 * and named in the notes so they can be added back if they belong.
 */
function withoutInventedSteps(gen: GeneratedSop, source: string) {
  const stem = (w: string) => w.replace(/(?<=\p{L}{3})s$/u, '');
  const have = new Set([...words(source)].map(stem));
  const invented: string[] = [];
  const kept = gen.steps.filter((st) => {
    const sw = [...words(`${st.title} ${st.instructions}`)].map(stem);
    if (sw.length < 3) return true;
    const ok = sw.filter((w) => have.has(w)).length / new Set(sw).size >= 0.5;
    if (!ok) invented.push(st.title || st.instructions.slice(0, 60));
    return ok;
  });
  // Nothing left means the wording differs throughout (another language, say), not that it was invented.
  if (!kept.length || !invented.length) return;
  gen.steps = kept;
  gen.notes = addNote(gen.notes, `_The offline AI wrote ${invented.length === 1 ? 'a step' : 'steps'} that ${invented.length === 1 ? 'is' : 'are'} not in the original, so ${invented.length === 1 ? 'it was' : 'they were'} left out: ${invented.map((t) => `"${t}"`).join(', ')}. Add ${invented.length === 1 ? 'it' : 'them'} back if needed._`);
}

/** Spread frames over steps in order (when there is no narration to time them). */
function spreadFrames(stepCount: number, frameCount: number): number[] {
  if (!stepCount || !frameCount) return Array(stepCount).fill(-1);
  const out: number[] = [];
  for (let i = 0; i < stepCount; i++) out.push(Math.min(frameCount - 1, Math.floor(((i + 0.5) * frameCount) / stepCount)));
  return fillFrames(out, frameCount);
}

const words = (t: string) => new Set((t.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((w) => !STOP.has(w)));
const STOP = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'then', 'you', 'your', 'are', 'not', 'all', 'any', 'each', 'will', 'must', 'should', 'step', 'click']);
function overlap(context: Set<string>, step: { title: string; instructions: string }) {
  const sw = words(`${step.title} ${step.instructions}`);
  if (!sw.size) return 0;
  let n = 0;
  for (const w of sw) if (context.has(w)) n++;
  return n / sw.size;
}

/** Word documents: each [[IMAGE n]] goes to the step whose words best match the text just before it. */
function placeByMarkers(text: string, steps: GeneratedSop['steps'], imageCount: number): number[][] {
  const out: number[][] = steps.map(() => []);
  let from = 0;
  for (const m of text.matchAll(/\[\[IMAGE (\d+)\]\]/g)) {
    const n = Number(m[1]);
    if (n >= imageCount) continue;
    const at = m.index ?? 0;
    const ctx = words(text.slice(Math.max(0, at - 350), at + 120).replace(/\[\[IMAGE \d+\]\]/g, ''));
    let best = -1;
    let bestScore = 0.15;
    for (let i = from; i < steps.length; i++) {
      const sc = overlap(ctx, steps[i]);
      if (sc > bestScore) {
        best = i;
        bestScore = sc;
      }
    }
    if (best >= 0) {
      out[best].push(n);
      from = best;
    }
  }
  return out;
}

/** PDFs: pictures are known by page; they go, in order, to the steps written from that page. */
function placeByPages(pages: string[], labels: string[], steps: GeneratedSop['steps']): number[][] {
  const out: number[][] = steps.map(() => []);
  let from = 0;
  const byPage = new Map<number, number[]>();
  labels.forEach((l, i) => {
    const p = Number(l.match(/page (\d+)/)?.[1] ?? 0);
    if (p) byPage.set(p, [...(byPage.get(p) ?? []), i]);
  });
  for (const [page, images] of [...byPage.entries()].sort((a, b) => a[0] - b[0])) {
    const ctx = words(pages[page - 1] ?? '');
    const candidates: number[] = [];
    for (let i = from; i < steps.length; i++) if (overlap(ctx, steps[i]) >= 0.3) candidates.push(i);
    if (!candidates.length) continue;
    images.forEach((img, k) => out[candidates[Math.min(k, candidates.length - 1)]].push(img));
    from = candidates[Math.min(images.length, candidates.length) - 1];
  }
  return out;
}

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

export const offlineEngine: LocalAiEngine = {
  ready: () => offlineChosen() && installedPacks().length > 0,

  async sopFromText(settings, input, progress) {
    let material = input.text.trim();
    if (!material && input.pdf) material = (await pdfPagesText(new Uint8Array(input.pdf))).join('\n\n');
    if (!material) throw new Error('There was no text to write from. The offline AI cannot read scanned pages.');
    const { text, cut } = limit(material);
    const json = await write(
      settings,
      `Write an SOP from the material below. It may be rough notes, an old procedure or a description of the task. Keep every real detail (system names, screen labels, locations, values) and put the steps in a sensible order.

Context from the author:
${contextLines(input.ctx)}

Material:
"""
${text}
"""`,
      sopSchema(),
      progress,
      30,
      95,
    );
    const gen = toGenerated(json);
    if (cut) gen.notes = addNote(gen.notes, '_The material was long, so the offline AI used only the first part. Check the end of the procedure._');
    return gen;
  },

  async sopFromFrames(settings, frames: FrameInput[], ctx: GenerationContext, progress) {
    const frameList = frames.map((f, i) => `Frame ${i} at ${f.label}`).join('\n');
    if (ctx.narration?.trim()) {
      const { text } = limit(ctx.narration, 12000);
      const json = await write(
        settings,
        `Write an SOP from a ${ctx.recordingType === 'screen' ? 'screen recording of someone using a computer system' : 'video of a physical warehouse task'}. The author explained each action out loud while recording. Speech recognition made the transcript, so ignore filler words and obvious mistakes.

Context from the author:
${contextLines(ctx)}

What the author said, with times:
${text}

Screenshots taken from the recording:
${frameList}

For each step, "frame" is the number of the screenshot taken when that step is done (compare the times), or -1 if none fits.`,
        sopSchema({ frame: { type: 'integer', minimum: -1, maximum: Math.max(frames.length - 1, 0) } }),
        progress,
        36,
        84,
      );
      const gen = toGenerated(json);
      const byWords = framesByNarration(text, frames.map((f) => f.label), gen.steps);
      // The writer's own picks only when no step could be matched to the narration.
      const picked = byWords.some((f) => f >= 0) ? byWords : keptSteps(json).map((st) => Number(st.frame ?? -1));
      const frameOf = fillFrames(picked, frames.length);
      gen.steps.forEach((st, i) => (st.images = frameOf[i] >= 0 ? [frameOf[i]] : []));
      return gen;
    }
    if (ctx.notes.trim().length >= 40) {
      // No narration, but notes: write from the notes and spread the screenshots over the steps in order.
      const json = await write(
        settings,
        `Write an SOP from the author's notes. A recording of the task was made too, but the offline AI cannot watch it, so use only the notes.

Context from the author:
${contextLines(ctx)}`,
        sopSchema(),
        progress,
        36,
        84,
      );
      const gen = toGenerated(json);
      const frameOf = spreadFrames(gen.steps.length, frames.length);
      gen.steps.forEach((st, i) => (st.images = frameOf[i] >= 0 ? [frameOf[i]] : []));
      gen.notes = addNote(gen.notes, '_Screenshots were placed in order without checking what they show. Check each step has the right picture._');
      return gen;
    }
    // Nothing to write from: one step per key moment, ready to fill in.
    progress?.(80, 'Laying out the screenshots as steps');
    return {
      title: ctx.processName || 'Recorded procedure',
      purpose: '',
      scope: '',
      responsibilities: '',
      safety: [],
      tools: ctx.systemName ? [ctx.systemName] : [],
      notes: '_Made offline from the recording. There was no narration to write the steps from, so each step shows one key moment: add what to do in each one. Next time, say what you are doing while you record and the offline AI will write the steps._',
      tags: [],
      steps: frames.map((f, i) => ({ kind: 'step' as const, title: `Step ${i + 1} (${f.label})`, instructions: '', callout_type: 'none' as const, callout_text: '', images: [i], highlight: null })),
      categoryCode: '',
      original: null,
    };
  },

  async sopFromCapture(settings, shots: CaptureShot[], ctx: GenerationContext, progress) {
    // The writer cannot see the screenshots, so it works from the words. Snaps with nothing typed or
    // said keep a plain "Step n" for the author to fill in, rather than a guess.
    const sentence = (t: string) => (t && !/[.!?]$/.test(t) ? `${t}.` : t);
    const said = shots.map((sh) => [sentence(sh.note.trim().replace(/\s*\n+\s*/g, '. ')), sh.speech.trim()].filter(Boolean).join(' '));
    const plain = shots.map((sh, i) => ({ ...plainCaptureStep(sh, i), kind: 'step' as const, callout_type: 'none' as const, callout_text: '', images: [i], highlight: null }));
    const base: GeneratedSop = {
      title: ctx.processName || 'Captured procedure',
      purpose: '',
      scope: '',
      responsibilities: '',
      safety: [],
      tools: ctx.systemName ? [ctx.systemName] : [],
      notes: '',
      tags: [],
      steps: plain,
      categoryCode: '',
      original: null,
    };
    if (!said.some(Boolean)) {
      base.notes = '_Nothing was typed or said for these steps, so there was nothing for the offline AI to tidy. Add what to do in each step._';
      return base;
    }
    const { text, cut } = limit(said.map((t, i) => `Step ${i + 1}: ${t || '(nothing)'}`).join('\n'), 12000);
    const n = shots.length;
    const screen = ctx.recordingType === 'screen';
    const json = await write(
      settings,
      `The author did a task ${screen ? 'on a computer system' : 'on the warehouse floor'} and took a picture at each step, typing or saying what to do. Speech recognition wrote down what they said, so ignore filler words and fix obvious mistakes.

Rewrite their words as an SOP with exactly ${n} step${n === 1 ? '' : 's'}: one per step below, in the same order. Do not merge, split, skip or add steps. Keep every real detail (screen labels, values, locations).
- title: 2 to 5 words starting with a verb, such as "Open the receiving screen".
- instructions: the action as one or two short sentences starting with a verb. Leave out words like "first", "then" and "finally".${said.some((t) => !t) ? '\n- Where a step says "(nothing)", write an empty title and empty instructions.' : ''}${screen ? '\n- This is computer work: use "caution" or "note" callouts, never "danger" or "warning".' : ''}

Context from the author:
${contextLines(ctx)}

The author's words:
${text}`,
      sopSchema({}, {}, n),
      progress,
      42,
      86,
      Math.min(6000, 700 + n * 140),
    );
    // The model's own notes on short captures are mostly about the prompt; only the steps and overview are kept.
    const top = toGenerated({ ...json, notes: '', steps: [] });
    const drafts = (json.steps ?? []).slice(0, n);
    const steps = plain.map((p, i) => {
      const d = drafts[i];
      if (!said[i] || !d || !(clean(d.title) || clean(d.instructions))) return p;
      const t = tidyStep({ ...d, instructions: withoutLead(clean(d.instructions)) });
      // One-word titles ("First") and titles that open with a filler word say nothing: cut one from the instructions.
      const title = t.title.split(/\s+/).length < 2 || withoutLead(t.title) !== t.title.trim() ? shortTitle(t.instructions || said[i]) : t.title;
      const callout = screen && (t.callout_type === 'danger' || t.callout_type === 'warning') ? 'caution' : t.callout_type;
      return { ...t, title: title || p.title, callout_type: callout, images: [i] };
    });
    const gen: GeneratedSop = { ...top, title: top.title || base.title, tools: top.tools.length ? top.tools : base.tools, steps };
    if (drafts.length < n) gen.notes = addNote(gen.notes, '_The offline AI did not write every step, so the last ones are as you typed or said them._');
    if (cut) gen.notes = addNote(gen.notes, '_There was a lot to read, so the offline AI tidied only the first part._');
    return gen;
  },

  async sopFromExistingDocument(settings, input: { fileName: string; pdf?: Buffer; text?: string; images: FrameInput[]; categories: Category[] }, progress) {
    let text = input.text ?? '';
    let pages: string[] | null = null;
    if (!text.trim() && input.pdf) {
      progress?.(26, 'Reading the text of the PDF');
      pages = await pdfPagesText(new Uint8Array(input.pdf));
      text = pages.map((p, i) => `[Page ${i + 1}]\n${p}`).join('\n\n');
    }
    if (!text.replace(/\[\[IMAGE \d+\]\]|\[Page \d+\]/g, '').trim()) {
      throw new Error('No text could be read from this document (it may be scanned pages). The offline AI can only read documents with real text: use Claude for scans.');
    }
    const { text: body, cut } = limit(text.replace(/\n?\[\[IMAGE \d+\]\]\n?/g, '\n'));
    const codes = input.categories.map((c) => c.code);
    const json = await write(
      settings,
      `Convert this existing SOP ("${input.fileName}") into our SOP structure. This is a conversion, not a rewrite:
- Keep every step, value, location, system name, screen label and safety rule. Do not drop content or add steps.
- Split long paragraphs into one-action steps.
- Put definitions, references and anything else that does not fit into "notes".
- Ignore page headers, footers, page numbers, tables of contents, signature blocks and revision tables, except to fill "original".
- "original": the document number, revision, owner or author, approver and effective date (YYYY-MM-DD) printed on the document. Empty strings when not stated.
- "category_code": the best match from: ${input.categories.map((c) => `${c.code} (${c.name})`).join(', ') || 'none'}. Empty if none fits.

The document:
"""
${body}
"""`,
      sopSchema(
        {},
        {
          category_code: { type: 'string', enum: [...codes, ''] },
          original: {
            type: 'object',
            additionalProperties: false,
            required: ['number', 'version', 'owner', 'approver', 'effective_date'],
            properties: { number: s, version: s, owner: s, approver: s, effective_date: s },
          },
        },
      ),
      progress,
      28,
      84,
      3500,
    );
    const gen = toGenerated(json);
    withoutInventedSteps(gen, text.replace(/\[\[IMAGE \d+\]\]|\[Page \d+\]/g, ' '));
    const placed = pages ? placeByPages(pages, input.images.map((im) => im.label), gen.steps) : placeByMarkers(text, gen.steps, input.images.length);
    gen.steps.forEach((st, i) => (st.images = placed[i] ?? []));
    const o = (json.original ?? {}) as Record<string, unknown>;
    gen.original = { number: clean(o.number), version: clean(o.version), owner: clean(o.owner), approver: clean(o.approver), effectiveDate: /^\d{4}-\d{2}-\d{2}$/.test(clean(o.effective_date)) ? clean(o.effective_date) : '' };
    gen.categoryCode = clean(json.category_code);
    if (cut) gen.notes = addNote(gen.notes, '_The document was long, so the offline AI converted only the first part. Compare with the original and add the rest._');
    return gen;
  },

  async translateSop(_settings, source: { content: TranslatedContent; strings: Record<string, string> }, language: LanguageOption, progress) {
    return translateOffline(source, language, (share) => progress?.(20 + share * 75, `Translating into ${language.name} (offline AI)`));
  },

  async suggestQuiz(settings, source: TranslatedContent, count: number): Promise<QuizSuggestion[]> {
    const sop = [
      `Title: ${source.title}`,
      source.purpose && `Purpose: ${source.purpose}`,
      source.safety.length ? `Safety: ${source.safety.join('; ')}` : '',
      'Steps:',
      ...source.steps.map((st, i) => `${i + 1}. ${st.title}: ${st.body.replace(/\s+/g, ' ')}${st.callout ? ` (${st.callout})` : ''}`),
      source.notes && `Notes: ${source.notes}`,
    ]
      .filter(Boolean)
      .join('\n');
    const { text } = limit(sop, 10000);
    const n = Math.max(1, Math.min(5, count));
    const r = await writeJson({
      pack: needWriter(),
      useGpu: aiConfig().gpu,
      system: `You write short multiple-choice checks for warehouse SOPs. Associates answer them before signing that they understood the procedure.
Rules:
- Ask about what matters most: safety, the right order, exact values, and what to do when something goes wrong. No trivia.
- Every question is answered by the SOP, with exactly one correct option. Plain words.
- Three options. The wrong options are realistic mistakes.
- "explanation" is one short sentence pointing back to the right step.`,
      user: `Write ${n} question${n === 1 ? '' : 's'} for this SOP.\n\n${text}`,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['questions'],
        properties: {
          questions: {
            type: 'array',
            minItems: n,
            maxItems: n,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['question', 'options', 'correct_index', 'explanation'],
              properties: { question: s, options: { type: 'array', items: s, minItems: 3, maxItems: 3 }, correct_index: { type: 'integer', minimum: 0, maximum: 2 }, explanation: s },
            },
          },
        },
      },
      maxTokens: 400 * n,
    });
    const qs = ((r.json as { questions?: { question: string; options: string[]; correct_index: number; explanation: string }[] }).questions ?? []).filter((q) => clean(q.question) && q.options?.length >= 2);
    // Small models like putting the answer first: move it so it lands in different places.
    return qs.map((q, i) => {
      const options = q.options.map(clean);
      const correct = Math.min(Math.max(q.correct_index, 0), options.length - 1);
      const answer = options[correct];
      const rest = options.filter((_, k) => k !== correct);
      const target = (i + 1 + Math.floor(Math.random() * 2)) % options.length;
      rest.splice(target, 0, answer);
      return { question: clean(q.question), options: rest, correctIndex: target, explanation: clean(q.explanation) };
    });
  },
};
