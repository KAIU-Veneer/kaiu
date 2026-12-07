/**
 * Tests for scripts/admin-job.mjs and scripts/lib/adminBlob.mjs, the steps of
 * the publish GitHub Action around the publish script.
 *
 *   npm test
 *
 * The Blob store is replaced by its local-folder mode (ADMIN_BLOB_LOCAL_DIR),
 * and the git steps run on a tiny scratch repository with a bare "origin" in
 * the system temp folder, so nothing here touches the real repo or network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  MESSAGES,
  cleanup,
  commit,
  commitMessage,
  disallowedPaths,
  expiredBlobs,
  fetchJob,
  filesToFetch,
  finalStatus,
  finish,
  guard,
  oneLine,
  parsePorcelain,
  safeFileName,
  settings,
  statusDocument,
  validJobId,
} from '../scripts/admin-job.mjs';
import { jobPaths, openStore } from '../scripts/lib/adminBlob.mjs';
import { LIMITS } from '../scripts/publish-product.mjs';

const JOB_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

const scratch = [];
test.after(() => scratch.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
const tempDir = (label) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `kaiu-admin-${label}-`));
  scratch.push(dir);
  return dir;
};

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
};

/** A local stand-in store holding one job and its uploads. */
function makeStore(job, uploads = {}) {
  const dir = tempDir('store');
  const paths = jobPaths(JOB_ID);
  if (job !== undefined) write(path.join(dir, paths.job), typeof job === 'string' ? job : JSON.stringify(job));
  for (const [name, data] of Object.entries(uploads)) write(path.join(dir, paths.uploads, name), data);
  return dir;
}

const setup = (storeDir) => {
  const s = settings({ JOB_ID, WORK_DIR: tempDir('work') });
  return { s, storePromise: openStore({ ADMIN_BLOB_LOCAL_DIR: storeDir }) };
};

/* ---- job id and paths ------------------------------------------------ */

test('job ids: only 16-64 lower-case letters, digits and dashes', () => {
  assert.ok(validJobId(JOB_ID));
  assert.ok(validJobId('a'.repeat(16)));
  for (const bad of ['short', 'A'.repeat(20), `${JOB_ID}/..`, `${JOB_ID}\n`, 'a'.repeat(65), '../../aaaaaaaaaaaaaaaa', 12345678901234567]) {
    assert.equal(validJobId(bad), false, String(bad));
  }
  assert.throws(() => jobPaths('../etc/passwd-aaaaaaaa'));
  assert.deepEqual(jobPaths(JOB_ID), {
    job: `admin-jobs/${JOB_ID}/job.json`,
    status: `admin-jobs/${JOB_ID}/status.json`,
    uploads: `admin-uploads/${JOB_ID}/`,
  });
});

test('the local store is refused inside GitHub Actions, and a real store needs a token', async () => {
  await assert.rejects(openStore({ ADMIN_BLOB_LOCAL_DIR: tempDir('x'), GITHUB_ACTIONS: 'true' }), /local tests only/);
  await assert.rejects(openStore({}), /BLOB_READ_WRITE_TOKEN/);
  await assert.rejects(openStore({ BLOB_READ_WRITE_TOKEN: 'x', BLOB_ACCESS: 'secret' }), /BLOB_ACCESS/);
});

test('the local store will not read or write outside its folder', async () => {
  const store = await openStore({ ADMIN_BLOB_LOCAL_DIR: tempDir('store') });
  await assert.rejects(store.write('../outside.json', '{}'), /outside/);
  await assert.rejects(store.read('../../x', 10), /outside/);
});

/* ---- fetch ----------------------------------------------------------- */

const createJob = (files) => ({ jobId: JOB_ID, action: 'create', requestedBy: 'staff@example.com', product: { name: 'Athens Fetch Oak' }, files });

test('fetch downloads job.json and only the photos it names', async () => {
  const storeDir = makeStore(createJob({ swatch: 'swatch.png', hires: 'sheet.jpg', renders: ['r1.png', 'r2.png'] }), {
    'swatch.png': 'S',
    'sheet.jpg': 'H',
    'r1.png': 'R1',
    'r2.png': 'R2',
    'extra.png': 'not named in the job',
  });
  const { s, storePromise } = setup(storeDir);
  assert.equal(await fetchJob(s, await storePromise), true);
  assert.deepEqual(fs.readdirSync(s.jobDir).sort(), ['job.json', 'r1.png', 'r2.png', 'sheet.jpg', 'swatch.png']);
  assert.equal(fs.readFileSync(path.join(s.jobDir, 'r2.png'), 'utf8'), 'R2');
});

test('fetch reports a missing or oversized photo in result.json, in both languages', async () => {
  const big = Buffer.alloc(LIMITS.swatch.maxBytes + 1);
  const storeDir = makeStore(createJob({ swatch: 'swatch.png', renders: ['r1.png'] }), { 'swatch.png': big });
  const { s, storePromise } = setup(storeDir);
  assert.equal(await fetchJob(s, await storePromise), false);
  const result = readJson(path.join(s.jobDir, 'result.json'));
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors.map((e) => e.field), ['swatch', 'renders']);
  assert.match(result.errors[0].en, /larger than 20 MB/);
  assert.match(result.errors[1].en, /Room view 1: the upload was not found/);
  assert.ok(result.errors.every((e) => e.id && e.id !== e.en));
  assert.equal(fs.existsSync(path.join(s.jobDir, 'swatch.png')), false);
});

test('fetch refuses a job file that belongs to another job, and fails when there is none', async () => {
  const { s, storePromise } = setup(makeStore({ ...createJob({}), jobId: 'some-other-job-id-1234' }));
  assert.equal(await fetchJob(s, await storePromise), false);
  assert.equal(readJson(path.join(s.jobDir, 'result.json')).errors[0].field, 'jobId');

  const missing = setup(makeStore(undefined));
  await assert.rejects(fetchJob(missing.s, await missing.storePromise), /No job.json/);
});

test('fetch skips names that are not plain file names', async () => {
  const storeDir = makeStore(createJob({ swatch: '../escape.png', renders: ['.hidden', 'a/b.png', 'ok.png'] }), { 'ok.png': 'OK' });
  const { s, storePromise } = setup(storeDir);
  assert.equal(await fetchJob(s, await storePromise), true);
  assert.deepEqual(fs.readdirSync(s.jobDir).sort(), ['job.json', 'ok.png']);
  for (const name of ['../x', 'a/b', 'a\\b', '.env', 'con:x', '', 'x'.repeat(101), 'a\u0000b']) assert.equal(safeFileName(name), false, name);
  assert.equal(safeFileName('Room 1 (final).png'), true);
});

test('filesToFetch lists swatch, sheet and renders with their size caps', () => {
  const list = filesToFetch(createJob({ swatch: 's.png', hires: 'h.png', renders: ['1.png', '2.png'] }));
  assert.deepEqual(list.map((f) => [f.name, f.field, f.maxBytes]), [
    ['s.png', 'swatch', LIMITS.swatch.maxBytes],
    ['h.png', 'hires', LIMITS.hires.maxBytes],
    ['1.png', 'renders', LIMITS.render.maxBytes],
    ['2.png', 'renders', LIMITS.render.maxBytes],
  ]);
  assert.deepEqual(filesToFetch({ action: 'hide' }), []);
  assert.deepEqual(filesToFetch({ files: ['x'] }), []);
});

/* ---- status ---------------------------------------------------------- */

test('status documents follow the contract', () => {
  const doc = statusDocument('processing', { message: MESSAGES.processing }, new Date('2026-12-04T00:00:00Z'));
  assert.deepEqual(Object.keys(doc), ['state', 'productUrl', 'commitSha', 'messageEn', 'messageId', 'errors', 'updatedAt']);
  assert.equal(doc.updatedAt, '2026-12-04T00:00:00.000Z');
  assert.equal(doc.messageId, MESSAGES.processing.id);
});

function workWith({ result, commit: done } = {}) {
  const s = settings({ JOB_ID, WORK_DIR: tempDir('work') });
  if (result) write(path.join(s.jobDir, 'result.json'), JSON.stringify(result));
  if (done) write(path.join(s.workDir, 'commit.json'), JSON.stringify(done));
  return s;
}

test('final status: success with the page and the commit', () => {
  const s = workWith({ result: { ok: true, productUrl: '/products/athens-x', errors: [] }, commit: { commitSha: 'abc123' } });
  const doc = finalStatus(s);
  assert.equal(doc.state, 'success');
  assert.equal(doc.productUrl, '/products/athens-x');
  assert.equal(doc.commitSha, 'abc123');
  assert.equal(doc.messageEn, MESSAGES.success.en);

  const unchanged = finalStatus(workWith({ result: { ok: true, productUrl: '/products/athens-x', errors: [] }, commit: { commitSha: null } }));
  assert.equal(unchanged.state, 'success');
  assert.equal(unchanged.messageEn, MESSAGES.unchanged.en);
});

test("final status: a refused job shows the script's own messages", () => {
  const errors = [
    { field: 'name', en: 'Name is required.', id: 'Nama wajib diisi.' },
    { field: 'swatch', en: 'Swatch photo: too small.', id: 'Foto swatch: terlalu kecil.' },
  ];
  const doc = finalStatus(workWith({ result: { ok: false, written: [], removed: [], errors } }));
  assert.equal(doc.state, 'failed');
  assert.equal(doc.messageEn, 'Name is required.\nSwatch photo: too small.');
  assert.equal(doc.messageId, 'Nama wajib diisi.\nFoto swatch: terlalu kecil.');
  assert.deepEqual(doc.errors, errors);
  assert.equal(doc.commitSha, null);
});

test('final status: guard, build, push or part-way failures get the generic message', () => {
  for (const s of [
    workWith(), // nothing ran
    workWith({ result: { ok: true, written: [{ path: 'src/products.json' }], errors: [] } }), // guard or build failed after a good publish
    workWith({ result: { ok: false, written: [{ path: 'public/assets/image/X.webp' }], removed: [], errors: [{ field: '_', en: 'Publishing failed part-way...', id: '...' }] } }),
  ]) {
    const doc = finalStatus(s);
    assert.equal(doc.state, 'failed');
    assert.equal(doc.messageEn, MESSAGES.generic.en);
    assert.equal(doc.messageId, MESSAGES.generic.id);
  }
});

test('finish writes status.json; cleanup deletes the uploads and fills in a missing final status', async () => {
  const storeDir = makeStore(createJob({ swatch: 'swatch.png' }), { 'swatch.png': 'S', 'stray.png': 'T' });
  write(path.join(storeDir, 'admin-uploads/another-job-id-123456/keep.png'), 'K');
  const store = await openStore({ ADMIN_BLOB_LOCAL_DIR: storeDir });
  const statusFile = path.join(storeDir, jobPaths(JOB_ID).status);

  // finish crashed or never ran: cleanup writes the generic failure.
  const s = workWith();
  await cleanup(s, store);
  assert.equal(readJson(statusFile).state, 'failed');
  assert.deepEqual(fs.readdirSync(path.join(storeDir, 'admin-uploads')), ['another-job-id-123456']);
  assert.equal(fs.existsSync(path.join(storeDir, jobPaths(JOB_ID).job)), true, 'job.json is kept as a record');

  // finish wrote success: cleanup leaves it alone.
  const ok = workWith({ result: { ok: true, productUrl: '/products/a', errors: [] }, commit: { commitSha: 'abc' } });
  await finish(ok, store);
  assert.equal(readJson(statusFile).state, 'success');
  await cleanup(ok, store);
  assert.equal(readJson(statusFile).state, 'success');

  // An invalid id writes nothing anywhere.
  const before = fs.readFileSync(statusFile, 'utf8');
  await finish(settings({ JOB_ID: '../bad', WORK_DIR: tempDir('w') }), store);
  await cleanup(settings({ JOB_ID: '../bad', WORK_DIR: tempDir('w') }), store);
  assert.equal(fs.readFileSync(statusFile, 'utf8'), before);
});

test('the daily cleanup picks uploads over 24 hours and job records over 30 days', () => {
  const now = Date.parse('2026-12-04T12:00:00Z');
  const hoursAgo = (h) => new Date(now - h * 3600_000);
  const blobs = [
    { pathname: 'admin-uploads/a/1.png', uploadedAt: hoursAgo(25) },
    { pathname: 'admin-uploads/b/1.png', uploadedAt: hoursAgo(23) },
    { pathname: 'admin-jobs/a/job.json', uploadedAt: hoursAgo(31 * 24) },
    { pathname: 'admin-jobs/b/status.json', uploadedAt: hoursAgo(29 * 24) },
    { pathname: 'something-else/old.png', uploadedAt: hoursAgo(1000 * 24) },
  ];
  assert.deepEqual(expiredBlobs(blobs, now).map((b) => b.pathname), ['admin-uploads/a/1.png', 'admin-jobs/a/job.json']);
});

/* ---- guard and commit ------------------------------------------------ */

test('parsePorcelain reads changed, new, deleted and renamed paths', () => {
  const out = [' M src/products.json', '?? public/assets/image/NEW OAK.webp', ' D public/assets/image/OLD.webp', 'R  src/b.js', 'src/a.js', ''].join('\0');
  assert.deepEqual(parsePorcelain(out), ['src/products.json', 'public/assets/image/NEW OAK.webp', 'public/assets/image/OLD.webp', 'src/b.js', 'src/a.js']);
  assert.deepEqual(parsePorcelain(''), []);
});

const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

/** A small repo shaped like the site, a bare origin it pushes to, and a clone. */
function makeRepo() {
  const base = tempDir('git');
  const origin = path.join(base, 'origin.git');
  const seed = path.join(base, 'seed');
  gitIn(base, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  gitIn(base, 'init', '--quiet', '--initial-branch=main', seed);
  write(path.join(seed, 'src/products.json'), '[\n  { "id": "athens-a", "name": "Athens A" }\n]\n');
  write(path.join(seed, 'src/roomViews.json'), '{}\n');
  write(path.join(seed, 'src/App.jsx'), 'export default 1;\n');
  write(path.join(seed, 'public/sitemap.xml'), '<urlset/>\n');
  write(path.join(seed, 'public/assets/image/ATHENS A.webp'), 'A');
  gitIn(seed, 'add', '-A');
  gitIn(seed, 'commit', '--quiet', '-m', 'seed');
  gitIn(seed, 'push', '--quiet', origin, 'HEAD:refs/heads/main');
  const repo = path.join(base, 'repo');
  gitIn(base, 'clone', '--quiet', origin, repo);
  return { origin, seed, repo };
}

function publishInto(repo, s, { name = 'Athens New Oak', id = 'athens-new-oak' } = {}) {
  write(path.join(repo, 'src/products.json'), `[\n  { "id": "athens-a", "name": "Athens A" },\n  { "id": "${id}", "name": "${name}" }\n]\n`);
  write(path.join(repo, `public/assets/image/${name.toUpperCase()}.webp`), 'NEW');
  write(path.join(repo, `public/assets/room-views/${name.toUpperCase()}/.admin-room-views`), '');
  write(path.join(repo, `public/assets/room-views/${name.toUpperCase()}/1.webp`), 'R');
  fs.rmSync(path.join(repo, 'public/assets/image/ATHENS A.webp'));
  write(path.join(s.jobDir, 'job.json'), JSON.stringify({ jobId: JOB_ID, action: 'create', requestedBy: 'staff@example.com', requestedByName: 'Siti\nInjected: line', product: { name } }));
  write(path.join(s.jobDir, 'result.json'), JSON.stringify({ ok: true, productId: id, productUrl: `/products/${id}`, written: [], removed: [], errors: [] }));
}

test('the guard passes allowed changes and lists them, dotfile included', () => {
  const { repo } = makeRepo();
  const s = settings({ JOB_ID, WORK_DIR: tempDir('work') });
  publishInto(repo, s);
  assert.equal(guard(s, repo), true);
  assert.deepEqual(readJson(path.join(s.workDir, 'changes.json')).sort(), [
    'public/assets/image/ATHENS A.webp',
    'public/assets/image/ATHENS NEW OAK.webp',
    'public/assets/room-views/ATHENS NEW OAK/.admin-room-views',
    'public/assets/room-views/ATHENS NEW OAK/1.webp',
    'src/products.json',
  ]);
});

test('the guard fails a change to src/App.jsx or a new file outside the allowed folders', () => {
  const { repo } = makeRepo();
  for (const tamper of [
    () => fs.appendFileSync(path.join(repo, 'src/App.jsx'), 'console.log(1);\n'),
    () => write(path.join(repo, '.github/workflows/evil.yml'), 'x'),
    () => write(path.join(repo, 'public/assets/hires-web/../../index.html'), 'x'),
  ]) {
    gitIn(repo, 'reset', '--quiet', '--hard');
    gitIn(repo, 'clean', '-fdq');
    const s = settings({ JOB_ID, WORK_DIR: tempDir('work') });
    publishInto(repo, s);
    tamper();
    assert.equal(guard(s, repo), false);
    assert.equal(fs.existsSync(path.join(s.workDir, 'changes.json')), false);
  }
  assert.deepEqual(disallowedPaths(repo, ['src/products.json', 'src/data.js', '../outside', 'public/assets/image']), ['src/data.js', '../outside', 'public/assets/image']);
});

test('commit stages only the approved paths, leaves the sitemap out, and pushes once', () => {
  const { origin, repo } = makeRepo();
  const s = settings({ JOB_ID, WORK_DIR: tempDir('work'), TARGET_BRANCH: 'main' });
  publishInto(repo, s);
  assert.equal(guard(s, repo), true);
  write(path.join(repo, 'public/sitemap.xml'), '<urlset>rebuilt</urlset>\n'); // what npm run build does
  assert.equal(commit(s, repo), true);

  const sha = readJson(path.join(s.workDir, 'commit.json')).commitSha;
  assert.equal(gitIn(origin, 'rev-parse', 'main').trim(), sha);
  const files = gitIn(origin, 'show', '--name-only', '--format=', 'main').trim().split('\n').sort();
  assert.equal(files.includes('public/sitemap.xml'), false);
  assert.equal(files.length, 5);
  assert.equal(gitIn(origin, 'log', '-1', '--format=%an <%ae>', 'main').trim(), 'KAIU Admin <admin-bot@noreply.kaiuveneer.co.id>');
  const subject = gitIn(origin, 'log', '-1', '--format=%s', 'main').trim();
  assert.equal(subject, 'Add Athens New Oak (by Siti Injected: line)');
  assert.equal(gitIn(origin, 'rev-list', '--count', 'main').trim(), '2');
});

test('commit rebases and retries when the branch moved meanwhile', () => {
  const { origin, seed, repo } = makeRepo();
  const s = settings({ JOB_ID, WORK_DIR: tempDir('work') });
  publishInto(repo, s);
  assert.equal(guard(s, repo), true);
  write(path.join(repo, 'public/sitemap.xml'), '<urlset>rebuilt</urlset>\n'); // the build leaves this changed, uncommitted
  // Someone else pushes an unrelated change first.
  write(path.join(seed, 'README.md'), 'hello\n');
  gitIn(seed, 'add', '-A');
  gitIn(seed, 'commit', '--quiet', '-m', 'other');
  gitIn(seed, 'push', '--quiet', origin, 'HEAD:refs/heads/main');

  assert.equal(commit(s, repo), true);
  assert.equal(gitIn(origin, 'rev-list', '--count', 'main').trim(), '3');
  assert.equal(gitIn(origin, 'log', '-1', '--format=%s', 'main').trim().startsWith('Add Athens New Oak'), true);
  assert.equal(gitIn(origin, 'log', '-1', '--format=%s', 'main~1').trim(), 'other');
});

test('commit gives up without pushing when the rebase conflicts', () => {
  const { origin, seed, repo } = makeRepo();
  const s = settings({ JOB_ID, WORK_DIR: tempDir('work') });
  publishInto(repo, s);
  assert.equal(guard(s, repo), true);
  write(path.join(seed, 'src/products.json'), '[\n  { "id": "athens-a", "name": "Athens A, renamed" }\n]\n');
  gitIn(seed, 'commit', '--quiet', '-am', 'conflicting');
  gitIn(seed, 'push', '--quiet', origin, 'HEAD:refs/heads/main');
  const before = gitIn(origin, 'rev-parse', 'main').trim();

  assert.throws(() => commit(s, repo), /rebase failed/);
  assert.equal(gitIn(origin, 'rev-parse', 'main').trim(), before);
  assert.equal(fs.existsSync(path.join(s.workDir, 'commit.json')), false);
});

test('commit with nothing changed records success without a commit', () => {
  const { origin, repo } = makeRepo();
  const s = settings({ JOB_ID, WORK_DIR: tempDir('work') });
  const before = gitIn(origin, 'rev-parse', 'main').trim();
  assert.equal(guard(s, repo), true);
  assert.equal(commit(s, repo), true);
  assert.deepEqual(readJson(path.join(s.workDir, 'commit.json')), { commitSha: null });
  assert.equal(gitIn(origin, 'rev-parse', 'main').trim(), before);
});

test('commit messages name the veneer, even for a delete', () => {
  const before = [{ id: 'athens-a', name: 'Athens A' }];
  assert.equal(commitMessage({ action: 'delete', requestedBy: 'x@y.z', requestedByName: 'Xena', product: { id: 'athens-a' } }, { productId: 'athens-a' }, [], before), 'Delete Athens A (by Xena)');
  // The email address never reaches the public commit message.
  assert.equal(commitMessage({ action: 'hide', requestedBy: 'x@y.z', product: { id: 'athens-a' } }, { productId: 'athens-a' }, before, before), 'Hide Athens A');
  assert.equal(commitMessage({ action: 'hide', requestedBy: 'x@y.z', requestedByName: 'x@y.z', product: { id: 'athens-a' } }, { productId: 'athens-a' }, before, before), 'Hide Athens A (by x)');
  assert.equal(commitMessage({ action: 'hide', product: { id: 'athens-a' } }, { productId: 'athens-a' }, before, before), 'Hide Athens A');
  assert.equal(commitMessage({ action: 'update', product: { id: 'athens-a', name: 'Athens B' } }, { productId: 'athens-a' }, [{ id: 'athens-a', name: 'Athens B' }], before), 'Update Athens B');
  assert.equal(oneLine('a\r\nb\tc', 120), 'a b c');
});

test('WORK_DIR must be outside the repository', () => {
  const inside = settings({ JOB_ID, WORK_DIR: path.resolve('scratch-work') });
  assert.throws(() => guard(inside), /outside the repository/);
});
