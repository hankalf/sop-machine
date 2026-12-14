/**
 * Rendered SOPs are written into iframes with document.write (not src/srcdoc), so the page keeps
 * this file's URL as its base: Paged.js resolves URLs against it. Each render starts from a fresh
 * about:blank so scripts from the previous render cannot linger.
 */
import { prepareHtml } from './assetUrls';

function blank(iframe: HTMLIFrameElement): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      iframe.removeEventListener('load', done);
      resolve();
    };
    iframe.addEventListener('load', done);
    iframe.src = `about:blank#${Date.now()}`;
    window.setTimeout(done, 1500);
  });
}

export async function writeFrame(iframe: HTMLIFrameElement, html: string) {
  const prepared = await prepareHtml(html);
  await blank(iframe);
  const doc = iframe.contentDocument;
  if (!doc || !iframe.isConnected) return; // the preview was closed while it was loading
  doc.open();
  doc.write(prepared);
  doc.close();
}

/** Load a /api/... render URL into an iframe. */
export async function loadFrame(iframe: HTMLIFrameElement, src: string) {
  const res = await fetch(src);
  await writeFrame(iframe, await res.text());
}
