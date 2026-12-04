/**
 * Adds, changes, hides, unhides or deletes one veneer: its details in
 * src/products.json and its photographs under public/assets/.
 *
 *   node scripts/publish-product.mjs <job-folder>            make the change
 *   node scripts/publish-product.mjs <job-folder> --dry-run  check and convert
 *                                                            only; change nothing
 *
 * The admin page's GitHub Action runs this for every Publish. It also works
 * on its own, as the manual fallback if the admin page is ever broken: make a
 * folder holding a job.json and the photographs, run the command, look at the
 * result with `npm run dev`, then commit and push (see README.md).
 *
 * <job-folder>/job.json:
 *
 *   {
 *     "jobId": "2026-12-04-athens-new-oak",      letters, digits, - and _
 *     "action": "create" | "update" | "hide" | "unhide" | "delete",
 *     "requestedBy": "name@company.com",         optional, for the record
 *     "product": { ...the fields in src/productSchema.js... },
 *     "files": {                                 create and update only
 *       "swatch": "swatch.png",                  required to create
 *       "hires": "hires.png",                    optional
 *       "renders": ["room-1.png", "room-2.png"]  optional, in viewing order
 *     }
 *   }
 *
 * - create needs a swatch. update changes only the fields and files given: a
 *   missing file key keeps the current photograph, and "renders": [] removes
 *   every room view. hide, unhide and delete need only product.id.
 * - File names are plain names of files inside the job folder.
 *
 * What it does, in this order, so that a mistake changes nothing:
 *   1. checks the job, the product (validateProduct) and every photograph:
 *      its real format from its contents (PNG, JPEG or WebP only), its file
 *      size and its pixel size;
 *   2. converts every photograph in memory (scripts/lib/images.mjs holds the
 *      settings the build scripts use too), which also strips metadata and
 *      anything hidden in the file;
 *   3. only then writes the files, rewrites src/roomViews.json and finally
 *      src/products.json.
 *
 * Every write and delete goes through allowedPath(), which refuses anything
 * outside src/products.json, src/roomViews.json and the four photograph
 * folders. File names come only from the veneer's name (nameToFileBase),
 * never from the job's own file names. No shell command is ever run.
 *
 * It writes <job-folder>/result.json and exits 0 on success, 1 on failure.
 * Error messages are in English and Indonesian, ready to show the person who
 * pressed Publish.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { COLLECTIONS, PRODUCT_FIELDS, nameToFileBase, orderFields, validateProduct } from '../src/productSchema.js';
import { PROJECTS } from '../src/data.js';
import { HIRES_DIR, HIRES_WEB_DIR } from '../src/hiRes.js';
import { ROOM_VIEWS_DIR, sheetName } from '../src/roomViewPaths.js';
import { SWATCH_COPY_WIDTHS, roomView, sizedCopy, webSheet } from './lib/images.mjs';
import { ADMIN_MARKER, MANIFEST, buildManifest, manifestText, viewCount, writeManifest } from './lib/roomViews.mjs';

/** The repository this script belongs to; its code is what gets checked for references. */
const REPO = fileURLToPath(new URL('..', import.meta.url));

const PRODUCTS_FILE = 'src/products.json';
const SWATCH_URL_DIR = '/assets/image/';

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

/**
 * The only places this script may write or delete, relative to the repo root.
 * The GitHub Action checks the same list after the script has run.
 */
export const ALLOWED_FILES = ['src/products.json', 'src/roomViews.json'];
export const ALLOWED_DIRS = [
  'public/assets/image/',
  'public/assets/hires/',
  'public/assets/hires-web/',
  'public/assets/room-views/',
];

const MB = 1024 * 1024;

/**
 * Limits for each kind of photograph.
 *
 * File size: the caps the admin build asks for. The largest file in use
 * today is a 10.3 MB hi-res sheet (ZURICH PARCHMENT.png); swatches are under
 * 1 MB and room views under 0.5 MB, but uploads arrive before compression
 * (a Blender PNG render, a phone photo), hence the headroom.
 *
 * Pixel size, measured on the 219 swatches, 125 hi-res sheets and 362 room
 * views in the repo on 2026-12-04, each minimum set a little below the
 * smallest one in use, so nothing worse than today's weakest photo gets in:
 *   - swatch: narrowest 960 px (BERLIN CHROME OAK, 960 x 1280), shortest
 *     1144 px (BERLIN AUSTRIAN OAK, 1078 x 1144) -> at least 900 x 1100.
 *     Swatches are portrait; most are 2161 x 2701.
 *   - hi-res sheet: sheets are long strips, mostly landscape, but two are
 *     stored portrait, so the limit is on the long and short sides rather
 *     than width and height. Shortest long side 1600 px (OSLO WAVEMIST OAK,
 *     551 x 1600), shortest short side 381 px (CAIRO BLANC OAK, 2170 x 381)
 *     -> long side at least 1500, short side at least 350.
 *   - room view: every one is exactly 1080 x 1350 (4:5) -> at least
 *     1000 x 1250, and within 2% of 4:5, because the viewer shows every
 *     veneer's views in one frame of that shape.
 */
export const LIMITS = {
  swatch: { maxBytes: 20 * MB, minWidth: 900, minHeight: 1100 },
  hires: { maxBytes: 30 * MB, minLongSide: 1500, minShortSide: 350 },
  render: { maxBytes: 40 * MB, minWidth: 1000, minHeight: 1250 },
};

/**
 * The most pixels any upload may have, checked before it is decoded and
 * enforced by sharp's limitInputPixels while decoding, so a small file that
 * claims an enormous size (a "decompression bomb") is refused instead of
 * filling the memory. 80 MP is ten times today's largest sheet (5.1 MP) and
 * above any phone camera.
 */
export const MAX_INPUT_PIXELS = 80_000_000;
const SHARP_INPUT = { limitInputPixels: MAX_INPUT_PIXELS };

/**
 * Swatch: most originals are 2161 px wide (the widest are 2271 and 2398), and
 * src/imageSrc.js describes the original as 2160w, so a new one is brought
 * down to at most 2160 px wide, never enlarged. Quality 85 is what the
 * existing originals were saved at, as near as can be told: re-encoding a
 * sample of them at 85 gives files within a few percent of their size.
 */
export const SWATCH_MAX_WIDTH = 2160;
export const SWATCH_QUALITY = 85;

/** A hi-res sheet that arrives as a JPEG stays a JPEG, at this quality. */
export const HIRES_JPEG_QUALITY = 92;

/** Room views are stored at the size of every existing one. */
export const ROOM_VIEW_SIZE = [1080, 1350];
const ROOM_ASPECT_TOLERANCE = 0.02;
export const MAX_RENDERS = 12;

const MAX_JOB_BYTES = 1 * MB;
const JOB_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const ACTIONS = ['create', 'update', 'hide', 'unhide', 'delete'];
const FORMATS = ['png', 'jpeg', 'webp'];

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

/** An error for one field, in both languages. */
const err = (field, en, id) => ({ field, en, id });

/** Thrown with a list of errors; nothing has been changed when it is. */
class JobError extends Error {
  constructor(errors) {
    super(errors.map((e) => e.en).join(' '));
    this.errors = errors;
  }
}

const LABELS = {
  swatch: { en: 'Swatch photo', id: 'Foto swatch' },
  hires: { en: 'Hi-res sheet', id: 'Foto lembar hi-res' },
  render: (n) => ({ en: `Room view ${n}`, id: `Tampilan ruangan ${n}` }),
};

/* ------------------------------------------------------------------ */
/* Paths                                                               */
/* ------------------------------------------------------------------ */

/**
 * The absolute path for `rel` under `root`, or an exception if it falls
 * outside the allowed paths. Every write and delete goes through here.
 */
export function allowedPath(root, rel) {
  const base = path.resolve(root);
  const abs = path.resolve(base, rel);
  const inside = path.relative(base, abs).split(path.sep).join('/');
  const ok =
    inside !== '..' &&
    !inside.startsWith('../') &&
    !path.isAbsolute(inside) &&
    (ALLOWED_FILES.includes(inside) || ALLOWED_DIRS.some((dir) => inside.startsWith(dir) && inside.length > dir.length));
  if (!ok) throw new Error(`Refusing to touch a path outside the allowed folders: ${rel}`);

  // No escaping through a link: the nearest part of the path that exists
  // must really be inside the repo.
  let probe = abs;
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  const real = fs.realpathSync(probe);
  const realBase = fs.realpathSync(base);
  if (real !== realBase && !real.startsWith(realBase + path.sep)) {
    throw new Error(`Refusing to touch a path that leads outside the repo: ${rel}`);
  }
  return abs;
}

/** '/assets/image/NAME.webp?v=2' -> 'public/assets/image/NAME.webp' */
const urlToRel = (url) => `public${String(url).split('?')[0]}`;

/** '/assets/hires/NAME.png?v=2' -> 'NAME' */
const fileBase = (url) => (url ? sheetName(url) : '');

/** The w400 / w800 copies of a swatch, beside it. */
const swatchCopies = (rel) => {
  const dir = path.posix.dirname(rel);
  const file = path.posix.basename(rel);
  return SWATCH_COPY_WIDTHS.map((w) => `${dir}/w${w}/${file}`);
};

/** The web copy of a hi-res sheet. */
const webCopyRel = (hiResUrl) => `public${HIRES_WEB_DIR}${fileBase(hiResUrl)}.webp`;

const roomDirRel = (name) => `public${ROOM_VIEWS_DIR}${name}`;

/** The room-view folders a product can show: its sheet's name, then its own. */
const roomKeys = (product) => [
  ...(product.hiResImage ? [sheetName(product.hiResImage)] : []),
  nameToFileBase(product.name),
];

/**
 * `newUrl` with a cache query when it replaces `oldUrl` under the same name
 * (the extension may differ: a sheet's web copy is named without it):
 * no query -> ?v=2, ?v=2 -> ?v=3. A new name needs no query.
 */
export function bumpVersion(newUrl, oldUrl) {
  if (!oldUrl || fileBase(oldUrl) !== fileBase(newUrl)) return newUrl;
  const query = String(oldUrl).split('?')[1] || '';
  const current = Number(/(?:^|&)v=(\d+)/.exec(query)?.[1] || 1);
  return `${newUrl}?v=${current + 1}`;
}

/* ------------------------------------------------------------------ */
/* Reading and checking the job                                        */
/* ------------------------------------------------------------------ */

function readJob(jobDir) {
  const file = path.join(jobDir, 'job.json');
  let text;
  try {
    const stat = fs.statSync(file);
    if (stat.size > MAX_JOB_BYTES) throw new Error('too large');
    text = fs.readFileSync(file, 'utf8');
  } catch {
    throw new JobError([err('job', `No readable job.json in ${jobDir}.`, `job.json tidak ditemukan atau tidak dapat dibaca di ${jobDir}.`)]);
  }
  try {
    const job = JSON.parse(text);
    if (!job || typeof job !== 'object' || Array.isArray(job)) throw new Error('not an object');
    return job;
  } catch {
    throw new JobError([err('job', 'job.json is not valid JSON.', 'job.json bukan JSON yang valid.')]);
  }
}

function checkJobShape(job) {
  const errors = [];
  if (typeof job.jobId !== 'string' || !JOB_ID_PATTERN.test(job.jobId)) {
    errors.push(err('jobId', 'The job has no valid jobId (letters, numbers, - and _ only).', 'Job tidak memiliki jobId yang valid (hanya huruf, angka, - dan _).'));
  }
  if (!ACTIONS.includes(job.action)) {
    errors.push(err('action', `Unknown action. Use one of: ${ACTIONS.join(', ')}.`, `Tindakan tidak dikenal. Gunakan salah satu: ${ACTIONS.join(', ')}.`));
  }
  if (job.requestedBy != null && (typeof job.requestedBy !== 'string' || job.requestedBy.length > 200 || /[<>]/.test(job.requestedBy))) {
    errors.push(err('requestedBy', 'requestedBy must be a short plain text.', 'requestedBy harus berupa teks singkat biasa.'));
  }
  if (!job.product || typeof job.product !== 'object' || Array.isArray(job.product)) {
    errors.push(err('product', 'The job has no product.', 'Job tidak memiliki data produk.'));
  }
  if (errors.length) throw new JobError(errors);
}

/** Checks the "files" entry and returns { swatch?, hires?, renders? } of names. */
function checkFileList(job) {
  const files = job.files ?? {};
  const bad = (en, id) => new JobError([err('files', en, id)]);
  if (typeof files !== 'object' || Array.isArray(files)) throw bad('"files" must be an object.', '"files" harus berupa objek.');

  const unknown = Object.keys(files).filter((k) => !['swatch', 'hires', 'renders'].includes(k));
  if (unknown.length) throw bad(`Unknown file entries: ${unknown.join(', ')}.`, `Entri file tidak dikenal: ${unknown.join(', ')}.`);

  if (['hide', 'unhide', 'delete'].includes(job.action)) {
    if (Object.keys(files).length) throw bad(`No files are needed to ${job.action} a veneer.`, `Tidak perlu file untuk tindakan ${job.action}.`);
    return {};
  }
  if (job.action === 'create' && files.swatch == null) {
    throw new JobError([err('swatch', 'A new veneer needs a swatch photo.', 'Veneer baru memerlukan foto swatch.')]);
  }
  if (files.renders != null) {
    if (!Array.isArray(files.renders)) throw bad('"renders" must be a list of file names.', '"renders" harus berupa daftar nama file.');
    if (files.renders.length > MAX_RENDERS) {
      throw new JobError([err('renders', `At most ${MAX_RENDERS} room views.`, `Maksimal ${MAX_RENDERS} tampilan ruangan.`)]);
    }
    if (new Set(files.renders).size !== files.renders.length) {
      throw new JobError([err('renders', 'The same room view file is listed twice.', 'File tampilan ruangan yang sama tercantum dua kali.')]);
    }
  }
  return files;
}

/** A plain file name inside the job folder: no folders, no "..", nothing hidden. */
function safeJobFile(jobDir, name, field, label) {
  const ok =
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 100 &&
    !/[/\\]/.test(name) &&
    !name.includes('..') &&
    !name.startsWith('.') &&
    !/[\u0000-\u001f:*?"<>|]/.test(name);
  const full = ok ? path.resolve(jobDir, name) : '';
  if (!ok || path.dirname(full) !== path.resolve(jobDir)) {
    throw new JobError([err(field, `${label.en}: "${String(name).slice(0, 100)}" is not a valid file name.`, `${label.id}: "${String(name).slice(0, 100)}" bukan nama file yang valid.`)]);
  }
  return full;
}

const mbText = (bytes) => `${(bytes / MB).toFixed(1)} MB`;

/**
 * Reads one uploaded photograph and checks it, without decoding its pixels.
 * Returns { name, buffer, bytes, format, width, height } with the size as it
 * will appear once EXIF rotation is applied.
 */
async function inspectFile(jobDir, name, kind, field, label) {
  const full = safeJobFile(jobDir, name, field, label);
  const limit = LIMITS[kind];
  const fail = (en, id) => new JobError([err(field, `${label.en}: ${en}`, `${label.id}: ${id}`)]);

  let stat;
  try {
    stat = fs.lstatSync(full);
  } catch {
    throw fail(`the file "${name}" was not uploaded.`, `file "${name}" tidak terunggah.`);
  }
  if (!stat.isFile()) throw fail(`"${name}" is not a file.`, `"${name}" bukan file.`);
  if (stat.size === 0) throw fail('the file is empty.', 'file kosong.');
  if (stat.size > limit.maxBytes) {
    throw fail(`the file is ${mbText(stat.size)}; the most is ${mbText(limit.maxBytes)}.`, `ukuran file ${mbText(stat.size)}; maksimal ${mbText(limit.maxBytes)}.`);
  }

  const buffer = fs.readFileSync(full);
  let meta;
  try {
    meta = await sharp(buffer, SHARP_INPUT).metadata();
  } catch {
    throw fail('this is not a photo. Use PNG, JPEG or WebP.', 'ini bukan foto. Gunakan PNG, JPEG atau WebP.');
  }
  // The format comes from the file's contents, never from its name.
  if (!FORMATS.includes(meta.format)) {
    throw fail(`${String(meta.format).toUpperCase()} files are not accepted. Use PNG, JPEG or WebP.`, `file ${String(meta.format).toUpperCase()} tidak diterima. Gunakan PNG, JPEG atau WebP.`);
  }
  if ((meta.pages || 1) > 1) throw fail('animated images are not accepted.', 'gambar animasi tidak diterima.');
  if (!meta.width || !meta.height || meta.width * meta.height > MAX_INPUT_PIXELS) {
    throw fail('the image is too large to process.', 'gambar terlalu besar untuk diproses.');
  }

  const turned = (meta.orientation || 1) >= 5;
  const width = turned ? meta.height : meta.width;
  const height = turned ? meta.width : meta.height;
  const size = `${width} x ${height} px`;

  if (kind === 'hires') {
    const long = Math.max(width, height);
    const short = Math.min(width, height);
    if (long < limit.minLongSide || short < limit.minShortSide) {
      throw fail(`the photo is ${size}; it must be at least ${limit.minLongSide} px on its long side and ${limit.minShortSide} px on its short side.`, `foto berukuran ${size}; sisi panjang minimal ${limit.minLongSide} px dan sisi pendek minimal ${limit.minShortSide} px.`);
    }
  } else {
    if (width < limit.minWidth || height < limit.minHeight) {
      throw fail(`the photo is ${size}; it must be at least ${limit.minWidth} x ${limit.minHeight} px.`, `foto berukuran ${size}; minimal ${limit.minWidth} x ${limit.minHeight} px.`);
    }
  }
  if (kind === 'render') {
    const [w, h] = ROOM_VIEW_SIZE;
    if (Math.abs(width / height - w / h) > (w / h) * ROOM_ASPECT_TOLERANCE) {
      throw fail(`the photo is ${size}; room views must be portrait in the shape ${w} x ${h} (4:5).`, `foto berukuran ${size}; tampilan ruangan harus potret dengan bentuk ${w} x ${h} (4:5).`);
    }
  }
  return { name, buffer, bytes: stat.size, format: meta.format, width, height };
}

/* ------------------------------------------------------------------ */
/* Converting                                                          */
/* ------------------------------------------------------------------ */

/** Swatch -> the WebP original and its w400 / w800 copies. */
async function convertSwatch(file) {
  const main = await sharp(file.buffer, SHARP_INPUT)
    .rotate() // honour EXIF orientation
    .resize({ width: SWATCH_MAX_WIDTH, withoutEnlargement: true })
    .removeAlpha()
    .webp({ quality: SWATCH_QUALITY, effort: 6 })
    .toBuffer();
  const copies = [];
  for (const width of SWATCH_COPY_WIDTHS) copies.push(await sizedCopy(main, width).toBuffer());
  return { main, copies };
}

/**
 * Hi-res sheet -> the "Download Hi-Res" file and its web copy. It keeps every
 * pixel: a PNG or WebP becomes a lossless PNG, a JPEG stays a high-quality
 * JPEG (as a PNG it would only grow). Re-encoding drops the metadata.
 */
async function convertHires(file) {
  const pipeline = sharp(file.buffer, SHARP_INPUT).rotate().removeAlpha();
  const ext = file.format === 'jpeg' ? 'jpg' : 'png';
  const main =
    ext === 'jpg'
      ? await pipeline.jpeg({ quality: HIRES_JPEG_QUALITY, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer()
      : await pipeline.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
  const web = await webSheet(main, SHARP_INPUT).toBuffer();
  return { ext, main, web };
}

/** Room view -> 1080 x 1350 WebP, encoded like every other room view. */
async function convertRender(file) {
  const [width, height] = ROOM_VIEW_SIZE;
  const { data, info } = await sharp(file.buffer, SHARP_INPUT)
    .rotate()
    .removeAlpha()
    .resize({ width, height, fit: 'cover' }) // crops at most the 2% the shape may be off by
    .raw()
    .toBuffer({ resolveWithObject: true });
  return roomView(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).toBuffer();
}

/* ------------------------------------------------------------------ */
/* What refers to a veneer                                             */
/* ------------------------------------------------------------------ */

/** Every .js / .jsx file under src/, as [relative path, text]. */
function sourceFiles(dir = path.join(REPO, 'src')) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.jsx?$/.test(entry.name)) out.push([path.relative(REPO, full).split(path.sep).join('/'), fs.readFileSync(full, 'utf8')]);
  }
  return out;
}

/** Projects and source files that name the veneer `id`, as error messages. */
function referencesTo(id) {
  const errors = [];
  for (const project of PROJECTS) {
    if ((project.veneers || []).includes(id)) {
      errors.push(err('id', `It is used by the project "${project.title}". Hide it instead, or remove it from that project first.`, `Veneer ini dipakai oleh proyek "${project.title}". Sembunyikan saja, atau hapus dulu dari proyek tersebut.`));
    }
  }
  const quoted = [`'${id}'`, `"${id}"`, `\`${id}\``];
  for (const [file, text] of sourceFiles()) {
    if (file === 'src/data.js') continue; // its projects are reported above by name
    if (quoted.some((q) => text.includes(q))) {
      errors.push(err('id', `It is named in the site's code (${file}). Hide it instead, or ask a developer to remove it there.`, `Veneer ini disebut dalam kode situs (${file}). Sembunyikan saja, atau minta developer menghapusnya di sana.`));
    }
  }
  return errors;
}

/* ------------------------------------------------------------------ */
/* Planning a change                                                   */
/* ------------------------------------------------------------------ */

/** The form fields of a stored product, to start an update from. */
const formFields = (product) => {
  const out = {};
  for (const key of [...Object.keys(PRODUCT_FIELDS), 'collection', 'tones', 'hidden']) {
    if (product[key] !== undefined) out[key] = product[key];
  }
  return out;
};

/**
 * `updated` in the key order of `existing`, so an update only changes the
 * lines it has to (a few stored veneers list `image` before `hiResImage`).
 * A key `existing` lacks goes after the key it follows in file order.
 */
function keepKeyOrder(existing, updated) {
  const ordered = Object.keys(orderFields(updated));
  const keys = Object.keys(existing).filter((k) => k in updated);
  for (const [i, key] of ordered.entries()) {
    if (keys.includes(key)) continue;
    const before = ordered.slice(0, i).reverse().find((k) => keys.includes(k));
    keys.splice(before ? keys.indexOf(before) + 1 : 0, 0, key);
  }
  return Object.fromEntries(keys.map((k) => [k, updated[k]]));
}

const fieldErrors = (errors) => Object.entries(errors).map(([field, e]) => err(field, e.en, e.id));

/** Where a product of `collection` goes so the file stays grouped by collection. */
function insertIndex(products, collection) {
  let last = -1;
  products.forEach((p, i) => {
    if (p.collection === collection) last = i;
  });
  if (last >= 0) return last + 1;
  const order = COLLECTIONS.indexOf(collection);
  const next = products.findIndex((p) => COLLECTIONS.indexOf(p.collection) > order);
  return next === -1 ? products.length : next;
}

/**
 * Works out every change without touching the disk: the new product list,
 * the files to write (as converted buffers), the files to remove, and the
 * room-view counts that change. Throws JobError on any problem.
 */
async function plan(job, jobDir, products, root) {
  const files = checkFileList(job);
  const id = typeof job.product.id === 'string' ? job.product.id : '';
  const existing = products.find((p) => p.id === id);
  const others = products.filter((p) => p !== existing);
  const usedByOthers = (rel) => others.some((p) => [p.image, p.hiResImage].filter(Boolean).some((u) => urlToRel(u) === rel));
  const out = { products: products.slice(), writes: [], removes: [], rooms: {}, uploads: [], product: existing };
  const write = (rel, data, from) => out.writes.push({ rel, data, from });
  const remove = (rel) => {
    if (!out.removes.includes(rel)) out.removes.push(rel);
  };

  // ---- hide / unhide / delete ---------------------------------------
  if (['hide', 'unhide', 'delete'].includes(job.action)) {
    if (!existing) throw new JobError([err('id', 'This veneer does not exist (any more).', 'Veneer ini tidak ada (lagi).')]);
    const at = products.indexOf(existing);

    if (job.action === 'hide' || job.action === 'unhide') {
      const changed = keepKeyOrder(existing, { ...existing, hidden: true });
      if (job.action === 'unhide') delete changed.hidden;
      out.products[at] = changed;
      out.product = changed;
      return out;
    }

    // delete: refuse while something still points at it.
    const refs = referencesTo(existing.id);
    if (refs.length) throw new JobError(refs);
    out.products.splice(at, 1);
    for (const url of [existing.image, existing.hiResImage].filter(Boolean)) {
      const rel = urlToRel(url);
      if (usedByOthers(rel)) continue; // a sheet shared with another veneer stays
      remove(rel);
      if (url === existing.image) swatchCopies(rel).forEach(remove);
      else if (!others.some((p) => p.hiResImage && fileBase(p.hiResImage) === fileBase(url))) remove(webCopyRel(url));
    }
    const keptRooms = new Set(others.flatMap(roomKeys));
    for (const name of new Set(roomKeys(existing))) {
      if (!keptRooms.has(name) && fs.existsSync(path.join(root, roomDirRel(name)))) {
        remove(roomDirRel(name));
        out.rooms[name] = 0;
      }
    }
    return out;
  }

  // ---- create / update: the details --------------------------------
  let product;
  if (job.action === 'create') {
    const checked = validateProduct(job.product, { existingProducts: products, mode: 'create' });
    if (!checked.ok) throw new JobError(fieldErrors(checked.errors));
    product = checked.value;
  } else {
    if (!existing) throw new JobError([err('id', 'This veneer does not exist (any more).', 'Veneer ini tidak ada (lagi).')]);
    // Only the fields given change; the rest are the stored ones.
    const merged = { ...formFields(existing), ...job.product, id: existing.id };
    const checked = validateProduct(merged, { existingProducts: products, mode: 'update' });
    if (!checked.ok) throw new JobError(fieldErrors(checked.errors));
    product = { ...checked.value };
    if (existing.image) product.image = existing.image;
    if (existing.hiResImage) product.hiResImage = existing.hiResImage;
  }
  const NAME = nameToFileBase(product.name);

  // ---- the photographs: check every one before converting any --------
  const swatch = files.swatch != null ? await inspectFile(jobDir, files.swatch, 'swatch', 'swatch', LABELS.swatch) : null;
  const hires = files.hires != null ? await inspectFile(jobDir, files.hires, 'hires', 'hires', LABELS.hires) : null;
  const renders = [];
  for (const [i, name] of (files.renders || []).entries()) {
    renders.push(await inspectFile(jobDir, name, 'render', 'renders', LABELS.render(i + 1)));
  }

  // A file named after this veneer must not belong to another one (a few
  // veneers share photographs; see src/data.js).
  const clash = (test) => others.find(test);
  if (swatch) {
    const owner = clash((p) => fileBase(p.image) === NAME);
    if (owner) throw new JobError([err('swatch', `The swatch file for this name is used by "${owner.name}", so it cannot be replaced here.`, `File swatch untuk nama ini dipakai oleh "${owner.name}", jadi tidak dapat diganti di sini.`)]);
  }
  if (hires) {
    const owner = clash((p) => p.hiResImage && fileBase(p.hiResImage) === NAME);
    if (owner) throw new JobError([err('hires', `The hi-res sheet for this name is used by "${owner.name}", so it cannot be replaced here.`, `Lembar hi-res untuk nama ini dipakai oleh "${owner.name}", jadi tidak dapat diganti di sini.`)]);
  }
  if (files.renders) {
    const sheet = hires ? NAME : product.hiResImage && fileBase(product.hiResImage);
    if (sheet && sheet !== NAME) {
      throw new JobError([err('renders', `This veneer uses the hi-res sheet of another veneer (${sheet}), so its room views come from there. Upload its own hi-res sheet together with the room views.`, `Veneer ini memakai lembar hi-res veneer lain (${sheet}), jadi tampilan ruangannya berasal dari sana. Unggah lembar hi-res miliknya sendiri bersama tampilan ruangan.`)]);
    }
    const owner = clash((p) => roomKeys(p).includes(NAME));
    if (owner) throw new JobError([err('renders', `The room views for this name belong to "${owner.name}".`, `Tampilan ruangan untuk nama ini milik "${owner.name}".`)]);
  }

  // ---- convert (in memory; a broken file fails here, before any write) --
  const convertOrFail = async (field, label, convert) => {
    try {
      return await convert();
    } catch {
      throw new JobError([err(field, `${label.en}: the file could not be read as a photo. It may be damaged; export it again and retry.`, `${label.id}: file tidak dapat dibaca sebagai foto. Mungkin rusak; ekspor ulang lalu coba lagi.`)]);
    }
  };

  if (swatch) {
    const { main, copies } = await convertOrFail('swatch', LABELS.swatch, () => convertSwatch(swatch));
    const rel = `public${SWATCH_URL_DIR}${NAME}.webp`;
    write(rel, main, swatch.name);
    swatchCopies(rel).forEach((copy, i) => write(copy, copies[i]));
    out.uploads.push({ file: swatch.name, kind: 'swatch', format: swatch.format, before: swatch.bytes, after: main.length, path: rel });

    const url = `${SWATCH_URL_DIR}${NAME}.webp`;
    const old = product.image;
    if (old && urlToRel(old) !== rel && !usedByOthers(urlToRel(old))) {
      remove(urlToRel(old));
      swatchCopies(urlToRel(old)).forEach(remove);
    }
    product.image = bumpVersion(url, old);
  }

  if (hires) {
    const { ext, main, web } = await convertOrFail('hires', LABELS.hires, () => convertHires(hires));
    const rel = `public${HIRES_DIR}${NAME}.${ext}`;
    const webRel = `public${HIRES_WEB_DIR}${NAME}.webp`;
    write(rel, main, hires.name);
    write(webRel, web);
    out.uploads.push({ file: hires.name, kind: 'hires', format: hires.format, before: hires.bytes, after: main.length, path: rel, web: { path: webRel, bytes: web.length } });

    const url = `${HIRES_DIR}${NAME}.${ext}`;
    const old = product.hiResImage;
    if (old && urlToRel(old) !== rel && !usedByOthers(urlToRel(old))) {
      remove(urlToRel(old));
      if (webCopyRel(old) !== webRel && !others.some((p) => p.hiResImage && fileBase(p.hiResImage) === fileBase(old))) remove(webCopyRel(old));
    }
    product.hiResImage = bumpVersion(url, old);
  }

  if (files.renders) {
    const dir = roomDirRel(NAME);
    for (const [i, file] of renders.entries()) {
      const data = await convertOrFail('renders', LABELS.render(i + 1), () => convertRender(file));
      write(`${dir}/${i + 1}.webp`, data, file.name);
      out.uploads.push({ file: file.name, kind: 'render', format: file.format, before: file.bytes, after: data.length, path: `${dir}/${i + 1}.webp` });
    }
    // Views left over from a longer set, then the marker that keeps
    // `npm run rooms` from compositing over these (scripts/lib/roomViews.mjs).
    for (let n = renders.length + 1; n <= viewCount(NAME, root); n += 1) remove(`${dir}/${n}.webp`);
    write(`${dir}/${ADMIN_MARKER}`, 'Room views published from the admin page (scripts/publish-product.mjs).\n`npm run rooms` leaves this folder alone; delete this file to let it composite this veneer again.\n');
    out.rooms[NAME] = renders.length;
  }

  // ---- the catalogue -------------------------------------------------
  product = existing ? keepKeyOrder(existing, product) : orderFields(product);
  if (job.action === 'create') {
    out.products.splice(insertIndex(out.products, product.collection), 0, product);
  } else {
    const at = out.products.indexOf(existing);
    if (product.collection === existing.collection) {
      out.products[at] = product;
    } else {
      out.products.splice(at, 1);
      out.products.splice(insertIndex(out.products, product.collection), 0, product);
    }
  }
  out.product = product;
  return out;
}

/* ------------------------------------------------------------------ */
/* Running a job                                                       */
/* ------------------------------------------------------------------ */

/**
 * Runs the job in `jobDir` against the repo at `root` and returns the result
 * object (also what result.json holds). Never throws for a bad job: problems
 * come back as { ok: false, errors }.
 *
 *   dryRun  convert into a temporary folder and change nothing under root
 *   quiet   print nothing
 */
export async function publishProduct(jobDir, { root = REPO, dryRun = false, quiet = false } = {}) {
  const log = quiet ? () => {} : (...a) => console.log(...a);
  const result = { ok: false, dryRun, jobId: null, action: null, productId: null, productUrl: null, written: [], removed: [], sizes: null, errors: [] };
  let stage = 'check';
  let temp = null;

  try {
    const job = readJob(jobDir);
    checkJobShape(job);
    result.jobId = job.jobId;
    result.action = job.action;

    const productsText = fs.readFileSync(allowedPath(root, PRODUCTS_FILE), 'utf8');
    const products = JSON.parse(productsText);
    const change = await plan(job, path.resolve(jobDir), products, root);
    result.productId = change.product?.id ?? null;
    result.productUrl = result.productId && job.action !== 'delete' ? `/products/${result.productId}` : null;

    // ---- apply: from here on, files change -----------------------------
    stage = 'apply';
    if (dryRun) temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiu-publish-'));
    const put = (rel, data) => {
      const abs = allowedPath(root, rel);
      const target = dryRun ? path.join(temp, rel) : abs;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
      result.written.push({ path: rel, bytes: Buffer.byteLength(data) });
    };

    for (const { rel, data } of change.writes) put(rel, data);
    for (const rel of change.removes) {
      const abs = allowedPath(root, rel);
      if (!fs.existsSync(abs)) continue;
      if (!dryRun) fs.rmSync(abs, { recursive: true, force: true });
      result.removed.push(rel);
    }
    // A room folder left with no views and no marker is removed entirely.
    for (const name of Object.keys(change.rooms)) {
      const dir = roomDirRel(name);
      const abs = allowedPath(root, dir);
      if (!dryRun && fs.existsSync(abs) && !fs.readdirSync(abs).length) fs.rmSync(abs, { recursive: true });
    }

    if (Object.keys(change.rooms).length) {
      if (dryRun) put(MANIFEST, manifestText(await buildManifest({ root, planned: change.rooms })));
      else await writeManifest({ root, write: put, quiet: true });
    }

    const nextText = `${JSON.stringify(change.products, null, 2)}\n`;
    if (nextText !== productsText.replace(/\r\n/g, '\n')) put(PRODUCTS_FILE, nextText);

    const before = change.uploads.reduce((a, u) => a + u.before, 0);
    const after = change.uploads.reduce((a, u) => a + u.after, 0);
    result.sizes = { before, after, files: change.uploads.map(({ file, kind, format, before: b, after: a, path: p }) => ({ file, kind, format, before: b, after: a, path: p })) };
    result.ok = true;

    log(`${dryRun ? '[dry run] ' : ''}${job.action} ${result.productId}: ${result.written.length} file(s) written, ${result.removed.length} removed`);
    for (const u of change.uploads) log(`  ${u.file} (${u.format}, ${mbText(u.before)}) -> ${u.path} (${mbText(u.after)})`);
    for (const rel of result.removed) log(`  removed ${rel}`);
    if (result.productUrl && !dryRun) log(`  page: ${result.productUrl}`);
  } catch (error) {
    if (error instanceof JobError) {
      result.errors = error.errors;
    } else {
      const detail = String(error?.message || error).slice(0, 300);
      result.errors =
        stage === 'apply'
          ? [err('_', `Publishing failed part-way while saving files (${detail}). Some files may have changed; nothing has gone live. Undo the changes "git status" lists before trying again.`, `Penerbitan gagal di tengah proses saat menyimpan file (${detail}). Beberapa file mungkin berubah; belum ada yang tayang. Batalkan perubahan yang ditampilkan "git status" sebelum mencoba lagi.`)]
          : [err('_', `Publishing failed (${detail}). Nothing was changed.`, `Penerbitan gagal (${detail}). Tidak ada yang diubah.`)];
    }
    result.ok = false;
    for (const e of result.errors) log(`  ${e.field}: ${e.en}`);
  } finally {
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
  }
  return result;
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

if (invokedDirectly()) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const [jobDir] = args.filter((a) => !a.startsWith('--'));
  if (!jobDir) {
    console.error('Usage: node scripts/publish-product.mjs <job-folder> [--dry-run]');
    process.exit(1);
  }
  const result = await publishProduct(jobDir, { dryRun });
  if (fs.existsSync(jobDir)) fs.writeFileSync(path.join(jobDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) console.error(`\nNot published. Details in ${path.join(jobDir, 'result.json')}`);
  process.exit(result.ok ? 0 : 1);
}
