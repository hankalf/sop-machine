/**
 * "Export PDF" in the USB version: lay the SOP out with Paged.js in a hidden frame, then open
 * the browser's print dialog, where the person picks "Save as PDF".
 */
import { writeFrame } from './frames';

function overlay(text: string, sub = '') {
  let el = document.getElementById('sop-print-overlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'sop-print-overlay';
    el.setAttribute('role', 'status');
    el.style.cssText =
      'position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.55);font:15px system-ui,-apple-system,Segoe UI,sans-serif';
    document.body.appendChild(el);
  }
  el.innerHTML = '';
  const card = document.createElement('div');
  card.style.cssText = 'max-width:420px;background:#fff;border-radius:14px;padding:22px 24px;box-shadow:0 20px 50px rgba(0,0,0,.3);color:#0f172a';
  const h = document.createElement('div');
  h.style.cssText = 'font-weight:600;font-size:16px;margin-bottom:6px';
  h.textContent = text;
  card.appendChild(h);
  if (sub) {
    const p = document.createElement('div');
    p.style.cssText = 'color:#475569;line-height:1.5';
    p.textContent = sub;
    card.appendChild(p);
  }
  el.appendChild(card);
  return () => el?.remove();
}

async function until(test: () => boolean, timeoutMs: number) {
  const start = Date.now();
  while (!test()) {
    if (Date.now() - start > timeoutMs) throw new Error('Laying out the pages took too long');
    await new Promise((r) => setTimeout(r, 100));
  }
}

export async function printHtml(html: string, title: string, paged: boolean) {
  const close = overlay('Preparing your PDF…', 'Laying out the pages. This takes a few seconds.');
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;left:-12000px;top:0;width:1000px;height:1400px;border:0;visibility:hidden';
  document.body.appendChild(iframe);
  try {
    const titled = html.replace(/<title>[\s\S]*?<\/title>/i, '').replace(/<head>/i, `<head><title>${title.replace(/[<&]/g, ' ')}</title>`);
    await writeFrame(iframe, titled);
    const win = iframe.contentWindow as (Window & { __pagedDone?: boolean }) | null;
    if (!win) throw new Error('Could not prepare the page');
    if (paged) await until(() => win.__pagedDone === true, 180_000);
    else await until(() => iframe.contentDocument?.readyState === 'complete', 60_000);
    await iframe.contentDocument?.fonts?.ready;
    overlay('Choose “Save as PDF”', 'In the print window, set the printer (Destination) to “Save as PDF” or “Microsoft Print to PDF”, then click Save.');
    await new Promise((r) => setTimeout(r, 300));
    iframe.style.visibility = 'visible';
    win.focus();
    win.print();
  } finally {
    close();
    window.setTimeout(() => iframe.remove(), 1000);
  }
}

/** Downloads that the in-page server answered with a print request. */
export async function handlePrintResponse(res: Response): Promise<boolean> {
  const kind = res.headers.get('x-sop-print');
  if (!kind) return false;
  const title = decodeURIComponent(res.headers.get('x-sop-title') ?? 'SOP');
  await printHtml(await res.text(), title, kind === 'paged');
  return true;
}
