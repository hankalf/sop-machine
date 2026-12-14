/**
 * better-sqlite3's API over sql.js, so the server's database code runs unchanged in the browser.
 * Statements are prepared per call and freed straight away (sql.js export() would invalidate them).
 */
import type { Database as SqlJsDatabase, SqlValue } from 'sql.js';
import { bootState } from '../runtime/bootState';
import { markDirty, tx } from '../runtime/dbStore';
import * as vfs from '../runtime/vfs';

type BindArg = SqlValue[] | Record<string, SqlValue>;

function convert(v: unknown): SqlValue {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return v;
  if (typeof v === 'number' || typeof v === 'string') return v;
  return String(v);
}

function bindArgs(params: unknown[]): BindArg {
  if (params.length === 1 && params[0] && typeof params[0] === 'object' && !Array.isArray(params[0]) && !(params[0] instanceof Uint8Array)) {
    const named: Record<string, SqlValue> = {};
    for (const [k, v] of Object.entries(params[0] as Record<string, unknown>)) named[`@${k}`] = named[`:${k}`] = named[`$${k}`] = convert(v);
    return named;
  }
  return params.flat().map(convert);
}

const WRITES = /^\s*(insert|update|delete|replace|create|drop|alter|vacuum|reindex)\b/i;

class Statement {
  private mode: 'object' | 'pluck' | 'raw' = 'object';
  constructor(
    private readonly owner: Database,
    readonly source: string,
  ) {}

  get reader() {
    return /^\s*(select|with|pragma|explain|values)\b/i.test(this.source) || /\breturning\b/i.test(this.source);
  }
  pluck(on = true) {
    this.mode = on ? 'pluck' : 'object';
    return this;
  }
  raw(on = true) {
    this.mode = on ? 'raw' : 'object';
    return this;
  }

  private rows(params: unknown[], limit?: number): unknown[] {
    const s = this.owner.sql.prepare(this.source);
    try {
      s.bind(bindArgs(params));
      const out: unknown[] = [];
      while (s.step()) {
        out.push(this.mode === 'pluck' ? s.get()[0] : this.mode === 'raw' ? s.get() : s.getAsObject());
        if (limit && out.length >= limit) break;
      }
      return out;
    } finally {
      s.free();
    }
  }

  get(...params: unknown[]) {
    return this.rows(params, 1)[0];
  }
  all(...params: unknown[]) {
    return this.rows(params);
  }
  iterate(...params: unknown[]) {
    return this.rows(params)[Symbol.iterator]();
  }
  run(...params: unknown[]) {
    const db = this.owner.sql;
    const s = db.prepare(this.source);
    try {
      s.bind(bindArgs(params));
      while (s.step()) {
        /* drain RETURNING rows */
      }
    } finally {
      s.free();
    }
    const changes = db.getRowsModified();
    const lastInsertRowid = (db.exec('SELECT last_insert_rowid()')[0]?.values[0]?.[0] as number) ?? 0;
    if (changes > 0 || WRITES.test(this.source)) markDirty();
    return { changes, lastInsertRowid };
  }
}

export default class Database {
  readonly sql: SqlJsDatabase;
  readonly name: string;
  open = true;

  constructor(filename = '') {
    this.sql = bootState().db;
    this.name = filename;
  }

  prepare(source: string) {
    return new Statement(this, source);
  }

  exec(source: string) {
    this.sql.exec(source);
    if (/\b(insert|update|delete|replace|create|drop|alter)\b/i.test(source)) markDirty();
    return this;
  }

  pragma(source: string, opts: { simple?: boolean } = {}) {
    if (/^\s*(journal_mode|busy_timeout|synchronous|wal_checkpoint|mmap_size)/i.test(source)) return opts.simple ? undefined : [];
    const res = this.sql.exec(`PRAGMA ${source}`)[0];
    if (!res) return opts.simple ? undefined : [];
    if (opts.simple) return res.values[0]?.[0];
    return res.values.map((row) => Object.fromEntries(res.columns.map((c, i) => [c, row[i]])));
  }

  get inTransaction() {
    return tx.depth > 0;
  }

  transaction<A extends unknown[], R>(fn: (...args: A) => R) {
    const run = (...args: A): R => {
      const depth = tx.depth;
      const sp = `sp_${depth}`;
      this.sql.exec(depth === 0 ? 'BEGIN' : `SAVEPOINT ${sp}`);
      tx.depth++;
      try {
        const result = fn(...args);
        tx.depth--;
        this.sql.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
        markDirty();
        return result;
      } catch (err) {
        tx.depth--;
        try {
          this.sql.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
        } catch {
          /* already rolled back */
        }
        throw err;
      }
    };
    return Object.assign(run, { deferred: run, immediate: run, exclusive: run });
  }

  /** Snapshot to a file (used by the backup download). */
  async backup(dest: string) {
    const bytes = this.sql.export();
    this.sql.exec('PRAGMA foreign_keys = ON');
    await vfs.writeFile(dest, bytes);
  }

  function() {
    return this;
  }
  close() {
    this.open = false;
  }
}
