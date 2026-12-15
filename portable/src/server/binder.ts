/**
 * Binders in the USB version. There is no PDF engine to merge files with, so the binder is one
 * printable document: the cover and contents, then every SOP laid out by Paged.js with its own
 * template (styles scoped per SOP, see runtime/layout.ts). The browser prints it to PDF.
 */
import type { Sop } from '../../../shared/types';
import { binderTitle as serverBinderTitle, frontMatterHtml, selectSops, type BinderEntry, type BinderInput } from '../../../server/src/render/binder';
import { buildContext } from '../../../server/src/render/context';
import { pageGeometry, renderHtml } from '../../../server/src/render/html';
import { defaultTemplate } from '../../../server/src/services/templates';
import { translationFor } from '../../../server/src/services/translations';
import { escapeHtml } from '../../../server/src/util';
import { layOut, type LaidOut } from '../runtime/layout';
import * as vfs from '../runtime/vfs';
import { config } from './config';

export type { BinderInput };
export const binderTitle = serverBinderTitle;

interface Part extends LaidOut {
  scope: string;
  size: string;
}

const sizeKey = (g: { width: number; height: number }) => `${g.width}in ${g.height}in`;

export async function buildBinder(jobId: string, input: BinderInput, onProgress: (pct: number, message: string) => void) {
  const sops = selectSops(input);
  if (!sops.length) throw new Error(input.includeDrafts ? 'No SOPs match this selection.' : 'No approved SOPs match this selection. Turn on "Include drafts" or approve some SOPs first.');

  const parts: Part[] = [];
  const entries: (BinderEntry & { pages: number })[] = [];
  for (const [i, sop] of sops.entries()) {
    onProgress(4 + (i / sops.length) * 82, `Laying out ${sop.number} (${i + 1} of ${sops.length})`);
    const translation = input.language !== 'en' ? translationFor(sop, input.language, input.includeDrafts ? 'latest' : 'exact') : null;
    const ctx = await buildContext(sop as Sop, { mode: 'paged', purpose: 'pdf', language: input.language, bilingual: input.bilingual, translation });
    const scope = `binder-sop-${i}`;
    const laid = await layOut(renderHtml(ctx), scope, sop.number);
    parts.push({ ...laid, scope, size: sizeKey(pageGeometry(ctx.design)) });
    entries.push({
      sop,
      pages: laid.pages,
      englishOnly: input.language !== 'en' && !translation,
      title: input.language !== 'en' && !input.bilingual && translation?.content.title ? translation.content.title : sop.title,
    });
  }

  onProgress(88, 'Building the cover and contents');
  // The contents list page numbers, which depend on how many pages the cover and contents take.
  let front: LaidOut | null = null;
  let frontPages = 2;
  for (let attempt = 0; attempt < 3; attempt++) {
    const starts: number[] = [];
    let next = frontPages + 1;
    for (const en of entries) {
      starts.push(next);
      next += en.pages;
    }
    front = await layOut(frontMatterHtml(input, entries, starts, ''), 'binder-front', 'the contents');
    if (front.pages === frontPages) break;
    frontPages = front.pages;
  }

  onProgress(96, 'Putting the binder together');
  const all: Part[] = [{ ...front!, scope: 'binder-front', size: sizeKey(pageGeometry(defaultTemplate().design)) }, ...parts];
  const sizes = [...new Set(all.map((p) => p.size))];
  const fonts = [...new Set(all.flatMap((p) => p.fontFaces))];
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(input.title)}</title><style>
${fonts.join('\n')}
@page { size: ${sizes[0]}; margin: 0; }
${sizes.map((s, i) => `@page binder-size-${i} { size: ${s}; margin: 0; }`).join('\n')}
html, body { margin: 0; padding: 0; background: #fff; }
${all.map((p) => `#${p.scope} { page: binder-size-${sizes.indexOf(p.size)}; }`).join('\n')}
</style>
${all.map((p) => `<style>${p.css}</style>`).join('\n')}
<style>
/* Paged.js prints one document as a single page-tall box that overflows onto the next sheets.
   Stacked, those boxes would overlap, so every page gets its real height and each part grows. */
${all
  .map(
    (p) => `@media print {
#${p.scope} { height: auto !important; min-height: 0 !important; max-height: none !important; overflow: visible !important; }
#${p.scope} .pagedjs_pages { height: auto !important; min-height: 0 !important; max-height: none !important; overflow: visible !important; }
#${p.scope} .pagedjs_sheet, #${p.scope} .pagedjs_page { height: var(--pagedjs-height) !important; min-height: var(--pagedjs-height) !important; max-height: var(--pagedjs-height) !important; }
#${p.scope} .pagedjs_page { break-after: page; break-inside: avoid; overflow: hidden; }
}`,
  )
  .join('\n')}
</style>
</head><body>
${all.map((p) => `<div id="${p.scope}" class="binder-part">${p.pagesHtml}</div>`).join('\n')}
</body></html>`;
  const file = `${config.tmpDir}/binder-${jobId}.html`;
  await vfs.writeFile(file, html);
  return { file, count: entries.length, pages: all.reduce((n, p) => n + p.pages, 0) };
}

export async function pruneExports() {}
