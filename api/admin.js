/**
 * /api/admin?op=<name>: the server side of the admin page (/studio).
 *
 * One function, routed by the `op` query parameter, to keep the number of
 * Vercel functions low. README.md ("The admin API") explains the whole flow
 * and the setup; this file is the code.
 *
 *   op        method  session  what it does
 *   login     GET     no       sends the browser to Google to sign in
 *   callback  GET     no       Google's return: checks it, starts the session
 *   me        GET     yes      who is signed in: { email, name }
 *   logout    POST    yes      ends the session
 *   products  GET     yes      the catalogue from GitHub, hidden veneers included
 *   upload    POST    yes      permission for the browser to upload one photo to Blob
 *   publish   POST    yes      stores the job in Blob and starts the GitHub Action
 *   status    GET     yes      how a job is going (its status.json)
 *
 * Every request is checked in the same order: the method, then the session
 * (401), then, for POST, the same-origin check (403), then the rate limit
 * (429). Every reply is `Cache-Control: no-store`. Failures are
 * { ok: false, error: '<code>' }: no stack traces, no secrets, no details of
 * what was misconfigured (that goes to the server log only).
 *
 * Settings are in .env.example. A missing one makes the request fail with
 * `server_error` and a log line naming the variable: the admin fails closed.
 */
import crypto from 'node:crypto';
import { handleUpload } from '@vercel/blob/client';
import { ADMIN_PATH } from '../src/adminPath.js';
import { nameToFileBase } from '../src/productSchema.js';
import { sheetName } from '../src/roomViewPaths.js';
import { ConfigError, isAllowedEmail, redirectUri, required } from './_lib/config.js';
import { dispatchWorkflow, githubSettings, readRepoFiles } from './_lib/github.js';
import { authorizationUrl, exchangeCode, verifyIdToken } from './_lib/google.js';
import { clientIp, createRateLimiter, originAllowed, readJsonBody, sendJson } from './_lib/http.js';
import { ALLOWED_TYPES, JOB_ID_PATTERN, UPLOADS_PREFIX, buildJob, parseUploadPath, queuedStatus } from './_lib/jobs.js';
import {
  LOGIN_COOKIE,
  LOGIN_SECONDS,
  SESSION_COOKIE,
  clearLoginCookie,
  clearSessionCookie,
  currentUser,
  loginCookie,
  parseCookies,
  sessionCookie,
  signSession,
  signToken,
  verifyToken,
} from './_lib/session.js';
import { openAdminStore } from './_lib/store.js';
import { jobPaths } from '../scripts/lib/adminBlob.mjs';
import { redact } from '../scripts/lib/redact.mjs';

/**
 * Per-address throttles. Best effort only: each serverless instance counts on
 * its own. The real limit is the Vercel firewall rule on /api/admin (batch 6
 * of the admin build); these keep a flood from doing damage until it is set.
 */
const WINDOW = 10 * 60 * 1000;
const limiters = {
  login: createRateLimiter({ max: 30, windowMs: WINDOW }),
  callback: createRateLimiter({ max: 30, windowMs: WINDOW }),
  upload: createRateLimiter({ max: 150, windowMs: WINDOW }), // a job with 14 photos asks 14 times
  publish: createRateLimiter({ max: 30, windowMs: WINDOW }),
};

const MAX_PUBLISH_BYTES = 64 * 1024;
const MAX_UPLOAD_REQUEST_BYTES = 16 * 1024;
const UPLOAD_TOKEN_MINUTES = 30;

const fail = (res, status, error) => sendJson(res, status, { ok: false, error });

function redirect(res, location, cookies = []) {
  res.statusCode = 302;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Location', location);
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.end();
}

const base64url = (bytes) => Buffer.from(bytes).toString('base64url');

/** Compares two strings in constant time. */
function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/* ------------------------------------------------------------------ */
/* Sign in                                                             */
/* ------------------------------------------------------------------ */

async function login({ res, env, now }) {
  const state = base64url(crypto.randomBytes(24));
  const nonce = base64url(crypto.randomBytes(24));
  const verifier = base64url(crypto.randomBytes(32)); // PKCE: only this server can finish the exchange
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  const token = await signToken(env, 'login', { state, nonce, cv: verifier }, LOGIN_SECONDS, now);
  const target = authorizationUrl({
    clientId: required(env, 'GOOGLE_CLIENT_ID'),
    redirectUri: redirectUri(env),
    state,
    nonce,
    codeChallenge: challenge,
  });
  redirect(res, target, [loginCookie(env, token)]);
}

async function callback({ req, res, env, url, now, fetchImpl, keys }) {
  const back = (error) => redirect(res, `${ADMIN_PATH}?error=${error}`, [clearLoginCookie(env)]);

  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  if (url.searchParams.get('error') || !code || code.length > 2048 || !state) return back('login_failed');

  // The cookie set by `login` proves this browser started the sign-in.
  const claims = await verifyToken(env, 'login', parseCookies(req.headers.cookie)[LOGIN_COOKIE], now);
  if (!claims || !sameText(state, claims.state)) return back('login_failed');

  let identity;
  try {
    const idToken = await exchangeCode({
      code,
      codeVerifier: claims.cv,
      clientId: required(env, 'GOOGLE_CLIENT_ID'),
      clientSecret: required(env, 'GOOGLE_CLIENT_SECRET'),
      redirectUri: redirectUri(env),
      fetchImpl,
    });
    identity = await verifyIdToken(idToken, { clientId: required(env, 'GOOGLE_CLIENT_ID'), nonce: claims.nonce, keys, now });
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    console.error('[admin] sign-in refused:', error?.code || error?.name || 'Error', redact(error?.message, env).slice(0, 120));
    return back('login_failed');
  }

  if (!isAllowedEmail(identity.email, env)) {
    console.error('[admin] sign-in refused: the address is not on ADMIN_EMAILS');
    return back('not_allowed');
  }

  const session = await signSession(env, identity, now);
  redirect(res, ADMIN_PATH, [sessionCookie(env, session), clearLoginCookie(env)]);
}

/* ------------------------------------------------------------------ */
/* Session                                                             */
/* ------------------------------------------------------------------ */

function me({ res, user }) {
  sendJson(res, 200, { ok: true, email: user.email, name: user.name });
}

function logout({ res, env }) {
  res.setHeader('Set-Cookie', clearSessionCookie(env));
  sendJson(res, 200, { ok: true });
}

/* ------------------------------------------------------------------ */
/* The catalogue                                                       */
/* ------------------------------------------------------------------ */

/** The catalogue and room-view counts as they are on the branch now, even before a deploy finishes. */
async function readCatalogue({ env, fetchImpl, now }) {
  const [productsText, roomsText] = await readRepoFiles(githubSettings(env), ['src/products.json', 'src/roomViews.json'], { fetchImpl, now });
  if (!productsText) throw new Error('src/products.json was not found in the repository');
  const products = JSON.parse(productsText);
  if (!Array.isArray(products)) throw new Error('src/products.json is not a list');
  const rooms = roomsText ? JSON.parse(roomsText).veneers || {} : {};
  return { products, rooms };
}

async function products(ctx) {
  const { products: list, rooms } = await readCatalogue(ctx);
  // Kept apart from the products so a form that sends a product back cannot send these too.
  const photos = {};
  for (const p of list) {
    const key = p.hiResImage ? sheetName(p.hiResImage) : nameToFileBase(p.name);
    photos[p.id] = { hiRes: Boolean(p.hiResImage), roomViews: Number(rooms[key] ?? rooms[nameToFileBase(p.name)] ?? 0) };
  }
  sendJson(ctx.res, 200, { ok: true, products: list, photos });
}

/* ------------------------------------------------------------------ */
/* Uploads                                                             */
/* ------------------------------------------------------------------ */

class UploadRefused extends Error {}

/**
 * Vercel Blob client uploads: the browser asks for a token, then uploads the
 * photo straight to Blob (it never passes through this function). A token is
 * given only for admin-uploads/<jobId>/<fixed name> (see api/_lib/jobs.js),
 * only for PNG, JPEG or WebP, only up to that kind's size cap, and never to
 * replace a job that has already been published.
 */
async function upload({ req, res, env, now }) {
  let body;
  try {
    body = await readJsonBody(req, MAX_UPLOAD_REQUEST_BYTES);
  } catch {
    return fail(res, 400, 'invalid_payload');
  }
  // Only token requests. The "upload completed" callback is not used (no callbackUrl is set).
  if (body?.type !== 'blob.generate-client-token' || typeof body.payload?.pathname !== 'string') return fail(res, 400, 'invalid_payload');

  const token = required(env, 'BLOB_READ_WRITE_TOKEN');
  const store = await openAdminStore(env);
  try {
    const result = await handleUpload({
      token,
      request: req,
      body,
      onBeforeGenerateToken: async (pathname) => {
        const rule = parseUploadPath(pathname);
        if (!rule) throw new UploadRefused('path');
        if (await store.read(jobPaths(rule.jobId).job, 1024)) throw new UploadRefused('published');
        return {
          allowedContentTypes: ALLOWED_TYPES,
          maximumSizeInBytes: rule.maxBytes,
          addRandomSuffix: false, // the name in job.json must equal the uploaded name
          allowOverwrite: true, // so a failed upload can be tried again
          validUntil: (now ?? Date.now()) + UPLOAD_TOKEN_MINUTES * 60 * 1000,
        };
      },
    });
    sendJson(res, 200, result);
  } catch (error) {
    if (error instanceof UploadRefused) return fail(res, 400, 'upload_not_allowed');
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Publish and status                                                  */
/* ------------------------------------------------------------------ */

async function publish({ req, res, env, user, now, fetchImpl }) {
  let body;
  try {
    body = await readJsonBody(req, MAX_PUBLISH_BYTES);
  } catch {
    return fail(res, 400, 'invalid_payload');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(res, 400, 'invalid_payload');

  // Without photographs the server can make the id; with them the browser already used one for the uploads.
  const hasFiles = body.files != null && typeof body.files === 'object' && Object.keys(body.files).length > 0;
  let jobId = body.jobId;
  if (jobId == null && !hasFiles) jobId = crypto.randomUUID();
  if (typeof jobId !== 'string' || !JOB_ID_PATTERN.test(jobId)) return fail(res, 400, 'invalid_job_id');

  const store = await openAdminStore(env);
  const paths = jobPaths(jobId);
  // A job id is used once: its files are fixed after Publish.
  if ((await store.read(paths.job, 1024)) || (await store.read(paths.status, 1024))) return fail(res, 409, 'job_exists');

  const { products: existing } = await readCatalogue({ env, fetchImpl, now });
  const uploaded = new Map();
  for (const f of await store.list(paths.uploads)) {
    if (f.pathname.startsWith(UPLOADS_PREFIX + jobId + '/')) uploaded.set(f.pathname.slice(paths.uploads.length), f.size);
  }

  const built = buildJob(body, { existing, uploaded, user, newJobId: jobId, now: new Date(now ?? Date.now()) });
  if (!built.ok) return sendJson(res, 422, { ok: false, error: 'validation_failed', errors: built.errors });

  await store.write(paths.job, `${JSON.stringify(built.job, null, 2)}\n`);
  await store.write(paths.status, `${JSON.stringify(queuedStatus(new Date(now ?? Date.now())), null, 2)}\n`);
  try {
    await dispatchWorkflow(githubSettings(env), jobId, { fetchImpl, now });
  } catch (error) {
    // Nothing was started: take the job back so the same id (and its uploads) can be sent again.
    await store.remove([paths.job, paths.status]).catch(() => {});
    console.error('[admin] could not start the workflow:', redact(error?.message, env).slice(0, 120));
    return fail(res, 502, 'github_unavailable');
  }
  sendJson(res, 200, { ok: true, jobId });
}

async function status({ res, env, url }) {
  const jobId = url.searchParams.get('jobId') || '';
  if (!JOB_ID_PATTERN.test(jobId)) return fail(res, 400, 'invalid_job_id');
  const store = await openAdminStore(env);
  const text = await store.read(jobPaths(jobId).status, 64 * 1024);
  if (!text) return fail(res, 404, 'not_found');
  let doc;
  try {
    doc = JSON.parse(text.toString('utf8'));
  } catch {
    throw new Error('status.json is not valid JSON');
  }
  sendJson(res, 200, { ok: true, status: doc });
}

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */

const OPS = {
  login: { method: 'GET', session: false, limit: 'login', run: login, page: true },
  callback: { method: 'GET', session: false, limit: 'callback', run: callback, page: true },
  me: { method: 'GET', session: true, run: me },
  logout: { method: 'POST', session: true, run: logout },
  products: { method: 'GET', session: true, run: products },
  upload: { method: 'POST', session: true, limit: 'upload', run: upload },
  publish: { method: 'POST', session: true, limit: 'publish', run: publish },
  status: { method: 'GET', session: true, run: status },
};

/**
 * The request handler with its outside world replaceable: `ctx` can carry
 * env, fetchImpl (GitHub, Google), keys (Google's signing keys) and now (ms).
 * The default export below uses the real ones.
 */
export async function handle(req, res, ctx = {}) {
  const env = ctx.env ?? process.env;
  const url = new URL(req.url || '/', 'http://localhost');
  const op = Object.hasOwn(OPS, url.searchParams.get('op') || '') ? OPS[url.searchParams.get('op')] : null;
  try {
    if (!op) return fail(res, 404, 'unknown_op');
    if (req.method !== op.method) {
      res.setHeader('Allow', op.method);
      return fail(res, 405, 'method_not_allowed');
    }

    let user = null;
    if (op.session) {
      user = await currentUser(req, env, ctx.now);
      if (!user) {
        // Drop a cookie that no longer works, so the browser stops sending it.
        if (parseCookies(req.headers.cookie)[SESSION_COOKIE]) res.setHeader('Set-Cookie', clearSessionCookie(env));
        return fail(res, 401, 'not_signed_in');
      }
    }
    if (op.method === 'POST' && !originAllowed(req, env)) return fail(res, 403, 'forbidden');
    if (op.limit && limiters[op.limit](clientIp(req))) return fail(res, 429, 'rate_limited');

    await op.run({ req, res, env, url, user, now: ctx.now, fetchImpl: ctx.fetchImpl ?? fetch, keys: ctx.keys });
  } catch (error) {
    // The detail goes to the server log only, with anything secret taken out first.
    if (error instanceof ConfigError) console.error('[admin] configuration problem:', error.message);
    else console.error('[admin] error in op', url.searchParams.get('op'), '-', error?.name || 'Error', redact(error?.message, env).slice(0, 200));
    if (res.headersSent) return res.end();
    if (op?.page) return redirect(res, `${ADMIN_PATH}?error=server_error`);
    return fail(res, 500, 'server_error');
  }
}

export default function handler(req, res) {
  return handle(req, res);
}
