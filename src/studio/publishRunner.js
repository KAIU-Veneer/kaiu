/**
 * The Publish button's work: upload every photo straight to Vercel Blob, then
 * tell the server to publish.
 *
 * The rules this file keeps (they come from api/_lib/jobs.js, which refuses
 * anything else):
 *   - the job id is made here, in the browser, once per press of Publish,
 *     BEFORE the first upload (crypto.randomUUID());
 *   - every photo is uploaded as access 'private' to
 *     admin-uploads/<jobId>/<fixed name>, where the fixed names are
 *     swatch.<ext>, hires.<ext> and render-1.<ext> ... render-12.<ext>
 *     (ext = png | jpg | jpeg | webp). The server cannot rename an upload, so
 *     the browser must pick exactly these;
 *   - the `files` sent to op=publish name those same files, room views in
 *     viewing order;
 *   - the Blob SDK hides the server's reason for a refusal (any failure reads
 *     "Failed to retrieve the client token"), which is why every photo is
 *     checked in the browser first (imageChecks.js).
 *
 * `upload`, `prepare` and `api` are passed in, so the tests run the whole
 * sequence with fakes: no network, no canvas.
 */
import { MAX_RENDERS } from '../uploadLimits.js';
import { EXTENSIONS, IMAGE_TYPES } from './imageChecks.js';
import { buildPublishBody } from './formModel.js';

export const UPLOAD_URL = '/api/admin?op=upload';
export const UPLOADS_PREFIX = 'admin-uploads/';

/** How many photos upload at the same time. A few, so a slow connection is not split too thin. */
const PARALLEL_UPLOADS = 3;

/** How many times one photo is tried before the whole Publish stops. */
const ATTEMPTS = 3;

/** A new job id, as the server expects it (lower-case UUID). */
export const newJobId = () => crypto.randomUUID();

/** The file extension for an upload of this MIME type, or null if it is not one of the three. */
export function extensionFor(mime) {
  const kind = Object.keys(IMAGE_TYPES).find((k) => IMAGE_TYPES[k] === mime);
  return kind ? EXTENSIONS[kind] : null;
}

/**
 * The fixed upload name for a photo: kind 'swatch' | 'hires' | 'render',
 * `number` the room view's place (1 for the first) and `mime` its type.
 */
export function uploadName(kind, number, mime) {
  const ext = extensionFor(mime);
  if (!ext) throw new Error(`No upload name for type ${mime}`);
  if (kind === 'swatch') return `swatch.${ext}`;
  if (kind === 'hires') return `hires.${ext}`;
  if (kind === 'render') {
    if (!Number.isInteger(number) || number < 1 || number > MAX_RENDERS) throw new Error(`Room view number ${number} is out of range`);
    return `render-${number}.${ext}`;
  }
  throw new Error(`Unknown photo kind ${kind}`);
}

/** The Blob path for a photo of a job. */
export const uploadPath = (jobId, name) => `${UPLOADS_PREFIX}${jobId}/${name}`;

/**
 * What will be uploaded, in the order it will be sent: swatch, hi-res sheet,
 * then the room views in viewing order. Each item is { key, kind, number, entry, label }.
 */
export function planUploads(photos) {
  const items = [];
  if (photos.swatch) items.push({ key: 'swatch', kind: 'swatch', number: 1, entry: photos.swatch });
  if (photos.hires) items.push({ key: 'hires', kind: 'hires', number: 1, entry: photos.hires });
  photos.renders.forEach((entry, i) => items.push({ key: `render-${entry.id}`, kind: 'render', number: i + 1, entry }));
  return items;
}

/** A failure to upload one photo (after retries). `key` says which. */
export class UploadFailed extends Error {
  constructor(key, cause) {
    super(`Upload of ${key} failed`);
    this.name = 'UploadFailed';
    this.key = key;
    this.cause = cause;
  }
}

/**
 * Uploads every item. Calls `prepare(item)` first, which may swap the file
 * for a smaller one (renders become WebP) and returns { file, mime }; then
 * `upload(pathname, file, options)` (the Blob SDK's upload).
 *
 * `cache` remembers which photos already went up under which name, so a retry
 * of the same Publish (same job id) sends only what is missing.
 *
 * onProgress(key, { phase, percent }) with phase 'waiting' | 'preparing' |
 * 'uploading' | 'done' | 'error'. Returns the `files` object for op=publish.
 */
export async function uploadAll({ jobId, items, upload, prepare = async (item) => ({ file: item.entry.file, mime: IMAGE_TYPES[item.entry.info?.type] }), onProgress = () => {}, parallel = PARALLEL_UPLOADS, cache = {} }) {
  const names = {};
  for (const item of items) onProgress(item.key, { phase: 'waiting', percent: 0 });

  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      // Sent on an earlier try of this same Publish: nothing to do again.
      if (cache[item.key]) {
        names[item.key] = cache[item.key];
        onProgress(item.key, { phase: 'done', percent: 100 });
        continue;
      }
      onProgress(item.key, { phase: 'preparing', percent: 0 });
      let prepared;
      try {
        prepared = await prepare(item);
      } catch (error) {
        onProgress(item.key, { phase: 'error', percent: 0 });
        throw new UploadFailed(item.key, error);
      }
      const { file, mime } = prepared;
      const name = uploadName(item.kind, item.number, mime);
      names[item.key] = name;

      for (let attempt = 1; ; attempt += 1) {
        onProgress(item.key, { phase: 'uploading', percent: 0, attempt });
        try {
          await upload(uploadPath(jobId, name), file, {
            access: 'private',
            handleUploadUrl: UPLOAD_URL,
            contentType: mime,
            onUploadProgress: ({ percentage }) => onProgress(item.key, { phase: 'uploading', percent: Math.min(100, Math.round(percentage)), attempt }),
          });
          break;
        } catch (error) {
          if (attempt >= ATTEMPTS) {
            onProgress(item.key, { phase: 'error', percent: 0 });
            throw new UploadFailed(item.key, error);
          }
        }
      }
      cache[item.key] = name;
      onProgress(item.key, { phase: 'done', percent: 100 });
    }
  };

  // Stop handing out new photos as soon as one fails; the ones in flight finish.
  const failed = { error: null };
  const guarded = async () => {
    try {
      await worker();
    } catch (error) {
      failed.error ||= error;
      queue.length = 0;
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, guarded));
  if (failed.error) throw failed.error;

  const files = {};
  for (const item of items) {
    if (item.kind === 'swatch') files.swatch = names[item.key];
    else if (item.kind === 'hires') files.hires = names[item.key];
    else (files.renders ||= []).push(names[item.key]);
  }
  return files;
}

/**
 * The whole Publish: uploads, then op=publish. Returns { jobId, files }.
 *
 *   api          createApi(...) from studioApi.js
 *   plan         { jobId, action, product, items, removeRenders, cache }
 *   upload       the Blob SDK's upload (or a fake)
 *   prepare      see uploadAll
 *   onPhase      'uploading' | 'submitting'
 *   onProgress   see uploadAll
 *
 * If the server says the job already exists (409 job_exists) the first
 * attempt reached it even though its answer was lost, so that is success.
 */
export async function runPublish({ api, plan, upload, prepare, onPhase = () => {}, onProgress }) {
  const { jobId, action, product, items = [], removeRenders = false, cache = {} } = plan;
  let files = null;
  if (items.length) {
    onPhase('uploading');
    try {
      files = await uploadAll({ jobId, items, upload, prepare, onProgress, cache });
    } catch (error) {
      // The Blob SDK hides why the server refused an upload, so an ended session looks like a
      // network fault. Ask the server: if the session is gone, say that (the page then shows
      // "you have been signed out", via api's onSignedOut) rather than "check your connection".
      if (error instanceof UploadFailed) {
        try { await api.get('me'); } catch (check) { if (check?.code === 'not_signed_in') throw check; }
      }
      throw error;
    }
  }
  onPhase('submitting');
  const body = buildPublishBody({ jobId, action, product, files, removeRenders });
  try {
    await api.post('publish', body);
  } catch (error) {
    if (error?.code !== 'job_exists') throw error;
  }
  return { jobId, files };
}
