/**
 * Fonts and Paged.js are built into the app (nothing can be fetched from file://). Fonts are
 * handed to rendered pages as blob: URLs; scripts are swapped in by runtime/prepareHtml.ts.
 */
import { FONT_OPTIONS } from '../../../shared/defaults';
import type { FontKey } from '../../../shared/types';
import { getSettings } from '../../../server/src/services/settings';
import pagedConfig from '../../../server/assets/paged-config.js?raw';
import pagedPreview from '../../../server/assets/paged-preview.js?raw';
import pagedPolyfill from '../../../node_modules/pagedjs/dist/paged.polyfill.min.js?raw';
import { ensureVariant, findMedia, type Variant } from './media';

export interface Asset {
  file: string;
  contentType: string;
}

const FONT_FILES = import.meta.glob('/node_modules/@fontsource/*/files/*-latin-{400,500,600,700}-{normal,italic}.woff2', {
  eager: true,
  query: '?inline',
  import: 'default',
}) as Record<string, string>;

const fontKey = (key: string, w: number, style: 'normal' | 'italic') => `/node_modules/@fontsource/${key}/files/${key}-latin-${w}-${style}.woff2`;

const blobUrls = new Map<string, string>();
function dataUriToBlobUrl(key: string, dataUri: string, type: string): string {
  let u = blobUrls.get(key);
  if (!u) {
    const b64 = dataUri.slice(dataUri.indexOf(',') + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    u = URL.createObjectURL(new Blob([bytes], { type }));
    blobUrls.set(key, u);
  }
  return u;
}

export function fontWeights(key: FontKey): number[] {
  return [400, 500, 600, 700].filter((w) => FONT_FILES[fontKey(key, w, 'normal')]);
}

export function fontFaceCss(keys: FontKey[]): string {
  const css: string[] = [];
  for (const key of new Set(keys)) {
    const opt = FONT_OPTIONS.find((f) => f.key === key);
    if (!opt) continue;
    for (const w of fontWeights(key)) {
      for (const style of ['normal', 'italic'] as const) {
        const k = fontKey(key, w, style);
        const data = FONT_FILES[k];
        if (!data) continue;
        css.push(`@font-face{font-family:'${opt.family}';font-style:${style};font-weight:${w};font-display:block;src:url('${dataUriToBlobUrl(k, data, 'font/woff2')}') format('woff2');}`);
      }
    }
  }
  return css.join('\n');
}

const SCRIPTS: Record<string, string> = {
  'paged.polyfill.js': pagedPolyfill,
  'paged-config.js': pagedConfig,
  'paged-preview.js': pagedPreview,
};

/** blob: URL for one of the render scripts, or null. */
export function scriptUrl(name: string): string | null {
  const src = SCRIPTS[name];
  return src === undefined ? null : dataUriToBlobUrl(`script:${name}`, `data:,${btoa(unescape(encodeURIComponent(src)))}`, 'application/javascript');
}

/** Media and the logo referenced by rendered pages (file in the data folder). */
export async function resolveAsset(urlPath: string): Promise<Asset | null> {
  const p = decodeURIComponent(urlPath.split('?')[0]);
  const m = /^\/api\/media\/([a-z0-9]+)\/(thumb|display|display-hq|poster)$/.exec(p);
  if (m) {
    if (!findMedia(m[1])) return null;
    return ensureVariant(m[1], m[2] as Variant);
  }
  if (p === '/api/public/logo') {
    const id = getSettings().branding.logoMediaId;
    if (!id || !findMedia(id)) return null;
    return ensureVariant(id, 'display');
  }
  return null;
}
