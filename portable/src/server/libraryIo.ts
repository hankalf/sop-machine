/** File access for library export/restore in the USB version (the server's is server/src/services/libraryIo.ts). */
import type { Database as SqlJsDatabase } from 'sql.js';
import { db } from '../../../server/src/db';
import { badRequest } from '../../../server/src/util';
import type { SourceDb } from '../../../server/src/services/library';
import { LOCAL_META_SQL } from '../../../server/src/services/library';
import type { RandomAccess } from '../../../server/src/services/zipReader';
import { bootState } from '../runtime/bootState';
import * as vfs from '../runtime/vfs';

export async function fileAccess(file: string): Promise<RandomAccess & { close(): Promise<void> }> {
  const blob = await vfs.getBlob(file);
  return {
    size: blob.size,
    read: async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()),
    close: async () => undefined,
  };
}

export const openFileWriter = (file: string) => vfs.openWriter(file);

function source(d: SqlJsDatabase): SourceDb {
  return {
    exec: (sql) => void d.exec(sql),
    all(sql, params = []) {
      const st = d.prepare(sql);
      try {
        st.bind(params as never);
        const rows: Record<string, unknown>[] = [];
        while (st.step()) rows.push(st.getAsObject());
        return rows;
      } finally {
        st.free();
      }
    },
    close: () => d.close(),
  };
}

export async function openDatabaseFile(bytes: Uint8Array): Promise<SourceDb> {
  let d: SqlJsDatabase;
  try {
    d = bootState().openDatabase(bytes);
    d.exec('PRAGMA quick_check');
  } catch {
    throw badRequest('The database in this file is damaged.');
  }
  return source(d);
}

/** Saves the current library file to SOP Data/backups/<name> before it is replaced. */
export async function safetyCopy(name: string): Promise<string> {
  await db.backup(`/data/backups/${name}`);
  return `backups/${name}`;
}

/** The library database for a library file, without this stick's keys and offline AI choice. */
export async function exportSnapshotBytes(): Promise<Uint8Array> {
  const live = bootState().db;
  const bytes = live.export();
  live.exec('PRAGMA foreign_keys = ON'); // export() reopens the database, which resets pragmas
  const copy = bootState().openDatabase(bytes);
  try {
    copy.exec(`DELETE FROM meta WHERE ${LOCAL_META_SQL}`);
    return copy.export();
  } finally {
    copy.close();
  }
}

/** The server's version writes a file; the USB version builds its library file in backend.ts. */
export async function exportSnapshot(file: string) {
  await vfs.writeFile(file, await exportSnapshotBytes());
}
