/**
 * The slice of sharp's API the server uses (metadata, resize, re-encode, greyscale/raw,
 * SVG overlays), done with the browser's image decoder and OffscreenCanvas.
 */
import { Buffer } from 'buffer';
import * as vfs from '../runtime/vfs';

type Input = Buffer | Uint8Array | ArrayBuffer | Blob | string;
type Format = 'jpeg' | 'png' | 'webp' | 'gif' | 'bmp' | 'tiff' | 'svg' | 'heif' | 'unknown';

interface ResizeOpts {
  width?: number;
  height?: number;
  fit?: 'inside' | 'cover' | 'contain' | 'fill' | 'outside';
  withoutEnlargement?: boolean;
}

function sniff(b: Uint8Array): Format {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'webp';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  if ((b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d)) return 'tiff';
  const head = new TextDecoder().decode(b.slice(0, 256)).trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'svg';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'heif';
  return 'unknown';
}

const MIME: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml' };

async function bytesOf(input: Input): Promise<Uint8Array> {
  if (typeof input === 'string') return new Uint8Array(await (await vfs.getBlob(input)).arrayBuffer());
  if (input instanceof Blob) return new Uint8Array(await input.arrayBuffer());
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

/** Decode to something drawable. SVG goes through <img> (createImageBitmap does not take SVG). */
async function decode(bytes: Uint8Array, format: Format): Promise<ImageBitmap | HTMLImageElement> {
  const blob = new Blob([bytes as BlobPart], { type: MIME[format] ?? '' });
  if (format === 'svg') {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(format === 'heif' ? 'HEIC photos are not supported. Save them as JPG first.' : 'This image could not be read');
  }
}

const dims = (img: ImageBitmap | HTMLImageElement) => ({ w: 'naturalWidth' in img ? img.naturalWidth : img.width, h: 'naturalHeight' in img ? img.naturalHeight : img.height });

interface Composite {
  input: Input;
  top?: number;
  left?: number;
}

class SharpLike {
  private ops: { resize?: ResizeOpts; greyscale?: boolean; flatten?: string; composite?: Composite[] } = {};
  private out: { format: 'jpeg' | 'png' | 'webp' | 'raw' | null; quality: number } = { format: null, quality: 0.85 };

  constructor(private readonly input: Input) {}

  rotate() {
    return this; // createImageBitmap already applies EXIF orientation
  }
  resize(a?: number | ResizeOpts | null, b?: number | null, c?: ResizeOpts) {
    this.ops.resize = typeof a === 'object' && a !== null ? a : { width: a ?? undefined, height: b ?? undefined, ...(c ?? {}) };
    return this;
  }
  greyscale() {
    this.ops.greyscale = true;
    return this;
  }
  grayscale() {
    return this.greyscale();
  }
  flatten(o?: { background?: string }) {
    this.ops.flatten = o?.background ?? '#ffffff';
    return this;
  }
  composite(layers: Composite[]) {
    this.ops.composite = layers;
    return this;
  }
  jpeg(o?: { quality?: number }) {
    this.out = { format: 'jpeg', quality: (o?.quality ?? 85) / 100 };
    return this;
  }
  png() {
    this.out = { format: 'png', quality: 1 };
    return this;
  }
  webp(o?: { quality?: number }) {
    this.out = { format: 'webp', quality: (o?.quality ?? 80) / 100 };
    return this;
  }
  raw() {
    this.out = { format: 'raw', quality: 1 };
    return this;
  }

  async metadata() {
    const bytes = await bytesOf(this.input);
    const format = sniff(bytes);
    const img = await decode(bytes, format);
    const { w, h } = dims(img);
    if ('close' in img) img.close();
    return { width: w, height: h, format, orientation: 1, hasAlpha: format === 'png' || format === 'webp' || format === 'gif', size: bytes.length };
  }

  private async render(): Promise<{ data: Buffer; info: { width: number; height: number; channels: number; format: string; size: number } }> {
    const bytes = await bytesOf(this.input);
    const srcFormat = sniff(bytes);
    const img = await decode(bytes, srcFormat);
    const { w: sw, h: sh } = dims(img);
    let w = sw;
    let h = sh;
    let sx = 0;
    let sy = 0;
    let sW = sw;
    let sH = sh;
    const r = this.ops.resize;
    if (r && (r.width || r.height)) {
      const tw = r.width ?? Math.round((sw * (r.height as number)) / sh);
      const th = r.height ?? Math.round((sh * (r.width as number)) / sw);
      const fit = r.fit ?? 'cover';
      if (fit === 'fill') {
        w = tw;
        h = th;
      } else if (fit === 'inside' || fit === 'contain') {
        const s = Math.min(tw / sw, th / sh, r.withoutEnlargement ? 1 : Infinity);
        w = Math.max(1, Math.round(sw * s));
        h = Math.max(1, Math.round(sh * s));
      } else {
        // cover: crop the centre
        const s = Math.max(tw / sw, th / sh);
        w = r.withoutEnlargement ? Math.min(tw, sw) : tw;
        h = r.withoutEnlargement ? Math.min(th, sh) : th;
        sW = w / s;
        sH = h / s;
        sx = (sw - sW) / 2;
        sy = (sh - sH) / 2;
      }
    }
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { willReadFrequently: this.out.format === 'raw' })!;
    const fmt = this.out.format ?? (srcFormat === 'png' || srcFormat === 'gif' ? 'png' : srcFormat === 'webp' ? 'webp' : 'jpeg');
    if (this.ops.flatten || fmt === 'jpeg') {
      ctx.fillStyle = this.ops.flatten ?? '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, sW, sH, 0, 0, w, h);
    if ('close' in img) img.close();
    for (const layer of this.ops.composite ?? []) {
      const lb = await bytesOf(layer.input);
      const li = await decode(lb, sniff(lb));
      ctx.drawImage(li, layer.left ?? 0, layer.top ?? 0);
      if ('close' in li) li.close();
    }
    if (fmt === 'raw') {
      const px = ctx.getImageData(0, 0, w, h).data;
      if (this.ops.greyscale) {
        const g = Buffer.alloc(w * h);
        for (let i = 0, j = 0; i < px.length; i += 4, j++) g[j] = Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]);
        return { data: g, info: { width: w, height: h, channels: 1, format: 'raw', size: g.length } };
      }
      const data = Buffer.from(px.buffer, px.byteOffset, px.byteLength);
      return { data, info: { width: w, height: h, channels: 4, format: 'raw', size: data.length } };
    }
    if (this.ops.greyscale) {
      const id = ctx.getImageData(0, 0, w, h);
      for (let i = 0; i < id.data.length; i += 4) {
        const v = Math.round(0.299 * id.data[i] + 0.587 * id.data[i + 1] + 0.114 * id.data[i + 2]);
        id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
      }
      ctx.putImageData(id, 0, 0);
    }
    const blob = await canvas.convertToBlob({ type: MIME[fmt], quality: this.out.quality });
    const data = Buffer.from(await blob.arrayBuffer());
    return { data, info: { width: w, height: h, channels: fmt === 'jpeg' ? 3 : 4, format: fmt, size: data.length } };
  }

  toBuffer(opts: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number; channels: number; format: string; size: number } }>;
  toBuffer(opts?: { resolveWithObject?: false }): Promise<Buffer>;
  async toBuffer(opts?: { resolveWithObject?: boolean }) {
    const r = await this.render();
    return opts?.resolveWithObject ? r : r.data;
  }

  async toFile(path: string) {
    const r = await this.render();
    await vfs.writeFile(path, r.data);
    return r.info;
  }
}

export default function sharp(input: Input, _opts?: unknown) {
  return new SharpLike(input);
}
