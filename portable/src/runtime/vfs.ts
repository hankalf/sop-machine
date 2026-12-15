/**
 * A small file system over the data folder the person picked (File System Access API).
 * Paths look like the server's: /data/uploads/abc.jpg. /data/tmp lives in memory only, so
 * scratch files never touch the USB stick.
 */
import { Buffer } from 'buffer';
import { bootState } from './bootState';

export const ROOT = '/data';
const TMP = '/data/tmp';

type Data = string | Uint8Array | ArrayBuffer | Blob | DataView;

const memFiles = new Map<string, Blob>();
const memDirs = new Set<string>([TMP]);
const known = new Map<string, number>(); // files on the stick we have seen or written -> size
const dirCache = new Map<string, FileSystemDirectoryHandle>();
const urls = new Map<string, string>();

export class FsError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
const enoent = (p: string) => new FsError('ENOENT', `ENOENT: no such file or directory, '${p}'`);

export function norm(p: string): string {
  const parts: string[] = [];
  for (const s of p.replace(/\\/g, '/').split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') parts.pop();
    else parts.push(s);
  }
  return `/${parts.join('/')}`;
}
const isTmp = (p: string) => p === TMP || p.startsWith(`${TMP}/`);
function segments(p: string): string[] {
  if (p !== ROOT && !p.startsWith(`${ROOT}/`)) throw enoent(p);
  return p.slice(ROOT.length).split('/').filter(Boolean);
}
const notFound = (e: unknown) => e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');

async function dirHandle(segs: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
  const key = segs.join('/');
  const cached = dirCache.get(key);
  if (cached) return cached;
  let d = bootState().dir;
  for (let i = 0; i < segs.length; i++) {
    const k = segs.slice(0, i + 1).join('/');
    d = dirCache.get(k) ?? (await d.getDirectoryHandle(segs[i], { create }));
    dirCache.set(k, d);
  }
  return d;
}

async function fileHandle(p: string, create: boolean): Promise<FileSystemFileHandle> {
  const segs = segments(p);
  const name = segs.pop();
  if (!name) throw new FsError('EISDIR', `EISDIR: ${p}`);
  try {
    return await (await dirHandle(segs, create)).getFileHandle(name, { create });
  } catch (e) {
    if (notFound(e)) throw enoent(p);
    throw e;
  }
}

function toBlob(data: Data, type = ''): Blob {
  if (data instanceof Blob) return data;
  if (typeof data === 'string') return new Blob([data], { type });
  if (data instanceof DataView) return new Blob([new Uint8Array(data.buffer, data.byteOffset, data.byteLength) as BlobPart], { type });
  return new Blob([(data instanceof Uint8Array ? data : new Uint8Array(data)) as BlobPart], { type });
}

function forgetUrl(p: string) {
  const u = urls.get(p);
  if (u) {
    URL.revokeObjectURL(u);
    urls.delete(p);
  }
}

export async function getBlob(path: string): Promise<Blob> {
  const p = norm(path);
  if (isTmp(p)) {
    const b = memFiles.get(p);
    if (!b) throw enoent(p);
    return b;
  }
  const f = await (await fileHandle(p, false)).getFile();
  known.set(p, f.size);
  return f;
}

export async function readFile(path: string, enc?: BufferEncoding | { encoding?: BufferEncoding | null } | null): Promise<Buffer | string> {
  const encoding = typeof enc === 'string' ? enc : enc?.encoding ?? undefined;
  const buf = Buffer.from(await (await getBlob(path)).arrayBuffer());
  return encoding ? buf.toString(encoding) : buf;
}

export async function writeFile(path: string, data: Data): Promise<void> {
  const p = norm(path);
  const blob = toBlob(data);
  forgetUrl(p);
  if (isTmp(p)) {
    memFiles.set(p, blob);
    return;
  }
  const w = await (await fileHandle(p, true)).createWritable();
  await w.write(blob);
  await w.close();
  known.set(p, blob.size);
}

/**
 * Write a big file in pieces (model downloads). Nothing replaces the old file until close();
 * an abandoned writer leaves the old file as it was.
 */
export async function openWriter(path: string): Promise<{ write: (chunk: Uint8Array) => Promise<void>; close: () => Promise<void>; abort: () => Promise<void> }> {
  const p = norm(path);
  if (isTmp(p)) throw new FsError('EPERM', 'Big files cannot be written to the temporary folder');
  forgetUrl(p);
  const w = await (await fileHandle(p, true)).createWritable();
  let size = 0;
  return {
    write: async (chunk) => {
      await w.write(chunk as BlobPart);
      size += chunk.byteLength;
    },
    close: async () => {
      await w.close();
      known.set(p, size);
    },
    abort: async () => {
      await w.abort().catch(() => undefined);
    },
  };
}

export async function mkdir(path: string, _opts?: unknown): Promise<void> {
  const p = norm(path);
  if (isTmp(p)) {
    memDirs.add(p);
    return;
  }
  await dirHandle(segments(p), true);
}

export async function rm(path: string, opts: { recursive?: boolean; force?: boolean } = {}): Promise<void> {
  const p = norm(path);
  if (isTmp(p)) {
    const had = memFiles.delete(p) || memDirs.delete(p);
    for (const k of [...memFiles.keys()]) if (k.startsWith(`${p}/`)) memFiles.delete(k);
    for (const k of [...memDirs]) if (k.startsWith(`${p}/`)) memDirs.delete(k);
    if (p === TMP) memDirs.add(TMP);
    if (!had && !opts.force) throw enoent(p);
    return;
  }
  const segs = segments(p);
  const name = segs.pop();
  if (!name) throw new FsError('EPERM', 'Cannot remove the data folder itself');
  try {
    await (await dirHandle(segs, false)).removeEntry(name, { recursive: !!opts.recursive });
  } catch (e) {
    if (!(notFound(e) && opts.force)) throw notFound(e) ? enoent(p) : e;
  }
  forgetUrl(p);
  known.delete(p);
  for (const k of [...dirCache.keys()]) if (`/data/${k}` === p || `/data/${k}`.startsWith(`${p}/`)) dirCache.delete(k);
}

export interface Stats {
  size: number;
  mtimeMs: number;
  mtime: Date;
  isFile: () => boolean;
  isDirectory: () => boolean;
}
const stats = (size: number, mtimeMs: number, dir: boolean): Stats => ({ size, mtimeMs, mtime: new Date(mtimeMs), isFile: () => !dir, isDirectory: () => dir });

export async function stat(path: string): Promise<Stats> {
  const p = norm(path);
  if (isTmp(p)) {
    const b = memFiles.get(p);
    if (b) return stats(b.size, Date.now(), false);
    if (memDirs.has(p)) return stats(0, Date.now(), true);
    throw enoent(p);
  }
  try {
    const f = await (await fileHandle(p, false)).getFile();
    known.set(p, f.size);
    return stats(f.size, f.lastModified, false);
  } catch (e) {
    if (!(e instanceof FsError) || e.code !== 'ENOENT') {
      if (!(e instanceof DOMException)) throw e;
    }
  }
  try {
    await dirHandle(segments(p), false);
    return stats(0, Date.now(), true);
  } catch {
    throw enoent(p);
  }
}

export interface Dirent {
  name: string;
  isFile: () => boolean;
  isDirectory: () => boolean;
}
const dirent = (name: string, dir: boolean): Dirent => ({ name, isFile: () => !dir, isDirectory: () => dir });

export async function readdir(path: string): Promise<string[]>;
export async function readdir(path: string, opts: { withFileTypes: true }): Promise<Dirent[]>;
export async function readdir(path: string, opts?: { withFileTypes?: boolean }): Promise<string[] | Dirent[]> {
  const p = norm(path);
  const typed = !!opts?.withFileTypes;
  if (isTmp(p)) {
    const found = new Map<string, boolean>();
    for (const k of memFiles.keys()) if (k.startsWith(`${p}/`)) found.set(k.slice(p.length + 1).split('/')[0], k.slice(p.length + 1).includes('/'));
    for (const k of memDirs) if (k.startsWith(`${p}/`)) found.set(k.slice(p.length + 1).split('/')[0], true);
    return typed ? [...found].map(([n, d]) => dirent(n, d)) : [...found.keys()];
  }
  let d: FileSystemDirectoryHandle;
  try {
    d = await dirHandle(segments(p), false);
  } catch {
    throw enoent(p);
  }
  const out: Dirent[] = [];
  for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) out.push(dirent(name, h.kind === 'directory'));
  return typed ? out : out.map((e) => e.name);
}

export async function copyFile(from: string, to: string) {
  await writeFile(to, await getBlob(from));
}

export async function rename(from: string, to: string) {
  await copyFile(from, to);
  await rm(from, { force: true });
}

export async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Object URL for a file, cached until the file changes. */
export async function objectUrl(path: string): Promise<string> {
  const p = norm(path);
  const cached = urls.get(p);
  if (cached) return cached;
  const u = URL.createObjectURL(await getBlob(p));
  urls.set(p, u);
  return u;
}

// ---- Synchronous view (only what the server code needs) ----

export function existsSync(path: string): boolean {
  const p = norm(path);
  if (isTmp(p)) return memFiles.has(p) || memDirs.has(p);
  return known.has(p);
}
export function knownSize(path: string): number | null {
  return known.get(norm(path)) ?? null;
}
export function noteKnown(path: string, size: number) {
  known.set(norm(path), size);
}
export function readdirSync(path: string): string[] {
  const p = norm(path);
  if (!isTmp(p)) return [];
  const names = new Set<string>();
  for (const k of [...memFiles.keys(), ...memDirs]) if (k.startsWith(`${p}/`)) names.add(k.slice(p.length + 1).split('/')[0]);
  return [...names];
}
export function rmSync(path: string, opts?: { recursive?: boolean; force?: boolean }) {
  const p = norm(path);
  if (isTmp(p)) void rm(p, { ...opts, force: true });
}
