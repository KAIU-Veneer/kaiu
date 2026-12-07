/**
 * Tests for the admin API: api/admin.js and the helpers in api/_lib/.
 *
 *   npm test
 *
 * Nothing here reaches the network. Google (token endpoint and signing keys),
 * the GitHub API and Vercel Blob are replaced:
 *   - Google: a key pair made here signs the ID tokens, and a fake fetch answers
 *     the token endpoint;
 *   - GitHub: a fake fetch answers the installation-token, contents and
 *     dispatch calls, and records them;
 *   - Blob: the local-folder mode of scripts/lib/adminBlob.mjs.
 * Requests and responses are small stand-ins for Node's, so the handler runs
 * exactly as it does in production.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, decodeJwt } from 'jose';
import { getPayloadFromClientToken } from '@vercel/blob/client';
import handler, { handle } from '../api/admin.js';
import contact from '../api/contact.js';
import { createRateLimiter, originAllowed } from '../api/_lib/http.js';
import { currentUser, displayName, parseCookies, signSession, signToken, verifyToken } from '../api/_lib/session.js';
import { ConfigError, isAllowedEmail, siteUrl } from '../api/_lib/config.js';
import { ALLOWED_TYPES, buildJob, kindOfName, parseUploadPath, queuedStatus } from '../api/_lib/jobs.js';
import { normalizePem } from '../api/_lib/github.js';
import { commitMessage, fetchJob, settings, statusDocument } from '../scripts/admin-job.mjs';
import { LIMITS, MAX_RENDERS, publishProduct } from '../scripts/publish-product.mjs';
import { jobPaths, openStore } from '../scripts/lib/adminBlob.mjs';

/* ---- scratch space ---------------------------------------------------- */

const scratch = [];
test.after(() => scratch.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
const tempDir = (label) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `kaiu-api-${label}-`));
  scratch.push(dir);
  return dir;
};

/* ---- fixtures --------------------------------------------------------- */

const SECRET = 'a-test-secret-that-is-at-least-32-characters-long';
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const STAFF = 'staff@example.com';
const OUTSIDER = 'outsider@example.com';
const JOB = '0f8fad5b-d9cb-469f-a165-70867728950e';
const NOW = Date.UTC(2026, 11, 7, 10, 0, 0);

const { privateKey: googleKey, publicKey: googlePublic } = await generateKeyPair('RS256');
const googleJwk = { ...(await exportJWK(googlePublic)), kid: 'k1', alg: 'RS256', use: 'sig' };
const googleKeys = createLocalJWKSet({ keys: [googleJwk] });
const appPem = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

/** A few products, standing in for src/products.json on the branch. */
const CATALOGUE = [
  {
    id: 'athens-fixture-oak',
    name: 'Athens Fixture Oak',
    collection: 'athens',
    collectionLabel: 'Athens',
    tones: ['light'],
    species: 'Oak',
    idSpecies: 'Oak',
    hiResImage: '/assets/hires/ATHENS FIXTURE OAK.png',
    image: '/assets/image/ATHENS FIXTURE OAK.webp',
    longDesc: 'A fixture.',
    idLongDesc: 'Fixture.',
  },
  {
    id: 'athens-hidden-ash',
    name: 'Athens Hidden Ash',
    collection: 'athens',
    collectionLabel: 'Athens',
    tones: ['dark'],
    species: 'Ash',
    idSpecies: 'Ash',
    image: '/assets/image/ATHENS HIDDEN ASH.webp',
    longDesc: 'Hidden.',
    idLongDesc: 'Tersembunyi.',
    hidden: true,
  },
];
const ROOMS = { version: 'x', size: [1080, 1350], veneers: { 'ATHENS FIXTURE OAK': 3 } };

const NEW_PRODUCT = {
  name: 'Athens Admin Api Oak',
  collection: 'athens',
  tones: ['light', 'warm'],
  species: 'White Oak (Quercus alba)',
  idSpecies: 'Oak Putih (Quercus alba)',
  longDesc: 'A test veneer.',
  idLongDesc: 'Veneer uji.',
};

function makeEnv(extra = {}) {
  return {
    PUBLIC_SITE_URL: 'https://www.example.test',
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: 'google-secret',
    ADMIN_EMAILS: ` ${STAFF.toUpperCase()} , other@example.com `,
    SESSION_SECRET: SECRET,
    BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_teststore_secretsecretsecret',
    ADMIN_BLOB_LOCAL_DIR: tempDir('store'),
    GITHUB_APP_ID: '12345',
    GITHUB_APP_INSTALLATION_ID: '67890',
    GITHUB_APP_PRIVATE_KEY: appPem.privateKey.replace(/\n/g, '\\n'), // as pasted into an env var
    GITHUB_REPO: 'KAIU-Veneer/kaiu',
    ...extra,
  };
}

/** A fake fetch for Google's token endpoint and GitHub; `calls` records what was asked. */
function makeFetch({ idToken, tokenStatus = 200, dispatchStatus = 204, catalogue = CATALOGUE } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const body = typeof init.body === 'string' ? init.body : init.body?.toString();
    calls.push({ url: u.href, method: init.method || 'GET', headers: init.headers || {}, body });
    const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    if (u.href === 'https://oauth2.googleapis.com/token') return tokenStatus === 200 ? json(200, { id_token: idToken, access_token: 'unused' }) : json(tokenStatus, { error: 'invalid_grant' });
    if (u.pathname === '/app/installations/67890/access_tokens') return json(201, { token: 'ghs_installation_token' });
    if (u.pathname === '/repos/KAIU-Veneer/kaiu/contents/src/products.json') return new Response(JSON.stringify(catalogue), { status: 200 });
    if (u.pathname === '/repos/KAIU-Veneer/kaiu/contents/src/roomViews.json') return new Response(JSON.stringify(ROOMS), { status: 200 });
    if (u.pathname === '/repos/KAIU-Veneer/kaiu/actions/workflows/publish-product.yml/dispatches') return new Response(null, { status: dispatchStatus });
    return new Response('not mocked', { status: 599 });
  };
  return { fetchImpl, calls };
}

/** A request stand-in. */
let requestCounter = 0;
function makeReq({ method = 'GET', url = '/api/admin?op=me', headers = {}, body, cookie, origin = 'https://www.example.test' } = {}) {
  // A new address each time, so the per-address rate limit does not count requests of other tests.
  requestCounter += 1;
  const ip = `10.${(requestCounter >> 16) & 255}.${(requestCounter >> 8) & 255}.${requestCounter & 255}`;
  const h = { host: 'www.example.test', 'x-forwarded-proto': 'https', 'x-forwarded-for': ip, ...headers };
  if (cookie) h.cookie = cookie;
  if (method === 'POST' && origin) h.origin = origin;
  return { method, url, headers: h, socket: { remoteAddress: '203.0.113.9' }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) };
}

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    headersSent: false,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    end(chunk) {
      if (chunk) this.body += chunk;
      this.headersSent = true;
    },
    get json() {
      return this.body ? JSON.parse(this.body) : null;
    },
  };
  return res;
}

async function call(reqOptions, ctx = {}) {
  const env = ctx.env ?? makeEnv();
  const res = makeRes();
  await handle(makeReq(reqOptions), res, { env, now: NOW, ...ctx });
  return res;
}

/** Everything console.error prints while fn runs. */
async function captureErrors(fn) {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.map(String).join(' '));
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return lines;
}

/** The cookie header for a valid session of this email. */
async function sessionFor(env, email = STAFF, name = 'Siti Aminah', now = NOW) {
  return `kaiu_session=${await signSession(env, { email, name }, now)}`;
}

const cookiesOf = (res) => [].concat(res.headers['set-cookie'] || []);
const sessionSet = (res) => cookiesOf(res).find((c) => c.startsWith('kaiu_session=') && !c.startsWith('kaiu_session=;'));

/* ---- sessions -------------------------------------------------------- */

test('a session signs and verifies, and carries the email and name', async () => {
  const env = makeEnv();
  const token = await signSession(env, { email: 'Staff@Example.com', name: 'Siti' }, NOW);
  const claims = await verifyToken(env, 'session', token, NOW + 1000);
  assert.equal(claims.email, 'staff@example.com');
  assert.equal(claims.name, 'Siti');
  assert.equal(claims.exp - claims.iat, 8 * 60 * 60);
});

test('a session ends after 8 hours, with no renewal', async () => {
  const env = makeEnv();
  const token = await signSession(env, { email: STAFF, name: 'Siti' }, NOW);
  assert.ok(await verifyToken(env, 'session', token, NOW + 8 * 3600 * 1000 - 5000));
  assert.equal(await verifyToken(env, 'session', token, NOW + 8 * 3600 * 1000 + 5000), null);
});

test('a tampered, foreign or wrong-kind token is refused', async () => {
  const env = makeEnv();
  const token = await signSession(env, { email: STAFF, name: 'Siti' }, NOW);
  const [h, p, s] = token.split('.');

  // Changed payload with the old signature.
  const forgedPayload = Buffer.from(JSON.stringify({ ...decodeJwt(token), email: 'evil@example.com' })).toString('base64url');
  assert.equal(await verifyToken(env, 'session', `${h}.${forgedPayload}.${s}`, NOW), null);
  // Changed signature.
  assert.equal(await verifyToken(env, 'session', `${h}.${p}.${s[0] === 'A' ? 'B' : 'A'}${s.slice(1)}`, NOW), null);
  // alg "none".
  const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${p}.`;
  assert.equal(await verifyToken(env, 'session', none, NOW), null);
  // Signed with another secret.
  const other = await signSession({ ...env, SESSION_SECRET: 'another-secret-that-is-also-32-chars-long!!' }, { email: STAFF, name: 'x' }, NOW);
  assert.equal(await verifyToken(env, 'session', other, NOW), null);
  // A sign-in cookie is not a session, and the reverse.
  const login = await signToken(env, 'login', { state: 's', nonce: 'n', cv: 'v' }, 600, NOW);
  assert.equal(await verifyToken(env, 'session', login, NOW), null);
  assert.equal(await verifyToken(env, 'login', token, NOW), null);
  for (const junk of ['', 'abc', 'a.b.c', undefined, null, 12]) assert.equal(await verifyToken(env, 'session', junk, NOW), null);
});

test('a missing or short SESSION_SECRET is a configuration error, not "signed out"', async () => {
  await assert.rejects(signSession({}, { email: STAFF, name: 'x' }), ConfigError);
  await assert.rejects(signSession({ SESSION_SECRET: 'too-short' }, { email: STAFF, name: 'x' }), /too short/);
  await assert.rejects(verifyToken({ SESSION_SECRET: 'too-short' }, 'session', 'x.y.z'), ConfigError);
});

test('removing an email from ADMIN_EMAILS ends its session at once, token still valid', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  assert.equal((await call({ cookie }, { env })).statusCode, 200);

  const removed = { ...env, ADMIN_EMAILS: 'other@example.com' };
  const res = await call({ cookie }, { env: removed });
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.json, { ok: false, error: 'not_signed_in' });
  assert.equal(await currentUser(makeReq({ cookie }), removed, NOW), null);
  assert.match(cookiesOf(res)[0], /^kaiu_session=; .*Max-Age=0/); // the dead cookie is cleared
});

test('the session cookie is HttpOnly, SameSite=Strict, 8 hours, Secure except on localhost', async () => {
  const secure = makeEnv();
  const { callbackRes } = await signIn(secure);
  const cookie = sessionSet(callbackRes);
  for (const part of ['HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=28800', 'Secure']) assert.ok(cookie.includes(part), `${part} in ${cookie}`);

  const local = makeEnv({ PUBLIC_SITE_URL: 'http://localhost:5173' });
  const localCookie = sessionSet((await signIn(local, { origin: 'http://localhost:5173' })).callbackRes);
  assert.ok(localCookie.includes('HttpOnly') && localCookie.includes('SameSite=Strict'));
  assert.ok(!localCookie.includes('Secure'));
});

test('displayName: the Google name or "Staff", nothing taken from an email address, never < or >', () => {
  assert.equal(displayName('Siti Aminah'), 'Siti Aminah');
  assert.equal(displayName(''), 'Staff');
  assert.equal(displayName(undefined), 'Staff');
  assert.equal(displayName('siti.aminah@example.com'), 'Staff');
  assert.equal(displayName('Siti <siti@example.com>'), 'Staff');
  assert.equal(displayName('<b>Siti</b>\nA'), 'b Siti /b A');
  assert.equal(displayName('x'.repeat(300)).length, 100);
});

test('parseCookies reads a Cookie header', () => {
  assert.deepEqual(parseCookies('a=1; kaiu_session=abc.def; b=x=y'), { a: '1', kaiu_session: 'abc.def', b: 'x=y' });
  assert.deepEqual(parseCookies(undefined), {});
});

test('the allowlist ignores case and spaces, and an empty list lets nobody in', () => {
  assert.ok(isAllowedEmail('STAFF@example.com', makeEnv()));
  assert.ok(!isAllowedEmail(OUTSIDER, makeEnv()));
  assert.ok(!isAllowedEmail(STAFF, { ADMIN_EMAILS: '' }));
  assert.ok(!isAllowedEmail(undefined, makeEnv()));
});

test('PUBLIC_SITE_URL must be https unless it is a local address', () => {
  assert.equal(siteUrl({ PUBLIC_SITE_URL: 'https://www.example.test/' }), 'https://www.example.test');
  assert.equal(siteUrl({ PUBLIC_SITE_URL: 'http://localhost:5173' }), 'http://localhost:5173');
  assert.throws(() => siteUrl({ PUBLIC_SITE_URL: 'http://www.example.test' }), ConfigError);
  assert.throws(() => siteUrl({ PUBLIC_SITE_URL: 'nonsense' }), ConfigError);
  assert.throws(() => siteUrl({}), ConfigError);
});

/* ---- origin check and rate limit ------------------------------------- */

test('the origin check: same origin passes; other sites and bare requests do not', () => {
  const req = (headers) => ({ headers: { host: 'www.example.test', 'x-forwarded-proto': 'https', ...headers }, socket: {} });
  assert.equal(originAllowed(req({ origin: 'https://www.example.test' }), {}), true);
  assert.equal(originAllowed(req({ origin: 'https://evil.test' }), {}), false);
  assert.equal(originAllowed(req({ origin: 'http://www.example.test' }), {}), false);
  assert.equal(originAllowed(req({ origin: 'null' }), {}), false);
  assert.equal(originAllowed(req({}), {}), false);
  assert.equal(originAllowed(req({ referer: 'https://www.example.test/studio' }), {}), true);
  assert.equal(originAllowed(req({ referer: 'https://evil.test/studio' }), {}), false);
  assert.equal(originAllowed(req({ referer: 'not a url' }), {}), false);
  assert.equal(originAllowed(req({ origin: 'https://other.example' }), { ALLOWED_ORIGINS: 'https://other.example, https://x.test' }), true);
  assert.equal(originAllowed(req({ origin: 'https://www.example.test' }), { ALLOWED_ORIGINS: 'https://other.example' }), false);
});

test('the rate limiter counts per key within the window', () => {
  const limited = createRateLimiter({ max: 2, windowMs: 1000 });
  assert.equal(limited('a', 0), false);
  assert.equal(limited('a', 10), false);
  assert.equal(limited('a', 20), true);
  assert.equal(limited('b', 20), false);
  assert.equal(limited('a', 2000), false); // the window has passed
});

test('a POST from another site is refused after the session check', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  const res = await call({ method: 'POST', url: '/api/admin?op=logout', cookie, origin: 'https://evil.test' }, { env });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json.error, 'forbidden');
  assert.equal((await call({ method: 'POST', url: '/api/admin?op=logout', cookie, origin: null }, { env })).statusCode, 403);
});

/* ---- every response ---------------------------------------------------- */

test('every protected op answers 401 with no cookie, 405 for the wrong method, and is never cached', async () => {
  const env = makeEnv();
  const protectedOps = { me: 'GET', logout: 'POST', products: 'GET', upload: 'POST', publish: 'POST', status: 'GET' };
  for (const [op, method] of Object.entries(protectedOps)) {
    const res = await call({ method, url: `/api/admin?op=${op}`, origin: null }, { env });
    assert.equal(res.statusCode, 401, op);
    assert.deepEqual(res.json, { ok: false, error: 'not_signed_in' }, op);
    assert.equal(res.headers['cache-control'], 'no-store', op);

    const wrong = await call({ method: method === 'GET' ? 'POST' : 'GET', url: `/api/admin?op=${op}` }, { env });
    assert.equal(wrong.statusCode, 405, op);
    assert.equal(wrong.headers.allow, method, op);
  }
  // A tampered cookie is no better than none.
  const bad = await call({ cookie: 'kaiu_session=a.b.c' }, { env });
  assert.equal(bad.statusCode, 401);
  // Unknown ops, including ones that exist on every object.
  for (const op of ['nope', '', 'constructor', '__proto__', 'toString']) {
    const res = await call({ url: `/api/admin?op=${op}` }, { env });
    assert.equal(res.statusCode, 404, op);
    assert.equal(res.headers['cache-control'], 'no-store');
  }
  assert.equal((await call({ url: '/api/admin' }, { env })).statusCode, 404);
});

test('me returns the email and name; logout clears the cookie', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env, STAFF, 'Siti Aminah');
  const me = await call({ cookie }, { env });
  assert.deepEqual(me.json, { ok: true, email: STAFF, name: 'Siti Aminah' });
  assert.equal(me.headers['cache-control'], 'no-store');

  const out = await call({ method: 'POST', url: '/api/admin?op=logout', cookie }, { env });
  assert.equal(out.statusCode, 200);
  assert.match(cookiesOf(out)[0], /^kaiu_session=; .*Max-Age=0.*HttpOnly.*SameSite=Strict/);
});

test('a missing setting fails closed: a generic error, a log line, no values leaked', async () => {
  const env = makeEnv();
  delete env.SESSION_SECRET;
  const lines = await captureErrors(async () => {
    const res = await call({ cookie: 'kaiu_session=a.b.c' }, { env });
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.json, { ok: false, error: 'server_error' });
  });
  assert.match(lines.join('\n'), /SESSION_SECRET is not set/);

  const noClient = makeEnv();
  delete noClient.GOOGLE_CLIENT_ID;
  const lines2 = await captureErrors(async () => {
    const res = await call({ url: '/api/admin?op=login' }, { env: noClient });
    assert.equal(res.statusCode, 302);
    assert.equal(res.headers.location, '/studio?error=server_error');
    assert.equal(sessionSet(res), undefined);
  });
  assert.match(lines2.join('\n'), /GOOGLE_CLIENT_ID is not set/);
});

/* ---- Google sign-in ---------------------------------------------------- */

/** Runs login, then callback with a Google ID token built by `idTokenFor(nonce)`. */
async function signIn(env, { email = STAFF, name = 'Siti Aminah', claims = {}, origin = 'https://www.example.test', tokenStatus = 200, stateOverride, keepLoginCookie = true, loginAt = NOW, callbackAt = NOW, signWith = googleKey } = {}) {
  const loginRes = await call({ url: '/api/admin?op=login' }, { env, now: loginAt });
  const loginCookieValue = cookiesOf(loginRes)[0].split(';')[0];
  const target = new URL(loginRes.headers.location);
  const nonce = target.searchParams.get('nonce');
  const state = target.searchParams.get('state');

  const idToken = await new SignJWT({ email, email_verified: true, name, nonce, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(claims.iss ?? 'https://accounts.google.com')
    .setAudience(claims.aud ?? CLIENT_ID)
    .setIssuedAt(Math.floor(NOW / 1000))
    .setExpirationTime(claims.exp ?? Math.floor(NOW / 1000) + 3600)
    .sign(signWith);
  const google = makeFetch({ idToken, tokenStatus });
  const callbackRes = await call(
    { url: `/api/admin?op=callback&code=the-code&state=${encodeURIComponent(stateOverride ?? state)}`, cookie: keepLoginCookie ? loginCookieValue : undefined },
    { env, now: callbackAt, fetchImpl: google.fetchImpl, keys: googleKeys }
  );
  return { loginRes, callbackRes, target, google, state, nonce };
}

test('login redirects to Google with state, nonce, PKCE and the right scopes, and sets a short Lax cookie', async () => {
  const env = makeEnv();
  const res = await call({ url: '/api/admin?op=login' }, { env });
  assert.equal(res.statusCode, 302);
  const target = new URL(res.headers.location);
  assert.equal(`${target.origin}${target.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
  const q = target.searchParams;
  assert.equal(q.get('client_id'), CLIENT_ID);
  assert.equal(q.get('redirect_uri'), 'https://www.example.test/api/admin?op=callback');
  assert.equal(q.get('response_type'), 'code');
  assert.equal(q.get('scope'), 'openid email profile');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.ok(q.get('state').length >= 24 && q.get('nonce').length >= 24 && q.get('state') !== q.get('nonce'));

  const cookie = cookiesOf(res)[0];
  for (const part of ['kaiu_oauth=', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600', 'Path=/api/admin', 'Secure']) assert.ok(cookie.includes(part), `${part} in ${cookie}`);
  const claims = await verifyToken(env, 'login', cookie.split(';')[0].split('=')[1], NOW);
  assert.equal(claims.state, q.get('state'));
  assert.equal(claims.nonce, q.get('nonce'));
  // The PKCE challenge is the hash of the verifier kept in the cookie.
  assert.equal(q.get('code_challenge'), crypto.createHash('sha256').update(claims.cv).digest('base64url'));
});

test('an allowed email signs in: the code is exchanged server-side and a session starts', async () => {
  const env = makeEnv();
  const { callbackRes, google, loginRes } = await signIn(env);
  assert.equal(callbackRes.statusCode, 302);
  assert.equal(callbackRes.headers.location, '/studio');
  assert.ok(sessionSet(callbackRes));
  assert.ok(cookiesOf(callbackRes).some((c) => /^kaiu_oauth=; .*Max-Age=0/.test(c)), 'the sign-in cookie is cleared');

  // What went to Google's token endpoint.
  const exchange = google.calls.find((c) => c.url === 'https://oauth2.googleapis.com/token');
  const form = new URLSearchParams(exchange.body);
  assert.equal(form.get('code'), 'the-code');
  assert.equal(form.get('grant_type'), 'authorization_code');
  assert.equal(form.get('client_secret'), 'google-secret');
  assert.equal(form.get('redirect_uri'), 'https://www.example.test/api/admin?op=callback');
  const challenge = new URL(loginRes.headers.location).searchParams.get('code_challenge');
  assert.equal(crypto.createHash('sha256').update(form.get('code_verifier')).digest('base64url'), challenge);

  // The new session works on the next request, and holds the Google name.
  const cookie = sessionSet(callbackRes).split(';')[0];
  const me = await call({ cookie }, { env });
  assert.deepEqual(me.json, { ok: true, email: STAFF, name: 'Siti Aminah' });
});

test('an email that is not on the list is refused, with no session', async () => {
  const env = makeEnv();
  const lines = await captureErrors(async () => {
    const { callbackRes } = await signIn(env, { email: OUTSIDER });
    assert.equal(callbackRes.statusCode, 302);
    assert.equal(callbackRes.headers.location, '/studio?error=not_allowed');
    assert.equal(sessionSet(callbackRes), undefined);
  });
  assert.ok(!lines.join('\n').includes(OUTSIDER), 'the refused address is not written to the log');
});

test('an email is matched without regard to case', async () => {
  const { callbackRes } = await signIn(makeEnv(), { email: 'Staff@Example.COM' });
  assert.ok(sessionSet(callbackRes));
});

test('the state must match the sign-in cookie, and the cookie must be present and fresh', async () => {
  const env = makeEnv();
  for (const options of [
    { stateOverride: 'a-forged-state-value' },
    { keepLoginCookie: false },
    { callbackAt: NOW + 11 * 60 * 1000 }, // the sign-in cookie lives 10 minutes
  ]) {
    const { callbackRes } = await signIn(env, options);
    assert.equal(callbackRes.headers.location, '/studio?error=login_failed', JSON.stringify(options));
    assert.equal(sessionSet(callbackRes), undefined);
  }
});

test('a session cookie cannot stand in for the sign-in cookie', async () => {
  const env = makeEnv();
  const session = await signSession(env, { email: STAFF, name: 'x' }, NOW);
  const res = await call({ url: '/api/admin?op=callback&code=c&state=anything', cookie: `kaiu_oauth=${session}` }, { env });
  assert.equal(res.headers.location, '/studio?error=login_failed');
});

test('the ID token is checked: nonce, issuer, audience, expiry, signature, verified email', async () => {
  const env = makeEnv();
  const outsiderKey = (await generateKeyPair('RS256')).privateKey;
  const cases = {
    'wrong nonce': { claims: { nonce: 'not-the-nonce' } },
    'wrong issuer': { claims: { iss: 'https://evil.example' } },
    'wrong audience': { claims: { aud: 'another-client' } },
    'expired': { claims: { exp: Math.floor(NOW / 1000) - 60 } },
    'unverified email': { claims: { email_verified: false } },
    'signed by someone else': { signWith: outsiderKey },
  };
  for (const [label, options] of Object.entries(cases)) {
    // `nonce` in claims overrides the real one only for the wrong-nonce case.
    const { callbackRes } = await signIn(env, options);
    assert.equal(callbackRes.headers.location, '/studio?error=login_failed', label);
    assert.equal(sessionSet(callbackRes), undefined, label);
  }
  // The old accounts.google.com issuer form is accepted.
  assert.ok(sessionSet((await signIn(env, { claims: { iss: 'accounts.google.com' } })).callbackRes));
});

test('Google refusing the code, or the user cancelling, ends in login_failed', async () => {
  const env = makeEnv();
  assert.equal((await signIn(env, { tokenStatus: 400 })).callbackRes.headers.location, '/studio?error=login_failed');
  const cancelled = await call({ url: '/api/admin?op=callback&error=access_denied&state=x' }, { env });
  assert.equal(cancelled.headers.location, '/studio?error=login_failed');
  const bare = await call({ url: '/api/admin?op=callback' }, { env });
  assert.equal(bare.headers.location, '/studio?error=login_failed');
});

/* ---- uploads ------------------------------------------------------------ */

test('upload names: only swatch, hires and render-1..12 with a PNG, JPEG or WebP extension', () => {
  for (const ok of ['swatch.png', 'swatch.jpg', 'swatch.jpeg', 'swatch.webp', 'hires.png', 'render-1.webp', 'render-12.jpg']) assert.ok(kindOfName(ok), ok);
  for (const bad of ['swatch.gif', 'swatch.svg', 'swatch.heic', 'swatch', 'Swatch.png', 'render-0.png', 'render-13.png', 'render-01.png', 'render-1.png.exe', '../swatch.png', 'x/swatch.png', 'swatch.png/', '', null, 5]) {
    assert.equal(kindOfName(bad), null, String(bad));
  }
  assert.equal(kindOfName(`render-${MAX_RENDERS}.png`), 'render');
});

test('upload paths: only admin-uploads/<job>/<fixed name>, with the cap of that kind', () => {
  assert.deepEqual(parseUploadPath(`admin-uploads/${JOB}/swatch.png`), { jobId: JOB, name: 'swatch.png', kind: 'swatch', maxBytes: LIMITS.swatch.maxBytes });
  assert.equal(parseUploadPath(`admin-uploads/${JOB}/hires.webp`).maxBytes, LIMITS.hires.maxBytes);
  assert.equal(parseUploadPath(`admin-uploads/${JOB}/render-3.jpg`).maxBytes, LIMITS.render.maxBytes);
  assert.equal(LIMITS.swatch.maxBytes, 20 * 1024 * 1024);
  assert.equal(LIMITS.hires.maxBytes, 30 * 1024 * 1024);
  assert.equal(LIMITS.render.maxBytes, 40 * 1024 * 1024);
  for (const bad of [
    'admin-jobs/' + JOB + '/swatch.png', // another folder
    'admin-uploads/swatch.png', // no job
    `admin-uploads/${JOB}/sub/swatch.png`, // deeper
    `admin-uploads/../admin-jobs/${JOB}/job.json`,
    `admin-uploads/${JOB}/..%2Fjob.json`,
    `admin-uploads/not-a-uuid/swatch.png`,
    `admin-uploads/${JOB.toUpperCase()}/swatch.png`,
    `admin-uploads/${JOB}/evil.png`, // not a fixed name
    `admin-uploads/${JOB}/swatch.png.html`,
    `/admin-uploads/${JOB}/swatch.png`,
    'products.json',
    '',
    undefined,
  ]) {
    assert.equal(parseUploadPath(bad), null, String(bad));
  }
});

const tokenRequest = (pathname, extra = {}) => ({ type: 'blob.generate-client-token', payload: { pathname, clientPayload: null, multipart: false, ...extra } });

async function askForToken(env, cookie, body, options = {}) {
  return call({ method: 'POST', url: '/api/admin?op=upload', cookie, body, ...options }, { env });
}

test('upload hands a signed-in user a token limited to one path, the image types and that kind of size', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  for (const [name, cap] of [['swatch.png', LIMITS.swatch.maxBytes], ['hires.jpg', LIMITS.hires.maxBytes], ['render-12.webp', LIMITS.render.maxBytes]]) {
    const pathname = `admin-uploads/${JOB}/${name}`;
    const res = await askForToken(env, cookie, tokenRequest(pathname));
    assert.equal(res.statusCode, 200, name);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.json.type, 'blob.generate-client-token');
    const grant = getPayloadFromClientToken(res.json.clientToken);
    assert.equal(grant.pathname, pathname);
    assert.deepEqual(grant.allowedContentTypes, ALLOWED_TYPES);
    assert.deepEqual(ALLOWED_TYPES, ['image/png', 'image/jpeg', 'image/webp']);
    assert.equal(grant.maximumSizeInBytes, cap);
    assert.notEqual(grant.addRandomSuffix, true, 'the uploaded name must stay as it is');
    assert.equal(grant.allowOverwrite, true);
    assert.ok(grant.validUntil > NOW && grant.validUntil <= NOW + 31 * 60 * 1000);
    assert.equal(grant.onUploadCompleted, undefined, 'no callback is set');
  }
});

test('upload refuses a path outside the job folder or with a name the server did not choose', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  for (const pathname of [`admin-uploads/${JOB}/evil.png`, `admin-jobs/${JOB}/job.json`, `admin-uploads/${JOB}/../other.png`, 'src/products.json', `admin-uploads/${JOB}/swatch.svg`, `admin-uploads/${JOB}/swatch.gif`]) {
    const res = await askForToken(env, cookie, tokenRequest(pathname));
    assert.equal(res.statusCode, 400, pathname);
    assert.deepEqual(res.json, { ok: false, error: 'upload_not_allowed' }, pathname);
  }
});

test('upload refuses other event types, junk bodies, and a job that was already published', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  const completed = { type: 'blob.upload-completed', payload: { blob: {}, tokenPayload: null } };
  assert.equal((await askForToken(env, cookie, completed)).statusCode, 400);
  assert.equal((await askForToken(env, cookie, '{not json')).statusCode, 400);
  assert.equal((await askForToken(env, cookie, '[]')).statusCode, 400);

  const store = await openStore(env);
  await store.write(jobPaths(JOB).job, '{}');
  const res = await askForToken(env, cookie, tokenRequest(`admin-uploads/${JOB}/swatch.png`));
  assert.equal(res.statusCode, 400);
  assert.equal(res.json.error, 'upload_not_allowed');
});

test('upload needs a session', async () => {
  const res = await askForToken(makeEnv(), undefined, tokenRequest(`admin-uploads/${JOB}/swatch.png`));
  assert.equal(res.statusCode, 401);
});

/* ---- products ---------------------------------------------------------- */

test('products lists every product, hidden ones too, read from the branch through the GitHub App', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  const github = makeFetch();
  const res = await call({ url: '/api/admin?op=products', cookie }, { env, fetchImpl: github.fetchImpl });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json.products.map((p) => p.id), ['athens-fixture-oak', 'athens-hidden-ash']);
  assert.equal(res.json.products[1].hidden, true);
  assert.deepEqual(res.json.photos, { 'athens-fixture-oak': { hiRes: true, roomViews: 3 }, 'athens-hidden-ash': { hiRes: false, roomViews: 0 } });

  // How it asked GitHub: an App JWT for the token, then the installation token, on the branch.
  const [tokenCall, ...reads] = github.calls;
  assert.equal(tokenCall.method, 'POST');
  const appJwt = tokenCall.headers.Authorization.replace('Bearer ', '');
  const { payload } = await jwtVerify(appJwt, crypto.createPublicKey(appPem.publicKey), { currentDate: new Date(NOW) });
  assert.equal(payload.iss, '12345');
  assert.ok(payload.exp - payload.iat <= 10 * 60);
  assert.deepEqual(JSON.parse(tokenCall.body), { repositories: ['kaiu'], permissions: { contents: 'read', actions: 'write' } });
  assert.ok(reads.every((c) => c.headers.Authorization === 'Bearer ghs_installation_token' && c.url.endsWith('?ref=main') && /raw/.test(c.headers.Accept)));
});

test('products reports a GitHub failure as a generic error', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  const lines = await captureErrors(async () => {
    const res = await call({ url: '/api/admin?op=products', cookie }, { env, fetchImpl: async () => new Response('boom', { status: 500 }) });
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.json, { ok: false, error: 'server_error' });
  });
  assert.ok(lines.length);
  assert.ok(!lines.join('\n').includes('PRIVATE KEY'));
});

test('the GitHub App key can be pasted with \\n, as real line breaks, or as base64', () => {
  const pem = appPem.privateKey.trim();
  assert.equal(normalizePem(pem), pem);
  assert.equal(normalizePem(pem.replace(/\n/g, '\\n')), pem);
  assert.equal(normalizePem(Buffer.from(pem).toString('base64')), pem);
});

/* ---- publish ----------------------------------------------------------- */

const PNG = async (width = 1000, height = 1300) => sharp({ create: { width, height, channels: 3, background: { r: 120, g: 90, b: 60 } } }).png().toBuffer();

async function putUpload(env, jobId, name, data = 'x') {
  const store = await openStore(env);
  const abs = path.join(env.ADMIN_BLOB_LOCAL_DIR, jobPaths(jobId).uploads, name);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, data);
  return store;
}

const publishCall = (env, cookie, body, github, extra = {}) =>
  call({ method: 'POST', url: '/api/admin?op=publish', cookie, body, ...extra }, { env, fetchImpl: github.fetchImpl });

const readStored = (env, jobId, which) => JSON.parse(fs.readFileSync(path.join(env.ADMIN_BLOB_LOCAL_DIR, jobPaths(jobId)[which]), 'utf8'));

test('publish stores the job and a queued status, then starts the workflow with the same job id', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env, STAFF, 'Siti Aminah');
  await putUpload(env, JOB, 'swatch.png');
  await putUpload(env, JOB, 'render-1.webp');
  const github = makeFetch();
  const res = await publishCall(env, cookie, { jobId: JOB, action: 'create', product: NEW_PRODUCT, files: { swatch: 'swatch.png', renders: ['render-1.webp'] } }, github);
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json, { ok: true, jobId: JOB });

  const job = readStored(env, JOB, 'job');
  assert.equal(job.jobId, JOB);
  assert.equal(job.action, 'create');
  assert.equal(job.requestedBy, STAFF, 'the email stays in the private store');
  assert.equal(job.requestedByName, 'Siti Aminah');
  assert.equal(job.product.id, 'athens-admin-api-oak');
  assert.equal(job.product.collectionLabel, 'Athens');
  assert.deepEqual(job.files, { swatch: 'swatch.png', renders: ['render-1.webp'] });

  const status = readStored(env, JOB, 'status');
  assert.equal(status.state, 'queued');
  assert.deepEqual(Object.keys(status), Object.keys(statusDocument('queued')), 'the same shape the Action writes');

  const dispatch = github.calls.find((c) => c.url.endsWith('/dispatches'));
  assert.deepEqual(JSON.parse(dispatch.body), { ref: 'main', inputs: { job_id: JOB } });
  assert.equal(dispatch.headers.Authorization, 'Bearer ghs_installation_token');
});

test('the job the API writes is one the batch-3 Action steps and the publish script accept', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env, STAFF, 'Siti Aminah');
  await putUpload(env, JOB, 'swatch.png', await PNG(1000, 1300));
  const github = makeFetch({ catalogue: JSON.parse(fs.readFileSync(new URL('../src/products.json', import.meta.url), 'utf8')) });
  const res = await publishCall(env, cookie, { jobId: JOB, action: 'create', product: NEW_PRODUCT, files: { swatch: 'swatch.png' } }, github);
  assert.equal(res.statusCode, 200, res.body);

  // What the Action does next: download the job and its photographs, then run the publish script.
  const s = settings({ JOB_ID: JOB, WORK_DIR: tempDir('work') });
  assert.equal(await fetchJob(s, await openStore(env)), true);
  const result = await publishProduct(s.jobDir, { dryRun: true, quiet: true });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.productId, 'athens-admin-api-oak');

  // The commit message names the person, never the address.
  const job = JSON.parse(fs.readFileSync(path.join(s.jobDir, 'job.json'), 'utf8'));
  const message = commitMessage(job, result);
  assert.equal(message, 'Add Athens Admin Api Oak (by Siti Aminah)');
  assert.ok(!message.includes('@') && !message.includes(STAFF));
});

test('publish without a Google name uses the part of the email before @', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env, STAFF, '');
  const github = makeFetch();
  const res = await publishCall(env, cookie, { action: 'hide', product: { id: 'athens-fixture-oak' } }, github);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(readStored(env, res.json.jobId, 'job').requestedByName, 'Staff');
});

test('publish refuses without a session, and from another site', async () => {
  const env = makeEnv();
  const github = makeFetch();
  assert.equal((await publishCall(env, undefined, { action: 'hide', product: { id: 'athens-fixture-oak' } }, github)).statusCode, 401);
  const cookie = await sessionFor(env);
  assert.equal((await publishCall(env, cookie, { action: 'hide', product: { id: 'athens-fixture-oak' } }, github, { origin: 'https://evil.test' })).statusCode, 403);
  assert.equal(github.calls.filter((c) => c.url.endsWith('/dispatches')).length, 0);
  assert.deepEqual(fs.readdirSync(env.ADMIN_BLOB_LOCAL_DIR), []);
});

test('publish refuses invalid products with a message per field, and starts nothing', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  await putUpload(env, JOB, 'swatch.png');
  const github = makeFetch();
  const bad = { ...NEW_PRODUCT, name: 'Athens <b>Oak</b>', collection: 'mars', tones: [], longDesc: '' };
  const res = await publishCall(env, cookie, { jobId: JOB, action: 'create', product: bad, files: { swatch: 'swatch.png' } }, github);
  assert.equal(res.statusCode, 422);
  assert.equal(res.json.error, 'validation_failed');
  assert.deepEqual(Object.keys(res.json.errors).sort(), ['collection', 'longDesc', 'name', 'tones']);
  assert.ok(res.json.errors.name.en && res.json.errors.name.id);
  assert.equal(github.calls.filter((c) => c.url.endsWith('/dispatches')).length, 0);
  assert.equal(fs.existsSync(path.join(env.ADMIN_BLOB_LOCAL_DIR, jobPaths(JOB).job)), false);
});

test('publish checks the name against the catalogue it just read (a hidden veneer still counts)', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  await putUpload(env, JOB, 'swatch.png');
  const res = await publishCall(env, cookie, { jobId: JOB, action: 'create', product: { ...NEW_PRODUCT, name: 'Athens Hidden Ash' }, files: { swatch: 'swatch.png' } }, makeFetch());
  assert.equal(res.statusCode, 422);
  assert.ok(res.json.errors.name);
});

test('publish needs the photographs it names to be in the store, in the fixed names, under their caps', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  await putUpload(env, JOB, 'swatch.png');
  const github = makeFetch();
  const attempt = (files, action = 'create') => publishCall(env, cookie, { jobId: JOB, action, product: action === 'create' ? NEW_PRODUCT : { id: 'athens-fixture-oak' }, files }, github);

  assert.deepEqual(Object.keys((await attempt({})).json.errors), ['swatch']); // a new veneer needs a swatch
  assert.deepEqual(Object.keys((await attempt({ swatch: 'swatch.png', hires: 'hires.png' })).json.errors), ['hires']); // never uploaded
  assert.deepEqual(Object.keys((await attempt({ swatch: 'evil.png' })).json.errors), ['swatch']); // not a name the server chose
  assert.deepEqual(Object.keys((await attempt({ swatch: '../swatch.png' })).json.errors), ['swatch']);
  assert.deepEqual(Object.keys((await attempt({ swatch: 'swatch.png', renders: ['swatch.png'] })).json.errors), ['renders']);
  assert.deepEqual(Object.keys((await attempt({ swatch: 'swatch.png', renders: Array.from({ length: 13 }, (_, i) => `render-${i + 1}.png`) })).json.errors), ['renders']);
  assert.deepEqual(Object.keys((await attempt({ swatch: 'swatch.png', extra: 'x' })).json.errors), ['files']);
  assert.deepEqual(Object.keys((await attempt({ swatch: 'swatch.png' }, 'hide')).json.errors), ['files']); // hide takes no files
  assert.equal(github.calls.filter((c) => c.url.endsWith('/dispatches')).length, 0);

  // An upload larger than its cap is refused too (a sparse file stands in for 21 MB).
  const big = path.join(env.ADMIN_BLOB_LOCAL_DIR, jobPaths(JOB).uploads, 'swatch.png');
  fs.truncateSync(big, LIMITS.swatch.maxBytes + 1);
  const tooBig = await attempt({ swatch: 'swatch.png' });
  assert.equal(tooBig.statusCode, 422);
  assert.match(tooBig.json.errors.swatch.en, /larger than 20 MB/);
});

test('publish: an update changes only what is sent, "renders: []" removes the room views, and a name cannot change', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  const github = makeFetch();
  const ok = await publishCall(env, cookie, { jobId: JOB, action: 'update', product: { id: 'athens-fixture-oak', longDesc: 'A better description.' }, files: { renders: [] } }, github);
  assert.equal(ok.statusCode, 200, ok.body);
  const job = readStored(env, JOB, 'job');
  assert.equal(job.product.longDesc, 'A better description.');
  assert.equal(job.product.species, 'Oak');
  assert.deepEqual(job.files, { renders: [] });

  const rename = await publishCall(env, cookie, { jobId: '1f8fad5b-d9cb-469f-a165-70867728950e', action: 'update', product: { id: 'athens-fixture-oak', name: 'Athens Other Name' } }, github);
  assert.equal(rename.statusCode, 422);
  assert.ok(rename.json.errors.name);
  const ghost = await publishCall(env, cookie, { jobId: '2f8fad5b-d9cb-469f-a165-70867728950e', action: 'delete', product: { id: 'no-such-veneer' } }, github);
  assert.equal(ghost.statusCode, 422);
  assert.ok(ghost.json.errors.id);
});

test('publish: hide and delete send only the id', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  const github = makeFetch();
  const res = await publishCall(env, cookie, { action: 'delete', product: { id: 'athens-hidden-ash', name: 'ignored', longDesc: 'ignored' } }, github);
  assert.equal(res.statusCode, 200, res.body);
  const job = readStored(env, res.json.jobId, 'job');
  assert.deepEqual(job.product, { id: 'athens-hidden-ash' });
  assert.equal(job.files, undefined);
  assert.match(res.json.jobId, /^[0-9a-f-]{36}$/, 'made by the server when there are no photographs');
});

test('publish: job ids must be UUIDs, are needed with photographs, and are used once', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  const github = makeFetch();
  const body = { action: 'hide', product: { id: 'athens-fixture-oak' } };
  for (const jobId of ['short', '../../etc/passwd', `${JOB}/x`, JOB.toUpperCase(), 5, '']) {
    assert.equal((await publishCall(env, cookie, { ...body, jobId }, github)).statusCode, 400, String(jobId));
  }
  assert.equal((await publishCall(env, cookie, { action: 'create', product: NEW_PRODUCT, files: { swatch: 'swatch.png' } }, github)).statusCode, 400);

  assert.equal((await publishCall(env, cookie, { ...body, jobId: JOB }, github)).statusCode, 200);
  const again = await publishCall(env, cookie, { ...body, jobId: JOB }, github);
  assert.equal(again.statusCode, 409);
  assert.equal(again.json.error, 'job_exists');
});

test('publish: if GitHub cannot start the workflow the job is taken back, so the same id can be sent again', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  const body = { jobId: JOB, action: 'hide', product: { id: 'athens-fixture-oak' } };
  const lines = await captureErrors(async () => {
    const res = await publishCall(env, cookie, body, makeFetch({ dispatchStatus: 500 }));
    assert.equal(res.statusCode, 502);
    assert.deepEqual(res.json, { ok: false, error: 'github_unavailable' });
  });
  assert.ok(lines.length);
  assert.equal(fs.existsSync(path.join(env.ADMIN_BLOB_LOCAL_DIR, jobPaths(JOB).job)), false);
  assert.equal(fs.existsSync(path.join(env.ADMIN_BLOB_LOCAL_DIR, jobPaths(JOB).status)), false);
  assert.equal((await publishCall(env, cookie, body, makeFetch())).statusCode, 200);
});

test('publish refuses a body that is not JSON or is too large', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  const github = makeFetch();
  assert.equal((await publishCall(env, cookie, '{nope', github)).statusCode, 400);
  assert.equal((await publishCall(env, cookie, '[]', github)).statusCode, 400);
  assert.equal((await publishCall(env, cookie, JSON.stringify({ action: 'hide', product: { id: 'x', pad: 'y'.repeat(70000) } }), github)).statusCode, 400);
});

test('buildJob never copies unknown fields from the request into the job', () => {
  const built = buildJob(
    { action: 'create', product: { ...NEW_PRODUCT, id: 'hacked', image: '/etc/passwd', hiResImage: 'x', hidden: 'yes please', evil: 1 }, files: { swatch: 'swatch.png' }, requestedBy: 'boss@example.com', requestedByName: 'Boss' },
    { existing: CATALOGUE, uploaded: new Map([['swatch.png', 10]]), user: { email: STAFF, name: 'Siti' }, newJobId: JOB }
  );
  // "hidden" must be a boolean, so this request is refused rather than half-accepted.
  assert.equal(built.ok, false);
  assert.ok(built.errors.hidden);

  const clean = buildJob(
    { action: 'create', product: { ...NEW_PRODUCT, id: 'hacked', image: '/etc/passwd', evil: 1 }, files: { swatch: 'swatch.png' }, requestedBy: 'boss@example.com', requestedByName: 'Boss' },
    { existing: CATALOGUE, uploaded: new Map([['swatch.png', 10]]), user: { email: STAFF, name: 'Siti' }, newJobId: JOB }
  );
  assert.equal(clean.ok, true);
  assert.equal(clean.job.product.id, 'athens-admin-api-oak');
  assert.equal(clean.job.product.image, undefined);
  assert.equal(clean.job.product.evil, undefined);
  assert.equal(clean.job.requestedBy, STAFF);
  assert.equal(clean.job.requestedByName, 'Siti');
});

test('queuedStatus has the keys of the status the Action writes', () => {
  assert.deepEqual(Object.keys(queuedStatus()), Object.keys(statusDocument('queued')));
});

/* ---- status ------------------------------------------------------------ */

test('status returns the job\'s status.json, 404 for an unknown job, 400 for a bad id', async () => {
  const env = makeEnv();
  const cookie = await sessionFor(env);
  const store = await openStore(env);
  await store.write(jobPaths(JOB).status, JSON.stringify({ ...queuedStatus(), state: 'processing' }));
  const res = await call({ url: `/api/admin?op=status&jobId=${JOB}`, cookie }, { env });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.status.state, 'processing');
  assert.equal(res.headers['cache-control'], 'no-store');

  assert.equal((await call({ url: '/api/admin?op=status&jobId=1f8fad5b-d9cb-469f-a165-70867728950e', cookie }, { env })).statusCode, 404);
  for (const bad of ['', 'x', '../../x', `${JOB}/..`]) {
    assert.equal((await call({ url: `/api/admin?op=status&jobId=${encodeURIComponent(bad)}`, cookie }, { env })).statusCode, 400, bad);
  }
});

/* ---- privacy and the rest ---------------------------------------------- */

test('the Blob helper refuses the local-folder mode on Vercel', async () => {
  const { openAdminStore } = await import('../api/_lib/store.js');
  await assert.rejects(openAdminStore({ ADMIN_BLOB_LOCAL_DIR: tempDir('x'), VERCEL: '1' }), ConfigError);
  assert.ok(await openAdminStore({ ADMIN_BLOB_LOCAL_DIR: tempDir('x') }));
});

test('nothing the API logs contains an email address, a secret or a key', async () => {
  const env = makeEnv();
  const lines = await captureErrors(async () => {
    await signIn(env, { email: OUTSIDER });
    await signIn(env, { claims: { aud: 'wrong' } });
    await signIn(env, { tokenStatus: 400 });
    const cookie = await sessionFor(env);
    await publishCall(env, cookie, { jobId: JOB, action: 'hide', product: { id: 'athens-fixture-oak' } }, makeFetch({ dispatchStatus: 500 }));
    await call({ url: '/api/admin?op=products', cookie }, { env, fetchImpl: async () => new Response('x', { status: 500 }) });
  });
  assert.ok(lines.length >= 4);
  const text = lines.join('\n');
  for (const secret of [STAFF, OUTSIDER, SECRET, 'google-secret', 'PRIVATE KEY', 'ghs_installation_token', 'vercel_blob_rw_']) assert.ok(!text.includes(secret), `${secret} in the log`);
});

test('the default export is the handler Vercel and the dev server call', async () => {
  const res = makeRes();
  await captureErrors(() => handler(makeReq({ url: '/api/admin?op=me', cookie: 'kaiu_session=a.b.c' }), res));
  assert.equal(res.statusCode, 500); // no SESSION_SECRET in the test process: fails closed
  assert.deepEqual(res.json, { ok: false, error: 'server_error' });
});

test('the contact form still works through the shared origin check, rate limiter and body reader', async () => {
  process.env.CONTACT_SHEET_ENDPOINT = 'https://script.example.test/exec';
  const original = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url, body: init.body });
    return new Response('ok', { status: 200 });
  };
  /** contact.js answers with res.status(n).json(x), as Vercel's response does. */
  const post = async (body, origin = 'https://www.example.test') => {
    const reply = { status: 0, body: null };
    const res = {
      setHeader() {},
      status(code) {
        reply.status = code;
        return res;
      },
      json(payload) {
        reply.body = payload;
        return res;
      },
    };
    await contact(makeReq({ method: 'POST', url: '/api/contact', body, origin }), res);
    return reply;
  };
  try {
    const form = { name: 'Siti Aminah', email: 'siti@example.com', phone: '+62 812 3456', projectType: 'office', message: 'Hello there' };
    const ok = await post(form);
    assert.deepEqual(ok, { status: 200, body: { ok: true } });
    assert.equal(sent.length, 1);
    assert.equal(JSON.parse(sent[0].body).email, 'siti@example.com');

    assert.equal((await post(form, 'https://evil.test')).status, 403);
    assert.equal((await post({ ...form, email: 'nope' })).status, 400);
    assert.equal((await post('{broken')).status, 400);
    assert.equal((await post('x'.repeat(9000))).status, 400);
  } finally {
    globalThis.fetch = original;
    delete process.env.CONTACT_SHEET_ENDPOINT;
  }
});

test('the contact form is still throttled to 5 posts per address', async () => {
  process.env.CONTACT_SHEET_ENDPOINT = 'https://script.example.test/exec';
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('ok', { status: 200 });
  const statuses = [];
  try {
    for (let i = 0; i < 7; i++) {
      const reply = { status: 0 };
      const res = { setHeader() {}, status: (c) => ((reply.status = c), res), json: () => res };
      await contact(makeReq({ method: 'POST', url: '/api/contact', headers: { 'x-forwarded-for': '192.0.2.77' }, body: { name: 'Siti Aminah', email: 'siti@example.com', phone: '+62 812 3456', projectType: 'office', message: 'Hi' } }), res);
      statuses.push(reply.status);
    }
  } finally {
    globalThis.fetch = original;
    delete process.env.CONTACT_SHEET_ENDPOINT;
  }
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429, 429]);
});

test('login is throttled per address (best effort; the Vercel firewall is the real limit)', async () => {
  const env = makeEnv();
  const statuses = [];
  for (let i = 0; i < 32; i++) statuses.push((await call({ url: '/api/admin?op=login', headers: { 'x-forwarded-for': '192.0.2.55' } }, { env })).statusCode);
  assert.equal(statuses[0], 302);
  assert.equal(statuses[29], 302);
  assert.equal(statuses[30], 429);
});
