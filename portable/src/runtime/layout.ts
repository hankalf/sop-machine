/**
 * Lay a document out with Paged.js in a hidden frame and take the finished pages out of it,
 * with its styles rewritten to apply only inside one wrapper element. Several laid-out
 * documents (each with its own template) can then share one print document: the binder.
 */
import { writeFrame } from './frames';

export interface LaidOut {
  /** Rules scoped to `#<scope>`. */
  css: string;
  /** @font-face rules (global; deduplicated by the caller). */
  fontFaces: string[];
  /** The .pagedjs_pages element, ready to put inside the wrapper. */
  pagesHtml: string;
  pages: number;
}

const PAGED_SCRIPTS = '<script src="/render-assets/paged-config.js"></script><script src="/render-assets/paged.polyfill.js"></script>';

/** Add Paged.js to a plain page (e.g. the binder cover) so it is paginated like an SOP. */
export const withPagedJs = (html: string) => (html.includes('paged.polyfill.js') ? html : html.replace('</head>', `${PAGED_SCRIPTS}</head>`));

function scopeSelector(selector: string, scope: string): string {
  return selector
    .split(',')
    .map((raw) => {
      let s = raw.trim();
      if (!s) return s;
      // html / :root / body are the wrapper in the combined document.
      s = s.replace(/^(?:html|:root)(?=$|[\s.:#[>+~])/, '').trim();
      s = s.replace(/^body(?=$|[\s.:#[>+~])/, '').trim();
      return s ? `${scope} ${s}` : scope;
    })
    .join(', ');
}

type AnyRule = CSSRule & { cssRules?: CSSRuleList; selectorText?: string; style?: CSSStyleDeclaration; conditionText?: string; media?: MediaList };

function walk(rules: CSSRuleList, scope: string, out: string[], fonts: string[]) {
  for (const rule of Array.from(rules) as AnyRule[]) {
    // Rules come from the frame's window, so instanceof checks against this window would fail.
    switch (rule.constructor.name) {
      case 'CSSStyleRule':
        out.push(`${scopeSelector(rule.selectorText ?? '', scope)} { ${rule.style?.cssText ?? ''} }`);
        break;
      case 'CSSMediaRule': {
        const inner: string[] = [];
        walk(rule.cssRules!, scope, inner, fonts);
        out.push(`@media ${rule.conditionText ?? rule.media?.mediaText ?? 'all'} { ${inner.join('\n')} }`);
        break;
      }
      case 'CSSSupportsRule': {
        const inner: string[] = [];
        walk(rule.cssRules!, scope, inner, fonts);
        out.push(`@supports ${rule.conditionText} { ${inner.join('\n')} }`);
        break;
      }
      case 'CSSFontFaceRule':
        fonts.push(rule.cssText);
        break;
      case 'CSSKeyframesRule':
        out.push(rule.cssText);
        break;
      default:
        // @page rules are already applied: the pages are laid out. @import/@namespace are not used.
        break;
    }
  }
}

async function until(test: () => boolean, timeoutMs: number, what: string) {
  const start = Date.now();
  while (!test()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Laying out ${what} took too long`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export async function layOut(html: string, scope: string, what: string): Promise<LaidOut> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;left:-12000px;top:0;width:1000px;height:1400px;border:0;visibility:hidden';
  document.body.appendChild(iframe);
  try {
    await writeFrame(iframe, withPagedJs(html));
    const win = iframe.contentWindow as (Window & { __pagedDone?: boolean }) | null;
    const doc = iframe.contentDocument;
    if (!win || !doc) throw new Error('Could not lay out the pages');
    await until(() => win.__pagedDone === true, 180_000, what);
    await doc.fonts?.ready;
    const pagesEl = doc.querySelector('.pagedjs_pages');
    if (!pagesEl) throw new Error(`No pages were produced for ${what}`);
    const css: string[] = [];
    const fontFaces: string[] = [];
    for (const sheet of Array.from(doc.styleSheets)) {
      try {
        walk(sheet.cssRules, `#${scope}`, css, fontFaces);
      } catch {
        /* unreadable sheet */
      }
    }
    // Inline styles on <html> carry Paged.js page variables.
    const rootStyle = doc.documentElement.getAttribute('style');
    if (rootStyle) css.push(`#${scope} { ${rootStyle} }`);
    return { css: css.join('\n'), fontFaces, pagesHtml: pagesEl.outerHTML, pages: pagesEl.querySelectorAll('.pagedjs_page').length };
  } finally {
    iframe.remove();
  }
}
