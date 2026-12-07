/**
 * Tests for scripts/publish-product.mjs, the script the admin page's GitHub
 * Action runs to add, change, hide or delete a veneer.
 *
 *   npm test
 *
 * Every test works on a scratch copy of the repo's data in the system temp
 * folder (src/products.json, an empty src/roomViews.json and empty photograph
 * folders), so the real site is never touched. The photographs are generated
 * here with sharp; no binary fixtures are committed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { allowedPath, bumpVersion, publishProduct, LIMITS } from '../scripts/publish-product.mjs';
import { ADMIN_MARKER } from '../scripts/lib/roomViews.mjs';

const REAL_PRODUCTS = new URL('../src/products.json', import.meta.url);
const NAME = 'ATHENS FIXTURE OAK';

/* ---- scratch repo and jobs ------------------------------------------ */

const scratch = [];
test.after(() => scratch.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiu-publish-root-'));
  scratch.push(root);
  fs.mkdirSync(path.join(root, 'src'));
  // LF, as git stores it.
  fs.writeFileSync(path.join(root, 'src/products.json'), fs.readFileSync(REAL_PRODUCTS, 'utf8').replace(/\r\n/g, '\n'));
  fs.writeFileSync(path.join(root, 'src/roomViews.json'), '{\n  "version": "0",\n  "size": [\n    0,\n    0\n  ],\n  "veneers": {}\n}\n');
  for (const dir of ['image', 'hires', 'hires-web', 'room-views']) fs.mkdirSync(path.join(root, 'public/assets', dir), { recursive: true });
  return root;
}

function makeJob(job, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaiu-publish-job-'));
  scratch.push(dir);
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ jobId: 'test-job', requestedBy: 'test@example.com', ...job }));
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), data);
  return dir;
}

const run = (root, job, files, options = {}) => publishProduct(makeJob(job, files), { root, quiet: true, ...options });

const products = (root) => JSON.parse(fs.readFileSync(path.join(root, 'src/products.json'), 'utf8'));
const product = (root, id) => products(root).find((p) => p.id === id);
const manifest = (root) => JSON.parse(fs.readFileSync(path.join(root, 'src/roomViews.json'), 'utf8'));
const exists = (root, rel) => fs.existsSync(path.join(root, rel));
// Through a buffer: sharp given a path keeps the file open, and Windows then refuses to delete it.
const metaOf = (file) => sharp(fs.readFileSync(file)).metadata();

/** Every file under the scratch repo, with its contents, to prove nothing changed. */
function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else out[path.relative(root, full)] = fs.readFileSync(full).toString('base64');
    }
  };
  walk(root);
  return out;
}

/* ---- generated photographs ----------------------------------------- */

const image = (width, height, format = 'png', colour = { r: 150, g: 110, b: 70 }) => {
  const img = sharp({ create: { width, height, channels: 3, background: colour } });
  return (format === 'jpeg' ? img.jpeg() : format === 'webp' ? img.webp() : img.png()).toBuffer();
};
const swatchPng = () => image(1200, 1500);
const hiresPng = () => image(2000, 400);
const renderPng = (colour) => image(1080, 1350, 'png', colour);

/** A valid PNG header that claims `width` x `height` pixels: a decompression bomb's calling card. */
function hugePngHeader(width, height) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.alloc(1024))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const DETAILS = {
  name: 'Athens Fixture Oak',
  collection: 'athens',
  tones: ['light', 'warm'],
  species: 'White Oak (Quercus alba)',
  idSpecies: 'Oak Putih (Quercus alba)',
  bestFor: 'Wall panels',
  idBestFor: 'Panel dinding',
  finish: 'Natural',
  idFinish: 'Natural',
  longDesc: 'A test veneer.',
  idLongDesc: 'Veneer uji.',
};
const ID = 'athens-fixture-oak';

async function createFull(root) {
  return run(
    root,
    { action: 'create', product: DETAILS, files: { swatch: 'swatch.png', hires: 'hires.png', renders: ['r1.png', 'r2.png'] } },
    { 'swatch.png': await swatchPng(), 'hires.png': await hiresPng(), 'r1.png': await renderPng(), 'r2.png': await renderPng({ r: 30, g: 30, b: 30 }) },
  );
}

/* ---- create ----------------------------------------------------------- */

test('create with all files writes every photograph, the manifest and the product', async () => {
  const root = makeRoot();
  const result = await createFull(root);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.productId, ID);
  assert.equal(result.productUrl, `/products/${ID}`);

  for (const rel of [
    `public/assets/image/${NAME}.webp`,
    `public/assets/image/w400/${NAME}.webp`,
    `public/assets/image/w800/${NAME}.webp`,
    `public/assets/hires/${NAME}.png`,
    `public/assets/hires-web/${NAME}.webp`,
    `public/assets/room-views/${NAME}/1.webp`,
    `public/assets/room-views/${NAME}/2.webp`,
    `public/assets/room-views/${NAME}/${ADMIN_MARKER}`,
  ]) {
    assert.ok(exists(root, rel), rel);
  }

  const swatch = await metaOf(path.join(root, `public/assets/image/${NAME}.webp`));
  assert.equal(swatch.format, 'webp');
  const copy = await metaOf(path.join(root, `public/assets/image/w400/${NAME}.webp`));
  assert.equal(copy.width, 400);
  const room = await metaOf(path.join(root, `public/assets/room-views/${NAME}/1.webp`));
  assert.deepEqual([room.format, room.width, room.height], ['webp', 1080, 1350]);

  const saved = product(root, ID);
  assert.equal(saved.image, `/assets/image/${NAME}.webp`);
  assert.equal(saved.hiResImage, `/assets/hires/${NAME}.png`);
  assert.equal(saved.collectionLabel, 'Athens');
  assert.equal(saved.hidden, undefined);

  // Placed at the end of its collection, so the file stays grouped.
  const list = products(root);
  const at = list.findIndex((p) => p.id === ID);
  assert.equal(list[at - 1].collection, 'athens');
  assert.notEqual(list[at + 1].collection, 'athens');

  assert.equal(manifest(root).veneers[NAME], 2);
  assert.deepEqual(manifest(root).size, [1080, 1350]);
  assert.ok(result.sizes.before > 0 && result.sizes.after > 0);

  // 2-space JSON with a trailing newline.
  const text = fs.readFileSync(path.join(root, 'src/products.json'), 'utf8');
  assert.equal(text, `${JSON.stringify(JSON.parse(text), null, 2)}\n`);
});

test('a swatch is turned upright from its EXIF orientation, shrunk to 2160 px and stripped of metadata', async () => {
  const root = makeRoot();
  // Stored sideways (2700 x 2400) with "rotate 90°" in its EXIF: upright it is 2400 x 2700.
  const sideways = await sharp({ create: { width: 2700, height: 2400, channels: 3, background: '#886644' } })
    .jpeg()
    .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'secret' } } })
    .toBuffer();
  const result = await run(root, { action: 'create', product: DETAILS, files: { swatch: 'photo.jpg' } }, { 'photo.jpg': sideways });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const meta = await metaOf(path.join(root, `public/assets/image/${NAME}.webp`));
  assert.equal(meta.width, 2160);
  assert.equal(meta.height, 2430);
  assert.equal(meta.exif, undefined);
  assert.equal(meta.orientation, undefined);
});

test('a hi-res sheet sent as a JPEG stays a JPEG with a .jpg name', async () => {
  const root = makeRoot();
  const result = await run(
    root,
    { action: 'create', product: DETAILS, files: { swatch: 's.png', hires: 'sheet.jpeg' } },
    { 's.png': await swatchPng(), 'sheet.jpeg': await image(2000, 400, 'jpeg') },
  );
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(product(root, ID).hiResImage, `/assets/hires/${NAME}.jpg`);
  assert.equal((await metaOf(path.join(root, `public/assets/hires/${NAME}.jpg`))).format, 'jpeg');
  assert.ok(exists(root, `public/assets/hires-web/${NAME}.webp`));
});

test('a PNG named .webp is recognised by its contents and works', async () => {
  const root = makeRoot();
  const result = await run(root, { action: 'create', product: DETAILS, files: { swatch: 'swatch.webp' } }, { 'swatch.webp': await swatchPng() });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.sizes.files[0].format, 'png');
  assert.ok(exists(root, `public/assets/image/${NAME}.webp`));
});

test('a description with $& is stored exactly, and one with <script> is refused', async () => {
  const root = makeRoot();
  const text = 'Costs $& more than $1 and $$, honestly.';
  const ok = await run(root, { action: 'create', product: { ...DETAILS, longDesc: text }, files: { swatch: 's.png' } }, { 's.png': await swatchPng() });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(product(root, ID).longDesc, text);

  const root2 = makeRoot();
  const before = snapshot(root2);
  const bad = await run(root2, { action: 'create', product: { ...DETAILS, longDesc: 'Nice <script>alert(1)</script>' }, files: { swatch: 's.png' } }, { 's.png': await swatchPng() });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.field === 'longDesc' && e.en && e.id));
  assert.deepEqual(snapshot(root2), before);
});

/* ---- refused uploads: nothing changes ------------------------------ */

async function assertRefused(files, contents, field, extra = {}) {
  const root = makeRoot();
  const before = snapshot(root);
  const result = await run(root, { action: 'create', product: DETAILS, files, ...extra }, contents);
  assert.equal(result.ok, false);
  assert.ok(result.errors.length);
  for (const e of result.errors) assert.ok(e.en && e.id, 'every error has English and Indonesian');
  if (field) assert.ok(result.errors.some((e) => e.field === field), JSON.stringify(result.errors));
  assert.deepEqual(snapshot(root), before, 'nothing on disk changed');
  return result;
}

test('requestedByName is accepted, and refused when it holds < or >', async () => {
  const ok = await run(makeRoot(), { action: 'hide', requestedByName: 'Siti Aminah', product: { id: 'athens-fixture-oak-none' } }, {});
  assert.ok(!ok.errors.some((e) => e.field === 'requestedByName'));
  const bad = await run(makeRoot(), { action: 'hide', requestedByName: '<b>Siti</b>', product: { id: 'x' } }, {});
  assert.equal(bad.ok, false);
  assert.equal(bad.errors[0].field, 'requestedByName');
});

test('an SVG renamed to .png is refused', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500"><rect width="1200" height="1500"/></svg>');
  const result = await assertRefused({ swatch: 'swatch.png' }, { 'swatch.png': svg }, 'swatch');
  assert.match(result.errors[0].en, /PNG, JPEG or WebP/);
});

test('a text file renamed to .png is refused', async () => {
  await assertRefused({ swatch: 'swatch.png' }, { 'swatch.png': Buffer.from('just some text, not a photo') }, 'swatch');
});

test('an oversized file is refused before it is read', async () => {
  const big = Buffer.alloc(LIMITS.swatch.maxBytes + 1);
  const result = await assertRefused({ swatch: 'swatch.png' }, { 'swatch.png': big }, 'swatch');
  assert.match(result.errors[0].en, /MB/);
});

test('a too-small image is refused', async () => {
  const result = await assertRefused({ swatch: 'swatch.png' }, { 'swatch.png': await image(500, 600) }, 'swatch');
  assert.match(result.errors[0].en, /at least/);
});

test('an image claiming enormous dimensions is refused (decompression bomb)', async () => {
  await assertRefused({ swatch: 'swatch.png' }, { 'swatch.png': hugePngHeader(30000, 30000) }, 'swatch');
});

test('a room view of the wrong shape is refused', async () => {
  await assertRefused(
    { swatch: 's.png', renders: ['wide.png'] },
    { 's.png': await swatchPng(), 'wide.png': await image(1920, 1350) },
    'renders',
  );
});

test('a file entry with ../ or a folder in it is refused', async () => {
  for (const name of ['../job.json', '..\\swatch.png', 'sub/swatch.png', '..', '.hidden.png']) {
    await assertRefused({ swatch: name }, {}, 'swatch');
  }
  await assertRefused({ swatch: 's.png', renders: ['../../etc/passwd'] }, { 's.png': await swatchPng() }, 'renders');
});

test('a new veneer without a swatch, or with an existing name, is refused', async () => {
  await assertRefused({}, {}, 'swatch');
  await assertRefused({ swatch: 's.png' }, { 's.png': await swatchPng() }, 'name', { product: { ...DETAILS, name: 'Athens Americano' } });
});

/* ---- update ----------------------------------------------------------- */

test('an update that replaces only the swatch bumps its version and keeps everything else', async () => {
  const root = makeRoot();
  await createFull(root);
  const before = product(root, ID);

  const swap = async () => run(root, { action: 'update', product: { id: ID }, files: { swatch: 'new.png' } }, { 'new.png': await image(1300, 1625, 'png', { r: 20, g: 90, b: 40 }) });
  const first = await swap();
  assert.equal(first.ok, true, JSON.stringify(first.errors));
  assert.equal(product(root, ID).image, `/assets/image/${NAME}.webp?v=2`);
  assert.equal((await swap()).ok, true);

  const after = product(root, ID);
  assert.equal(after.image, `/assets/image/${NAME}.webp?v=3`);
  assert.deepEqual({ ...after, image: before.image }, before);
  assert.equal(manifest(root).veneers[NAME], 2, 'room views untouched');
  assert.ok(exists(root, `public/assets/hires/${NAME}.png`));
});

test('an update changes only the fields it is given', async () => {
  const root = makeRoot();
  await createFull(root);
  const before = product(root, ID);
  const result = await run(root, { action: 'update', product: { id: ID, finish: 'Matte', idFinish: 'Doff' } });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(product(root, ID), { ...before, finish: 'Matte', idFinish: 'Doff' });
  assert.equal(result.written.length, 1); // products.json only
});

test('an update that changes nothing leaves products.json untouched, for every veneer', async () => {
  const root = makeRoot();
  const all = products(root);
  for (const p of all) {
    const result = await run(root, { action: 'update', product: { id: p.id } });
    assert.equal(result.ok, true, `${p.id}: ${JSON.stringify(result.errors)}`);
    assert.deepEqual(result.written, [], p.id);
  }
});

test('an update with "renders": [] removes every room view', async () => {
  const root = makeRoot();
  await createFull(root);
  const result = await run(root, { action: 'update', product: { id: ID }, files: { renders: [] } });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.ok(!exists(root, `public/assets/room-views/${NAME}/1.webp`));
  assert.ok(!exists(root, `public/assets/room-views/${NAME}/2.webp`));
  assert.equal(manifest(root).veneers[NAME], undefined);
  // The marker stays, so `npm run rooms` does not composite views back in.
  assert.ok(exists(root, `public/assets/room-views/${NAME}/${ADMIN_MARKER}`));
});

test('an update with fewer room views removes the leftover ones', async () => {
  const root = makeRoot();
  await createFull(root);
  const result = await run(root, { action: 'update', product: { id: ID }, files: { renders: ['only.png'] } }, { 'only.png': await renderPng() });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.ok(exists(root, `public/assets/room-views/${NAME}/1.webp`));
  assert.ok(!exists(root, `public/assets/room-views/${NAME}/2.webp`));
  assert.equal(manifest(root).veneers[NAME], 1);
});

test('a hi-res sheet replaced by a JPEG removes the old PNG and bumps the version', async () => {
  const root = makeRoot();
  await createFull(root);
  const result = await run(root, { action: 'update', product: { id: ID }, files: { hires: 'h.jpg' } }, { 'h.jpg': await image(2000, 400, 'jpeg') });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(product(root, ID).hiResImage, `/assets/hires/${NAME}.jpg?v=2`);
  assert.ok(!exists(root, `public/assets/hires/${NAME}.png`));
  assert.ok(exists(root, `public/assets/hires/${NAME}.jpg`));
});

test("an update never overwrites a photograph another veneer uses", async () => {
  // Cannes Russet uses the OSLO WAVEMIST OAK sheet (see src/data.js).
  const root = makeRoot();
  const before = snapshot(root);
  const result = await run(root, { action: 'update', product: { id: 'oslo-wavemist-oak' }, files: { hires: 'h.png' } }, { 'h.png': await hiresPng() });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].en, /Cannes Russet/);
  assert.deepEqual(snapshot(root), before);
});

test('an update cannot rename a veneer', async () => {
  const root = makeRoot();
  await createFull(root);
  const result = await run(root, { action: 'update', product: { id: ID, name: 'Athens Other Oak' } });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.field === 'name'));
});

/* ---- hide, unhide, delete --------------------------------------------- */

test('hide and unhide set and remove "hidden"', async () => {
  const root = makeRoot();
  await createFull(root);
  assert.equal((await run(root, { action: 'hide', product: { id: ID } })).ok, true);
  assert.equal(product(root, ID).hidden, true);
  assert.equal((await run(root, { action: 'unhide', product: { id: ID } })).ok, true);
  assert.equal(product(root, ID).hidden, undefined);
  assert.ok(exists(root, `public/assets/image/${NAME}.webp`), 'hiding keeps the photographs');
});

test('delete removes the product and every file belonging to it', async () => {
  const root = makeRoot();
  const pristine = snapshot(root);
  await createFull(root);
  const result = await run(root, { action: 'delete', product: { id: ID } });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(product(root, ID), undefined);
  assert.ok(!exists(root, `public/assets/room-views/${NAME}`));

  // Back to exactly how it started, apart from the manifest's version stamp.
  const after = snapshot(root);
  const strip = (snap) => {
    const copy = { ...snap };
    delete copy[path.join('src', 'roomViews.json')];
    return copy;
  };
  assert.deepEqual(strip(after), strip(pristine));
  assert.deepEqual(manifest(root).veneers, {});
});

test('delete is refused for a veneer a project uses, and hiding it is still allowed', async () => {
  const root = makeRoot();
  const before = snapshot(root);
  const result = await run(root, { action: 'delete', product: { id: 'zurich-foresta' } });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /project/.test(e.en) && /proyek/.test(e.id)));
  assert.deepEqual(snapshot(root), before);
  assert.equal((await run(root, { action: 'hide', product: { id: 'zurich-foresta' } })).ok, true);
});

test('delete is refused for a veneer named in the site code', async () => {
  const root = makeRoot();
  // Home.jsx lists oslo-cement-grey-oak among the sheets it shows.
  const result = await run(root, { action: 'delete', product: { id: 'oslo-cement-grey-oak' } });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => /src\/pages\/Home\.jsx/.test(e.en)), JSON.stringify(result.errors));
});

test('hide, unhide and delete of an unknown veneer are refused', async () => {
  const root = makeRoot();
  for (const action of ['hide', 'unhide', 'delete']) {
    const result = await run(root, { action, product: { id: 'no-such-veneer' } });
    assert.equal(result.ok, false, action);
  }
});

/* ---- dry run, job checks and paths ------------------------------------ */

test('--dry-run converts everything but changes nothing', async () => {
  const root = makeRoot();
  const before = snapshot(root);
  const result = await run(
    root,
    { action: 'create', product: DETAILS, files: { swatch: 's.png', hires: 'h.png', renders: ['r.png'] } },
    { 's.png': await swatchPng(), 'h.png': await hiresPng(), 'r.png': await renderPng() },
    { dryRun: true },
  );
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.dryRun, true);
  assert.ok(result.written.some((w) => w.path === 'src/products.json'));
  assert.ok(result.written.some((w) => w.path === 'src/roomViews.json'));
  assert.deepEqual(snapshot(root), before);
});

test('a malformed job is refused', async () => {
  const root = makeRoot();
  for (const job of [{ action: 'explode', product: { id: ID } }, { action: 'create' }, { action: 'hide', jobId: '../x', product: { id: ID } }]) {
    const result = await run(root, job);
    assert.equal(result.ok, false, JSON.stringify(job));
  }
  const result = await run(root, { action: 'hide', product: { id: 'athens-americano' }, files: { swatch: 's.png' } });
  assert.equal(result.ok, false);
});

test('allowedPath only lets the script touch the catalogue, the manifest and the photograph folders', () => {
  const root = makeRoot();
  for (const ok of ['src/products.json', 'src/roomViews.json', 'public/assets/image/X.webp', 'public/assets/room-views/X/1.webp']) {
    assert.doesNotThrow(() => allowedPath(root, ok), ok);
  }
  for (const bad of ['package.json', 'src/data.js', '../outside.txt', 'public/assets/image/../../../x', 'public/assets/projects/x.webp', 'public/assets/image', 'public/assets/image/', path.join(os.tmpdir(), 'x')]) {
    assert.throws(() => allowedPath(root, bad), undefined, bad);
  }
});

test('bumpVersion adds or raises ?v= only when the name stays the same', () => {
  assert.equal(bumpVersion('/assets/image/A.webp', '/assets/image/A.webp'), '/assets/image/A.webp?v=2');
  assert.equal(bumpVersion('/assets/image/A.webp', '/assets/image/A.webp?v=4'), '/assets/image/A.webp?v=5');
  assert.equal(bumpVersion('/assets/hires/A.jpg', '/assets/hires/A.png'), '/assets/hires/A.jpg?v=2');
  assert.equal(bumpVersion('/assets/image/A.webp', '/assets/image/B.webp?v=3'), '/assets/image/A.webp');
  assert.equal(bumpVersion('/assets/image/A.webp', undefined), '/assets/image/A.webp');
});
