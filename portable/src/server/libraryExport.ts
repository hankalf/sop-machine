/**
 * "Export library" in the USB version: the same library file the server makes (manifest.json,
 * sop-machine.db, uploads/…), written straight to SOP Data/exports so a big library never has to
 * fit in memory, then downloaded from there.
 */
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { db } from '../../../server/src/db';
import { libraryFileName, libraryManifest } from '../../../server/src/services/library';
import * as vfs from '../runtime/vfs';
import { config } from './config';
import { exportSnapshotBytes } from './libraryIo';

const LIMIT = 4_000_000_000; // plain ZIP (no ZIP64) tops out at 4 GB

export async function exportLibrary(): Promise<{ path: string; name: string }> {
  const media = db.prepare('SELECT id, ext FROM media').all() as { id: string; ext: string }[];
  const files: { name: string; blob: Blob }[] = [];
  let total = 0;
  for (const m of media) {
    const name = `${m.id}.${m.ext}`;
    try {
      const blob = await vfs.getBlob(`${config.uploadsDir}/${name}`);
      files.push({ name, blob });
      total += blob.size;
    } catch {
      /* missing file: the restore reports it */
    }
  }
  if (total > LIMIT) throw new Error('The library is larger than 4 GB, too big for one file. Copy the whole "SOP Data" folder instead.');

  // Only the newest export is kept on the stick.
  await vfs.mkdir(config.exportsDir);
  for (const old of await vfs.readdir(config.exportsDir).catch(() => [] as string[])) if (/^sop-library-.*\.zip$/.test(old)) await vfs.rm(`${config.exportsDir}/${old}`, { force: true });

  const name = libraryFileName('usb');
  const path = `${config.exportsDir}/${name}`;
  const out = await vfs.openWriter(path);
  const queue: Uint8Array[] = [];
  let failed: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) failed = err;
    else queue.push(chunk);
  });
  const drain = async () => {
    if (failed) throw failed;
    while (queue.length) await out.write(queue.shift()!);
  };
  try {
    const add = async (entry: ZipDeflate | ZipPassThrough, data: Uint8Array) => {
      zip.add(entry);
      entry.push(data, true);
      await drain();
    };
    await add(new ZipDeflate('manifest.json', { level: 6 }), new TextEncoder().encode(JSON.stringify(libraryManifest('usb'), null, 2)));
    await add(new ZipDeflate('sop-machine.db', { level: 6 }), await exportSnapshotBytes());
    for (const f of files) {
      // Photos and videos are already compressed: stored as they are.
      const entry = new ZipPassThrough(`uploads/${f.name}`);
      zip.add(entry);
      const reader = f.blob.stream().getReader();
      let prev: Uint8Array | null = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (prev) entry.push(prev);
        prev = value;
        await drain();
      }
      entry.push(prev ?? new Uint8Array(0), true);
      await drain();
    }
    zip.end();
    await drain();
    await out.close();
  } catch (e) {
    await out.abort();
    throw e;
  }
  return { path, name };
}
