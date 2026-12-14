/**
 * There is no headless browser in the USB version. Instead of a PDF file, the export hands the
 * finished HTML back to the page, which lays it out with Paged.js and opens the print dialog
 * ("Save as PDF"). See runtime/print.ts.
 */
export class PrintRequest extends Error {
  constructor(
    readonly html: string,
    readonly title: string,
    readonly paged: boolean,
  ) {
    super('Open the print dialog');
  }
}

export async function htmlToPdf(
  html: string,
  meta: { title: string; author: string; subject: string; keywords: string[] },
  opts: { paged?: boolean } = {},
): Promise<Buffer> {
  throw new PrintRequest(html, meta.title, opts.paged !== false);
}

export async function pdfEngineStatus(): Promise<{ ok: boolean; detail: string }> {
  return { ok: true, detail: "The browser's print dialog (Save as PDF)" };
}

export async function closeBrowser() {}
