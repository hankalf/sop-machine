/**
 * Offline AI models live in the library folder on the stick ("SOP Data/AI models/<repo>/<file>"),
 * so they travel with the stick and work on any PC. They are downloaded once, from Hugging Face,
 * on a PC with internet.
 */
import * as vfs from '../runtime/vfs';
import { PACKS, packBytes, packById, type ModelPack } from './catalog';

export const MODELS_DIR = '/data/AI models';
const filePath = (pack: ModelPack, file: string) => `${MODELS_DIR}/${pack.repo}/${file}`;

export interface DownloadState {
  loaded: number;
  total: number;
  error: string | null;
  running: boolean;
}

const installed = new Set<string>();
const downloads = new Map<string, DownloadState & { abort: AbortController }>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

/** Called when a pack is installed or removed. */
export function onPacksChanged(f: () => void) {
  listeners.add(f);
  return () => listeners.delete(f);
}

async function isComplete(pack: ModelPack): Promise<boolean> {
  for (const [file, size] of pack.files) {
    try {
      if ((await vfs.stat(filePath(pack, file))).size !== size) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Look at what is on the stick (at start-up, and when the models page opens). */
export async function scanPacks(): Promise<void> {
  const before = [...installed].sort().join();
  for (const pack of PACKS) {
    if (downloads.get(pack.id)?.running) continue;
    if (await isComplete(pack)) installed.add(pack.id);
    else installed.delete(pack.id);
  }
  if ([...installed].sort().join() !== before) changed();
}

export const isInstalled = (id: string) => installed.has(id);
export const installedPacks = () => PACKS.filter((p) => installed.has(p.id));
export const downloadState = (id: string): DownloadState | null => {
  const d = downloads.get(id);
  return d ? { loaded: d.loaded, total: d.total, error: d.error, running: d.running } : null;
};

/** The pack's files as File objects (read lazily from the stick). */
export async function packFiles(pack: ModelPack): Promise<Record<string, Blob>> {
  const out: Record<string, Blob> = {};
  for (const [file] of pack.files) out[file] = await vfs.getBlob(filePath(pack, file));
  return out;
}

const CHUNK = 8 * 1024 * 1024;

async function downloadFile(pack: ModelPack, file: string, size: number, state: DownloadState & { abort: AbortController }) {
  const url = `https://huggingface.co/${pack.repo}/resolve/${pack.rev}/${file}`;
  const writer = await vfs.openWriter(filePath(pack, file));
  let got = 0;
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  const flush = async () => {
    if (!pendingBytes) return;
    const buf = new Uint8Array(pendingBytes);
    let o = 0;
    for (const c of pending) {
      buf.set(c, o);
      o += c.byteLength;
    }
    pending = [];
    pendingBytes = 0;
    await writer.write(buf);
  };
  try {
    // A dropped connection carries on where it stopped (Range request), a few times.
    for (let attempt = 0; got < size; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, { headers: got ? { Range: `bytes=${got}-` } : {}, signal: state.abort.signal, cache: 'no-store' });
      } catch (e) {
        if (state.abort.signal.aborted) throw e;
        if (attempt >= 4) throw new Error('Could not reach huggingface.co. Check the internet connection, or ask IT whether it is blocked.');
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      if (!res.ok || !res.body) throw new Error(`huggingface.co answered ${res.status} for ${file}.`);
      if (got && res.status !== 206) throw new Error('The download could not be resumed. Try again.');
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          pending.push(value);
          pendingBytes += value.byteLength;
          got += value.byteLength;
          state.loaded += value.byteLength;
          if (pendingBytes >= CHUNK) await flush();
        }
      } catch (e) {
        if (state.abort.signal.aborted) throw e;
        if (attempt >= 4) throw e;
      }
    }
    await flush();
    if (got !== size) throw new Error(`${file} came out the wrong size (${got} of ${size} bytes). Try again.`);
    await writer.close();
  } catch (e) {
    await writer.abort();
    throw e;
  }
}

/** Download a pack to the stick. Runs in the background; progress is in downloadState(). */
export function startDownload(id: string) {
  const pack = packById(id);
  if (!pack) throw new Error('Unknown model');
  if (downloads.get(id)?.running) return;
  const state = { loaded: 0, total: packBytes(pack), error: null as string | null, running: true, abort: new AbortController() };
  downloads.set(id, state);
  void (async () => {
    try {
      for (const [file, size] of pack.files) {
        try {
          if ((await vfs.stat(filePath(pack, file))).size === size) {
            state.loaded += size;
            continue;
          }
        } catch {
          /* not there yet */
        }
        await downloadFile(pack, file, size, state);
      }
      installed.add(id);
      downloads.delete(id);
      changed();
    } catch (e) {
      state.error = state.abort.signal.aborted ? null : e instanceof Error ? e.message : String(e);
      state.running = false;
      if (!state.error) downloads.delete(id);
      if ((e as { name?: string }).name === 'QuotaExceededError') state.error = 'The USB stick is full. Free some space or use a bigger stick.';
    }
  })();
}

export function cancelDownload(id: string) {
  downloads.get(id)?.abort.abort();
}

export async function removePack(id: string) {
  const pack = packById(id);
  if (!pack) return;
  cancelDownload(id);
  await vfs.rm(`${MODELS_DIR}/${pack.repo}`, { recursive: true, force: true });
  // Remove the owner folder too when it is empty.
  const owner = `${MODELS_DIR}/${pack.repo.split('/')[0]}`;
  if (!(await vfs.readdir(owner).catch(() => ['x'])).length) await vfs.rm(owner, { recursive: true, force: true });
  installed.delete(id);
  downloads.delete(id);
  changed();
}
