import crypto from 'crypto';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { db, getSetting, setSetting } from './db.ts';

export const USER_SESSION_COOKIE = 'sv_session';
export const ADMIN_SESSION_COOKIE = 'sv_admin_session';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export type UserRole = 'customer' | 'affiliate' | 'authorized_admin' | 'super_admin' | 'admin';

export function isAdminRole(role?: string | null): boolean {
  return role === 'admin' || role === 'super_admin' || role === 'authorized_admin';
}

export function isSuperAdminRole(role?: string | null): boolean {
  return role === 'admin' || role === 'super_admin';
}

export function isSessionSecretEnvConfigured(): boolean {
  return Boolean(process.env.SESSION_SECRET?.trim());
}

export function createSession(userId: number, role: UserRole = 'customer', ttlDays = 7): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, role, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, role, expiresAt);
  return rawToken;
}

export function deleteSession(rawToken: string): void {
  const tokenHash = hashToken(rawToken);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    if (key) out[key] = val;
  }
  return out;
}

export function setSessionCookie(res: Response, name: string, value: string, maxAgeSeconds: number): void {
  res.append(
    'Set-Cookie',
    `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export function clearSessionCookie(res: Response, name: string): void {
  res.append(
    'Set-Cookie',
    `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export function extractBearerOrCookie(req: Request, cookieName: string): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[cookieName] || null;
}

export function verifyCsrfIfCookieAuth(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }
  if (req.path === '/api/payments/paystack/webhook') {
    return next();
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return next();
  }
  const xRequestedWith = req.headers['x-requested-with'];
  if (xRequestedWith === 'SkillVault') {
    return next();
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return next();
    } catch {
      // fall through
    }
  }
  if (!req.headers.cookie) {
    return next();
  }
  res.status(403).json({ error: 'Cross-site request check failed. Missing required request header.' });
}

export interface AuthenticatedRequest extends Request {
  user?: {
    id: number;
    name: string;
    email: string;
    role: UserRole;
    session_role?: string;
    status: 'active' | 'suspended';
    preferred_currency: string;
    email_verified: number;
    created_at: string;
  };
}

export function resolveUserFromToken(rawToken: string | null) {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const row = db.prepare(`
    SELECT u.id, u.name, u.email, u.role, u.status, u.preferred_currency, u.email_verified, u.created_at, s.role as session_role, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash) as any;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return row;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerOrCookie(req, USER_SESSION_COOKIE) || extractBearerOrCookie(req, ADMIN_SESSION_COOKIE);
  const user = resolveUserFromToken(token);
  if (!user) {
    res.status(401).json({ error: 'Please sign in to continue.' });
    return;
  }
  if (user.status === 'suspended') {
    res.status(403).json({ error: 'Your account is currently suspended. Please contact support.' });
    return;
  }
  req.user = user;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const adminToken = req.headers['x-admin-token'] as string | undefined;
  const token = adminToken || extractBearerOrCookie(req, ADMIN_SESSION_COOKIE) || extractBearerOrCookie(req, USER_SESSION_COOKIE);
  const user = resolveUserFromToken(token || null);
  if (!user || (!isAdminRole(user.role) && !isAdminRole(user.session_role))) {
    res.status(403).json({ error: 'Administrator authorization required. Standard accounts cannot perform publishing or administrative actions.' });
    return;
  }
  if (user.status === 'suspended') {
    res.status(403).json({ error: 'Administrator account is suspended.' });
    return;
  }
  req.user = user;
  next();
}

export function requireSuperAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const adminToken = req.headers['x-admin-token'] as string | undefined;
  const token = adminToken || extractBearerOrCookie(req, ADMIN_SESSION_COOKIE) || extractBearerOrCookie(req, USER_SESSION_COOKIE);
  const user = resolveUserFromToken(token || null);
  if (!user || (!isSuperAdminRole(user.role) && !isSuperAdminRole(user.session_role))) {
    res.status(403).json({ error: 'Super Admin authorization required for this action.' });
    return;
  }
  if (user.status === 'suspended') {
    res.status(403).json({ error: 'Administrator account is suspended.' });
    return;
  }
  req.user = user;
  next();
}

export function isAdminConfigured(): boolean {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return true;
  }
  const savedHash = getSetting('admin_passcode_hash', '');
  return savedHash.length > 0;
}

export function verifyAdminPasscode(passcode: string): boolean {
  const savedHash = getSetting('admin_passcode_hash', '');
  const passwordChangedInApp = getSetting('admin_password_changed', '0') === '1';
  if (passwordChangedInApp && savedHash) {
    return verifyPassword(passcode, savedHash);
  }
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = Buffer.from(passcode);
    const b = Buffer.from(envPass);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
  if (!savedHash) return false;
  return verifyPassword(passcode, savedHash);
}

export function changeAdminPassword(
  currentPasscode: string,
  newPasscode: string,
  currentRawToken?: string | null
): { ok: boolean; error?: string } {
  if (!verifyAdminPasscode(currentPasscode)) {
    return { ok: false, error: 'Current administrator password is incorrect.' };
  }
  if (!newPasscode || newPasscode.length < 8) {
    return { ok: false, error: 'New administrator password must be at least 8 characters long.' };
  }
  const nextHash = hashPassword(newPasscode);
  setSetting('admin_passcode_hash', nextHash);
  setSetting('admin_password_changed', '1');

  if (currentRawToken) {
    const keepHash = hashToken(currentRawToken);
    db.prepare("DELETE FROM sessions WHERE role = 'admin' AND token_hash != ?").run(keepHash);
  } else {
    db.prepare("DELETE FROM sessions WHERE role = 'admin'").run();
  }
  return { ok: true };
}

export function claimInitialAdminPasscode(passcode: string): boolean {
  if (isAdminConfigured()) return false;
  const hash = hashPassword(passcode);
  setSetting('admin_passcode_hash', hash);
  return true;
}

export function resolveConfinedPath(baseDir: string, filename: string): string {
  const safeName = path.basename(String(filename || '').trim());
  if (!safeName || safeName === '.' || safeName === '..') {
    throw new Error('Invalid file name');
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, safeName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Path traversal attempt blocked');
  }
  return resolvedTarget;
}

export function sanitizeExternalUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

const RUNTIME_DOWNLOAD_SIGNING_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export function createSignedDownloadToken(params: {
  userId: number;
  productId: number;
  slug: string;
  ttlSeconds?: number;
}): { expiresAtUnix: number; expiresAtIso: string; signature: string } {
  const ttl = Math.max(30, Math.min(3600, Number(params.ttlSeconds || 300)));
  const expiresAtUnix = Math.floor(Date.now() / 1000) + ttl;
  const payload = `${params.userId}:${params.productId}:${params.slug}:${expiresAtUnix}`;
  const signature = crypto
    .createHmac('sha256', RUNTIME_DOWNLOAD_SIGNING_SECRET)
    .update(payload)
    .digest('hex');
  return {
    expiresAtUnix,
    expiresAtIso: new Date(expiresAtUnix * 1000).toISOString(),
    signature,
  };
}

export function verifySignedDownloadToken(params: {
  userId: number;
  productId: number;
  slug: string;
  expiresAtUnix: number;
  signature: string;
}): { ok: boolean; error?: string } {
  if (!Number.isFinite(params.expiresAtUnix) || params.expiresAtUnix <= 0) {
    return { ok: false, error: 'Missing download expiry timestamp.' };
  }
  if (Math.floor(Date.now() / 1000) > params.expiresAtUnix) {
    return { ok: false, error: 'This download link has expired. Request a fresh download link.' };
  }
  if (!params.signature || !/^[a-f0-9]{64}$/i.test(params.signature)) {
    return { ok: false, error: 'Invalid download signature format.' };
  }
  const payload = `${params.userId}:${params.productId}:${params.slug}:${params.expiresAtUnix}`;
  const expected = crypto
    .createHmac('sha256', RUNTIME_DOWNLOAD_SIGNING_SECRET)
    .update(payload)
    .digest('hex');
  const a = Buffer.from(params.signature.toLowerCase(), 'utf8');
  const b = Buffer.from(expected.toLowerCase(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: 'Invalid or tampered download signature.' };
  }
  return { ok: true };
}

