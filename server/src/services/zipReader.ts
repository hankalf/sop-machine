/**
 * Reads a .zip by random access (central directory first), so a library backup of any size can be
 * restored without loading it into memory. The same code runs on the server (file on disk) and in
 * the USB version (a File the user picked). Handles stored and deflated entries and ZIP64.
 */
import { Inflate } from 'fflate';
import { badRequest } from '../util';

export interface RandomAccess {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  /** Offset of the entry's local header. */
  offset: number;
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 0x100000000;

const notZip = () => badRequest('This is not a SOP Machine library file (.zip), or it is damaged.');

export async function readZipDirectory(src: RandomAccess): Promise<ZipEntry[]> {
  // End of central directory: in the last 64 KB + 22 bytes.
  const tailLen = Math.min(src.size, 65_557);
  const tail = await src.read(src.size - tailLen, tailLen);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw notZip();
  let count = u16(tail, eocd + 10);
  let cdSize = u32(tail, eocd + 12);
  let cdOffset = u32(tail, eocd + 16);
  // ZIP64 locator sits just before the EOCD.
  if ((count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) && eocd >= 20 && u32(tail, eocd - 20) === 0x07064b50) {
    const z64 = await src.read(u64(tail, eocd - 20 + 8), 56);
    if (u32(z64, 0) !== 0x06064b50) throw notZip();
    count = u64(z64, 32);
    cdSize = u64(z64, 40);
    cdOffset = u64(z64, 48);
  }
  if (cdOffset + cdSize > src.size) throw notZip();
  const cd = await src.read(cdOffset, cdSize);
  const entries: ZipEntry[] = [];
  const dec = new TextDecoder();
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (u32(cd, p) !== 0x02014b50) throw notZip();
    const flags = u16(cd, p + 8);
    const method = u16(cd, p + 10);
    let compressedSize = u32(cd, p + 20);
    let size = u32(cd, p + 24);
    const nameLen = u16(cd, p + 28);
    const extraLen = u16(cd, p + 30);
    const commentLen = u16(cd, p + 32);
    let offset = u32(cd, p + 42);
    const name = dec.decode(cd.subarray(p + 46, p + 46 + nameLen));
    // ZIP64 extra field: the 0xffffffff values, in order.
    let e = p + 46 + nameLen;
    const end = e + extraLen;
    while (e + 4 <= end) {
      const id = u16(cd, e);
      const len = u16(cd, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) (size = u64(cd, q)), (q += 8);
        if (compressedSize === 0xffffffff) (compressedSize = u64(cd, q)), (q += 8);
        if (offset === 0xffffffff) offset = u64(cd, q);
      }
      e += 4 + len;
    }
    if (flags & 1) throw badRequest('Password-protected zip files cannot be restored.');
    entries.push({ name, method, compressedSize, size, offset });
    p = end + commentLen;
  }
  return entries;
}

const CHUNK = 4 * 1024 * 1024;

/** Streams one entry's contents to `onChunk`. */
export async function extractEntry(src: RandomAccess, entry: ZipEntry, onChunk: (chunk: Uint8Array) => Promise<void> | void): Promise<void> {
  const head = await src.read(entry.offset, 30);
  if (u32(head, 0) !== 0x04034b50) throw notZip();
  let pos = entry.offset + 30 + u16(head, 26) + u16(head, 28);
  const stop = pos + entry.compressedSize;
  if (entry.method === 0) {
    for (; pos < stop; pos += CHUNK) await onChunk(await src.read(pos, Math.min(CHUNK, stop - pos)));
    return;
  }
  if (entry.method !== 8) throw badRequest(`${entry.name} uses a compression method this app cannot read.`);
  const out: Uint8Array[] = [];
  const inflate = new Inflate((data) => {
    out.push(data);
  });
  let written = 0;
  for (; pos < stop; pos += CHUNK) {
    const len = Math.min(CHUNK, stop - pos);
    inflate.push(await src.read(pos, len), pos + len >= stop);
    for (const c of out.splice(0)) {
      written += c.length;
      await onChunk(c);
    }
  }
  if (written !== entry.size) throw badRequest(`${entry.name} in the library file is damaged.`);
}

/** A whole (small) entry as bytes. */
export async function readEntry(src: RandomAccess, entry: ZipEntry): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  await extractEntry(src, entry, (c) => {
    parts.push(c);
  });
  const out = new Uint8Array(parts.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of parts) (out.set(c, o), (o += c.length));
  return out;
}
