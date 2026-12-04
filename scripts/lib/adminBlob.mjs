/**
 * Where the admin page and the publish GitHub Action keep their work in
 * progress: a Vercel Blob store. This file names every path in it and wraps
 * the four things the Action does there (list, read, write, delete), so the
 * rest of the code never talks to @vercel/blob directly.
 *
 * Layout of the store (jobId is a random id, see JOB_ID_PATTERN):
 *
 *   admin-uploads/<jobId>/<file>     photographs the browser uploaded;
 *                                    deleted when the job has run, and by the
 *                                    daily cleanup after 24 hours
 *   admin-jobs/<jobId>/job.json      what to publish (batch 4 writes it)
 *   admin-jobs/<jobId>/status.json   how it went (see the comment at the top
 *                                    of .github/workflows/publish-product.yml);
 *                                    both kept 30 days, as a record
 *
 * The store is reached with the BLOB_READ_WRITE_TOKEN env var (a GitHub
 * Actions secret in the workflow, a Vercel env var on the site).
 *
 * BLOB_ACCESS says whether the store is 'private' (the default: job files hold
 * the email of whoever pressed Publish, and photographs of unpublished
 * veneers) or 'public'. It must match the store the admin page uploads to.
 *
 * Test-only local mode: with ADMIN_BLOB_LOCAL_DIR set, a plain folder stands in
 * for the store (the same paths, as files), so the whole publish sequence can
 * be tried on a computer with no Blob store. It refuses to run inside GitHub
 * Actions, so a mistaken setting can never point a real run at a folder.
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * A job id as the workflow accepts it: lower-case letters, digits and dashes,
 * 16 to 64 long (a crypto.randomUUID() fits). It ends up in Blob paths, so
 * nothing else is allowed. The publish script's own check is looser.
 */
export const JOB_ID_PATTERN = /^[a-z0-9-]{16,64}$/;

export const UPLOADS_PREFIX = 'admin-uploads/';
export const JOBS_PREFIX = 'admin-jobs/';

/** The Blob paths of one job. Throws for an id that fails JOB_ID_PATTERN. */
export function jobPaths(jobId) {
  if (typeof jobId !== 'string' || !JOB_ID_PATTERN.test(jobId)) throw new Error('Invalid job id.');
  return {
    job: `${JOBS_PREFIX}${jobId}/job.json`,
    status: `${JOBS_PREFIX}${jobId}/status.json`,
    uploads: `${UPLOADS_PREFIX}${jobId}/`,
  };
}

/**
 * How long a browser or CDN may keep status.json, in seconds. 60 is the
 * shortest Vercel Blob allows; the Action reads nothing back through the CDN,
 * and the admin page should read the status with useCache: false.
 */
const STATUS_CACHE_SECONDS = 60;

/** A read that is too large stops here instead of filling the memory. */
export class TooLargeError extends Error {}

/**
 * Opens the store. Returns { list, read, write, remove }:
 *   list(prefix)          -> [{ pathname, size, uploadedAt: Date }], every page
 *   read(pathname, max)   -> Buffer, or null if there is no such blob;
 *                            TooLargeError if it is bigger than max bytes
 *   write(pathname, text) -> stores a JSON text, replacing any earlier one
 *   remove(pathnames)     -> deletes them (missing ones are ignored)
 */
export async function openStore(env = process.env) {
  if (env.ADMIN_BLOB_LOCAL_DIR) {
    if (env.GITHUB_ACTIONS === 'true') throw new Error('ADMIN_BLOB_LOCAL_DIR is for local tests only and is refused inside GitHub Actions.');
    return localStore(env.ADMIN_BLOB_LOCAL_DIR);
  }
  const access = env.BLOB_ACCESS || 'private';
  if (!['private', 'public'].includes(access)) throw new Error('BLOB_ACCESS must be "private" or "public".');
  if (!env.BLOB_READ_WRITE_TOKEN) throw new Error('BLOB_READ_WRITE_TOKEN is not set (add it as a GitHub Actions secret).');
  return vercelStore(env.BLOB_READ_WRITE_TOKEN, access);
}

async function vercelStore(token, access) {
  const blob = await import('@vercel/blob');
  return {
    async list(prefix) {
      const out = [];
      let cursor;
      do {
        const page = await blob.list({ prefix, cursor, token });
        for (const b of page.blobs) out.push({ pathname: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt) });
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return out;
    },
    async read(pathname, maxBytes) {
      const got = await blob.get(pathname, { access, token, useCache: false });
      if (!got) return null;
      if (got.statusCode !== 200 || !got.stream) throw new Error(`Unexpected answer ${got.statusCode} reading ${pathname}.`);
      if (got.blob.size > maxBytes) {
        await got.stream.cancel();
        throw new TooLargeError(`${pathname} is ${got.blob.size} bytes; the limit is ${maxBytes}.`);
      }
      const chunks = [];
      let total = 0;
      for await (const chunk of got.stream) {
        total += chunk.byteLength;
        if (total > maxBytes) throw new TooLargeError(`${pathname} is larger than ${maxBytes} bytes.`);
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    },
    async write(pathname, text) {
      await blob.put(pathname, text, {
        access,
        token,
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: 'application/json',
        cacheControlMaxAge: STATUS_CACHE_SECONDS,
      });
    },
    async remove(pathnames) {
      // The API takes up to 1000 at once; 100 keeps each request small.
      for (let i = 0; i < pathnames.length; i += 100) await blob.del(pathnames.slice(i, i + 100), { token });
    },
  };
}

/** The test stand-in: <dir>/<pathname> on disk. */
function localStore(dir) {
  const root = path.resolve(dir);
  const full = (pathname) => {
    const abs = path.resolve(root, pathname);
    if (!abs.startsWith(root + path.sep)) throw new Error(`Path outside the local store: ${pathname}`);
    return abs;
  };
  return {
    async list(prefix) {
      const out = [];
      const walk = (d) => {
        if (!fs.existsSync(d)) return;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) walk(p);
          else {
            const pathname = path.relative(root, p).split(path.sep).join('/');
            const stat = fs.statSync(p);
            if (pathname.startsWith(prefix)) out.push({ pathname, size: stat.size, uploadedAt: stat.mtime });
          }
        }
      };
      walk(root);
      return out;
    },
    async read(pathname, maxBytes) {
      const abs = full(pathname);
      if (!fs.existsSync(abs)) return null;
      const size = fs.statSync(abs).size;
      if (size > maxBytes) throw new TooLargeError(`${pathname} is ${size} bytes; the limit is ${maxBytes}.`);
      return fs.readFileSync(abs);
    },
    async write(pathname, text) {
      const abs = full(pathname);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, text);
    },
    async remove(pathnames) {
      for (const p of pathnames) {
        const abs = full(p);
        fs.rmSync(abs, { force: true });
        // Blob has no folders: drop the ones left empty, as Blob would show it.
        for (let dir = path.dirname(abs); dir !== root && fs.existsSync(dir) && !fs.readdirSync(dir).length; dir = path.dirname(dir)) fs.rmdirSync(dir);
      }
    },
  };
}
