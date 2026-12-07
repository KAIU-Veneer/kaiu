/**
 * Tests for the admin page's logic (src/studio/*.js): the parts that can break
 * quietly. The screens themselves (the .jsx files) are checked by hand in a
 * browser; everything they decide with goes through the files tested here.
 *
 *   npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ALL_PRODUCTS } from '../src/data.js';
import { sitemapPaths } from '../src/siteMeta.js';
import { LIMITS, MAX_RENDERS, MB } from '../src/uploadLimits.js';
import { buildJob, kindOfName, parseUploadPath } from '../api/_lib/jobs.js';
import { ACCEPT, checkImage, formatBytes, inspectImage, problemText, readImageInfo, sniffType } from '../src/studio/imageChecks.js';
import {
  buildPublishBody,
  changedFields,
  emptyForm,
  emptyPhotos,
  formFromProduct,
  nameLooksOff,
  photoErrors,
  photoRules,
  productFromForm,
  summarizeChanges,
  validateForm,
} from '../src/studio/formModel.js';
import { UploadFailed, extensionFor, planUploads, runPublish, uploadAll, uploadName, uploadPath } from '../src/studio/publishRunner.js';
import { ApiError, createApi, loginErrorFromUrl } from '../src/studio/studioApi.js';
import {
  STALE_PROCESSING_MS,
  STALE_QUEUED_MS,
  failureMessage,
  interpretStatus,
  isFinished,
  stepsFor,
} from '../src/studio/jobStatus.js';
import {
  DRAFT_KEY,
  PENDING_KEY,
  clearPending,
  loadDraft,
  loadPending,
  saveDraft,
  savePending,
} from '../src/studio/pendingJob.js';
import { shrinkRender } from '../src/studio/shrinkRender.js';
import { DEFAULT_LANG, TEXT, apiErrorText, fill, loadLang, pluralKey, saveLang } from '../src/studio/studioText.js';
import { ADMIN_PATH, isAdminPath } from '../src/adminPath.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46];
const WEBP = [...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP')];
const file = (bytes, name = 'photo.png', extra = 0) => new File([new Uint8Array([...bytes, ...new Array(extra).fill(0)])], name);
const decoder = (width, height) => async () => ({ width, height });

/** A storage like localStorage, in memory. */
const memoryStorage = () => {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
};

const flatten = (obj, prefix = '') =>
  Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' ? flatten(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]]));

/* ------------------------------------------------------------------ */
/* photo checks                                                        */
/* ------------------------------------------------------------------ */

test('the real type of a file comes from its bytes, never from its name', () => {
  assert.equal(sniffType(new Uint8Array(PNG)), 'png');
  assert.equal(sniffType(new Uint8Array(JPEG)), 'jpeg');
  assert.equal(sniffType(new Uint8Array(WEBP)), 'webp');
  assert.equal(sniffType(new Uint8Array([...Buffer.from('GIF89a'), 0, 0, 0, 0])), 'gif');
  assert.equal(sniffType(new Uint8Array([0, 0, 0, 24, ...Buffer.from('ftypheic'), 0, 0])), 'heic');
  assert.equal(sniffType(new Uint8Array(Buffer.from('%PDF-1.7 ....'))), 'pdf');
  assert.equal(sniffType(new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))), 'svg');
  assert.equal(sniffType(new Uint8Array(Buffer.from('<?xml version="1.0"?>\n<svg></svg>'))), 'svg');
  assert.equal(sniffType(new Uint8Array(Buffer.from('hello world, this is text'))), null);
  assert.equal(sniffType(new Uint8Array([1, 2])), null);
});

test('only PNG, JPEG and WebP are offered in the file picker', () => {
  assert.equal(ACCEPT, 'image/png,image/jpeg,image/webp');
});

test('a photo with the wrong type is refused, named by what it really is', async () => {
  // A GIF called photo.png: the name is ignored.
  const { info, problem } = await inspectImage('swatch', file([...Buffer.from('GIF89a'), 0, 0, 0, 0], 'photo.png'), { decode: decoder(2000, 2500) });
  assert.equal(info.type, 'gif');
  assert.equal(problem.code, 'wrong_type');
  assert.match(problemText(problem, TEXT.en.problems), /GIF file/);
  assert.match(problemText(problem, TEXT.id.problems), /GIF/);
  // A file that is not a photo at all.
  const text = await inspectImage('swatch', file([...Buffer.from('just some text')], 'swatch.png'), { decode: decoder(2000, 2500) });
  assert.equal(text.problem.code, 'wrong_type');
  assert.equal(text.problem.found, null);
});

test('swatch rules use the real limits and the real numbers in the message', () => {
  const l = LIMITS.swatch;
  const ok = { type: 'png', size: 5 * MB, width: l.minWidth, height: l.minHeight };
  assert.equal(checkImage('swatch', ok), null);

  const narrow = checkImage('swatch', { ...ok, width: 899 });
  assert.equal(narrow.code, 'too_small');
  assert.equal(problemText(narrow, TEXT.en.problems), `This photo is 899 px wide. It needs to be at least ${l.minWidth} px wide. Please use the original file.`);
  assert.match(problemText(narrow, TEXT.id.problems), new RegExp(`Lebar foto ini 899 px.*${l.minWidth} px`));

  const short = checkImage('swatch', { ...ok, height: 1000 });
  assert.match(problemText(short, TEXT.en.problems), new RegExp(`1000 px tall.*${l.minHeight} px tall`));

  const big = checkImage('swatch', { ...ok, size: l.maxBytes + 1 });
  assert.equal(big.code, 'too_big');
  assert.match(problemText(big, TEXT.en.problems), /20\.0 MB/);

  assert.equal(checkImage('swatch', { ...ok, size: 0 }).code, 'empty');
  assert.equal(checkImage('swatch', { ...ok, width: null, height: null }).code, 'unreadable');
  assert.equal(checkImage('swatch', { ...ok, width: 12000, height: 12000 }).code, 'too_many_pixels');
});

test('hi-res sheets are checked on their long and short sides, in either direction', () => {
  const l = LIMITS.hires;
  const base = { type: 'jpeg', size: MB };
  assert.equal(checkImage('hires', { ...base, width: l.minLongSide, height: l.minShortSide }), null);
  assert.equal(checkImage('hires', { ...base, width: l.minShortSide, height: l.minLongSide }), null); // stored portrait
  const small = checkImage('hires', { ...base, width: 1499, height: 400 });
  assert.equal(small.code, 'too_small_sheet');
  assert.match(problemText(small, TEXT.en.problems), /1499 × 400 px.*1500 px.*350 px/);
  assert.equal(checkImage('hires', { ...base, width: 3000, height: 349 }).code, 'too_small_sheet');
  assert.equal(checkImage('hires', { ...base, size: l.maxBytes + 1, width: 3000, height: 800 }).code, 'too_big');
});

test('room renders must be 4:5 within 2% and at least the minimum size', () => {
  const l = LIMITS.render;
  const base = { type: 'webp', size: MB };
  assert.equal(checkImage('render', { ...base, width: 1080, height: 1350 }), null);
  assert.equal(checkImage('render', { ...base, width: l.minWidth, height: l.minHeight }), null);
  assert.equal(checkImage('render', { ...base, width: 2160, height: 2700 }), null);
  assert.equal(checkImage('render', { ...base, width: 1100, height: 1350 }), null); // 0.815: inside 2% of 0.8
  assert.equal(checkImage('render', { ...base, width: 1120, height: 1350 }).code, 'wrong_shape'); // 0.830: past 2%
  assert.equal(checkImage('render', { ...base, width: 2000, height: 1350 }).code, 'wrong_shape'); // landscape
  assert.equal(checkImage('render', { ...base, width: 1350, height: 1080 }).code, 'too_small'); // too short is reported first, as the publish script does
  assert.equal(checkImage('render', { ...base, width: 900, height: 1125 }).code, 'too_small');
  assert.equal(checkImage('render', { ...base, size: l.maxBytes + 1, width: 1080, height: 1350 }).code, 'too_big');
  assert.match(problemText(checkImage('render', { ...base, width: 2000, height: 1350 }), TEXT.en.problems), /1080 x 1350 \(4:5\)/);
});

test('every problem code has a message in both languages', () => {
  const problems = ['empty', 'wrong_type', 'wrong_type_named', 'too_big', 'unreadable', 'too_many_pixels', 'too_narrow', 'too_short', 'too_small_sheet', 'wrong_shape'];
  for (const lang of ['en', 'id']) for (const code of problems) assert.ok(TEXT[lang].problems[code], `${lang}.problems.${code}`);
});

test('readImageInfo reads the type from the bytes and the size from the decoder', async () => {
  const info = await readImageInfo(file(PNG, 'x.jpg', 100), { decode: decoder(1000, 1300) });
  assert.deepEqual(info, { type: 'png', size: PNG.length + 100, width: 1000, height: 1300 });
  // A decoder that fails leaves the size empty, which checkImage calls unreadable.
  const broken = await readImageInfo(file(PNG), { decode: async () => { throw new Error('bad'); } });
  assert.equal(broken.width, null);
  assert.equal(checkImage('swatch', broken).code, 'unreadable');
  // A type the site does not accept is never decoded.
  let decoded = false;
  await readImageInfo(file([...Buffer.from('GIF89a'), 0, 0, 0, 0]), { decode: async () => { decoded = true; return {}; } });
  assert.equal(decoded, false);
});

test('formatBytes', () => {
  assert.equal(formatBytes(1536 * 1024), '1.5 MB');
  assert.equal(formatBytes(300 * 1024), '300 KB');
  assert.equal(formatBytes(10), '1 KB');
});

/* ------------------------------------------------------------------ */
/* shrinking renders                                                   */
/* ------------------------------------------------------------------ */

test('a PNG render becomes a smaller WebP; a WebP is left alone', async () => {
  const png = file(PNG, 'Render 1.PNG', 5000);
  const small = new Blob([new Uint8Array(500)], { type: 'image/webp' });
  const done = await shrinkRender(png, { type: 'png' }, { convert: async () => small });
  assert.equal(done.shrunk, true);
  assert.equal(done.mime, 'image/webp');
  assert.equal(done.file.name, 'Render 1.webp');

  const webp = file(WEBP, 'a.webp');
  let called = false;
  const same = await shrinkRender(webp, { type: 'webp' }, { convert: async () => { called = true; return small; } });
  assert.equal(same.file, webp);
  assert.equal(called, false);
});

test('the original goes up when the conversion cannot be trusted', async () => {
  const png = file(PNG, 'a.png', 5000);
  const info = { type: 'png' };
  const orig = (r) => assert.equal(r.file, png) || assert.equal(r.mime, 'image/png') || assert.equal(r.shrunk, false);
  orig(await shrinkRender(png, info, { convert: async () => new Blob([new Uint8Array(10)], { type: 'image/png' }) })); // browser made a PNG
  orig(await shrinkRender(png, info, { convert: async () => new Blob([new Uint8Array(900000)], { type: 'image/webp' }) })); // not smaller
  orig(await shrinkRender(png, info, { convert: async () => null }));
  orig(await shrinkRender(png, info, { convert: async () => { throw new Error('canvas'); } }));
  const jpg = file(JPEG, 'a.jpg', 5000);
  assert.equal((await shrinkRender(jpg, { type: 'jpeg' }, { convert: async () => null })).mime, 'image/jpeg');
});

/* ------------------------------------------------------------------ */
/* the form <-> request mapping                                        */
/* ------------------------------------------------------------------ */

const sample = (over = {}) => ({
  ...emptyForm(),
  name: '  Athens   Test Oak ',
  collection: 'athens',
  tones: ['light', 'warm'],
  species: 'Oak',
  idSpecies: 'Oak',
  longDesc: 'A pale oak.',
  idLongDesc: 'Oak pucat.',
  ...over,
});

test('a new form starts with the usual sheet size', () => {
  assert.equal(emptyForm().dimension, '2500 x 620 x 0.4mm');
});

test('a new veneer sends tidy text, leaves out the default size and empty optional fields', () => {
  const product = productFromForm(sample(), { mode: 'create' });
  assert.equal(product.name, 'Athens Test Oak');
  assert.equal('dimension' in product, false);
  for (const key of ['bestFor', 'idBestFor', 'finish', 'idFinish']) assert.equal(key in product, false, key);
  assert.deepEqual(product.tones, ['light', 'warm']);
  // A size other than the default is kept.
  assert.equal(productFromForm(sample({ dimension: '2500 x 640 x 0.4mm' }), { mode: 'create' }).dimension, '2500 x 640 x 0.4mm');
  // Never the photo paths: those are made by the publish script.
  assert.equal('image' in product || 'hiResImage' in product || 'id' in product, false);
});

test('an edit names the veneer, cannot change its name and clears what was cleared', () => {
  const original = ALL_PRODUCTS.find((p) => p.bestFor && p.finish && !p.dimension);
  const form = { ...formFromProduct(original), bestFor: '', idFinish: '   ', longDesc: '  New text  ' };
  const product = productFromForm(form, { mode: 'update', original });
  assert.equal(product.id, original.id);
  assert.equal(product.name, original.name);
  // Cleared optional fields are sent empty: for an edit, "not mentioned" means "unchanged".
  assert.equal(product.bestFor, '');
  assert.equal(product.idFinish, '');
  assert.equal(product.longDesc, 'New text');
  assert.equal('dimension' in product, false);
  assert.equal(validateForm(form, { mode: 'update', original, existing: ALL_PRODUCTS }).name, undefined);
});

test('going back to the default size on an edit sends an empty size so the server drops the old one', () => {
  const original = { ...ALL_PRODUCTS[0], dimension: '2500 x 640 x 0.4mm' };
  const form = formFromProduct(original);
  assert.equal(form.dimension, '2500 x 640 x 0.4mm');
  assert.equal(productFromForm({ ...form, dimension: '2500 x 620 x 0.4mm' }, { mode: 'update', original }).dimension, '');
  assert.equal(productFromForm(form, { mode: 'update', original }).dimension, '2500 x 640 x 0.4mm');
});

test('a veneer with no size of its own shows the default and counts as unchanged', () => {
  const original = ALL_PRODUCTS.find((p) => !p.dimension);
  const form = formFromProduct(original);
  assert.equal(form.dimension, '2500 x 620 x 0.4mm');
  assert.deepEqual(changedFields(original, form), []);
});

test('changedFields names exactly what differs, ignoring spacing', () => {
  const original = ALL_PRODUCTS[0];
  const form = formFromProduct(original);
  assert.deepEqual(changedFields(original, { ...form, species: `  ${original.species}  ` }), []);
  assert.deepEqual(changedFields(original, { ...form, idLongDesc: 'Lain', tones: [...form.tones].reverse() }), ['idLongDesc']);
  assert.deepEqual(changedFields(original, { ...form, collection: 'zurich' }), ['collection']);
});

test('the form is validated by the shared rules, with the shared bilingual messages', () => {
  const errors = validateForm(emptyForm(), { mode: 'create', existing: ALL_PRODUCTS });
  for (const field of ['name', 'collection', 'tones', 'species', 'idSpecies', 'longDesc', 'idLongDesc']) {
    assert.ok(errors[field]?.en && errors[field]?.id, field);
  }
  const bad = validateForm(sample({ longDesc: 'x'.repeat(1001), bestFor: 'a < b' }), { mode: 'create', existing: ALL_PRODUCTS });
  assert.match(bad.longDesc.en, /too long: 1001 characters, the most is 1000/);
  assert.match(bad.bestFor.en, /cannot contain/);
  // A name that already exists (hidden or not) is refused.
  const taken = validateForm(sample({ name: ALL_PRODUCTS[0].name.toLowerCase() }), { mode: 'create', existing: ALL_PRODUCTS });
  assert.match(taken.name.en, /already exists/);
  assert.deepEqual(validateForm(sample(), { mode: 'create', existing: ALL_PRODUCTS }), {});
});

test('the name hint appears only when the name does not start with the collection', () => {
  assert.equal(nameLooksOff('Athens Almond Oak', 'athens'), false);
  assert.equal(nameLooksOff('Almond Oak', 'athens'), true);
  assert.equal(nameLooksOff('', 'athens'), false);
  assert.equal(nameLooksOff('Almond Oak', ''), false);
});

test('what the form sends is accepted by the real server check for a new and an edited veneer', () => {
  const user = { email: 'a@example.com', name: 'A' };
  // create
  const form = sample({ bestFor: 'Doors', dimension: '2500 x 640 x 0.4mm' });
  const body = buildPublishBody({ jobId: crypto.randomUUID(), action: 'create', product: productFromForm(form, { mode: 'create' }), files: { swatch: 'swatch.png' } });
  const created = buildJob(body, { existing: ALL_PRODUCTS, uploaded: new Map([['swatch.png', MB]]), user, newJobId: body.jobId });
  assert.equal(created.ok, true, JSON.stringify(created.errors));
  assert.equal(created.job.product.id, 'athens-test-oak');
  assert.equal(created.job.product.bestFor, 'Doors');
  assert.deepEqual(created.job.files, { swatch: 'swatch.png' });

  // update, with a cleared optional field and a new room view list
  const original = ALL_PRODUCTS.find((p) => p.bestFor && !p.hidden);
  const edit = { ...formFromProduct(original), bestFor: '', idBestFor: '' };
  const updateBody = buildPublishBody({
    jobId: crypto.randomUUID(),
    action: 'update',
    product: productFromForm(edit, { mode: 'update', original }),
    files: { renders: ['render-1.webp', 'render-2.webp'] },
  });
  const updated = buildJob(updateBody, { existing: ALL_PRODUCTS, uploaded: new Map([['render-1.webp', MB], ['render-2.webp', MB]]), user, newJobId: updateBody.jobId });
  assert.equal(updated.ok, true, JSON.stringify(updated.errors));
  assert.equal('bestFor' in updated.job.product, false); // gone, not kept
  assert.deepEqual(updated.job.files.renders, ['render-1.webp', 'render-2.webp']);
});

test('buildPublishBody: room views listed, removed or left alone', () => {
  const product = { id: 'x' };
  assert.equal(buildPublishBody({ jobId: 'j', action: 'update', product, files: null }).files, undefined); // renders untouched
  assert.deepEqual(buildPublishBody({ jobId: 'j', action: 'update', product, files: null, removeRenders: true }).files, { renders: [] });
  assert.deepEqual(buildPublishBody({ jobId: 'j', action: 'update', product, files: { renders: ['render-1.webp'] }, removeRenders: true }).files, { renders: ['render-1.webp'] });
  assert.deepEqual(buildPublishBody({ jobId: 'j', action: 'create', product, files: { swatch: 'swatch.webp', hires: 'hires.png' } }).files, { swatch: 'swatch.webp', hires: 'hires.png' });
  assert.deepEqual(Object.keys(buildPublishBody({ jobId: 'j', action: 'hide', product: { id: 'x' } })), ['jobId', 'action', 'product']);
});

test('photo rules mirror the publish script for veneers that share photographs', () => {
  const tuscan = ALL_PRODUCTS.find((p) => p.id === 'cairo-tuscan');
  const birchwood = ALL_PRODUCTS.find((p) => p.id === 'cannes-birchwood');
  assert.ok(tuscan && birchwood, 'the catalogue has the shared-sheet veneers');
  assert.equal(photoRules(birchwood, ALL_PRODUCTS).swatchTakenBy, 'Cairo Tuscan');
  assert.equal(photoRules(birchwood, ALL_PRODUCTS).hiresTakenBy, 'Cairo Tuscan');
  assert.equal(photoRules(tuscan, ALL_PRODUCTS).swatchTakenBy, null);
  assert.equal(photoRules(tuscan, ALL_PRODUCTS).rendersNeedOwnSheet, true);
  // An ordinary veneer has no restrictions; a new one has none either.
  const plain = ALL_PRODUCTS.find((p) => p.id === 'athens-almond-oak');
  const rules = photoRules(plain, ALL_PRODUCTS);
  assert.equal(rules.swatchTakenBy, null);
  assert.equal(rules.hiresTakenBy, null);
  assert.equal(rules.rendersNeedOwnSheet, false);
  assert.equal(photoRules(null, ALL_PRODUCTS).rendersNeedOwnSheet, false);
});

test('photo errors: a new veneer needs a swatch; shared-sheet veneers need their own sheet for room views', () => {
  const entry = { id: 1, file: file(PNG), info: {}, url: 'blob:x' };
  assert.ok(photoErrors({ mode: 'create', photos: emptyPhotos(), allProducts: ALL_PRODUCTS }).swatch);
  assert.equal(photoErrors({ mode: 'create', photos: { ...emptyPhotos(), swatch: entry }, allProducts: ALL_PRODUCTS }).swatch, undefined);
  const tuscan = ALL_PRODUCTS.find((p) => p.id === 'cairo-tuscan');
  const withRenders = { ...emptyPhotos(), renders: [entry] };
  assert.match(photoErrors({ mode: 'update', photos: withRenders, original: tuscan, allProducts: ALL_PRODUCTS }).renders.en, /its own hi-res sheet/);
  assert.equal(photoErrors({ mode: 'update', photos: { ...withRenders, hires: entry }, original: tuscan, allProducts: ALL_PRODUCTS }).renders, undefined);
  const tooMany = { ...emptyPhotos(), renders: Array.from({ length: MAX_RENDERS + 1 }, (_, i) => ({ ...entry, id: i })) };
  assert.ok(photoErrors({ mode: 'create', photos: { ...tooMany, swatch: entry }, allProducts: ALL_PRODUCTS }).renders);
});

test('the summary says what will change', () => {
  const original = ALL_PRODUCTS.find((p) => p.id === 'athens-almond-oak');
  const form = formFromProduct(original);
  const entry = { id: 1, file: file(PNG), info: {}, url: 'blob:x' };
  const none = emptyPhotos();
  assert.deepEqual(summarizeChanges({ mode: 'update', original, form, photos: none, existingPhotos: { hiRes: true, roomViews: 3 } }), []);
  assert.deepEqual(summarizeChanges({ mode: 'create', original: null, form, photos: { ...none, swatch: entry }, existingPhotos: null }).map((i) => i.key), ['newProduct', 'addingSwatch']);

  const edited = summarizeChanges({
    mode: 'update',
    original,
    form: { ...form, longDesc: 'Different' },
    photos: { ...none, swatch: entry, hires: entry, renders: [entry, entry] },
    existingPhotos: { hiRes: true, roomViews: 3 },
  });
  assert.deepEqual(edited.map((i) => i.key), ['detailsChanged', 'replacingSwatch', 'replacingHires', 'replacingRenders']);
  assert.deepEqual(edited[0].fields, ['longDesc']);
  assert.equal(edited[3].old, 3);
  assert.equal(edited[3].count, 2);

  const removing = summarizeChanges({ mode: 'update', original, form, photos: { ...none, removeRenders: true }, existingPhotos: { hiRes: false, roomViews: 3 } });
  assert.deepEqual(removing, [{ key: 'removingRenders', count: 3 }]);
  // "Remove all" on a veneer that has none changes nothing.
  assert.deepEqual(summarizeChanges({ mode: 'update', original, form, photos: { ...none, removeRenders: true }, existingPhotos: { hiRes: false, roomViews: 0 } }), []);
  assert.equal(summarizeChanges({ mode: 'update', original, form, photos: { ...none, hires: entry }, existingPhotos: { hiRes: false, roomViews: 0 } })[0].key, 'addingHires');
});

/* ------------------------------------------------------------------ */
/* uploading and publishing                                            */
/* ------------------------------------------------------------------ */

const entryOf = (id, type, name = `p${id}.png`) => ({ id, file: file(type === 'webp' ? WEBP : PNG, name), info: { type } });

test('the fixed upload names are exactly the ones the server accepts', () => {
  assert.equal(extensionFor('image/png'), 'png');
  assert.equal(extensionFor('image/jpeg'), 'jpg');
  assert.equal(extensionFor('image/webp'), 'webp');
  assert.equal(extensionFor('image/gif'), null);
  assert.throws(() => uploadName('swatch', 1, 'image/gif'));
  assert.throws(() => uploadName('render', 13, 'image/webp'));
  assert.throws(() => uploadName('render', 0, 'image/webp'));
  assert.throws(() => uploadName('banner', 1, 'image/webp'));
  const jobId = crypto.randomUUID();
  for (const [kind, n, mime] of [['swatch', 1, 'image/png'], ['swatch', 1, 'image/jpeg'], ['hires', 1, 'image/webp'], ['render', 1, 'image/webp'], ['render', MAX_RENDERS, 'image/png']]) {
    const name = uploadName(kind, n, mime);
    assert.equal(kindOfName(name), kind, name);
    assert.ok(parseUploadPath(uploadPath(jobId, name)), name);
  }
});

test('planUploads: swatch, then the sheet, then the room views in viewing order', () => {
  const photos = { ...emptyPhotos(), swatch: entryOf(1, 'png'), hires: entryOf(2, 'png'), renders: [entryOf(7, 'png'), entryOf(5, 'png'), entryOf(6, 'webp')] };
  const items = planUploads(photos);
  assert.deepEqual(items.map((i) => [i.kind, i.number]), [['swatch', 1], ['hires', 1], ['render', 1], ['render', 2], ['render', 3]]);
  assert.deepEqual(items.map((i) => i.key), ['swatch', 'hires', 'render-7', 'render-5', 'render-6']);
  assert.deepEqual(planUploads(emptyPhotos()), []);
});

test('uploadAll sends every photo private, to its fixed path, and returns the files in order', async () => {
  const jobId = crypto.randomUUID();
  const photos = { ...emptyPhotos(), swatch: entryOf(1, 'png'), hires: entryOf(2, 'png'), renders: [entryOf(3, 'png'), entryOf(4, 'webp'), entryOf(5, 'png')] };
  const calls = [];
  const progress = [];
  const files = await uploadAll({
    jobId,
    items: planUploads(photos),
    upload: async (pathname, f, options) => {
      calls.push({ pathname, options });
      options.onUploadProgress({ percentage: 40 });
      return { pathname };
    },
    // Renders become WebP, as the real prepare step does; the swatch and sheet stay as they are.
    prepare: async (item) => (item.kind === 'render' ? { file: item.entry.file, mime: 'image/webp' } : { file: item.entry.file, mime: 'image/png' }),
    onProgress: (key, state) => progress.push([key, state.phase]),
  });
  assert.deepEqual(files, { swatch: 'swatch.png', hires: 'hires.png', renders: ['render-1.webp', 'render-2.webp', 'render-3.webp'] });
  assert.equal(calls.length, 5);
  for (const { pathname, options } of calls) {
    assert.ok(parseUploadPath(pathname), pathname); // the server would accept it
    assert.equal(options.access, 'private');
    assert.equal(options.handleUploadUrl, '/api/admin?op=upload');
    assert.ok(['image/png', 'image/webp'].includes(options.contentType));
  }
  assert.deepEqual(calls.map((c) => c.pathname).sort(), [
    `admin-uploads/${jobId}/hires.png`,
    `admin-uploads/${jobId}/render-1.webp`,
    `admin-uploads/${jobId}/render-2.webp`,
    `admin-uploads/${jobId}/render-3.webp`,
    `admin-uploads/${jobId}/swatch.png`,
  ]);
  assert.ok(progress.some(([key, phase]) => key === 'swatch' && phase === 'done'));
});

test('a photo that fails is tried again, then the Publish stops and says which one', async () => {
  const items = planUploads({ ...emptyPhotos(), swatch: entryOf(1, 'png'), renders: [entryOf(2, 'png')] });
  let swatchTries = 0;
  const flaky = async (pathname) => {
    if (pathname.endsWith('swatch.png') && ++swatchTries < 3) throw new Error('Failed to retrieve the client token');
    return {};
  };
  const files = await uploadAll({ jobId: crypto.randomUUID(), items, upload: flaky });
  assert.equal(swatchTries, 3);
  assert.equal(files.swatch, 'swatch.png');

  const never = async (pathname) => { if (pathname.endsWith('render-1.png')) throw new Error('nope'); return {}; };
  await assert.rejects(
    uploadAll({ jobId: crypto.randomUUID(), items, upload: never }),
    (error) => error instanceof UploadFailed && error.key === 'render-2'
  );
});

test('a retry of the same Publish sends only the photos that are still missing', async () => {
  const items = planUploads({ ...emptyPhotos(), swatch: entryOf(1, 'png'), renders: [entryOf(2, 'png'), entryOf(3, 'png')] });
  const jobId = crypto.randomUUID();
  const cache = {};
  const sent = [];
  let failRender2 = true;
  const upload = async (pathname) => {
    if (pathname.endsWith('render-2.png') && failRender2) throw new Error('offline');
    sent.push(pathname.split('/').pop());
    return {};
  };
  await assert.rejects(uploadAll({ jobId, items, upload, cache, parallel: 1 }), UploadFailed);
  assert.deepEqual(sent, ['swatch.png', 'render-1.png']);
  failRender2 = false;
  sent.length = 0;
  const files = await uploadAll({ jobId, items, upload, cache, parallel: 1 });
  assert.deepEqual(sent, ['render-2.png']);
  assert.deepEqual(files, { swatch: 'swatch.png', renders: ['render-1.png', 'render-2.png'] });
});

test('runPublish uploads first, then publishes with the same job id and the uploaded names', async () => {
  const jobId = crypto.randomUUID();
  const order = [];
  const api = { post: async (op, body) => { order.push(`post ${op}`); api.last = body; return { ok: true, jobId }; } };
  const items = planUploads({ ...emptyPhotos(), swatch: entryOf(1, 'png'), renders: [entryOf(2, 'webp')] });
  const phases = [];
  const result = await runPublish({
    api,
    plan: { jobId, action: 'create', product: { name: 'X' }, items },
    upload: async (pathname) => { order.push(`upload ${pathname.split('/').pop()}`); return {}; },
    onPhase: (p) => phases.push(p),
  });
  assert.deepEqual(phases, ['uploading', 'submitting']);
  assert.equal(order.at(-1), 'post publish');
  assert.deepEqual(api.last, { jobId, action: 'create', product: { name: 'X' }, files: { swatch: 'swatch.png', renders: ['render-1.webp'] } });
  assert.equal(result.jobId, jobId);
});

test('an upload that fails because the session ended is reported as signed out, not as a network fault', async () => {
  const items = planUploads({ ...emptyPhotos(), swatch: entryOf(1, 'png') });
  const plan = { jobId: crypto.randomUUID(), action: 'create', product: { name: 'X' }, items };
  const failing = async () => { throw new Error('Vercel Blob: Failed to retrieve the client token'); };

  // the session check says "signed out": that is what the person sees
  await assert.rejects(
    runPublish({ api: { get: async () => { throw new ApiError(401, 'not_signed_in'); }, post: async () => ({}) }, plan, upload: failing }),
    (e) => e.code === 'not_signed_in'
  );
  // the session is fine (a real network or storage fault): the upload failure stays as it was
  await assert.rejects(
    runPublish({ api: { get: async () => ({ ok: true }), post: async () => ({}) }, plan, upload: failing }),
    (e) => e instanceof UploadFailed
  );
  // the check itself cannot be reached: still the upload failure
  await assert.rejects(
    runPublish({ api: { get: async () => { throw new ApiError(0, 'network'); }, post: async () => ({}) }, plan, upload: failing }),
    (e) => e instanceof UploadFailed
  );
});

test('hide, unhide and delete upload nothing and send no files', async () => {
  const jobId = crypto.randomUUID();
  let uploads = 0;
  let body;
  await runPublish({
    api: { post: async (op, b) => { body = b; return { ok: true }; } },
    plan: { jobId, action: 'hide', product: { id: 'athens-almond-oak' }, items: [] },
    upload: async () => { uploads += 1; },
  });
  assert.equal(uploads, 0);
  assert.deepEqual(body, { jobId, action: 'hide', product: { id: 'athens-almond-oak' } });
});

test('a publish the server already has (answer lost on the way back) counts as sent; other errors pass through', async () => {
  const plan = { jobId: crypto.randomUUID(), action: 'hide', product: { id: 'x' }, items: [] };
  const again = await runPublish({ api: { post: async () => { throw new ApiError(409, 'job_exists'); } }, plan, upload: async () => {} });
  assert.equal(again.jobId, plan.jobId);
  await assert.rejects(runPublish({ api: { post: async () => { throw new ApiError(422, 'validation_failed', { name: { en: 'x', id: 'x' } }); } }, plan, upload: async () => {} }), (e) => e.status === 422 && e.errors.name.en === 'x');
  await assert.rejects(runPublish({ api: { post: async () => { throw new ApiError(502, 'github_unavailable'); } }, plan, upload: async () => {} }), (e) => e.code === 'github_unavailable');
});

/* ------------------------------------------------------------------ */
/* status                                                              */
/* ------------------------------------------------------------------ */

test('status: done and failed are taken at their word', () => {
  assert.deepEqual(interpretStatus({ state: 'success', updatedAt: '2020-01-01T00:00:00Z' }, Date.now()), { step: 'live', stale: false });
  assert.deepEqual(interpretStatus({ state: 'failed' }, Date.now()), { step: 'failed', stale: false });
});

test('status: a run that stops changing is treated as failed (processing after 40 minutes, queued after 3 hours)', () => {
  const at = Date.parse('2026-12-01T10:00:00Z');
  const status = (state) => ({ state, updatedAt: '2026-12-01T10:00:00Z' });
  assert.equal(interpretStatus(status('processing'), at + STALE_PROCESSING_MS - 1).step, 'processing');
  assert.deepEqual(interpretStatus(status('processing'), at + STALE_PROCESSING_MS + 1), { step: 'failed', stale: true });
  assert.equal(interpretStatus(status('queued'), at + STALE_QUEUED_MS - 1).step, 'waiting');
  assert.deepEqual(interpretStatus(status('queued'), at + STALE_QUEUED_MS + 1), { step: 'failed', stale: true });
  assert.equal(STALE_PROCESSING_MS, 40 * 60 * 1000);
  // A queued job is still fine at 41 minutes: runs wait their turn.
  assert.equal(interpretStatus(status('queued'), at + 41 * 60 * 1000).step, 'waiting');
});

test('status: an unreadable time or an unknown state never claims success', () => {
  assert.equal(interpretStatus({ state: 'processing', updatedAt: 'nonsense' }, Date.now()).step, 'processing');
  assert.equal(interpretStatus({ state: 'dancing' }, Date.now()).step, 'waiting');
  assert.equal(interpretStatus(null, Date.now()).step, 'waiting');
});

test('status: steps, finish and the failure text in the page language', () => {
  assert.deepEqual(stepsFor(true), ['uploading', 'waiting', 'processing', 'live']);
  assert.deepEqual(stepsFor(false), ['waiting', 'processing', 'live']);
  assert.equal(isFinished('live'), true);
  assert.equal(isFinished('failed'), true);
  assert.equal(isFinished('processing'), false);
  const doc = { messageEn: 'Delete refused.', messageId: 'Hapus ditolak.' };
  assert.equal(failureMessage(doc, 'en', 'x'), 'Delete refused.');
  assert.equal(failureMessage(doc, 'id', 'x'), 'Hapus ditolak.');
  assert.equal(failureMessage({}, 'en', 'fallback'), 'fallback');
  assert.equal(failureMessage({ messageEn: '  ' }, 'en', 'fallback'), 'fallback');
});

/* ------------------------------------------------------------------ */
/* remembering a job and a draft                                       */
/* ------------------------------------------------------------------ */

test('an update in progress is remembered, and forgotten once it ends or gets old', () => {
  const store = memoryStorage();
  const job = { jobId: crypto.randomUUID(), action: 'create', name: 'Athens Test Oak', id: 'athens-test-oak', hadFiles: true };
  const now = Date.now();
  savePending(store, job, now);
  assert.deepEqual(loadPending(store, now + 1000), { ...job, at: now });
  assert.equal(loadPending(store, now + 25 * 60 * 60 * 1000), null);
  assert.equal(store.getItem(PENDING_KEY), null, 'an expired record is removed');
  savePending(store, job, now);
  clearPending(store);
  assert.equal(loadPending(store, now), null);
});

test('a damaged record is ignored, and no email is ever stored', () => {
  const store = memoryStorage();
  for (const bad of ['{', '"x"', JSON.stringify({ jobId: 'not-a-uuid', action: 'create', at: Date.now() }), JSON.stringify({ jobId: crypto.randomUUID(), action: 'explode', at: Date.now() })]) {
    store.setItem(PENDING_KEY, bad);
    assert.equal(loadPending(store), null);
  }
  savePending(store, { jobId: crypto.randomUUID(), action: 'hide', name: 'n', id: 'i', requestedBy: 'secret@example.com', email: 'secret@example.com' });
  assert.equal(store.getItem(PENDING_KEY).includes('secret@example.com'), false);
  // Storage that throws (private browsing) must not break the page.
  const hostile = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } };
  assert.doesNotThrow(() => savePending(hostile, { jobId: 'x', action: 'hide' }));
  assert.equal(loadPending(hostile), null);
});

test('what was typed is kept for the same veneer only, and only for a while', () => {
  const store = memoryStorage();
  const now = Date.now();
  saveDraft(store, 'new', { name: 'Athens Half Typed' }, now);
  assert.deepEqual(loadDraft(store, 'new', now + 1000), { name: 'Athens Half Typed' });
  assert.equal(loadDraft(store, 'athens-almond-oak', now + 1000), null);
  assert.equal(loadDraft(store, 'new', now + 13 * 60 * 60 * 1000), null);
  assert.ok(store.getItem(DRAFT_KEY));
});

/* ------------------------------------------------------------------ */
/* the API client                                                      */
/* ------------------------------------------------------------------ */

const reply = (status, body, json = true) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => { if (!json) throw new SyntaxError('not json'); return body; },
});

test('the API client returns the data of a good answer and sends POST bodies as JSON', async () => {
  let seen;
  const api = createApi({ fetchImpl: async (url, init) => { seen = { url, init }; return reply(200, { ok: true, email: 'a@b.c' })(); } });
  assert.equal((await api.get('me')).email, 'a@b.c');
  assert.equal(seen.url, '/api/admin?op=me');
  await api.post('publish', { jobId: 'j' });
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.body, '{"jobId":"j"}');
  assert.equal(seen.init.headers['Content-Type'], 'application/json');
  await api.get('status', { jobId: 'abc' });
  assert.equal(seen.url, '/api/admin?op=status&jobId=abc');
});

test('a 401 tells the page the session ended, then still fails', async () => {
  let signedOut = 0;
  const api = createApi({ fetchImpl: reply(401, { ok: false, error: 'not_signed_in' }), onSignedOut: () => { signedOut += 1; } });
  await assert.rejects(api.get('products'), (e) => e instanceof ApiError && e.status === 401 && e.code === 'not_signed_in');
  assert.equal(signedOut, 1);
});

test('refused forms keep their per-field messages; broken answers become plain codes', async () => {
  const errors = { name: { en: 'Name is required.', id: 'Nama wajib diisi.' } };
  await assert.rejects(createApi({ fetchImpl: reply(422, { ok: false, error: 'validation_failed', errors }) }).post('publish', {}), (e) => e.status === 422 && e.errors.name.id === 'Nama wajib diisi.');
  await assert.rejects(createApi({ fetchImpl: reply(200, null, false) }).get('me'), (e) => e.code === 'server_error');
  await assert.rejects(createApi({ fetchImpl: reply(502, null, false) }).get('me'), (e) => e.code === 'server_error' && e.status === 502);
  await assert.rejects(createApi({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }).get('me'), (e) => e.code === 'network');
  await assert.rejects(createApi({ fetchImpl: reply(429, { ok: false, error: 'rate_limited' }) }).get('me'), (e) => e.code === 'rate_limited');
});

test('every error code the API can send has a plain message in both languages', () => {
  const codes = ['forbidden', 'method_not_allowed', 'rate_limited', 'invalid_payload', 'invalid_job_id', 'upload_not_allowed', 'job_exists', 'validation_failed', 'github_unavailable', 'server_error', 'not_signed_in', 'not_found', 'network', 'unknown_op'];
  for (const lang of ['en', 'id']) for (const code of codes) assert.ok(TEXT[lang].apiErrors[code], `${lang}.apiErrors.${code}`);
  assert.equal(apiErrorText(TEXT.en, new ApiError(500, 'something_new')), TEXT.en.apiErrors.unknown);
});

test('the three sign-in errors are recognised, and anything else in the address is ignored', () => {
  assert.equal(loginErrorFromUrl('?error=not_allowed'), 'not_allowed');
  assert.equal(loginErrorFromUrl('?error=login_failed'), 'login_failed');
  assert.equal(loginErrorFromUrl('?error=server_error'), 'server_error');
  assert.equal(loginErrorFromUrl('?error=<script>'), null);
  assert.equal(loginErrorFromUrl(''), null);
  for (const code of ['not_allowed', 'login_failed', 'server_error']) {
    assert.ok(TEXT.en.signIn.errors[code] && TEXT.id.signIn.errors[code]);
  }
});

/* ------------------------------------------------------------------ */
/* the words                                                           */
/* ------------------------------------------------------------------ */

test('English and Indonesian have exactly the same messages, with the same {placeholders}', () => {
  const en = Object.fromEntries(flatten(TEXT.en));
  const id = Object.fromEntries(flatten(TEXT.id));
  assert.deepEqual(Object.keys(id).sort(), Object.keys(en).sort());
  const slots = (text) => (String(text).match(/\{\w+\}/g) || []).sort().join(',');
  for (const key of Object.keys(en)) {
    assert.ok(String(en[key]).trim(), `en ${key} is empty`);
    assert.ok(String(id[key]).trim(), `id ${key} is empty`);
    assert.equal(slots(id[key]), slots(en[key]), `placeholders differ in ${key}`);
  }
});

test('every t.group.key the screens use exists', () => {
  const dir = path.join(ROOT, 'src/studio');
  const missing = [];
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.jsx'))) {
    const source = fs.readFileSync(path.join(dir, name), 'utf8');
    for (const [, group, key] of source.matchAll(/\bt\.(\w+)\.(\w+)/g)) {
      if (!(group in TEXT.en) && group !== 'pageTitle') missing.push(`${name}: t.${group}`);
      else if (typeof TEXT.en[group] === 'object' && !(key in TEXT.en[group])) missing.push(`${name}: t.${group}.${key}`);
    }
    for (const [, group, base] of source.matchAll(/t\.(\w+)\[pluralKey\('(\w+)'/g)) {
      for (const suffix of ['One', 'Many']) if (!(`${base}${suffix}` in TEXT.en[group])) missing.push(`${name}: t.${group}.${base}${suffix}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('fill and pluralKey', () => {
  assert.equal(fill('{a} and {b} and {c}', { a: 1, b: 'two' }), '1 and two and {c}');
  assert.equal(pluralKey('count', 1), 'countOne');
  assert.equal(pluralKey('count', 0), 'countMany');
  assert.equal(pluralKey('count', 12), 'countMany');
});

test('the language is Indonesian until someone chooses, then it is remembered', () => {
  const store = memoryStorage();
  assert.equal(DEFAULT_LANG, 'id');
  assert.equal(loadLang(store), 'id');
  saveLang(store, 'en');
  assert.equal(loadLang(store), 'en');
  store.setItem('kaiu-studio-lang', 'fr');
  assert.equal(loadLang(store), 'id');
  assert.equal(loadLang({ getItem() { throw new Error('x'); } }), 'id');
});

/* ------------------------------------------------------------------ */
/* the admin stays out of the public site                              */
/* ------------------------------------------------------------------ */

test('/studio is one constant and is recognised with or without a trailing slash', () => {
  assert.equal(ADMIN_PATH, '/studio');
  assert.equal(isAdminPath('/studio'), true);
  assert.equal(isAdminPath('/studio/'), true);
  assert.equal(isAdminPath('/studios'), false);
  assert.equal(isAdminPath('/id/studio'), false);
  assert.equal(isAdminPath('/'), false);
});

test('the admin is never in the sitemap, robots.txt or the prerendered pages', () => {
  for (const p of sitemapPaths(ALL_PRODUCTS, [])) assert.equal(p.includes('studio'), false, p);
  assert.equal(/studio/i.test(read('public/sitemap.xml')), false);
  assert.equal(/studio/i.test(read('public/robots.txt')), false);
  // The prerender writes one page per sitemap path and nothing else.
  const prerender = read('scripts/build-prerender.mjs');
  assert.match(prerender, /sitemapPaths\(/);
  // ("Studio:" in the prerender is the workshop's street address, not the admin page.)
  assert.equal(/\/studio|ADMIN_PATH|adminPath/.test(prerender), false);
  assert.equal(/\/studio|ADMIN_PATH|adminPath/.test(read('scripts/build-sitemap.mjs')), false);
});

test('nothing in the public site imports the admin code except the lazy import in main.jsx', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'studio') walk(full);
      } else if (/\.(jsx?|mjs)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        for (const line of text.split('\n')) {
          if (!/studio\//.test(line) || !/import|require/.test(line)) continue;
          const lazy = /\bimport\(\s*['"]\.\/studio\/Studio\.jsx['"]\s*\)/.test(line);
          if (!(path.relative(ROOT, full) === path.join('src', 'main.jsx') && lazy)) offenders.push(`${path.relative(ROOT, full)}: ${line.trim()}`);
        }
      }
    }
  };
  walk(path.join(ROOT, 'src'));
  assert.deepEqual(offenders, []);
  assert.match(read('src/main.jsx'), /import\('\.\/studio\/Studio\.jsx'\)/);
});

test('the admin page has no header, footer or WhatsApp button, and asks not to be indexed', () => {
  const studio = fs.readdirSync(path.join(ROOT, 'src/studio')).map((f) => read(`src/studio/${f}`)).join('\n');
  assert.equal(/Header\.jsx|Footer\.jsx|WhatsAppButton|LanguageContext/.test(studio), false);
  assert.match(studio, /noindex, nofollow/);
});

/* ------------------------------------------------------------------ */
/* security headers                                                    */
/* ------------------------------------------------------------------ */

test('the admin page gets its own Content-Security-Policy and every other path keeps the strict one', () => {
  const rules = JSON.parse(read('vercel.json')).headers;
  // path-to-regexp patterns, approximated: "/studio/:path*" is /studio and everything under it.
  const toRegExp = (source) => new RegExp(`^${source.replace('/:path*', '(?:/.*)?')}/?$`);
  const cspFor = (url) => rules.filter((r) => toRegExp(r.source).test(url) && r.headers.some((h) => h.key === 'Content-Security-Policy'));

  for (const url of ['/', '/products', '/products/athens-almond-oak', '/id/products/x', '/assets/index-abc.js', '/studios', '/studio-old', '/id/studio', '/sitemap.xml']) {
    const hit = cspFor(url);
    assert.equal(hit.length, 1, `${url} matches ${hit.length} CSP rules`);
    const csp = hit[0].headers.find((h) => h.key === 'Content-Security-Policy').value;
    assert.equal(/blob:|vercel\.com|blob\.vercel-storage/.test(csp), false, `${url} must keep the strict policy`);
  }
  for (const url of ['/studio', '/studio/', '/studio/anything']) {
    const hit = cspFor(url);
    assert.equal(hit.length, 1, `${url} matches ${hit.length} CSP rules`);
  }

  const studio = rules.find((r) => r.source === '/studio/:path*');
  const site = rules.find((r) => r.source !== '/studio/:path*' && r.headers.some((h) => h.key === 'Content-Security-Policy'));
  const get = (rule, key) => rule.headers.find((h) => h.key === key)?.value;
  const csp = get(studio, 'Content-Security-Policy');
  const directive = (text, name) => text.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `)).split(/\s+/).slice(1);
  assert.ok(directive(csp, 'img-src').includes('blob:'));
  assert.ok(directive(csp, 'connect-src').includes('https://vercel.com'));
  assert.ok(directive(csp, 'connect-src').includes('https://*.blob.vercel-storage.com'));
  // Everything else in the policy is the site's own.
  for (const name of ['default-src', 'script-src', 'style-src', 'font-src', 'frame-src', 'object-src', 'frame-ancestors', 'base-uri', 'form-action']) {
    assert.deepEqual(directive(csp, name), directive(get(site, 'Content-Security-Policy'), name), name);
  }
  assert.deepEqual(directive(csp, 'img-src').filter((s) => s !== 'blob:'), directive(get(site, 'Content-Security-Policy'), 'img-src'));
  assert.equal(directive(csp, 'script-src').includes("'unsafe-inline'"), false);
  assert.equal(directive(csp, 'script-src').includes("'unsafe-eval'"), false);
  // The same other security headers, plus the instruction not to index.
  for (const { key, value } of site.headers) if (key !== 'Content-Security-Policy') assert.equal(get(studio, key), value, key);
  assert.equal(get(studio, 'X-Robots-Tag'), 'noindex, nofollow');
});
