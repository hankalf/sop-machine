/**
 * Media for the USB version: originals in uploads/, derived sizes in derived/<id>/, made with
 * canvas instead of sharp/ffmpeg. Same exports as server/src/services/media.ts.
 */
import path from 'node:path';
import type { Markup, MediaItem } from '../../../shared/types';
import { db } from '../../../server/src/db';
import { badRequest, newId, notFound, nowIso } from '../../../server/src/util';
import sharp from '../shims/sharp';
import * as vfs from '../runtime/vfs';
import { config } from './config';
import { extractFrame, probe } from './ffmpeg';
import type { StorageLocation } from './storage';

interface MediaRow {
  id: string;
  kind: 'image' | 'video';
  mime: string;
  ext: string;
  original_name: string;
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  parent_id: string | null;
  markup: string | null;
  processing: number;
  storage: StorageLocation;
  created_by: string | null;
  created_at: string;
}

const IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
};

const VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
};

const EXT_TO_MIME: Record<string, string> = Object.fromEntries([...Object.entries(IMAGE_TYPES), ...Object.entries(VIDEO_TYPES)].map(([m, e]) => [e, m]));
EXT_TO_MIME.jpeg = 'image/jpeg';

export type Variant = 'thumb' | 'display' | 'display-hq' | 'poster' | 'docx';

const toItem = (r: MediaRow): MediaItem => ({
  id: r.id,
  kind: r.kind,
  mime: r.mime,
  originalName: r.original_name,
  size: r.size,
  width: r.width,
  height: r.height,
  duration: r.duration,
  parentId: r.parent_id,
  processing: false,
  createdAt: r.created_at,
  markup: r.markup ? (JSON.parse(r.markup) as Markup) : null,
});

export function setMarkup(id: string, markup: Markup | null) {
  db.prepare('UPDATE media SET markup = ? WHERE id = ?').run(markup ? JSON.stringify(markup) : null, id);
}

function row(id: string): MediaRow {
  const r = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as MediaRow | undefined;
  if (!r) throw notFound('Media not found');
  return r;
}

export function getMedia(id: string): MediaItem {
  return toItem(row(id));
}

export function findMedia(id: string): MediaItem | null {
  const r = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as MediaRow | undefined;
  return r ? toItem(r) : null;
}

export function mediaMap(ids: Iterable<string>): Map<string, MediaItem> {
  const map = new Map<string, MediaItem>();
  for (const id of new Set(ids)) {
    const m = findMedia(id);
    if (m) map.set(id, m);
  }
  return map;
}

const fileName = (r: MediaRow) => `${r.id}.${r.ext}`;
const originalPath = (r: MediaRow) => path.join(config.uploadsDir, fileName(r));

export function originalInfo(id: string): { file: string; location: StorageLocation; mime: string } {
  const r = row(id);
  return { file: fileName(r), location: 'local', mime: r.mime };
}

export async function originalLocalPath(id: string): Promise<string> {
  return originalPath(row(id));
}

const derivedDir = (id: string) => path.join(config.derivedDir, id);

function classify(mime: string, originalName: string): { kind: 'image' | 'video'; mime: string; ext: string } {
  let m = mime.toLowerCase();
  const ext = path.extname(originalName).slice(1).toLowerCase();
  if ((!IMAGE_TYPES[m] && !VIDEO_TYPES[m]) || m === 'application/octet-stream') m = EXT_TO_MIME[ext] ?? m;
  if (IMAGE_TYPES[m]) return { kind: 'image', mime: m, ext: IMAGE_TYPES[m] };
  if (VIDEO_TYPES[m]) return { kind: 'video', mime: m, ext: VIDEO_TYPES[m] };
  if (ext === 'heic' || ext === 'heif' || m.includes('heic')) {
    throw badRequest('HEIC photos are not supported. On iPhone set Camera > Formats to "Most Compatible", or save the photo as JPG.');
  }
  throw badRequest(`Unsupported file type: ${originalName}. Use a photo or screenshot (JPG, PNG, GIF, WebP) or a video (MP4, WebM).`);
}

/** Move an uploaded temp file into the data folder and record it. */
export async function storeFile(tempPath: string, originalName: string, mime: string, userId: string | null, parentId: string | null = null): Promise<MediaItem> {
  const { kind, mime: finalMime, ext } = classify(mime, originalName);
  const id = newId();
  const dest = path.join(config.uploadsDir, `${id}.${ext}`);
  const blob = await vfs.getBlob(tempPath);
  await vfs.writeFile(dest, blob);
  await vfs.rm(tempPath, { force: true });

  let width: number | null = null;
  let height: number | null = null;
  let duration: number | null = null;
  try {
    if (kind === 'image') {
      const meta = await sharp(dest).metadata();
      width = meta.width;
      height = meta.height;
    } else {
      const p = await probe(dest);
      width = p.width;
      height = p.height;
      duration = p.duration;
    }
  } catch (err) {
    await vfs.rm(dest, { force: true });
    throw badRequest(`Could not use ${originalName}: ${(err as Error).message}`);
  }

  db.prepare(
    `INSERT INTO media (id, kind, mime, ext, original_name, size, width, height, duration, parent_id, processing, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(id, kind, finalMime, ext, originalName, blob.size, width, height, duration, parentId, userId, nowIso());

  if (kind === 'video') await ensureVariant(id, 'poster').catch((e) => console.warn('poster failed', id, e));
  return getMedia(id);
}

export async function storeBuffer(buffer: Uint8Array, originalName: string, mime: string, userId: string | null, parentId: string | null = null): Promise<MediaItem> {
  const tmp = path.join(config.tmpDir, `${newId()}-${path.basename(originalName)}`);
  await vfs.writeFile(tmp, buffer);
  return storeFile(tmp, originalName, mime, userId, parentId);
}

// ---------------------------------------------------------------------------
// Derived variants (made on first use, kept in derived/<id>/)
// ---------------------------------------------------------------------------

const inflight = new Map<string, Promise<void>>();

export function variantPath(id: string, variant: Variant): { file: string; contentType: string } {
  const r = row(id);
  const dir = derivedDir(id);
  switch (variant) {
    case 'thumb':
      return { file: path.join(dir, 'thumb.webp'), contentType: 'image/webp' };
    case 'poster':
      return { file: path.join(dir, 'poster.jpg'), contentType: 'image/jpeg' };
    case 'docx':
      return r.ext === 'png' || r.kind === 'video' ? { file: path.join(dir, 'docx.png'), contentType: 'image/png' } : { file: path.join(dir, 'docx.jpg'), contentType: 'image/jpeg' };
    case 'display':
    case 'display-hq': {
      const png = r.kind === 'image' && (r.ext === 'png' || r.ext === 'gif' || r.ext === 'bmp');
      return { file: path.join(dir, `${variant}.${png ? 'png' : 'jpg'}`), contentType: png ? 'image/png' : 'image/jpeg' };
    }
  }
}

export async function ensureVariant(id: string, variant: Variant): Promise<{ file: string; contentType: string }> {
  const target = variantPath(id, variant);
  if (vfs.existsSync(target.file) || (await vfs.exists(target.file))) return target;
  const key = `${id}:${variant}`;
  let p = inflight.get(key);
  if (!p) {
    p = buildVariant(id, variant, target.file).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  await p;
  return target;
}

async function buildVariant(id: string, variant: Variant, out: string): Promise<void> {
  const r = row(id);
  if (variant === 'poster') {
    if (r.kind !== 'video') throw badRequest('Only videos have posters');
    await extractFrame(originalPath(r), Math.min(1, (r.duration ?? 0) / 2), out, 1600);
    return;
  }
  const source = r.kind === 'video' ? (await ensureVariant(id, 'poster')).file : originalPath(r);
  let img = sharp(source).rotate();
  if (variant === 'thumb') {
    img = img.resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 });
  } else {
    const max = variant === 'display-hq' ? 2600 : variant === 'docx' ? 1600 : 1800;
    img = img.resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true });
    img = out.endsWith('.png') ? img.png() : img.flatten({ background: '#ffffff' }).jpeg({ quality: 85 });
  }
  await img.toFile(out);
}

export function resumeProcessing() {
  db.prepare('UPDATE media SET processing = 0 WHERE processing = 1').run();
}

export async function deleteMediaFiles(id: string) {
  const r = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as MediaRow | undefined;
  if (!r) return;
  await vfs.rm(originalPath(r), { force: true });
  await vfs.rm(derivedDir(id), { recursive: true, force: true });
  db.prepare('DELETE FROM media WHERE id = ?').run(id);
}

export const ACCEPTED_UPLOADS = [...Object.keys(IMAGE_TYPES), ...Object.keys(VIDEO_TYPES)];

export async function migrateToObjectStorage(): Promise<{ moved: number; failed: number }> {
  throw badRequest('Object storage is not used by the USB version');
}

export function storageCounts(): { local: number; object: number } {
  return { local: (db.prepare('SELECT COUNT(*) AS n FROM media').get() as { n: number }).n, object: 0 };
}

export function allMediaFiles(): { file: string; location: StorageLocation }[] {
  return (db.prepare('SELECT * FROM media').all() as MediaRow[]).map((r) => ({ file: fileName(r), location: 'local' }));
}
