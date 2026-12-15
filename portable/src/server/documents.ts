/**
 * Reading existing SOPs (PDF, Word, text) in the browser: Word through mammoth's browser build,
 * PDF images through pdf.js (on the main thread: workers cannot load from file://).
 * Image filtering is the server's own logic (prepareImages), running on the sharp shim.
 */
import crypto from 'node:crypto';
import mammoth from 'mammoth';
import * as pdfjs from 'pdfjs-dist';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs';
import { Buffer } from 'buffer';
import sharp from '../shims/sharp';
import * as vfs from '../runtime/vfs';

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

export interface ExtractedImage {
  /** Full-resolution image to store with the SOP. */
  data: Buffer;
  mime: 'image/png' | 'image/jpeg';
  /** Smaller JPEG for the AI. */
  preview: Buffer;
  width: number;
  height: number;
  label: string;
}

export interface ExtractedDocument {
  kind: 'pdf' | 'docx' | 'text';
  text: string;
  pdf: Buffer | null;
  images: ExtractedImage[];
}

const MAX_IMAGES = 40;
const MIN_SIDE = 120;

export function documentKind(fileName: string, mime: string): ExtractedDocument['kind'] | null {
  const name = fileName.toLowerCase();
  if (name.endsWith('.pdf') || mime === 'application/pdf') return 'pdf';
  if (name.endsWith('.docx') || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (name.endsWith('.txt') || name.endsWith('.md') || mime.startsWith('text/')) return 'text';
  return null;
}

/** Normalize, filter (tiny icons, logos repeated on many pages, unreadable formats) and dedupe images. */
async function prepareImages(raw: { data: Buffer; label: string }[]): Promise<{ kept: ExtractedImage[]; keptFrom: number[] }> {
  // Pass 1: decode and fingerprint everything.
  const decoded: ({ fingerprint: string; width: number; height: number; png: boolean } | null)[] = [];
  const occurrences = new Map<string, number>();
  for (const r of raw) {
    try {
      const meta = await sharp(r.data, { failOn: 'none' }).metadata();
      const small = await sharp(r.data, { failOn: 'none' }).resize(16, 16, { fit: 'fill' }).greyscale().raw().toBuffer();
      const fingerprint = crypto.createHash('sha1').update(small).digest('hex');
      occurrences.set(fingerprint, (occurrences.get(fingerprint) ?? 0) + 1);
      const rotated = (meta.orientation ?? 1) >= 5;
      decoded.push({
        fingerprint,
        width: (rotated ? meta.height : meta.width) ?? 0,
        height: (rotated ? meta.width : meta.height) ?? 0,
        png: meta.format === 'png' || meta.format === 'gif',
      });
    } catch {
      decoded.push(null); // EMF/WMF and other formats browsers can't show
    }
  }
  // Pass 2: keep real content images, once each.
  const kept: ExtractedImage[] = [];
  const keptFrom: number[] = [];
  const used = new Set<string>();
  for (let i = 0; i < raw.length && kept.length < MAX_IMAGES; i++) {
    const d = decoded[i];
    if (!d || d.width < MIN_SIDE || d.height < MIN_SIDE * 0.6) continue;
    if ((occurrences.get(d.fingerprint) ?? 0) >= 3 || used.has(d.fingerprint)) continue; // logo / header graphic / duplicate
    used.add(d.fingerprint);
    const img = sharp(raw[i].data, { failOn: 'none' }).rotate();
    const data = d.png ? await img.png().toBuffer() : await img.flatten({ background: '#fff' }).jpeg({ quality: 90 }).toBuffer();
    const preview = await sharp(data)
      .resize({ width: 1568, height: 1568, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#fff' })
      .jpeg({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    kept.push({ data, mime: d.png ? 'image/png' : 'image/jpeg', preview: preview.data, width: preview.info.width, height: preview.info.height, label: raw[i].label });
    keptFrom.push(i);
  }
  return { kept, keptFrom };
}

function htmlToText(html: string): string {
  return html
    .replace(/<\/(p|h[1-6]|div|tr|table|ul|ol)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<h([1-6])[^>]*>/gi, (_m, n: string) => `\n${'#'.repeat(Number(n))} `)
    .replace(/<(strong|b)>/gi, '**')
    .replace(/<\/(strong|b)>/gi, '**')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extractDocx(file: string): Promise<ExtractedDocument> {
  const raw: { data: Buffer; label: string }[] = [];
  const arrayBuffer = await (await vfs.getBlob(file)).arrayBuffer();
  const result = await mammoth.convertToHtml(
    { arrayBuffer },
    {
      convertImage: mammoth.images.imgElement(async (image: { read: (enc: string) => Promise<string> }) => {
        const index = raw.length;
        raw.push({ data: Buffer.from(await image.read('base64'), 'base64'), label: `image ${index + 1} in the document` });
        return { src: `sop-image-${index}` };
      }),
    },
  );
  const { kept, keptFrom } = await prepareImages(raw);
  const newIndex = new Map(keptFrom.map((orig, i) => [orig, i]));
  const html = result.value.replace(/<img[^>]*src="sop-image-(\d+)"[^>]*>/g, (_m: string, n: string) => {
    const i = newIndex.get(Number(n));
    return i === undefined ? '' : `\n[[IMAGE ${i}]]\n`;
  });
  return { kind: 'docx', text: htmlToText(html), pdf: null, images: kept.map((k, i) => ({ ...k, label: `[[IMAGE ${i}]]` })) };
}

const MAX_PDF_PAGES = 80;

/** Pictures drawn on each page, as PNG. */
async function pdfImages(pdf: Uint8Array): Promise<{ data: Buffer; label: string }[]> {
  const task = pdfjs.getDocument({ data: pdf.slice(), disableFontFace: true });
  const doc = await task.promise;
  const out: { data: Buffer; label: string }[] = [];
  const ops = pdfjs.OPS as Record<string, number>;
  const paint = new Set([ops.paintImageXObject, ops.paintInlineImageXObject, ops.paintImageXObjectRepeat].filter((x) => x !== undefined));
  try {
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PDF_PAGES) && out.length < MAX_IMAGES * 3; n++) {
      const page = await doc.getPage(n);
      const list = await page.getOperatorList();
      const seen = new Set<string>();
      for (let i = 0; i < list.fnArray.length; i++) {
        if (!paint.has(list.fnArray[i])) continue;
        const arg = list.argsArray[i][0];
        const img = typeof arg === 'string' ? await objectFor(page, arg, seen) : arg;
        if (!img) continue;
        const png = await toPng(img as PdfImage);
        if (png) out.push({ data: png, label: `page ${n}` });
      }
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return out;
}

/** The text of each page (for the offline AI, which cannot read PDFs itself). */
export async function pdfPagesText(pdf: Uint8Array, maxPages = MAX_PDF_PAGES): Promise<string[]> {
  const task = pdfjs.getDocument({ data: pdf.slice(), disableFontFace: true });
  const doc = await task.promise;
  const pages: string[] = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      let text = '';
      let lastY: number | null = null;
      for (const item of tc.items as { str?: string; transform?: number[]; hasEOL?: boolean }[]) {
        if (typeof item.str !== 'string') continue;
        const y = item.transform?.[5] ?? null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && !text.endsWith('\n')) text += '\n';
        text += item.str;
        if (item.hasEOL) text += '\n';
        lastY = y;
      }
      pages.push(text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim());
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return pages;
}

interface PdfImage {
  width: number;
  height: number;
  data?: Uint8ClampedArray | Uint8Array;
  kind?: number;
  bitmap?: ImageBitmap;
}

function objectFor(page: pdfjs.PDFPageProxy, name: string, seen: Set<string>): Promise<PdfImage | null> {
  if (seen.has(name)) return Promise.resolve(null);
  seen.add(name);
  const store = name.startsWith('g_') ? (page as unknown as { commonObjs: { get: (n: string, cb: (v: PdfImage) => void) => void } }).commonObjs : (page as unknown as { objs: { get: (n: string, cb: (v: PdfImage) => void) => void } }).objs;
  return new Promise((resolve) => {
    const t = window.setTimeout(() => resolve(null), 5000);
    try {
      store.get(name, (v) => {
        window.clearTimeout(t);
        resolve(v ?? null);
      });
    } catch {
      window.clearTimeout(t);
      resolve(null);
    }
  });
}

async function toPng(img: PdfImage): Promise<Buffer | null> {
  if (!img.width || !img.height || img.width < MIN_SIDE / 2) return null;
  const canvas = new OffscreenCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d')!;
  if (img.bitmap) ctx.drawImage(img.bitmap, 0, 0);
  else if (img.data) {
    const rgba = new Uint8ClampedArray(img.width * img.height * 4);
    const d = img.data;
    if (img.kind === 3) rgba.set(d.subarray(0, rgba.length));
    else if (img.kind === 2) {
      for (let s = 0, t = 0; t < rgba.length; s += 3, t += 4) {
        rgba[t] = d[s];
        rgba[t + 1] = d[s + 1];
        rgba[t + 2] = d[s + 2];
        rgba[t + 3] = 255;
      }
    } else if (img.kind === 1) {
      // 1 bit per pixel, rows padded to whole bytes
      const rowBytes = (img.width + 7) >> 3;
      for (let y = 0; y < img.height; y++)
        for (let x = 0; x < img.width; x++) {
          const v = (d[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
          const t = (y * img.width + x) * 4;
          rgba[t] = rgba[t + 1] = rgba[t + 2] = v;
          rgba[t + 3] = 255;
        }
    } else return null;
    ctx.putImageData(new ImageData(rgba, img.width, img.height), 0, 0);
  } else return null;
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return Buffer.from(await blob.arrayBuffer());
}

async function extractPdf(file: string): Promise<ExtractedDocument> {
  const pdf = Buffer.from(await (await vfs.getBlob(file)).arrayBuffer());
  let raw: { data: Buffer; label: string }[] = [];
  try {
    raw = await pdfImages(new Uint8Array(pdf));
  } catch (err) {
    console.warn('Could not read the pictures in the PDF; importing text only', err);
  }
  const { kept } = await prepareImages(raw);
  return { kind: 'pdf', text: '', pdf, images: kept };
}

export async function extractDocument(file: string, fileName: string, mime: string, _workDir: string): Promise<ExtractedDocument> {
  const kind = documentKind(fileName, mime);
  if (kind === 'pdf') return extractPdf(file);
  if (kind === 'docx') return extractDocx(file);
  if (kind === 'text') return { kind: 'text', text: (await vfs.readFile(file, 'utf8')) as string, pdf: null, images: [] };
  throw new Error(`${fileName}: unsupported file. Use PDF, Word (.docx) or text. For old .doc files, save as .docx first.`);
}
