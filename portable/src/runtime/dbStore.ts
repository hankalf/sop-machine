/**
 * Saves the in-memory database back to sop-machine.db in the data folder, shortly after each
 * change. Writes go through createWritable(), which replaces the file only once the new copy is
 * complete, so pulling the stick mid-save leaves the previous version intact. The first save of
 * each day also keeps a dated copy in backups/ (the last 7 are kept).
 */
import { bootState } from './bootState';
import { noteKnown } from './vfs';

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error';

export const tx = { depth: 0 };
let dirty = false;
let saving: Promise<void> | null = null;
let timer: number | undefined;
let firstDirtyAt = 0;
let status: SaveStatus = 'saved';
let lastError = '';
let backedUp = false;
const listeners = new Set<(s: SaveStatus, error: string) => void>();

function emit(s: SaveStatus, err = '') {
  status = s;
  lastError = err;
  for (const l of listeners) l(s, err);
}

export function onSaveStatus(cb: (s: SaveStatus, error: string) => void) {
  listeners.add(cb);
  cb(status, lastError);
  return () => void listeners.delete(cb);
}
export const saveStatus = () => status;
export const hasUnsavedChanges = () => dirty || saving !== null;

export function markDirty() {
  if (bootState().readOnly) return; // nothing is saved in read-only mode
  if (!dirty) firstDirtyAt = Date.now();
  dirty = true;
  if (status !== 'saving') emit('pending');
  schedule(400);
}

function schedule(ms: number) {
  window.clearTimeout(timer);
  // Keep saving at least every few seconds while edits keep coming.
  const wait = Math.max(0, Math.min(ms, 3000 - (Date.now() - firstDirtyAt)));
  timer = window.setTimeout(() => void flush(), wait);
}

async function backupOnce() {
  if (backedUp) return;
  backedUp = true;
  const b = bootState();
  if (b.isNew) return;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const src = await (await b.dir.getFileHandle('sop-machine.db')).getFile();
    const backups = await b.dir.getDirectoryHandle('backups', { create: true });
    const name = `sop-machine-${today}.db`;
    try {
      await backups.getFileHandle(name);
      return; // already have today's copy
    } catch {
      /* make one */
    }
    const w = await (await backups.getFileHandle(name, { create: true })).createWritable();
    await w.write(src);
    await w.close();
    const names: string[] = [];
    for await (const n of (backups as unknown as { keys(): AsyncIterable<string> }).keys()) if (/^sop-machine-\d{4}-\d{2}-\d{2}\.db$/.test(n)) names.push(n);
    for (const old of names.sort().slice(0, -7)) await backups.removeEntry(old).catch(() => {});
  } catch (e) {
    console.warn('Could not keep a daily backup copy', e);
  }
}

export async function flush(): Promise<void> {
  if (saving) await saving;
  if (!dirty) return;
  if (tx.depth > 0) return schedule(100);
  dirty = false;
  saving = (async () => {
    emit('saving');
    try {
      const b = bootState();
      await backupOnce();
      const bytes = b.db.export();
      b.db.exec('PRAGMA foreign_keys = ON'); // export() reopens the database, which resets pragmas
      const w = await (await b.dir.getFileHandle('sop-machine.db', { create: true })).createWritable();
      await w.write(bytes as Uint8Array<ArrayBuffer>);
      await w.close();
      b.isNew = false;
      noteKnown('/data/sop-machine.db', bytes.length);
      emit(dirty ? 'pending' : 'saved');
    } catch (e) {
      dirty = true;
      const msg = e instanceof Error ? e.message : String(e);
      emit('error', /NotAllowed|permission/i.test(msg) ? 'The browser no longer has permission to write to the data folder.' : msg.includes('NotFound') ? 'The data folder is missing. Is the USB stick still plugged in?' : msg);
      firstDirtyAt = Date.now();
      schedule(5000);
    }
  })();
  try {
    await saving;
  } finally {
    saving = null;
  }
  if (dirty && status !== 'error') schedule(400);
}

export function installSaveGuards() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush();
  });
  window.addEventListener('beforeunload', (e) => {
    if (!hasUnsavedChanges()) return;
    void flush();
    e.preventDefault();
    e.returnValue = '';
  });
}
