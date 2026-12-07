/**
 * Tests that hold the admin's security settings in place: the headers in
 * vercel.json, Analytics staying off /studio, the publish workflow's handling
 * of its push token, and a few protections that could otherwise be undone
 * without anything visibly breaking.
 *
 *   npm test
 *
 * The attack tests that were run by hand, and the ones that need the live
 * site, are written up in docs/admin/security-tests.md.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ADMIN_PATH } from '../src/adminPath.js';
import { createRateLimiter } from '../api/_lib/http.js';
import { commitMessage, pushAuthEnv } from '../scripts/admin-job.mjs';
import { publishProduct } from '../scripts/publish-product.mjs';
import { adminShell, render } from '../scripts/lib/prerenderHtml.mjs';
import { redact } from '../scripts/lib/redact.mjs';
import { handle } from '../api/admin.js';
import { signSession } from '../api/_lib/session.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

/* ------------------------------------------------------------------ */
/* headers (vercel.json)                                               */
/* ------------------------------------------------------------------ */

const rules = JSON.parse(read('vercel.json')).headers;

// Vercel turns "source" into a regular expression with path-to-regexp in strict
// mode (a trailing slash counts) and case-sensitive. For patterns made only of
// plain text and (groups), that expression is the source itself, anchored at
// both ends. ":name" patterns work differently, so the rules tested here may not
// use them: "/studio/:path*" matched /studio but NOT /studio/, which then had no
// security headers at all.
const matches = (rule, url) => new RegExp(`^${rule.source}$`).test(url);

/** Every header Vercel would add to `url` from the rules that carry security settings. */
function headersFor(url) {
  const out = {};
  for (const rule of rules.filter((r) => !r.source.startsWith('/assets/'))) {
    assert.equal(rule.source.includes('/:'), false, `${rule.source}: see the note above matches()`);
    if (!matches(rule, url)) continue;
    for (const { key, value } of rule.headers) {
      assert.equal(key in out, false, `${url} gets ${key} from two rules`);
      out[key] = value;
    }
  }
  return out;
}

const PUBLIC_CSP =
  "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; script-src 'self' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https://i.ytimg.com https://www.googletagmanager.com https://*.google-analytics.com; frame-src https://www.youtube-nocookie.com https://www.youtube.com; connect-src 'self' https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com; upgrade-insecure-requests";

const COMMON = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-DNS-Prefetch-Control': 'off',
};

test('public pages get exactly the headers the site had before the admin existed', () => {
  const urls = ['/', '/products', '/products/athens-almond-oak', '/id/products/x', '/id/studio', '/studios', '/studio-old', '/Studio', '/sitemap.xml', '/robots.txt', '/api/contact', '/assets/index-abc.js', '/404.html'];
  for (const url of urls) assert.deepEqual(headersFor(url), { 'Content-Security-Policy': PUBLIC_CSP, ...COMMON }, url);
});

test('the admin page, with or without a trailing slash, gets its own strict policy and noindex', () => {
  for (const url of [ADMIN_PATH, `${ADMIN_PATH}/`, `${ADMIN_PATH}/anything`, `${ADMIN_PATH}/a/b/`]) {
    const { 'Content-Security-Policy': csp, 'X-Robots-Tag': robots, ...rest } = headersFor(url);
    assert.deepEqual(rest, COMMON, url);
    assert.equal(robots, 'noindex, nofollow', url);
    const directives = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values.join(' ')]));
    assert.deepEqual(directives, {
      'default-src': "'self'",
      'base-uri': "'self'",
      'form-action': "'self'",
      'frame-ancestors': "'none'",
      'object-src': "'none'",
      'script-src': "'self'", // no third-party script runs where staff are signed in
      'style-src': "'self' 'unsafe-inline'",
      'font-src': "'self'",
      'img-src': "'self' data: blob:",
      'frame-src': "'none'",
      'connect-src': "'self' https://vercel.com https://*.blob.vercel-storage.com",
      'upgrade-insecure-requests': '',
    }, url);
  }
});

test('/api/admin is never indexed or cached', () => {
  for (const url of ['/api/admin', '/api/admin/']) {
    const headers = headersFor(url);
    assert.equal(headers['X-Robots-Tag'], 'noindex, nofollow', url);
    assert.equal(headers['Cache-Control'], 'no-store', url);
  }
});

/* ------------------------------------------------------------------ */
/* Analytics and the admin page's own HTML                             */
/* ------------------------------------------------------------------ */

/** What index.html looks like once Vite has built it: its own tags, with the app's files added. */
const builtShell = () =>
  read('index.html')
    .replace('<link rel="stylesheet" href="/src/index.css">', '<script type="module" crossorigin src="/assets/index-abc.js"></script>\n<link rel="stylesheet" crossorigin href="/assets/index-abc.css">')
    .replace('<script type="module" src="/src/main.jsx"></script>\n', '');

test('public pages still set up Google Analytics as before', () => {
  const page = { location: { pathname: '/' } };
  page.window = page; // as in a browser, window is the global object itself
  vm.runInNewContext(read('public/gtag-init.js'), page);
  const calls = page.dataLayer.map((args) => [...args]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], 'js');
  assert.deepEqual(calls[1], ['config', 'G-21Y826VE3D']);
  const html = render(builtShell(), '/about', { title: 'About', description: 'About KAIU' });
  assert.match(html, /googletagmanager\.com\/gtag\/js\?id=G-21Y826VE3D/);
  assert.match(html, /<script src="\/gtag-init\.js"><\/script>/);
  assert.equal(html.includes('kaiu-page'), false);
});

test('the admin page has its own HTML with no Analytics and nothing for search engines', () => {
  const html = adminShell(builtShell());
  assert.equal(/gtag|googletagmanager|google-analytics|G-21Y826VE3D/i.test(html), false);
  assert.equal(/canonical|og:|twitter:|ld\+json|<noscript/i.test(html), false);
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /<script type="module" crossorigin src="\/assets\/index-abc\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" crossorigin href="\/assets\/index-abc\.css">/);
  assert.equal(html.split('<script').length - 1, 1);
  assert.throws(() => adminShell('<html></html>'), /No app script/);
});

test('the public script starts the admin by the marker, not by naming its address', () => {
  const main = read('src/main.jsx');
  assert.match(main, /meta\[name="kaiu-page"\]\[content="admin"\]/);
  assert.match(adminShell(builtShell()), /<meta name="kaiu-page" content="admin">/);
  // The address check is for the dev server only; the build removes it.
  assert.match(main, /import\.meta\.env\.DEV && isAdminPath\(/);
  assert.equal(main.split('isAdminPath(').length - 1, 1);
  for (const file of ['index.html', 'public/gtag-init.js']) assert.equal(read(file).includes(ADMIN_PATH), false, file);
});

test('the page shell loads Analytics only through those two script tags', () => {
  const html = read('index.html');
  assert.equal(html.split('googletagmanager.com').length - 1, 1);
  assert.match(html, /<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-21Y826VE3D"><\/script>\n<script src="\/gtag-init\.js"><\/script>/);
});

/* ------------------------------------------------------------------ */
/* the workflows                                                       */
/* ------------------------------------------------------------------ */

const WORKFLOWS = ['.github/workflows/publish-product.yml', '.github/workflows/cleanup-admin-uploads.yml'];

test('every action is pinned to a full commit SHA and checkout keeps no token', () => {
  for (const file of WORKFLOWS) {
    const text = read(file);
    const uses = [...text.matchAll(/^\s*(?:- )?uses: (.*)$/gm)].map((m) => m[1]);
    assert.ok(uses.length >= 2, file);
    for (const line of uses) assert.match(line, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, `${file}: ${line}`);
    const checkouts = uses.filter((u) => u.startsWith('actions/checkout@')).length;
    assert.equal(text.split('persist-credentials: false\n').length - 1, checkouts, file);
  }
});

/** The steps of the publish job as blocks of text. */
const steps = () => read(WORKFLOWS[0]).split('\n    steps:\n')[1].split(/\n(?=      - )/);

test('only the commit step is given the token that can push', () => {
  const holders = steps().filter((step) => /github\.token|secrets\.GITHUB_TOKEN|PUSH_TOKEN:/.test(step));
  assert.equal(holders.length, 1);
  assert.match(holders[0], /- name: Commit and push\n {8}env:\n {10}PUSH_TOKEN: \$\{\{ github\.token \}\}\n {8}run: node scripts\/admin-job\.mjs commit/);
});

test('no run: script in the workflows has a ${{ }} expression in it', () => {
  for (const file of WORKFLOWS) {
    const lines = read(file).split('\n');
    lines.forEach((line, i) => {
      const run = /^(\s*(?:- )?)run: (.*)$/.exec(line);
      if (!run) return;
      const body = [run[2]];
      for (let j = i + 1; j < lines.length && (!lines[j].trim() || lines[j].search(/\S/) > run[1].length); j += 1) body.push(lines[j]);
      assert.equal(body.join('\n').includes('${{'), false, `${file}:${i + 1}`);
    });
  }
});

test('the push token travels in the environment, limited to github.com', () => {
  assert.deepEqual(pushAuthEnv(undefined), {});
  assert.deepEqual(pushAuthEnv(''), {});
  const env = pushAuthEnv('ghs_example');
  assert.equal(env.GIT_CONFIG_COUNT, '1');
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader');
  assert.equal(env.GIT_CONFIG_VALUE_0, `AUTHORIZATION: basic ${Buffer.from('x-access-token:ghs_example').toString('base64')}`);
});

/* ------------------------------------------------------------------ */
/* what becomes public, and what the photo reader sees                 */
/* ------------------------------------------------------------------ */

test('a commit message never carries an email address or part of one', () => {
  const job = (requestedByName) => ({ action: 'hide', requestedBy: 'siti.aminah@example.com', requestedByName, product: { id: 'athens-a' } });
  const products = [{ id: 'athens-a', name: 'Athens A' }];
  for (const name of ['siti.aminah@example.com', 'Siti <siti.aminah@example.com>', '@siti']) {
    assert.equal(commitMessage(job(name), { productId: 'athens-a' }, products, products), 'Hide Athens A', name);
  }
});

test('a file that does not start like a PNG, JPEG or WebP is refused before the image library reads it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiu-sec-root-'));
  const jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiu-sec-job-'));
  try {
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src/products.json'), '[]\n');
    const picture = sharp({ create: { width: 1200, height: 1500, channels: 3, background: '#886644' } });
    // Real pictures in formats sharp can read but the site does not accept, plus look-alikes.
    const hostile = {
      gif: await picture.clone().gif().toBuffer(),
      tiff: await picture.clone().tiff().toBuffer(),
      svg: Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500"/>'),
      html: Buffer.from('<!doctype html><script>alert(1)</script>'),
      pdf: Buffer.from('%PDF-1.7\n1 0 obj<<>>endobj\n'),
    };
    for (const [kind, data] of Object.entries(hostile)) {
      fs.writeFileSync(path.join(jobDir, 'swatch.png'), data);
      fs.writeFileSync(path.join(jobDir, 'job.json'), JSON.stringify({
        jobId: 'security-test',
        action: 'create',
        product: { name: 'Athens Security Oak', collection: 'athens', tones: ['warm'], species: 'Oak', idSpecies: 'Ek', longDesc: 'A test.', idLongDesc: 'Sebuah tes.' },
        files: { swatch: 'swatch.png' },
      }));
      const result = await publishProduct(jobDir, { root, quiet: true });
      assert.equal(result.ok, false, kind);
      assert.match(result.errors[0].en, /not a photo/, kind);
      assert.deepEqual(result.written, [], kind);
    }
  } finally {
    for (const dir of [root, jobDir]) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the throttle stays exact and keeps a bounded memory under a flood', () => {
  const limited = createRateLimiter({ max: 3, windowMs: 1000 });
  assert.deepEqual([0, 1, 2, 3].map((t) => limited('a', t)), [false, false, false, true]);
  for (let t = 4; t < 5000; t += 1) assert.equal(limited('a', t), true); // still flooding: still refused
  assert.equal(limited('b', 10), false); // another address is unaffected
  assert.equal(limited('a', 7000), false); // quiet for a whole window: let in again
});

/* ------------------------------------------------------------------ */
/* logs                                                                */
/* ------------------------------------------------------------------ */

test('a log line never carries a secret or an email address', () => {
  const env = { BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_store_FIRSTHALF\nSECONDHALF', SESSION_SECRET: 'session-secret-value-0123456789', GOOGLE_CLIENT_SECRET: 'GOCSPX-abcdefgh' };
  const messages = [
    `Headers.append: "Bearer ${env.BLOB_READ_WRITE_TOKEN}" is an invalid header value.`,
    `bad value ${env.SESSION_SECRET} and ${env.GOOGLE_CLIENT_SECRET}`,
    'the part SECONDHALF alone',
    'nobody is called siti.aminah@example.com here',
  ];
  for (const message of messages) {
    const out = redact(message, env);
    assert.equal(/FIRSTHALF|SECONDHALF|session-secret-value|GOCSPX|siti\.aminah/.test(out), false, out);
  }
  assert.equal(redact('GitHub answered 404 reading src/products.json', env), 'GitHub answered 404 reading src/products.json');
});

test('a Blob token with a line break in it fails the request without being logged', async (t) => {
  const lines = [];
  t.mock.method(console, 'error', (...args) => lines.push(args.join(' ')));
  const env = {
    PUBLIC_SITE_URL: 'https://www.example.test',
    SESSION_SECRET: 'a-test-secret-that-is-at-least-32-characters-long',
    ADMIN_EMAILS: 'staff@example.com',
    BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_probestore_FIRSTHALF\nSECONDHALF', // fake; the request cannot be built
  };
  const cookie = `kaiu_session=${await signSession(env, { email: 'staff@example.com', name: 'Siti' })}`;
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(body) { this.body = body; } };
  await handle({ method: 'GET', url: '/api/admin?op=status&jobId=0f8fad5b-d9cb-469f-a165-70867728950e', headers: { cookie } }, res, { env });
  assert.equal(res.statusCode, 500);
  assert.equal(res.body, '{"ok":false,"error":"server_error"}');
  assert.equal(lines.length, 1);
  assert.equal(/FIRSTHALF|SECONDHALF/.test(lines[0]), false, lines[0]);
  assert.match(lines[0], /invalid header value|Bearer \[hidden\]/);
});

test('a token request with no payload is a plain 400, not a server error', async () => {
  const env = { PUBLIC_SITE_URL: 'https://www.example.test', SESSION_SECRET: 'a-test-secret-that-is-at-least-32-characters-long', ADMIN_EMAILS: 'staff@example.com' };
  const cookie = `kaiu_session=${await signSession(env, { email: 'staff@example.com', name: 'Siti' })}`;
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(body) { this.body = body; } };
  const req = {
    method: 'POST',
    url: '/api/admin?op=upload',
    headers: { cookie, origin: env.PUBLIC_SITE_URL },
    body: { type: 'blob.generate-client-token' },
  };
  await handle(req, res, { env });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body, '{"ok":false,"error":"invalid_payload"}');
});
