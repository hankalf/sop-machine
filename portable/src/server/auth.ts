/**
 * One local account: whoever opens the USB stick. There is no sign-in; every request runs as
 * the library's administrator.
 */
import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import type { Role, User } from '../../../shared/types';
import { db } from '../../../server/src/db';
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
  return toUser(row);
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
