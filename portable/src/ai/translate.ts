/**
 * Offline SOP translation. The translation models only take plain sentences, so each text is cut
 * into pieces around its markup (lists, tables, placeholders), translated sentence by sentence,
 * and put back together. Bold screen labels stay in English, with the translation after them in
 * brackets, the same convention as the online translation.
 */
import type { LanguageOption, TranslatedContent } from '../../../shared/types';
import { translationPackFor } from './catalog';
import { translateTexts } from './engines';
import { isInstalled } from './store';

type Part = { lit: string } | { unit: string };

const PLACEHOLDER = /(\{(?!\/?(?:red|orange|amber|yellow|green|blue|purple|gray|grey)\})[a-zA-Z_.]+\})/;
const COLOR_TAG = /\{\/?[a-z]+\}/g;
const hasLetters = (s: string) => /\p{L}/u.test(s);

/** Cut one text into literal markup and plain units to translate. */
function parse(text: string): Part[] {
  const out: Part[] = [];
  const lines = text.split('\n');
  lines.forEach((line, li) => {
    if (li) out.push({ lit: '\n' });
    if (/^\s*\|?\s*:?-{3,}/.test(line) && line.includes('-')) return void out.push({ lit: line }); // table rule
    if (/^\s*\|.*\|\s*$/.test(line)) {
      // table row: translate cell by cell
      const cells = line.split('|');
      cells.forEach((cell, ci) => {
        if (ci) out.push({ lit: '|' });
        inline(cell, out);
      });
      return;
    }
    const m = line.match(/^(\s*(?:[-*+]|\d+[.)])\s+|\s*#{1,6}\s+|\s*>\s*)/);
    if (m) out.push({ lit: m[1] });
    inline(m ? line.slice(m[1].length) : line, out);
  });
  return out;
}

function inline(text: string, out: Part[]) {
  for (const seg of text.split(PLACEHOLDER)) {
    if (!seg) continue;
    if (PLACEHOLDER.test(seg) && /^\{[a-zA-Z_.]+\}$/.test(seg)) {
      out.push({ lit: seg });
      continue;
    }
    // Keep surrounding spaces as they are; split long text into sentences.
    const lead = seg.match(/^\s*/)![0];
    const trail = seg.slice(lead.length).match(/\s*$/)![0];
    const core = seg.slice(lead.length, seg.length - trail.length);
    if (lead) out.push({ lit: lead });
    if (core) {
      if (!hasLetters(core.replace(COLOR_TAG, ''))) out.push({ lit: core });
      else {
        const sentences = core.split(/(?<=[.!?])\s+(?=[A-Z*"(])/);
        sentences.forEach((s, i) => {
          if (i) out.push({ lit: ' ' });
          out.push({ unit: s });
        });
      }
    }
    if (trail) out.push({ lit: trail });
  }
}

const BOLD = /\*\*([^*]+)\*\*/g;
/** A bold span that looks like a screen label: a few capitalised words, not the first word of the sentence. */
function isLabel(src: string, index: number, sentence: string): boolean {
  const words = src.trim().split(/\s+/);
  if (words.length > 6) return false;
  if (words.length === 1 && sentence.slice(0, index).trim() === '') return false; // "**Never** stand behind…"
  return words.every((w) => /^[\p{Lu}\d]/u.test(w)) || src === src.toUpperCase();
}

/** Put markup back on a translated sentence; fall back gracefully when the model changed it. */
function restore(src: string, tr: string): string {
  let out = tr.trim();
  // Colour tags: keep only when the model kept every one of them.
  const srcTags = (src.match(COLOR_TAG) ?? []).join();
  if (srcTags && (out.match(COLOR_TAG) ?? []).join() !== srcTags) out = out.replace(COLOR_TAG, '');
  // Bold labels: English as on the screen, the translation after it.
  const srcBold = [...src.matchAll(BOLD)];
  const trBold = [...out.matchAll(BOLD)];
  if (srcBold.length && srcBold.length === trBold.length) {
    let i = 0;
    out = out.replace(BOLD, (whole, inner: string) => {
      const s = srcBold[i++];
      const label = s[1];
      if (!isLabel(label, s.index ?? 0, src)) return whole;
      return inner.trim().toLowerCase() === label.trim().toLowerCase() ? `**${label}**` : `**${label}** (${inner.trim()})`;
    });
  } else if (srcBold.length) out = out.replace(/\*\*/g, '');
  // Words in capitals (DANGER, WARNING) stay in capitals.
  const letters = src.replace(/[^\p{L}]/gu, '');
  if (letters.length > 1 && letters === letters.toUpperCase()) out = out.toUpperCase();
  return out;
}

export function canTranslate(code: string) {
  const pack = translationPackFor(code);
  return !!pack && isInstalled(pack.id);
}

/** Translate every text of an SOP (and the fixed document wording) into the language. */
export async function translateOffline(
  source: { content: TranslatedContent; strings: Record<string, string> },
  language: LanguageOption,
  progress?: (share: number) => void,
): Promise<{ content: TranslatedContent; strings: Record<string, string> }> {
  const pack = translationPackFor(language.code);
  if (!pack) throw new Error(`There is no offline translation model for ${language.name}. Use Claude for this language (Admin → AI).`);
  if (!isInstalled(pack.id)) throw new Error(`Download "${pack.label}" under Admin → AI to translate into ${language.name} offline.`);

  // Collect every unit first, so each distinct sentence is translated once.
  const parsed = new Map<string, Part[]>();
  const units = new Set<string>();
  const add = (text: string) => {
    if (!text || parsed.has(text)) return;
    const parts = parse(text);
    parsed.set(text, parts);
    for (const p of parts) if ('unit' in p) units.add(p.unit);
  };
  const c = source.content;
  [c.title, c.purpose, c.scope, c.responsibilities, c.notes, ...c.safety, ...c.tools, ...c.attachments, ...c.checklistFields].forEach(add);
  for (const s of c.steps) [s.title, s.body, s.callout, ...s.captions].forEach(add);
  for (const q of c.quiz) [q.question, ...q.options, q.explanation].forEach(add);
  Object.values(source.strings).forEach(add);

  const list = [...units];
  const translated = await translateTexts(pack, list, language.code, progress);
  const done = new Map(list.map((u, i) => [u, restore(u, translated[i] ?? '')]));
  const tr = (text: string) => (text ? (parsed.get(text) ?? []).map((p) => ('lit' in p ? p.lit : done.get(p.unit) || p.unit)).join('') : text);

  const content: TranslatedContent = {
    title: tr(c.title),
    purpose: tr(c.purpose),
    scope: tr(c.scope),
    responsibilities: tr(c.responsibilities),
    notes: tr(c.notes),
    safety: c.safety.map(tr),
    tools: c.tools.map(tr),
    steps: c.steps.map((s) => ({ id: s.id, title: tr(s.title), body: tr(s.body), callout: tr(s.callout), captions: s.captions.map(tr) })),
    attachments: c.attachments.map(tr),
    checklistFields: c.checklistFields.map(tr),
    quiz: c.quiz.map((q) => ({ question: tr(q.question), options: q.options.map(tr), explanation: tr(q.explanation) })),
  };
  const strings = Object.fromEntries(Object.entries(source.strings).map(([k, v]) => [k, tr(v)]));
  return { content, strings };
}
