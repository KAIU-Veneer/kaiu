/**
 * Live check of the admin API against a running site, without Google.
 *
 *   npm run dev                          (in one terminal)
 *   node scripts/admin-smoke.mjs         (in another)
 *   node scripts/admin-smoke.mjs --publish
 *
 * It reads the same settings the site uses (.env.local), signs itself in by
 * minting a session cookie from SESSION_SECRET for the first address in
 * ADMIN_EMAILS (so it cannot test Google sign-in itself: do that once by hand
 * in a browser), then checks, in order:
 *
 *   1. protected ops refuse a request with no cookie
 *   2. me answers with your address
 *   3. products reads the catalogue from GitHub
 *   4. upload hands out a token and a small test photograph really reaches Blob
 *
 * With --publish it goes on to publish a clearly named test veneer, "Athens
 * Smoke Test Oak" (a create; delete it afterwards in the admin page), and waits for the workflow's
 * status. THAT REALLY STARTS THE GITHUB ACTION AND COMMITS to the branch in
 * GITHUB_BRANCH. Set GITHUB_BRANCH to a test branch first.
 *
 * Options: --url <address>   the site to test (default PUBLIC_SITE_URL)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import sharp from 'sharp';
import { upload } from '@vercel/blob/client';
import { signSession } from '../api/_lib/session.js';

if (fs.existsSync('.env.local')) process.loadEnvFile('.env.local');
else if (fs.existsSync('.env')) process.loadEnvFile('.env');

const args = process.argv.slice(2);
const publish = args.includes('--publish');
const base = (args.includes('--url') ? args[args.indexOf('--url') + 1] : process.env.PUBLIC_SITE_URL || 'http://localhost:5173').replace(/\/$/, '');
const api = `${base}/api/admin`;

const email = String(process.env.ADMIN_EMAILS || '').split(',')[0].trim().toLowerCase();
if (!email) throw new Error('ADMIN_EMAILS is not set.');
const cookie = `kaiu_session=${await signSession(process.env, { email, name: 'Smoke Test' })}`;
const origin = new URL(base).origin;

let failures = 0;
const check = (label, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
};
const get = (op, extra = '') => fetch(`${api}?op=${op}${extra}`, { headers: { cookie } });
const post = (op, body) => fetch(`${api}?op=${op}`, { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });

// 1
for (const [op, method] of [['me', 'GET'], ['products', 'GET'], ['status', 'GET'], ['upload', 'POST'], ['publish', 'POST'], ['logout', 'POST']]) {
  const res = await fetch(`${api}?op=${op}`, { method, headers: { origin } });
  check(`${op} without a cookie is refused`, res.status === 401, String(res.status));
}

// 2
const me = await (await get('me')).json();
check('me answers', me.ok && me.email === email);

// 3
const catalogue = await (await get('products')).json();
check('products reads the catalogue from GitHub', catalogue.ok && Array.isArray(catalogue.products) && catalogue.products.length > 0, catalogue.ok ? `${catalogue.products.length} veneers` : catalogue.error);

// 4
const jobId = crypto.randomUUID();
const photo = await sharp({ create: { width: 1000, height: 1300, channels: 3, background: { r: 150, g: 110, b: 70 } } }).png().toBuffer();
let uploaded = null;
try {
  uploaded = await upload(`admin-uploads/${jobId}/swatch.png`, photo, {
    access: process.env.BLOB_ACCESS || 'private',
    handleUploadUrl: `${api}?op=upload`,
    headers: { cookie, origin },
    contentType: 'image/png',
  });
} catch (error) {
  console.log(`      ${error.message}`);
}
check('a test photograph uploads to Blob under its fixed name', uploaded?.pathname === `admin-uploads/${jobId}/swatch.png`, uploaded?.pathname);
check('the server refuses a name it did not choose', await (async () => {
  try {
    await upload(`admin-uploads/${jobId}/anything.png`, photo, { access: process.env.BLOB_ACCESS || 'private', handleUploadUrl: `${api}?op=upload`, headers: { cookie, origin }, contentType: 'image/png' });
    return false;
  } catch {
    return true;
  }
})());

// 5 (opt in)
if (publish) {
  console.log(`\nPublishing a test veneer; this starts the real workflow on branch "${process.env.GITHUB_BRANCH || 'main'}".`);
  const created = await (await post('publish', {
    jobId,
    action: 'create',
    product: {
      name: 'Athens Smoke Test Oak',
      collection: 'athens',
      tones: ['light'],
      species: 'Test Oak',
      idSpecies: 'Oak Uji',
      longDesc: 'A test veneer made by scripts/admin-smoke.mjs. Safe to delete.',
      idLongDesc: 'Veneer uji dari scripts/admin-smoke.mjs. Aman dihapus.',
    },
    files: { swatch: 'swatch.png' },
  })).json();
  check('publish accepted the job', created.ok, created.ok ? jobId : `${created.error} ${JSON.stringify(created.errors || '')}`);
  if (created.ok) {
    const state = await waitFor(jobId);
    check('the workflow reported success', state?.state === 'success', `${state?.state}: ${state?.messageEn || ''}`);
    console.log('      Delete the test veneer again from the admin page once it shows up.');
  }
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
process.exitCode = failures ? 1 : 0;

/** Polls status until the job ends or 20 minutes pass. */
async function waitFor(id) {
  const deadline = Date.now() + 20 * 60 * 1000;
  let last = '';
  while (Date.now() < deadline) {
    const body = await (await get('status', `&jobId=${id}`)).json();
    const state = body.status?.state;
    if (state && state !== last) console.log(`      status: ${state}`);
    last = state;
    if (state === 'success' || state === 'failed') return body.status;
    await new Promise((r) => setTimeout(r, 5000));
  }
  return null;
}
