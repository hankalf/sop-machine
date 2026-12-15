/** File access for library export/restore on the server (the USB version has its own, portable/src/server/libraryIo.ts). */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config';
import { db } from '../db';
import { badRequest, newId } from '../util';
import { LOCAL_META_SQL, type SourceDb } from './library';
import type { RandomAccess } from './zipReader';

export async function fileAccess(file: string): Promise<RandomAccess & { close(): Promise<void> }> {
  const fh = await fsp.open(file, 'r');
  const { size } = await fh.stat();
  return {
    size,
    async read(offset, length) {
      const buf = Buffer.alloc(length);
      let got = 0;
      while (got < length) {
        const { bytesRead } = await fh.read(buf, got, length - got, offset + got);
        if (!bytesRead) throw badRequest('The library file ended early. It may be damaged or still copying.');
        got += bytesRead;
      }
      return buf;
    },
    close: () => fh.close(),
  };
}

export async function openFileWriter(file: string) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.part`;
  const ws = fs.createWriteStream(tmp);
  const done = new Promise<void>((resolve, reject) => {
    ws.on('finish', resolve);
    ws.on('error', reject);
  });
  return {
    write: (chunk: Uint8Array) =>
      new Promise<void>((resolve, reject) => {
        ws.write(chunk, (err) => (err ? reject(err) : resolve()));
      }),
    async close() {
      ws.end();
      await done;
      await fsp.rename(tmp, file);
    },
    async abort() {
      ws.destroy();
      await fsp.rm(tmp, { force: true });
    },
  };
}

/** Opens the database from a backup (written to a temporary file). */
export async function openDatabaseFile(bytes: Uint8Array): Promise<SourceDb> {
  const file = path.join(config.tmpDir, `restore-${newId()}.db`);
  await fsp.writeFile(file, bytes);
  let d: Database.Database;
  try {
    d = new Database(file);
    d.pragma('quick_check');
  } catch {
    await fsp.rm(file, { force: true });
    throw badRequest('The database in this file is damaged.');
  }
  return {
    exec: (sql) => void d.exec(sql),
    all: (sql, params = []) => d.prepare(sql).all(...params) as Record<string, unknown>[],
    close() {
      d.close();
      fs.rmSync(file, { force: true });
    },
  };
}

/** Saves the current database to data/backups/<name> before it is replaced. */
export async function safetyCopy(name: string): Promise<string> {
  const dir = path.join(config.dataDir, 'backups');
  await fsp.mkdir(dir, { recursive: true });
  await db.backup(path.join(dir, name));
  return `backups/${name}`;
}

/** A copy of the database for a library file, without the keys that belong to this server (the sign-in secret). */
export async function exportSnapshot(file: string) {
  await db.backup(file);
  const copy = new Database(file);
  try {
    copy.exec(`DELETE FROM meta WHERE ${LOCAL_META_SQL}`);
  } finally {
    copy.close();
  }
}
