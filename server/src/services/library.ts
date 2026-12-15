/**
 * The whole library as one file, shared by the server and the USB version. A library file is a
 * .zip holding manifest.json, sop-machine.db and uploads/<media files>, so either version can
 * restore the other's: a USB library can move to the server and back.
 *
 * Restoring replaces the SOPs, templates, settings and records with the file's, but keeps the
 * people who can sign in here (and this copy's keys and offline AI choice).
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { db, MIGRATIONS } from '../db';
import { badRequest } from '../util';
import { fileAccess, openDatabaseFile, openFileWriter, safetyCopy } from './libraryIo';
import { reloadSettings } from './settings';
import { extractEntry, readEntry, readZipDirectory } from './zipReader';

export type Edition = 'server' | 'usb';

export interface LibraryManifest {
  app: 'sop-machine';
  format: 1;
  edition: Edition;
  exportedAt: string;
  schemaVersion: number;
  counts: { sops: number; media: number; templates: number };
}

/** The database inside a backup, opened on its own. */
export interface SourceDb {
  exec(sql: string): void;
  all(sql: string, params?: unknown[]): Record<string, unknown>[];
  close(): void;
}

export interface RestoreResult {
  counts: { sops: number; media: number; templates: number; users: number };
  /** Media whose file was not in the backup. */
  missingFiles: number;
  /** Where the library from before the restore was saved, relative to the data folder. */
  safetyCopy: string;
  from: Edition | null;
}

/** Meta keys that belong to this copy, not the library: never taken from a file, never exported. */
export const LOCAL_META = /^(secret:|session_secret$|offline_ai$)/;
export const LOCAL_META_SQL = "key LIKE 'secret:%' OR key IN ('session_secret', 'offline_ai')";

const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;

export function libraryManifest(edition: Edition): LibraryManifest {
  return {
    app: 'sop-machine',
    format: 1,
    edition,
    exportedAt: new Date().toISOString(),
    schemaVersion: MIGRATIONS.length,
    counts: { sops: count('sops'), media: count('media'), templates: count('templates') },
  };
}

export const libraryFileName = (edition: Edition) => `sop-library-${edition === 'usb' ? 'usb-' : ''}${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.zip`;

const MEDIA_FILE = /^uploads\/([A-Za-z0-9_-]+\.[A-Za-z0-9]{1,10})$/;
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const USER_COLUMN = /(^|_)user_id$|^(created|updated|approved|recorded|resolved)_by$/;

export async function restoreLibrary(file: string, here: Edition): Promise<RestoreResult> {
  const src = await fileAccess(file);
  try {
    const entries = await readZipDirectory(src);
    const byName = new Map(entries.map((e) => [e.name, e]));
    const dbEntry = byName.get('sop-machine.db');
    if (!dbEntry) throw badRequest('This zip has no sop-machine.db in it, so it is not a SOP Machine library file.');
    let manifest: Partial<LibraryManifest> | null = null;
    const m = byName.get('manifest.json');
    if (m) {
      try {
        manifest = JSON.parse(new TextDecoder().decode(await readEntry(src, m))) as Partial<LibraryManifest>;
      } catch {
        manifest = null;
      }
    }
    const source = await openDatabaseFile(await readEntry(src, dbEntry));
    try {
      upgrade(source);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const saved = await safetyCopy(`before-restore-${stamp}.db`);
      const oldFiles = mediaFiles();

      // Files first: a failure here leaves the current library as it was.
      const inZip = new Set<string>();
      for (const e of entries) {
        const name = MEDIA_FILE.exec(e.name)?.[1];
        if (!name) continue;
        const w = await openFileWriter(path.join(config.uploadsDir, name));
        try {
          await extractEntry(src, e, (c) => w.write(c));
          await w.close();
        } catch (err) {
          await w.abort();
          throw err;
        }
        inZip.add(name);
      }

      copyTables(source, manifest?.edition === 'usb' && here === 'server');
      reloadSettings();

      // Tidy up: files only the old library used, and cached picture sizes (rebuilt when needed).
      const nowFiles = mediaFiles();
      for (const [name, storage] of oldFiles) if (!nowFiles.has(name) && storage === 'local') await fsp.rm(path.join(config.uploadsDir, name), { force: true });
      await fsp.rm(config.derivedDir, { recursive: true, force: true });
      await fsp.mkdir(config.derivedDir, { recursive: true });
      let missingFiles = 0;
      for (const name of nowFiles.keys()) {
        if (inZip.has(name)) continue;
        if (!(await fsp.stat(path.join(config.uploadsDir, name)).catch(() => null))) missingFiles++;
      }
      return {
        counts: { sops: count('sops'), media: count('media'), templates: count('templates'), users: count('users') },
        missingFiles,
        safetyCopy: saved,
        from: manifest?.edition ?? null,
      };
    } finally {
      source.close();
    }
  } finally {
    await src.close();
  }
}

/** Brings the backup's database up to this version's schema. */
function upgrade(source: SourceDb) {
  const tables = new Set(source.all("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => String(r.name)));
  if (!['schema_version', 'sops', 'users', 'meta', 'media'].every((t) => tables.has(t))) throw badRequest('The database in this file is not a SOP Machine library.');
  const version = Number(source.all('SELECT version FROM schema_version')[0]?.version ?? 0);
  if (version > MIGRATIONS.length) throw badRequest('This library was saved by a newer version of SOP Machine. Update this copy first, then restore it.');
  if (version < 1) throw badRequest('The database in this file is not a SOP Machine library.');
  for (let v = version; v < MIGRATIONS.length; v++) {
    source.exec(MIGRATIONS[v]);
    source.exec(`UPDATE schema_version SET version = ${v + 1}`);
  }
}

function mediaFiles() {
  const rows = db.prepare('SELECT id, ext, storage FROM media').all() as { id: string; ext: string; storage: string }[];
  return new Map(rows.map((r) => [`${r.id}.${r.ext}`, r.storage]));
}

/** Replaces every table's rows with the backup's, in one transaction. */
function copyTables(source: SourceDb, disableImportedUsers: boolean) {
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_version'").all() as { name: string }[]).map((r) => r.name);
  const sourceTables = new Set(source.all("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => String(r.name)));
  const columns = (t: string) => (db.prepare(`PRAGMA table_info(${quote(t)})`).all() as { name: string }[]).map((c) => c.name);
  const sourceColumns = (t: string) => new Set(source.all(`PRAGMA table_info(${quote(t)})`).map((c) => String(c.name)));
  const insert = (t: string, cols: string[]) => db.prepare(`INSERT OR REPLACE INTO ${quote(t)} (${cols.map(quote).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  const common = (t: string) => {
    const s = sourceColumns(t);
    return columns(t).filter((c) => s.has(c));
  };

  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      // People: keep everyone who can sign in here; add the file's other people. Someone in both
      // (same email) keeps this copy's account, and the file's records point to it.
      const idMap = new Map<string, string>();
      const users = db.prepare('SELECT id, email FROM users').all() as { id: string; email: string }[];
      const ids = new Set(users.map((u) => u.id));
      const emails = new Map(users.map((u) => [u.email.toLowerCase(), u.id]));
      const userCols = common('users');
      const addUser = insert('users', userCols);
      for (const u of source.all(`SELECT ${userCols.map(quote).join(', ')} FROM users`)) {
        if (ids.has(String(u.id))) continue;
        const same = emails.get(String(u.email ?? '').toLowerCase());
        if (same) {
          idMap.set(String(u.id), same);
          continue;
        }
        // USB libraries have one local account with no password; on a server it cannot sign in.
        if (disableImportedUsers && 'disabled' in u) u.disabled = 1;
        addUser.run(...userCols.map((c) => u[c]));
      }

      // Settings and other keys: the file's, except what belongs to this copy.
      const keep = (db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).filter((r) => LOCAL_META.test(r.key));
      db.exec('DELETE FROM meta');
      const setMeta = insert('meta', ['key', 'value']);
      for (const r of source.all('SELECT key, value FROM meta')) if (!LOCAL_META.test(String(r.key))) setMeta.run(r.key, r.value);
      for (const r of keep) setMeta.run(r.key, r.value);

      for (const t of tables) {
        if (t === 'users' || t === 'meta') continue;
        db.exec(`DELETE FROM ${quote(t)}`);
        // Jobs are this copy's own work in progress.
        if (t === 'jobs' || !sourceTables.has(t)) continue;
        const cols = common(t);
        if (!cols.length) continue;
        const remap = cols.filter((c) => USER_COLUMN.test(c));
        const add = insert(t, cols);
        for (const row of source.all(`SELECT ${cols.map(quote).join(', ')} FROM ${quote(t)}`)) {
          for (const c of remap) if (typeof row[c] === 'string' && idMap.has(row[c])) row[c] = idMap.get(row[c]);
          // Every file now sits in this copy's uploads folder.
          if (t === 'media' && 'storage' in row) row.storage = 'local';
          add.run(...cols.map((c) => row[c]));
        }
      }
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}
