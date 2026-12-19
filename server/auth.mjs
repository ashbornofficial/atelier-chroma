import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const COOKIE = 'satinade_session';
const AGE = 60 * 60 * 24 * 14;
const dummy = '00000000000000000000000000000000:' + '00'.repeat(64);

export const tokenDigest = token => createHash('sha256').update(token).digest('hex');
export const makeToken = () => randomBytes(32).toString('base64url');

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const result = await derive(password, salt, 64);
  return `${salt}:${result.toString('hex')}`;
}

export async function verifyPassword(password, stored = dummy) {
  const [salt, hash] = stored.split(':');
  const result = await derive(password, salt, 64);
  return timingSafeEqual(result, Buffer.from(hash, 'hex'));
}

function cookieValue(req) {
  const entry = (req.headers.cookie ?? '').split(';').map(part => part.trim())
    .find(part => part.startsWith(COOKIE + '='));
  const token = entry?.slice(COOKIE.length + 1);
  return token && /^[\w-]{43}$/.test(token) ? token : null;
}

function cookieOptions(req, secure) {
  return { httpOnly: true, sameSite: 'lax', secure: secure || req.secure, path: '/' };
}

export function getAccount(db, req) {
  const token = cookieValue(req);
  if (!token) return null;
  return db.prepare(`
    SELECT users.id, users.name, users.email, users.role FROM users
    JOIN sessions ON sessions.user_id = users.id
    WHERE sessions.token = ? AND sessions.expires > ?
  `).get(tokenDigest(token), Date.now()) ?? null;
}

export function signIn(db, req, res, userId, secure) {
  const old = cookieValue(req);
  if (old) db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenDigest(old));
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
  const token = makeToken();
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenDigest(token), userId, Date.now() + AGE * 1000);
  res.cookie(COOKIE, token, { ...cookieOptions(req, secure), maxAge: AGE * 1000 });
}

export function signOut(db, req, res, secure) {
  const token = cookieValue(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenDigest(token));
  res.clearCookie(COOKIE, cookieOptions(req, secure));
}
