/**
 * Start screen for the USB version. Picks the data folder (remembered for next time), makes sure
 * only one tab has the library open, opens sop-machine.db with sql.js, then loads the app.
 */
import initSqlJs from 'sql.js';
import wasmBase64 from '../../node_modules/sql.js/dist/sql-wasm.wasm?base64';
import type { BootState } from './runtime/bootState';
import { folderFromFiles } from './runtime/readOnlyFolder';

const DATA_FOLDER = 'SOP Data';
const DB_FILE = 'sop-machine.db';
const IDB = 'sop-machine';

type Handle = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: 'readwrite' }) => Promise<PermissionState>;
};

declare global {
  interface Window {
    showDirectoryPicker?: (opts?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    /** Tests supply a folder here instead of the native folder picker. */
    __SOP_TEST_DIR?: () => Promise<FileSystemDirectoryHandle>;
  }
}

// ---------------------------------------------------------------------------
// Remembering the folder (IndexedDB can store folder handles)
// ---------------------------------------------------------------------------

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('boot');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function remembered(): Promise<Handle | null> {
  try {
    const db = await idb();
    return await new Promise((resolve) => {
      const r = db.transaction('boot').objectStore('boot').get('dir');
      r.onsuccess = () => resolve((r.result as Handle) ?? null);
      r.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}
async function remember(h: FileSystemDirectoryHandle) {
  try {
    const db = await idb();
    db.transaction('boot', 'readwrite').objectStore('boot').put(h, 'dir');
  } catch {
    /* the folder will be asked for again next time */
  }
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

const CSS = `
#boot{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;background:#f1f5f9;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f172a}
#boot .card{width:100%;max-width:480px;background:#fff;border-radius:16px;box-shadow:0 10px 40px rgba(15,23,42,.12);padding:28px}
#boot h1{margin:0 0 4px;font-size:22px;letter-spacing:-.01em}
#boot .lead{margin:0 0 20px;color:#475569}
#boot .btn{display:block;width:100%;box-sizing:border-box;border:0;border-radius:10px;padding:12px 16px;font:600 15px system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;margin-top:10px;text-align:center}
#boot .primary{background:#1e3a8a;color:#fff}
#boot .primary:hover{background:#1e40af}
#boot .secondary{background:#fff;color:#1e293b;box-shadow:inset 0 0 0 1px #cbd5e1}
#boot .secondary:hover{background:#f8fafc}
#boot .note{margin-top:16px;font-size:13px;color:#64748b}
#boot .warn{margin:0 0 14px;padding:10px 12px;border-radius:10px;background:#fef3c7;color:#78350f;font-size:14px}
#boot .err{margin:0 0 14px;padding:10px 12px;border-radius:10px;background:#fee2e2;color:#7f1d1d;font-size:14px}
#boot label{display:block;font-size:13px;font-weight:600;color:#334155;margin:4px 0 6px}
#boot input{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;font:15px system-ui,-apple-system,"Segoe UI",sans-serif}
#boot input:focus{outline:2px solid #1e3a8a;outline-offset:0;border-color:#1e3a8a}
#boot code{background:#f1f5f9;border-radius:4px;padding:0 4px}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props) as HTMLElementTagNameMap[K];
  for (const c of children) e.append(c);
  return e;
}

let root: HTMLElement;
function screen(...children: (Node | string)[]) {
  root.replaceChildren(el('div', { className: 'card' }, el('h1', { textContent: 'SOP Machine' }), ...children));
}
const button = (text: string, onclick: () => void, primary = true) => el('button', { className: `btn ${primary ? 'primary' : 'secondary'}`, textContent: text, onclick, type: 'button' });
const lead = (text: string) => el('p', { className: 'lead', textContent: text });
const note = (text: string) => el('p', { className: 'note', textContent: text });

function showError(message: string, retry: () => void) {
  screen(el('p', { className: 'err', textContent: message }), button('Try again', retry), button('Choose a different folder', () => void pick(), false));
}

// ---------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------

async function hasFile(dir: FileSystemDirectoryHandle, name: string) {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

async function entries(dir: FileSystemDirectoryHandle): Promise<string[]> {
  const out: string[] = [];
  for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) out.push(name);
  return out;
}

async function ensurePermission(h: Handle): Promise<boolean> {
  if (!h.queryPermission) return true;
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
  return (await h.requestPermission?.({ mode: 'readwrite' })) === 'granted';
}

/** Someone picked the stick itself (or the folder above the data folder): use "SOP Data" inside it. */
async function resolveDataFolder(dir: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle> {
  if (await hasFile(dir, DB_FILE)) return dir;
  try {
    const inner = await dir.getDirectoryHandle(DATA_FOLDER);
    if ((await hasFile(inner, DB_FILE)) || (await hasFile(dir, 'Open SOP Machine.html'))) return inner;
  } catch {
    /* no data folder inside */
  }
  return dir;
}

async function pick() {
  try {
    const picked = window.__SOP_TEST_DIR ? await window.__SOP_TEST_DIR() : await window.showDirectoryPicker!({ id: 'sop-machine-data', mode: 'readwrite' });
    await openFolder(await resolveDataFolder(picked), true);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return; // closed the picker
    if (e instanceof DOMException && (e.name === 'SecurityError' || e.name === 'NotAllowedError')) {
      screen(
        el('p', { className: 'err', textContent: 'This browser is not allowed to save to folders. That is usually a company IT setting (the File System Access policy).' }),
        lead('You can still open the library read-only to read, search and print SOPs. To edit, ask IT to allow saving to folders for files opened from a USB stick, or use the server version.'),
        button('Open read-only', () => openReadOnly()),
        button('Try again', () => void pick(), false),
      );
      return;
    }
    showError(e instanceof Error ? e.message : String(e), () => void pick());
  }
}

async function openFolder(dir: FileSystemDirectoryHandle, fresh: boolean) {
  if (!(await ensurePermission(dir as Handle))) {
    showError(`SOP Machine needs permission to save to "${dir.name}". Click Try again and choose "Allow" (or "Edit files").`, () => void openFolder(dir, fresh));
    return;
  }
  let names: string[];
  try {
    names = await entries(dir);
  } catch {
    showError(`Cannot find the folder "${dir.name}". If the USB stick is plugged in, choose the "${DATA_FOLDER}" folder on it again.`, () => void openFolder(dir, fresh));
    return;
  }
  if (names.includes(DB_FILE) && (await hasFile(dir, DB_FILE))) return start(dir, false, '');
  if (!fresh) {
    // A remembered folder without a library is not where we left it: never start a new one there silently.
    showError(`There is no SOP library in "${dir.name}" any more. Choose the "${DATA_FOLDER}" folder on the USB stick.`, () => void openFolder(dir, fresh));
    return;
  }
  // No library here yet.
  const others = names.filter((n) => !n.startsWith('.') && n !== 'README.txt');
  const name = el('input', { type: 'text', placeholder: 'e.g. Maria Lopez', autocomplete: 'name' });
  name.value = localStorage.getItem('sop-machine:name') ?? '';
  screen(
    lead(`Start a new SOP library in "${dir.name}"?`),
    ...(others.length ? [el('p', { className: 'warn', textContent: `This folder already has ${others.length} other item${others.length === 1 ? '' : 's'} in it. SOP Machine will add its files next to them. If you meant to open an existing library, choose its folder instead.` })] : []),
    el('label', { textContent: 'Your name (shown as the author of new SOPs)', htmlFor: 'sop-name' }),
    Object.assign(name, { id: 'sop-name' }),
    button('Create library', () => {
      try {
        localStorage.setItem('sop-machine:name', name.value.trim());
      } catch {
        /* fine */
      }
      void start(dir, true, name.value.trim());
    }),
    button('Choose a different folder', () => void pick(), false),
  );
  if (fresh) name.focus();
}

let sqlPromise: ReturnType<typeof initSqlJs> | null = null;
function sql() {
  if (!sqlPromise) {
    const bin = atob(wasmBase64);
    const wasmBinary = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) wasmBinary[i] = bin.charCodeAt(i);
    sqlPromise = initSqlJs({ wasmBinary: wasmBinary.buffer });
  }
  return sqlPromise;
}

/**
 * Read-only: the folder comes from an ordinary folder field, which every browser has. The browser
 * may call it "upload", but the files never leave the PC.
 */
function openReadOnly() {
  const input = el('input', { type: 'file', multiple: true });
  input.setAttribute('webkitdirectory', '');
  input.style.display = 'none';
  input.onchange = () => {
    const files = input.files;
    input.remove();
    if (!files?.length) return;
    const dir = folderFromFiles(files, DB_FILE);
    if (!dir) {
      screen(
        el('p', { className: 'err', textContent: 'There is no SOP library in that folder.' }),
        lead(`Choose the "${DATA_FOLDER}" folder on the USB stick (next to "Open SOP Machine.html").`),
        button('Choose again', () => openReadOnly()),
      );
      return;
    }
    void start(dir, false, '', true);
  };
  document.body.appendChild(input);
  input.click();
}

async function start(dir: FileSystemDirectoryHandle, isNew: boolean, userName: string, readOnly = false) {
  screen(lead(`Opening "${dir.name}"…`));
  try {
    const SQL = await sql();
    let bytes: Uint8Array | undefined;
    if (!isNew) bytes = new Uint8Array(await (await (await dir.getFileHandle(DB_FILE)).getFile()).arrayBuffer());
    const db = new SQL.Database(bytes);
    if (bytes) {
      const ok = db.exec('PRAGMA quick_check')[0]?.values[0]?.[0];
      if (ok !== 'ok') throw new Error(`The library file looks damaged (${String(ok).slice(0, 80)}). Daily copies are in the "backups" folder: copy the newest one over sop-machine.db.`);
    }
    db.exec('PRAGMA foreign_keys = ON');
    if (!readOnly) await remember(dir);
    const state: BootState = { dir, folderName: dir.name, db, openDatabase: (b) => new SQL.Database(b), dbBytes: bytes?.length ?? 0, isNew, userName, readOnly };
    window.__SOP_BOOT = state;
    loadApp();
  } catch (e) {
    showError(e instanceof Error ? e.message : String(e), () => void start(dir, isNew, userName));
  }
}

function loadApp() {
  screen(lead('Loading…'));
  const base = (document.currentScript as HTMLScriptElement | null)?.src ?? document.querySelector<HTMLScriptElement>('script[src$="boot.js"]')?.src ?? 'app/boot.js';
  const dir = base.slice(0, base.lastIndexOf('/') + 1);
  const css = el('link', { rel: 'stylesheet', href: `${dir}sop-machine.css` });
  document.head.appendChild(css);
  const script = el('script', { src: `${dir}sop-machine.js` });
  script.onerror = () => showError('The app files are missing. Copy the whole "SOP Machine" folder to the USB stick again.', () => location.reload());
  document.body.appendChild(script);
}

async function main() {
  document.head.appendChild(el('style', { textContent: CSS }));
  root = document.getElementById('boot') ?? document.body.appendChild(el('div', { id: 'boot' }));

  if (!window.showDirectoryPicker && !window.__SOP_TEST_DIR) {
    screen(
      el('p', { className: 'warn', textContent: 'This browser cannot save to the USB stick, so SOP Machine opens read-only here: you can read, search and print SOPs, but not change them.' }),
      button(`Open the "${DATA_FOLDER}" folder (read-only)`, () => openReadOnly()),
      note('The browser may ask whether to "upload" the files: nothing leaves this PC. To edit SOPs, open "Open SOP Machine.html" in Microsoft Edge or Google Chrome (right-click it, Open with).'),
    );
    return;
  }

  // One tab at a time: two tabs saving the same library would overwrite each other.
  const locks = navigator.locks;
  if (locks) {
    const got = await new Promise<boolean>((resolve) => {
      void locks.request('sop-machine-library', { ifAvailable: true }, (lock) => {
        resolve(!!lock);
        return lock ? new Promise<void>(() => {}) : undefined; // hold until the tab closes
      });
    });
    if (!got) {
      screen(el('p', { className: 'warn', textContent: 'SOP Machine is already open in another tab or window.' }), lead('Switch to that tab, or close it and then click Try again.'), button('Try again', () => location.reload()));
      return;
    }
  }

  const saved = window.__SOP_TEST_DIR ? null : await remembered();
  if (saved) {
    screen(
      lead('Write, design and print your SOPs. Everything is saved on this USB stick.'),
      button(`Open "${saved.name}"`, () => void openFolder(saved, false)),
      button('Choose a different folder', () => void pick(), false),
      button('Open read-only (read and print only)', () => openReadOnly(), false),
      note('If the button does nothing, the USB stick may have a different drive letter today: choose the folder again.'),
    );
    return;
  }
  screen(
    lead('Write, design and print your SOPs. Everything is saved on this USB stick.'),
    button('Choose the data folder', () => void pick()),
    note(`Pick the "${DATA_FOLDER}" folder on the USB stick (it is next to "Open SOP Machine.html"). The browser will ask to let this page edit files there: choose "Edit files" or "Allow".`),
  );
}

void main();
