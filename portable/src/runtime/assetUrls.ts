/**
 * The app and rendered SOPs point at /api/... and /render-assets/... URLs. In the USB version
 * those become blob: URLs for files in the data folder (or built-in scripts).
 */
import { resolveAsset, scriptUrl } from '../server/assets';
import { findMedia, originalLocalPath } from '../server/media';
import * as vfs from './vfs';

export async function resolveApiUrl(url: string): Promise<string | null> {
  const path = url.replace(/&amp;/g, '&').split('?')[0].split('#')[0];
  let m = /^\/render-assets\/([a-z.-]+\.js)$/.exec(path);
  if (m) return scriptUrl(m[1]);
  m = /^\/api\/(?:public\/(?:stations|runs)\/[^/]+\/)?media\/([a-z0-9]+)\/file$/.exec(path);
  if (m) return findMedia(m[1]) ? vfs.objectUrl(await originalLocalPath(m[1])) : null;
  m = /^\/api\/public\/(?:stations|runs)\/[^/]+\/media\/([a-z0-9]+)\/([a-z-]+)$/.exec(path);
  const asset = await resolveAsset(m ? `/api/media/${m[1]}/${m[2]}` : path);
  return asset ? vfs.objectUrl(asset.file) : null;
}

const ATTR = /((?:src|href|poster)=["'])(\/(?:api|render-assets)\/[^"']+)(["'])/g;

/** Rewrite asset URLs in a rendered page so it works inside an iframe or print window. */
export async function prepareHtml(html: string): Promise<string> {
  const urls = new Set<string>();
  for (const m of html.matchAll(ATTR)) urls.add(m[2]);
  const map = new Map<string, string | null>();
  await Promise.all([...urls].map(async (u) => map.set(u, await resolveApiUrl(u).catch(() => null))));
  return html.replace(ATTR, (all, a: string, u: string, c: string) => {
    const r = map.get(u);
    return r ? `${a}${r}${c}` : all;
  });
}

/** Keep <img>, <video> and <a> elements in the app pointing at real files. */
export function installDomUrlResolver() {
  const attrs = ['src', 'href', 'poster'];
  const fix = (el: Element) => {
    if (el.tagName === 'IFRAME') return;
    for (const a of attrs) {
      const v = el.getAttribute(a);
      if (!v || !(v.startsWith('/api/') || v.startsWith('/render-assets/'))) continue;
      void resolveApiUrl(v)
        .then((u) => {
          if (u && el.getAttribute(a) === v) el.setAttribute(a, u);
        })
        .catch(() => {});
    }
  };
  const selector = attrs.map((a) => `[${a}^="/api/"],[${a}^="/render-assets/"]`).join(',');
  const scan = (root: Element | Document) => {
    if (root instanceof Element) fix(root);
    root.querySelectorAll(selector).forEach(fix);
  };
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'attributes') fix(m.target as Element);
      else m.addedNodes.forEach((n) => n.nodeType === 1 && scan(n as Element));
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: attrs });
  scan(document);
}
