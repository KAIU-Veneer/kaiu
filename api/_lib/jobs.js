/**
 * The rules for the admin API's two big jobs: what an upload may be, and what
 * a Publish request must contain. Pure functions (no network, no env), so the
 * tests can pin every rule.
 *
 * Contract with the publish GitHub Action (scripts/admin-job.mjs):
 *   admin-uploads/<jobId>/<file>     the photographs
 *   admin-jobs/<jobId>/job.json      what to publish
 *   admin-jobs/<jobId>/status.json   how it went
 * and the names in job.json "files" are the exact file names under
 * admin-uploads/<jobId>/. The browser may not pick those names: an upload is
 * only accepted under one of the fixed names below, so a name in job.json is
 * always one this file made up.
 */
import { validateProduct } from '../../src/productSchema.js';
import { LIMITS, MAX_RENDERS } from '../../src/uploadLimits.js';

/** A job id as the browser makes it (crypto.randomUUID()). The Action accepts a wider set; the API only this. */
export const JOB_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const UPLOADS_PREFIX = 'admin-uploads/';

/** The only file types the browser may upload. The Action also checks the real type from the contents. */
export const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

const EXT = '(png|jpg|jpeg|webp)';
const SWATCH_NAME = new RegExp(`^swatch\\.${EXT}$`);
const HIRES_NAME = new RegExp(`^hires\\.${EXT}$`);
const RENDER_NAME = new RegExp(`^render-([1-9][0-9]?)\\.${EXT}$`);

/** Which kind of photograph a file name is, or null if it is not one of the fixed names. */
export function kindOfName(name) {
  if (typeof name !== 'string') return null;
  if (SWATCH_NAME.test(name)) return 'swatch';
  if (HIRES_NAME.test(name)) return 'hires';
  const render = RENDER_NAME.exec(name);
  if (render && Number(render[1]) <= MAX_RENDERS) return 'render';
  return null;
}

/**
 * Checks a Blob pathname the browser asks to upload to. Returns
 * { jobId, name, kind, maxBytes } if it is admin-uploads/<jobId>/<fixed name>,
 * otherwise null. The size cap comes from the kind, via the publish script's own limits.
 */
export function parseUploadPath(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith(UPLOADS_PREFIX)) return null;
  const parts = pathname.slice(UPLOADS_PREFIX.length).split('/');
  if (parts.length !== 2) return null;
  const [jobId, name] = parts;
  if (!JOB_ID_PATTERN.test(jobId)) return null;
  const kind = kindOfName(name);
  if (!kind) return null;
  return { jobId, name, kind, maxBytes: LIMITS[kind].maxBytes };
}

const ACTIONS = ['create', 'update', 'hide', 'unhide', 'delete'];
const err = (en, id) => ({ en, id });

/**
 * The initial status.json, in the shape documented at the top of
 * .github/workflows/publish-product.yml.
 */
export function queuedStatus(now = new Date()) {
  return {
    state: 'queued',
    productUrl: null,
    commitSha: null,
    messageEn: 'Waiting to start.',
    messageId: 'Menunggu untuk dimulai.',
    errors: [],
    updatedAt: now.toISOString(),
  };
}

/**
 * Checks a Publish request and builds the job.json to store.
 *
 *   body        what the browser sent: { jobId?, action, product, files? }
 *   existing    every product in the catalogue now, hidden ones included
 *   uploaded    Map of file name -> size for what is in admin-uploads/<jobId>/
 *   user        { email, name } from the session
 *
 * Returns { ok: true, job } or { ok: false, errors } with errors keyed by
 * field, each { en, id }. The job holds the cleaned product, never the raw body.
 */
export function buildJob(body, { existing, uploaded, user, newJobId, now = new Date() }) {
  const errors = {};
  const fail = () => ({ ok: false, errors });
  const src = body && typeof body === 'object' && !Array.isArray(body) ? body : {};

  if (!ACTIONS.includes(src.action)) {
    errors.action = err(`Unknown action. Use one of: ${ACTIONS.join(', ')}.`, `Tindakan tidak dikenal. Gunakan salah satu: ${ACTIONS.join(', ')}.`);
    return fail();
  }
  const action = src.action;
  const input = src.product && typeof src.product === 'object' && !Array.isArray(src.product) ? src.product : null;
  if (!input) {
    errors.product = err('The request has no product.', 'Permintaan tidak memiliki data produk.');
    return fail();
  }

  // ---- the files named in the request ----
  const named = src.files && typeof src.files === 'object' && !Array.isArray(src.files) ? src.files : {};
  const files = {};
  const noFiles = ['hide', 'unhide', 'delete'].includes(action);
  if (src.files != null && (typeof src.files !== 'object' || Array.isArray(src.files))) {
    errors.files = err('"files" must be an object.', '"files" harus berupa objek.');
  } else if (Object.keys(named).some((k) => !['swatch', 'hires', 'renders'].includes(k))) {
    errors.files = err('Unknown file entries.', 'Entri file tidak dikenal.');
  } else if (noFiles && Object.keys(named).length) {
    errors.files = err(`No files are needed to ${action} a veneer.`, `Tidak perlu file untuk tindakan ${action}.`);
  } else {
    const check = (field, name, kind) => {
      if (kindOfName(name) !== kind) {
        errors[field] = err('This file name is not one the upload accepts.', 'Nama file ini tidak diterima oleh unggahan.');
        return false;
      }
      if (!uploaded.has(name)) {
        errors[field] = err('The upload was not found. Upload the photo again.', 'Unggahan tidak ditemukan. Unggah ulang fotonya.');
        return false;
      }
      if (uploaded.get(name) > LIMITS[kind].maxBytes) {
        const mb = Math.round(LIMITS[kind].maxBytes / (1024 * 1024));
        errors[field] = err(`The file is larger than ${mb} MB.`, `Ukuran file melebihi ${mb} MB.`);
        return false;
      }
      return true;
    };
    if (named.swatch != null && check('swatch', named.swatch, 'swatch')) files.swatch = named.swatch;
    if (named.hires != null && check('hires', named.hires, 'hires')) files.hires = named.hires;
    if (named.renders != null) {
      if (!Array.isArray(named.renders) || named.renders.length > MAX_RENDERS || new Set(named.renders).size !== named.renders.length) {
        errors.renders = err(`Send a list of at most ${MAX_RENDERS} different room view files.`, `Kirim daftar maksimal ${MAX_RENDERS} file tampilan ruangan yang berbeda.`);
      } else if (named.renders.every((n) => check('renders', n, 'render'))) {
        files.renders = [...named.renders];
      }
    }
    if (action === 'create' && named.swatch == null) errors.swatch = err('A new veneer needs a swatch photo.', 'Veneer baru memerlukan foto swatch.');
  }

  // ---- the details ----
  let product;
  if (noFiles) {
    const id = typeof input.id === 'string' ? input.id : '';
    if (!existing.some((p) => p.id === id)) errors.id = err('This veneer does not exist (any more).', 'Veneer ini tidak ada (lagi).');
    product = { id };
  } else if (action === 'create') {
    const checked = validateProduct(input, { existingProducts: existing, mode: 'create' });
    Object.assign(errors, checked.errors);
    product = checked.value;
  } else {
    const current = existing.find((p) => p.id === input.id);
    if (!current) errors.id = err('This veneer no longer exists.', 'Veneer ini sudah tidak ada.');
    else {
      // Only the fields sent change; the rest stay as stored (what the publish script does too).
      const checked = validateProduct({ ...current, ...input, id: current.id }, { existingProducts: existing, mode: 'update' });
      Object.assign(errors, checked.errors);
      product = checked.value;
    }
  }
  if (Object.keys(errors).length) return fail();

  const job = {
    jobId: newJobId,
    action,
    requestedBy: user.email, // stays in the private Blob store, never in commits or logs
    requestedByName: user.name, // what the public commit message shows
    requestedAt: now.toISOString(),
    product,
  };
  if (Object.keys(files).length) job.files = files;
  return { ok: true, job };
}
