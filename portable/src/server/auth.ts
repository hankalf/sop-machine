/**
 * One local account: whoever opens the USB stick. There is no sign-in; every request runs as
 * the library's administrator.
 */
import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import type { Role, User } from '../../../shared/types';
import { db, getMeta, setMeta } from '../../../server/src/db';
import { HttpError, newId, nowIso } from '../../../server/src/util';
import { bootState } from '../runtime/bootState';
import { config } from './config';

export const SESSION_COOKIE = 'sop_session';

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  language: string;
  team_id: string | null;
  password_hash: string;
  disabled: number;
  created_at: string;
  last_login_at: string | null;
}

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    language: row.language ?? 'en',
    teamId: row.team_id ?? null,
    disabled: !!row.disabled,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

export function hashPassword(password: string) {
  return bcrypt.hashSync(password, 8);
}

export function findUserByEmail(email: string): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim()) as UserRow | undefined;
}

export function getUserRow(id: string): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
}

function localUser(): User {
  const row = db.prepare("SELECT * FROM users WHERE role = 'admin' AND disabled = 0 ORDER BY created_at LIMIT 1").get() as UserRow | undefined;
  if (!row) {
    ensureAdmin();
    return localUser();
  }
  const user = toUser(row);
  // Read-only copies, and libraries with an editing PIN until someone unlocks them, are for reading.
  if (!lockState().unlocked) user.role = 'viewer';
  return user;
}

// ---------------------------------------------------------------------------
// Editing PIN: keeps casual users from changing SOPs. It is saved (hashed) in the library, so it
// travels with it. It is a lock on the app, not encryption: the files themselves are not protected.

const PIN_KEY = 'edit_pin';
let unlocked = false;
let failures = 0;
let blockedUntil = 0;

export function lockState() {
  const pinSet = !!getMeta(PIN_KEY);
  const readOnly = bootState().readOnly;
  return { pinSet, readOnly, unlocked: !readOnly && (!pinSet || unlocked) };
}

export function unlock(pin: string) {
  const hash = getMeta(PIN_KEY);
  if (bootState().readOnly) throw new HttpError(400, 'This is a read-only copy. To edit, open SOP Machine in Microsoft Edge or Google Chrome.');
  if (!hash) return lockState();
  if (Date.now() < blockedUntil) throw new HttpError(429, `Too many wrong PINs. Try again in ${Math.ceil((blockedUntil - Date.now()) / 1000)} seconds.`);
  if (!bcrypt.compareSync(pin, hash)) {
    failures++;
    if (failures >= 5) {
      blockedUntil = Date.now() + 30_000 * 2 ** Math.min(failures - 5, 5);
    }
    throw new HttpError(400, 'That PIN is not right.');
  }
  failures = 0;
  unlocked = true;
  return lockState();
}

export function relock() {
  unlocked = false;
  return lockState();
}

/** Sets or (with '') removes the PIN. Only while unlocked, i.e. as the administrator. */
export function setPin(pin: string) {
  if (pin) setMeta(PIN_KEY, hashPassword(pin));
  else db.prepare('DELETE FROM meta WHERE key = ?').run(PIN_KEY);
  unlocked = true;
  return lockState();
}

export function verifyLogin(): User | null {
  return localUser();
}
export function issueSession(_res: Response, _userId: string) {}
export function clearSession(_res: Response) {}
export function userFromRequest(_req: Request): User | null {
  return localUser();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  req.user = localUser();
  next();
}

const rank: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 };
export function hasRole(user: User | undefined, role: Role) {
  return !!user && rank[user.role] >= rank[role];
}
export function requireRole(role: Role) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!hasRole(req.user, role)) return next(new HttpError(403, 'You do not have permission to do that'));
    next();
  };
}

/** A new library gets one administrator: the person who created it. */
export function ensureAdmin() {
  const admins = (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get() as { n: number }).n;
  if (admins > 0) return;
  const name = bootState().userName.trim() || 'Me';
  db.prepare('INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    newId(),
    config.adminEmail,
    name,
    'admin',
    hashPassword(crypto.randomUUID()),
    nowIso(),
  );
}
