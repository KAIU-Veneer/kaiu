/**
 * Signed cookies for the admin: the 8-hour session, and the short-lived
 * cookie that carries `state`, `nonce` and the PKCE verifier through Google's
 * sign-in page and back.
 *
 * Both are JWTs signed with HS256 using SESSION_SECRET (at least 32 random
 * characters; see .env.example). A `use` claim says which kind a token is, so
 * the sign-in cookie can never be presented as a session.
 *
 * The session cookie is HttpOnly, Secure (not on localhost), SameSite=Strict
 * and never renewed: it ends 8 hours after sign-in. It is checked twice on
 * every request: the signature and expiry, and then the email against the
 * current ADMIN_EMAILS, so taking someone off the list locks them out at once
 * even though their token is still valid.
 *
 * SameSite=Strict note: a Strict cookie is not sent on the navigation that
 * Google's redirect starts, so the page /studio is loaded without it. That is
 * fine, because the page is static and its first API call (`op=me`, made by
 * the page's own JavaScript, same site) carries the cookie. Never make
 * /studio itself depend on the session cookie.
 */
import { SignJWT, jwtVerify } from 'jose';
import { ConfigError, cookiesSecure, isAllowedEmail, required } from './config.js';

export const SESSION_COOKIE = 'kaiu_session';
export const LOGIN_COOKIE = 'kaiu_oauth';
export const SESSION_SECONDS = 8 * 60 * 60;
export const LOGIN_SECONDS = 10 * 60;

const MIN_SECRET_LENGTH = 32;

/** The signing key from SESSION_SECRET. Throws ConfigError if it is missing or short. */
export function secretKey(env = process.env) {
  const secret = required(env, 'SESSION_SECRET');
  if (secret.length < MIN_SECRET_LENGTH) throw new ConfigError('SESSION_SECRET is too short (use at least 32 random characters)');
  return new TextEncoder().encode(secret);
}

const nowSeconds = (now) => Math.floor((now ?? Date.now()) / 1000);

/** A signed token of the given kind ('session' or 'login') that lives ttlSeconds. */
export async function signToken(env, use, claims, ttlSeconds, now) {
  const iat = nowSeconds(now);
  return new SignJWT({ ...claims, use })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(iat)
    .setExpirationTime(iat + ttlSeconds)
    .sign(secretKey(env));
}

/** The claims of a valid token of this kind, or null (bad signature, expired, wrong kind, junk). */
export async function verifyToken(env, use, token, now) {
  if (typeof token !== 'string' || !token) return null;
  const key = secretKey(env); // a config problem must not look like "not signed in"
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ['HS256'],
      currentDate: new Date(now ?? Date.now()),
    });
    return payload.use === use ? payload : null;
  } catch {
    return null;
  }
}

/**
 * The name to show and to put in commit messages: Google's name, else "Staff".
 * Never taken from the email address, and a name containing "@" is refused too:
 * the repository is public and the part before "@" is most of an address.
 */
export function displayName(name) {
  const clean = (value) =>
    String(value ?? '')
      .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100);
  const shown = clean(name);
  return shown && !shown.includes('@') ? shown : 'Staff';
}

export const signSession = (env, { email, name }, now) =>
  signToken(env, 'session', { email: email.toLowerCase(), name: displayName(name) }, SESSION_SECONDS, now);

/** Reads the Cookie header into { name: value }. */
export function parseCookies(header) {
  const out = {};
  if (typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at < 1) continue;
    const name = part.slice(0, at).trim();
    if (name && !(name in out)) out[name] = part.slice(at + 1).trim();
  }
  return out;
}

/** A Set-Cookie header value. maxAge 0 deletes the cookie. */
export function cookieHeader(env, name, value, { maxAge, sameSite, path = '/' }) {
  const parts = [`${name}=${value}`, `Path=${path}`, `Max-Age=${maxAge}`, 'HttpOnly', `SameSite=${sameSite}`];
  if (cookiesSecure(env)) parts.push('Secure');
  return parts.join('; ');
}

export const sessionCookie = (env, token) => cookieHeader(env, SESSION_COOKIE, token, { maxAge: SESSION_SECONDS, sameSite: 'Strict' });
export const clearSessionCookie = (env) => cookieHeader(env, SESSION_COOKIE, '', { maxAge: 0, sameSite: 'Strict' });
export const loginCookie = (env, token) => cookieHeader(env, LOGIN_COOKIE, token, { maxAge: LOGIN_SECONDS, sameSite: 'Lax', path: '/api/admin' });
export const clearLoginCookie = (env) => cookieHeader(env, LOGIN_COOKIE, '', { maxAge: 0, sameSite: 'Lax', path: '/api/admin' });

/**
 * Who is signed in: { email, name } if the request carries a valid session
 * whose email is still on the allowlist, otherwise null.
 */
export async function currentUser(req, env = process.env, now) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  const claims = await verifyToken(env, 'session', token, now);
  if (!claims || typeof claims.email !== 'string') return null;
  if (!isAllowedEmail(claims.email, env)) return null;
  return { email: claims.email, name: displayName(claims.name) };
}
