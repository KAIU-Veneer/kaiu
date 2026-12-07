/**
 * The steps of the publish GitHub Action (.github/workflows/publish-product.yml)
 * that are not the publish script itself, one command each, in the order the
 * workflow runs them:
 *
 *   (the workflow checks JOB_ID itself first, before anything is installed)
 *   node scripts/admin-job.mjs status processing
 *                                            tell the admin page it has started
 *   node scripts/admin-job.mjs fetch         download job.json and its photos
 *        (then: node scripts/publish-product.mjs "$WORK_DIR/job")
 *   node scripts/admin-job.mjs guard         only allowed paths changed?
 *        (then: npm run build, as the test)
 *   node scripts/admin-job.mjs commit        one commit, pushed to TARGET_BRANCH
 *   node scripts/admin-job.mjs deploy-hook   optional: start a Vercel deploy
 *   node scripts/admin-job.mjs finish        write the final status.json
 *   node scripts/admin-job.mjs cleanup       delete the job's uploads
 *
 * and, for the daily workflow (.github/workflows/cleanup-admin-uploads.yml):
 *
 *   node scripts/admin-job.mjs cleanup-old   delete old uploads and job records
 *
 * Settings come from env vars only, never from arguments, so no value from
 * the job ever passes through a shell:
 *   JOB_ID                 the workflow's job_id input
 *   WORK_DIR               a scratch folder outside the repo (the runner's temp)
 *   TARGET_BRANCH          the branch to push to (main)
 *   BLOB_READ_WRITE_TOKEN  the Blob store (see scripts/lib/adminBlob.mjs)
 *   VERCEL_DEPLOY_HOOK     optional, for deploy-hook
 *   PUSH_TOKEN             commit only: the token that may push. The checkout
 *                          keeps none, so no other step can push
 *
 * What WORK_DIR holds while a job runs:
 *   job/            job.json and the photographs: the publish script's job
 *                   folder, where it also writes result.json
 *   changes.json    the paths the guard approved, the only ones committed
 *   commit.json     { commitSha } once the commit is on TARGET_BRANCH
 *   status-state    the last state written to status.json
 *
 * Every command logs only the action, the veneer's name and counts: never
 * job.json in full, never a token.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LIMITS, MAX_RENDERS, allowedPath } from './publish-product.mjs';
import { JOBS_PREFIX, JOB_ID_PATTERN, TooLargeError, UPLOADS_PREFIX, jobPaths, openStore } from './lib/adminBlob.mjs';
import { redact } from './lib/redact.mjs';

/** The repository this script belongs to: where the guard and commit work. */
const REPO = fileURLToPath(new URL('..', import.meta.url));

/** Who the Action's commits are by. Not a real mailbox. */
export const COMMIT_AUTHOR = { name: 'KAIU Admin', email: 'admin-bot@noreply.kaiuveneer.co.id' };

/** How many times to retry a push that was rejected because the branch moved. */
export const PUSH_RETRIES = 3;

/** Daily cleanup: uploads older than this are abandoned... */
export const UPLOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** ...and job records (job.json, status.json) are kept this long. */
export const JOB_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const MAX_JOB_BYTES = 1024 * 1024;

/* ------------------------------------------------------------------ */
/* Messages for the admin page, in English and Indonesian               */
/* ------------------------------------------------------------------ */

export const MESSAGES = {
  processing: {
    en: 'Checking the details and converting the photos.',
    id: 'Memeriksa data dan mengonversi foto.',
  },
  success: {
    en: 'Published. The website shows the change in a few minutes.',
    id: 'Berhasil diterbitkan. Situs web menampilkan perubahan dalam beberapa menit.',
  },
  unchanged: {
    en: 'Nothing needed to change; the website already shows this.',
    id: 'Tidak ada yang perlu diubah; situs web sudah menampilkan ini.',
  },
  generic: {
    en: 'Something went wrong; nothing was changed.',
    id: 'Terjadi kesalahan; tidak ada yang diubah.',
  },
};

const err = (field, en, id) => ({ field, en, id });

const LABELS = {
  swatch: { en: 'Swatch photo', id: 'Foto swatch' },
  hires: { en: 'Hi-res sheet', id: 'Foto lembar hi-res' },
  render: (n) => ({ en: `Room view ${n}`, id: `Tampilan ruangan ${n}` }),
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const log = (...args) => console.log(...args);

/** The settings every command reads, checked. */
export function settings(env = process.env) {
  const workDir = env.WORK_DIR ? path.resolve(env.WORK_DIR) : '';
  return {
    jobId: env.JOB_ID ?? '',
    workDir,
    jobDir: workDir && path.join(workDir, 'job'),
    targetBranch: env.TARGET_BRANCH || 'main',
  };
}

function needWorkDir(s) {
  if (!s.workDir) throw new Error('WORK_DIR is not set.');
  const inside = path.relative(REPO, s.workDir);
  if (!inside.startsWith('..') && !path.isAbsolute(inside)) throw new Error('WORK_DIR must be outside the repository.');
  fs.mkdirSync(s.workDir, { recursive: true });
}

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

/** One line of plain text: no control characters, at most `max` long. */
export const oneLine = (value, max = 120) =>
  String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** git, without a shell. Returns stdout as text. */
const git = (args, options = {}) => execFileSync('git', args, { cwd: options.cwd ?? REPO, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...options });

/**
 * The git settings that let one command sign in to GitHub with `token`. They go
 * in that command's environment only: nothing is written to .git/config and the
 * token is never an argument (arguments show up in process lists and error
 * messages). The header is limited to https://github.com/, so a changed remote
 * address would not receive it.
 */
export function pushAuthEnv(token) {
  if (!token) return {};
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
  };
}

/** finish and cleanup check the id again, since they run even after a failure. */
export const validJobId = (id) => typeof id === 'string' && JOB_ID_PATTERN.test(id);

/* ------------------------------------------------------------------ */
/* status                                                              */
/* ------------------------------------------------------------------ */

/**
 * The status.json the admin page polls. The contract is written out at the
 * top of .github/workflows/publish-product.yml.
 */
export function statusDocument(state, { productUrl = null, commitSha = null, message = null, errors = [] } = {}, now = new Date()) {
  return {
    state,
    productUrl,
    commitSha,
    messageEn: message?.en ?? '',
    messageId: message?.id ?? '',
    errors,
    updatedAt: now.toISOString(),
  };
}

async function writeStatus(s, doc, store) {
  await store.write(jobPaths(s.jobId).status, `${JSON.stringify(doc, null, 2)}\n`);
  if (s.workDir) {
    fs.mkdirSync(s.workDir, { recursive: true });
    fs.writeFileSync(path.join(s.workDir, 'status-state'), doc.state);
  }
  log(`Status: ${doc.state}`);
}

/* ------------------------------------------------------------------ */
/* fetch                                                               */
/* ------------------------------------------------------------------ */

/** The same rule the publish script applies to the file names in job.json. */
export const safeFileName = (name) =>
  typeof name === 'string' &&
  name.length > 0 &&
  name.length <= 100 &&
  !/[/\\]/.test(name) &&
  !name.includes('..') &&
  !name.startsWith('.') &&
  !/[\u0000-\u001f:*?"<>|]/.test(name);

/** [{ name, field, label, maxBytes }] for every photograph the job names. */
export function filesToFetch(job) {
  const files = job?.files;
  if (!files || typeof files !== 'object' || Array.isArray(files)) return [];
  const out = [];
  if (files.swatch != null) out.push({ name: files.swatch, field: 'swatch', label: LABELS.swatch, maxBytes: LIMITS.swatch.maxBytes });
  if (files.hires != null) out.push({ name: files.hires, field: 'hires', label: LABELS.hires, maxBytes: LIMITS.hires.maxBytes });
  if (Array.isArray(files.renders)) {
    files.renders.slice(0, MAX_RENDERS).forEach((name, i) => out.push({ name, field: 'renders', label: LABELS.render(i + 1), maxBytes: LIMITS.render.maxBytes }));
  }
  return out;
}

/**
 * Downloads admin-jobs/<id>/job.json and the photographs it names from
 * admin-uploads/<id>/ into <WORK_DIR>/job. Only files the job names are
 * downloaded, each one capped at its kind's size limit.
 *
 * A problem the person who pressed Publish can fix (a missing or oversized
 * photograph) is written to job/result.json in the publish script's format,
 * so the admin page shows it; the command then fails.
 */
export async function fetchJob(s, store) {
  needWorkDir(s);
  const paths = jobPaths(s.jobId);
  fs.rmSync(s.jobDir, { recursive: true, force: true });
  fs.mkdirSync(s.jobDir, { recursive: true });
  const refuse = (errors) => {
    writeJson(path.join(s.jobDir, 'result.json'), { ok: false, dryRun: false, jobId: s.jobId, action: null, productId: null, productUrl: null, written: [], removed: [], sizes: null, errors });
    for (const e of errors) log(`  ${oneLine(e.field, 40)}: ${oneLine(e.en, 500)}`);
    return false;
  };

  let jobText;
  try {
    jobText = await store.read(paths.job, MAX_JOB_BYTES);
  } catch (error) {
    if (error instanceof TooLargeError) return refuse([err('job', 'The job file is too large.', 'File job terlalu besar.')]);
    throw error;
  }
  if (!jobText) throw new Error(`No job.json for job ${s.jobId}.`);

  let job;
  try {
    job = JSON.parse(jobText.toString('utf8'));
  } catch {
    return refuse([err('job', 'job.json is not valid JSON.', 'job.json bukan JSON yang valid.')]);
  }
  if (!job || typeof job !== 'object' || job.jobId !== s.jobId) {
    return refuse([err('jobId', 'The job file belongs to a different job.', 'File job milik job yang lain.')]);
  }
  fs.writeFileSync(path.join(s.jobDir, 'job.json'), jobText);
  log(`Job: ${oneLine(job.action, 20)} "${oneLine(job.product?.name || job.product?.id, 80)}"`);

  const errors = [];
  let count = 0;
  let bytes = 0;
  for (const file of filesToFetch(job)) {
    // A bad name is the publish script's to report; just don't fetch it.
    if (!safeFileName(file.name)) continue;
    const target = path.join(s.jobDir, file.name);
    if (path.dirname(target) !== s.jobDir || fs.existsSync(target)) continue;
    let data;
    try {
      data = await store.read(`${paths.uploads}${file.name}`, file.maxBytes);
    } catch (error) {
      if (!(error instanceof TooLargeError)) throw error;
      const mb = Math.round(file.maxBytes / (1024 * 1024));
      errors.push(err(file.field, `${file.label.en}: the file is larger than ${mb} MB.`, `${file.label.id}: ukuran file melebihi ${mb} MB.`));
      continue;
    }
    if (!data) {
      errors.push(err(file.field, `${file.label.en}: the upload was not found. Upload the photo again.`, `${file.label.id}: unggahan tidak ditemukan. Unggah ulang fotonya.`));
      continue;
    }
    fs.writeFileSync(target, data);
    count += 1;
    bytes += data.length;
  }
  if (errors.length) return refuse(errors);
  log(`Downloaded ${count} photo(s), ${(bytes / (1024 * 1024)).toFixed(1)} MB.`);
  return true;
}

/* ------------------------------------------------------------------ */
/* guard                                                               */
/* ------------------------------------------------------------------ */

/**
 * The paths in `git status --porcelain=v1 -z` output. A rename or copy
 * ("R  new\0old\0") gives both paths.
 */
export function parsePorcelain(text) {
  const parts = text.split('\0');
  const paths = [];
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    paths.push(entry.slice(3));
    if (xy[0] === 'R' || xy[0] === 'C') {
      i += 1;
      if (parts[i]) paths.push(parts[i]);
    }
  }
  return [...new Set(paths)];
}

/**
 * Which of `paths` may not be committed: anything outside the publish
 * script's allowed paths (src/products.json, src/roomViews.json and the four
 * photograph folders), and anything there that is not a plain file (a link
 * could point outside the repo).
 */
export function disallowedPaths(root, paths) {
  return paths.filter((rel) => {
    try {
      const abs = allowedPath(root, rel);
      if (!fs.existsSync(abs)) return false; // deleted
      return !fs.lstatSync(abs).isFile();
    } catch {
      return true;
    }
  });
}

const changedPaths = (root) => parsePorcelain(git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'], { cwd: root }));

/** Checks every changed and new file; saves the approved list for commit. */
export function guard(s, root = REPO) {
  needWorkDir(s);
  const paths = changedPaths(root);
  const bad = disallowedPaths(root, paths);
  if (bad.length) {
    console.error(`Refused: ${bad.length} changed path(s) outside the allowed folders:`);
    for (const p of bad.slice(0, 20)) console.error(`  ${oneLine(p, 300)}`);
    return false;
  }
  writeJson(path.join(s.workDir, 'changes.json'), paths);
  log(`Path guard passed: ${paths.length} changed file(s), all in allowed folders.`);
  return true;
}

/* ------------------------------------------------------------------ */
/* commit                                                              */
/* ------------------------------------------------------------------ */

const ACTION_WORDS = { create: 'Add', update: 'Update', hide: 'Hide', unhide: 'Unhide', delete: 'Delete' };

/**
 * "<Action> <Product name> (by <requestedByName>)". The name comes from the
 * catalogue after the change, or before it for a delete, so hide and delete
 * jobs (which carry only the id) still get a name.
 *
 * The repository is public, so its commit messages are too: they carry the
 * person's display name only, never `requestedBy` (their email address, which
 * lives in the private Blob store). A job without a name gets no "(by ...)",
 * and neither does one whose name contains "@": the part before it is most of
 * an email address.
 */
export function commitMessage(job, result, productsAfter = [], productsBefore = []) {
  const id = result?.productId ?? job?.product?.id;
  const name = productsAfter.find((p) => p.id === id)?.name ?? productsBefore.find((p) => p.id === id)?.name ?? job?.product?.name ?? id ?? 'a veneer';
  const action = ACTION_WORDS[job?.action] ?? 'Change';
  const who = String(job?.requestedByName ?? '');
  const by = who.includes('@') ? '' : oneLine(who, 100);
  return `${action} ${oneLine(name, 100)}${by ? ` (by ${by})` : ''}`;
}

const productsAt = (root, rev) => {
  try {
    return JSON.parse(rev ? git(['show', `${rev}:src/products.json`], { cwd: root }) : fs.readFileSync(path.join(root, 'src/products.json'), 'utf8'));
  } catch {
    return [];
  }
};

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Stages exactly the paths the guard approved, checks the staged list again,
 * commits once and pushes to TARGET_BRANCH. If the push is refused because
 * the branch moved, it fetches, rebases and tries again, up to PUSH_RETRIES
 * times. Writes commit.json when the commit is on the branch.
 *
 * Only the push and fetch are given PUSH_TOKEN, and git hooks are switched off
 * for the commands here, so nothing left behind by an earlier step runs while
 * the token is within reach.
 */
export function commit(s, root = REPO, env = process.env) {
  needWorkDir(s);
  const noHooks = ['-c', 'core.hooksPath=/dev/null'];
  const online = { cwd: root, env: { ...env, ...pushAuthEnv(env.PUSH_TOKEN) } };
  const approved = readJson(path.join(s.workDir, 'changes.json'));
  if (!Array.isArray(approved)) throw new Error('No approved change list: the path guard has not run.');
  if (!approved.length) {
    log('Nothing changed, so nothing to commit.');
    writeJson(path.join(s.workDir, 'commit.json'), { commitSha: null });
    return true;
  }

  // Every change the guard approved must still be there after the build...
  const now = changedPaths(root);
  const lost = approved.filter((p) => !now.includes(p));
  if (lost.length) throw new Error(`${lost.length} approved change(s) disappeared before the commit.`);

  // ...and only the approved paths are staged (the build's own changes, such
  // as public/sitemap.xml, are left out: Vercel rebuilds them).
  git(['--literal-pathspecs', 'add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'], { cwd: root, input: `${approved.join('\0')}\0` });
  const staged = git(['diff', '--cached', '--name-only', '--no-renames', '-z'], { cwd: root }).split('\0').filter(Boolean);
  if (!sameSet(staged, approved) || disallowedPaths(root, staged).length) {
    throw new Error('The staged files differ from the approved ones; nothing was committed.');
  }

  const job = readJson(path.join(s.jobDir, 'job.json'));
  const result = readJson(path.join(s.jobDir, 'result.json'));
  const message = commitMessage(job, result, productsAt(root), productsAt(root, 'HEAD'));
  const messageFile = path.join(s.workDir, 'commit-message.txt');
  fs.writeFileSync(messageFile, `${message}\n\nPublished from the admin page (job ${s.jobId}).\n`);
  const who = ['-c', `user.name=${COMMIT_AUTHOR.name}`, '-c', `user.email=${COMMIT_AUTHOR.email}`];
  git([...noHooks, ...who, 'commit', '--quiet', '--file', messageFile], { cwd: root });
  log(`Committed: ${message}`);

  const branch = s.targetBranch;
  if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.includes('..')) throw new Error('TARGET_BRANCH is not a plain branch name.');
  for (let attempt = 0; ; attempt += 1) {
    try {
      git([...noHooks, 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`], online);
      break;
    } catch (error) {
      if (attempt >= PUSH_RETRIES) throw new Error(`The push to ${branch} was refused ${attempt + 1} times; giving up.`);
      log(`Push refused (${oneLine(error.stderr, 200)}); fetching ${branch} and rebasing, retry ${attempt + 1} of ${PUSH_RETRIES}.`);
      git([...noHooks, 'fetch', '--quiet', 'origin', `refs/heads/${branch}`], online);
      // --autostash: the build leaves files changed that are not committed
      // (public/sitemap.xml), and git refuses to rebase a dirty checkout.
      try {
        git([...noHooks, ...who, 'rebase', '--quiet', '--autostash', 'FETCH_HEAD'], { cwd: root });
      } catch (rebaseError) {
        try {
          git(['rebase', '--abort'], { cwd: root });
        } catch {
          // nothing to abort
        }
        throw new Error(`${branch} changed the same lines meanwhile; the rebase failed and nothing was pushed (${oneLine(rebaseError.stderr, 300)}).`);
      }
    }
  }
  const commitSha = git(['rev-parse', 'HEAD'], { cwd: root }).trim();
  writeJson(path.join(s.workDir, 'commit.json'), { commitSha });
  log(`Pushed ${commitSha.slice(0, 7)} to ${branch}.`);
  return true;
}

/* ------------------------------------------------------------------ */
/* deploy-hook                                                         */
/* ------------------------------------------------------------------ */

/**
 * Starts a Vercel deployment through a deploy hook, if VERCEL_DEPLOY_HOOK is
 * set and a commit was pushed. Only needed if Vercel does not deploy the
 * bot's commits by itself (see README.md). A failure is a warning, not a
 * failed publish: the change is already on the branch.
 */
export async function deployHook(s, env = process.env) {
  const hook = env.VERCEL_DEPLOY_HOOK;
  if (!hook) return log('No VERCEL_DEPLOY_HOOK set; Vercel deploys the push by itself.');
  const done = readJson(path.join(s.workDir, 'commit.json'));
  if (!done?.commitSha) return log('No commit was pushed; no deployment needed.');
  if (!/^https:\/\/api\.vercel\.com\//.test(hook)) return console.log('::warning::VERCEL_DEPLOY_HOOK is not a https://api.vercel.com/ address; not called.');
  try {
    const res = await fetch(hook, { method: 'POST', signal: AbortSignal.timeout(30_000) });
    if (res.ok) log('Vercel deploy hook called.');
    else console.log(`::warning::The Vercel deploy hook answered ${res.status}; the site may not update until the next deployment.`);
  } catch (error) {
    console.log(`::warning::The Vercel deploy hook could not be reached (${oneLine(error.message, 100)}).`);
  }
}

/* ------------------------------------------------------------------ */
/* finish and cleanup                                                  */
/* ------------------------------------------------------------------ */

/**
 * The final status from what the earlier steps left in WORK_DIR:
 *   - commit.json        -> success (with the commit, or "nothing changed");
 *   - job/result.json with errors and no file written
 *                        -> failed, with the publish script's own messages;
 *   - anything else      -> failed, "Something went wrong; nothing was
 *                           changed" (the path guard, the build, the push, or
 *                           the script failing part-way).
 */
export function finalStatus(s, now = new Date()) {
  const done = s.workDir ? readJson(path.join(s.workDir, 'commit.json')) : null;
  const result = s.jobDir ? readJson(path.join(s.jobDir, 'result.json')) : null;
  if (done) {
    return statusDocument('success', { productUrl: result?.productUrl ?? null, commitSha: done.commitSha ?? null, message: done.commitSha ? MESSAGES.success : MESSAGES.unchanged }, now);
  }
  const errors = Array.isArray(result?.errors) ? result.errors.filter((e) => e && typeof e.en === 'string' && typeof e.id === 'string') : [];
  const partWay = (result?.written?.length ?? 0) > 0 || (result?.removed?.length ?? 0) > 0;
  if (result && !result.ok && errors.length && !partWay) {
    const clean = errors.map((e) => ({ field: oneLine(e.field, 40), en: oneLine(e.en, 500), id: oneLine(e.id, 500) }));
    return statusDocument('failed', { message: { en: clean.map((e) => e.en).join('\n'), id: clean.map((e) => e.id).join('\n') }, errors: clean }, now);
  }
  return statusDocument('failed', { message: MESSAGES.generic }, now);
}

/** Writes the final status. Does nothing for an invalid job id. */
export async function finish(s, store) {
  if (!validJobId(s.jobId)) return log('No valid job id; no status written.');
  const doc = finalStatus(s);
  await writeStatus(s, doc, store);
  if (doc.state === 'failed') for (const line of doc.messageEn.split('\n')) log(`  ${line}`);
}

/**
 * Deletes everything under admin-uploads/<id>/, then makes sure a final
 * status exists: if the finish step never wrote one (it crashed, or the run
 * was cancelled), it writes the generic failure.
 */
export async function cleanup(s, store) {
  if (!validJobId(s.jobId)) return log('No valid job id; nothing to clean up.');
  let failure;
  try {
    const uploads = await store.list(jobPaths(s.jobId).uploads);
    await store.remove(uploads.map((b) => b.pathname));
    log(`Deleted ${uploads.length} upload(s).`);
  } catch (error) {
    failure = error;
  }
  const last = s.workDir && fs.existsSync(path.join(s.workDir, 'status-state')) ? fs.readFileSync(path.join(s.workDir, 'status-state'), 'utf8') : '';
  if (last !== 'success' && last !== 'failed') await writeStatus(s, statusDocument('failed', { message: MESSAGES.generic }), store);
  if (failure) throw failure;
}

/**
 * The blobs the daily cleanup deletes: uploads older than 24 hours and job
 * records older than 30 days. Anything else in the store is left alone.
 */
export function expiredBlobs(blobs, now = Date.now()) {
  return blobs.filter((b) => {
    const age = now - new Date(b.uploadedAt).getTime();
    if (b.pathname.startsWith(UPLOADS_PREFIX)) return age > UPLOAD_MAX_AGE_MS;
    if (b.pathname.startsWith(JOBS_PREFIX)) return age > JOB_MAX_AGE_MS;
    return false;
  });
}

export async function cleanupOld(store, now = Date.now()) {
  const blobs = [...(await store.list(UPLOADS_PREFIX)), ...(await store.list(JOBS_PREFIX))];
  const old = expiredBlobs(blobs, now);
  await store.remove(old.map((b) => b.pathname));
  const uploads = old.filter((b) => b.pathname.startsWith(UPLOADS_PREFIX)).length;
  log(`Deleted ${uploads} old upload(s) and ${old.length - uploads} old job file(s); ${blobs.length - old.length} kept.`);
}

/* ------------------------------------------------------------------ */
/* Command line                                                        */
/* ------------------------------------------------------------------ */

const invokedDirectly = () => {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const invoked = path.resolve(process.argv[1]);
  return process.platform === 'win32' ? self.toLowerCase() === invoked.toLowerCase() : self === invoked;
};

async function main([command, arg]) {
  const s = settings();
  switch (command) {
    case 'status':
      if (arg !== 'processing') throw new Error('Usage: status processing');
      await writeStatus(s, statusDocument('processing', { message: MESSAGES.processing }), await openStore());
      return true;
    case 'fetch':
      return fetchJob(s, await openStore());
    case 'guard':
      return guard(s);
    case 'commit':
      return commit(s);
    case 'deploy-hook':
      await deployHook(s);
      return true;
    case 'finish':
      await finish(s, await openStore());
      return true;
    case 'cleanup':
      await cleanup(s, await openStore());
      return true;
    case 'cleanup-old':
      await cleanupOld(await openStore());
      return true;
    default:
      console.error('Usage: node scripts/admin-job.mjs status processing|fetch|guard|commit|deploy-hook|finish|cleanup|cleanup-old');
      return false;
  }
}

if (invokedDirectly()) {
  try {
    const ok = await main(process.argv.slice(2));
    process.exit(ok ? 0 : 1);
  } catch (error) {
    // A malformed token can be quoted in an error, so it is taken out before logging.
    console.error(`Failed: ${oneLine(redact(error?.message || error), 500)}`);
    process.exit(1);
  }
}
