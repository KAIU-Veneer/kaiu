/**
 * Tests for src/productSchema.js, run against the real catalogue so a rule
 * that would reject or rename an existing veneer fails here first.
 *
 *   npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_PRODUCTS } from '../src/data.js';
import {
  COLLECTIONS,
  PRODUCT_FIELDS,
  TONES,
  nameToFileBase,
  nameToId,
  validateProduct,
} from '../src/productSchema.js';

/** A complete, valid new veneer. */
const fresh = (over = {}) => ({
  name: 'Oslo Test Birch',
  collection: 'oslo',
  tones: ['light'],
  species: 'Birch (Betula)',
  idSpecies: 'Birch (Betula)',
  bestFor: 'Wall panels',
  idBestFor: 'panel dinding',
  longDesc: 'A pale birch.',
  idLongDesc: 'Birch yang pucat.',
  ...over,
});

const create = (input, existingProducts = ALL_PRODUCTS) =>
  validateProduct(input, { existingProducts, mode: 'create' });
const update = (input, existingProducts = ALL_PRODUCTS) =>
  validateProduct(input, { existingProducts, mode: 'update' });

/** Every error carries an English and an Indonesian message. */
const assertBilingual = (errors) => {
  for (const [field, message] of Object.entries(errors)) {
    assert.equal(typeof message.en, 'string', `${field} has an English message`);
    assert.equal(typeof message.id, 'string', `${field} has an Indonesian message`);
    assert.ok(message.en && message.id);
  }
};

// ---- naming, over the whole catalogue ----

test('nameToId reproduces the id of every existing veneer', () => {
  const mismatches = ALL_PRODUCTS.filter((p) => nameToId(p.name) !== p.id).map((p) => `${p.name} -> ${nameToId(p.name)} (is ${p.id})`);
  assert.deepEqual(mismatches, []);
  assert.ok(ALL_PRODUCTS.length >= 200, 'the whole catalogue was checked');
});

test('nameToFileBase gives the capitals naming of every swatch, apart from the shared ones', () => {
  // These two use another veneer's swatch on purpose; see src/data.js.
  const shared = new Set(['cairo-tuscan', 'oslo-wavemist-oak']);
  for (const p of ALL_PRODUCTS) {
    if (shared.has(p.id)) continue;
    const file = decodeURI(p.image).split('?')[0].split('/').pop();
    assert.equal(file, `${nameToFileBase(p.name)}.webp`, p.id);
  }
});

test('naming tidies spaces and handles apostrophes and hyphens', () => {
  assert.equal(nameToId('  Berlin   Pearl Stripes '), 'berlin-pearl-stripes');
  assert.equal(nameToFileBase('  Berlin   Pearl Stripes '), 'BERLIN PEARL STRIPES');
  assert.equal(nameToId("Oslo Baker's Oak"), 'oslo-bakers-oak');
  assert.equal(nameToId('Zurich Wave-Line 02'), 'zurich-wave-line-02');
  assert.equal(nameToFileBase("Oslo Baker's Oak"), "OSLO BAKER'S OAK");
});

// ---- the existing catalogue passes as it is ----

test('every existing veneer validates as an update and comes back unchanged', () => {
  for (const p of ALL_PRODUCTS) {
    const result = update(p);
    assert.equal(result.ok, true, `${p.id}: ${JSON.stringify(result.errors)}`);
    for (const field of [...Object.keys(PRODUCT_FIELDS), 'id', 'collection', 'collectionLabel', 'tones']) {
      assert.deepEqual(result.value[field], p[field], `${p.id}.${field}`);
    }
  }
});

test('the allowed values cover everything in use', () => {
  assert.deepEqual(COLLECTIONS, ['athens', 'berlin', 'cairo', 'cannes', 'oslo', 'zurich']);
  for (const p of ALL_PRODUCTS) for (const t of p.tones) assert.ok(TONES.includes(t), `${p.id}: ${t}`);
});

// ---- creating ----

test('a valid new veneer passes, with id and collection label derived', () => {
  const result = create(fresh({ collectionLabel: 'Something Else', id: 'chosen-by-attacker' }));
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.value.id, 'oslo-test-birch');
  assert.equal(result.value.collectionLabel, 'Oslo');
  assert.deepEqual(result.errors, {});
});

test('text is trimmed and whitespace collapsed', () => {
  const result = create(fresh({ name: '  Oslo   Test\tBirch ', longDesc: 'A pale\n\n birch.  ' }));
  assert.equal(result.ok, true);
  assert.equal(result.value.name, 'Oslo Test Birch');
  assert.equal(result.value.longDesc, 'A pale birch.');
});

test('< and > are rejected in any text field', () => {
  for (const field of Object.keys(PRODUCT_FIELDS)) {
    const result = create(fresh({ [field]: 'Oslo <script>alert(1)</script>' }));
    assert.equal(result.ok, false, field);
    assert.ok(result.errors[field], field);
    assertBilingual(result.errors);
  }
  assert.equal(create(fresh({ longDesc: 'warmer > cooler' })).ok, false);
});

test('names only allow letters, digits, spaces, hyphens and apostrophes', () => {
  for (const name of ['Oslo Birch!', 'Oslo/Birch', 'Oslo Birch.', 'Oslo Bïrch', '-Oslo Birch', "Oslo Birch $&", 'Oslo_Birch']) {
    const result = create(fresh({ name }));
    assert.equal(result.ok, false, name);
    assert.ok(result.errors.name, name);
  }
  assert.equal(create(fresh({ name: "Oslo Baker's Oak-02" })).ok, true);
});

test('required fields, lengths and types are enforced', () => {
  const missing = create({});
  assert.equal(missing.ok, false);
  for (const field of ['name', 'species', 'idSpecies', 'longDesc', 'idLongDesc', 'collection', 'tones']) {
    assert.ok(missing.errors[field], `${field} is required`);
  }
  assertBilingual(missing.errors);

  assert.equal(create(fresh({ bestFor: '', idBestFor: undefined })).ok, true, 'bestFor is optional');
  assert.equal('finish' in create(fresh({ finish: 'Matte' })).value, false, 'finish is no longer kept');
  assert.ok(create(fresh({ longDesc: 'a'.repeat(PRODUCT_FIELDS.longDesc.max + 1) })).errors.longDesc);
  assert.ok(create(fresh({ species: ['Oak'] })).errors.species);
  assert.ok(create(fresh({ hidden: 'yes' })).errors.hidden);
  assert.equal(create(fresh({ hidden: true })).value.hidden, true);
  assert.equal('hidden' in create(fresh({ hidden: false })).value, false);
});

test('collection and tones must be from the allowed lists', () => {
  assert.ok(create(fresh({ collection: 'paris' })).errors.collection);
  assert.ok(create(fresh({ collection: '__proto__' })).errors.collection);
  assert.ok(create(fresh({ tones: [] })).errors.tones);
  assert.ok(create(fresh({ tones: ['warm', 'neon'] })).errors.tones);
  assert.ok(create(fresh({ tones: 'warm' })).errors.tones);
  assert.deepEqual(create(fresh({ tones: ['dark', 'warm', 'dark'] })).value.tones, ['dark', 'warm']);
});

test('creating a veneer whose id already exists is rejected, hidden ones included', () => {
  assert.ok(create(fresh({ name: 'Berlin Pearl Stripes' })).errors.name);
  assert.ok(create(fresh({ name: 'berlin  pearl stripes' })).errors.name, 'case and spacing do not matter');

  const hidden = [{ ...fresh(), id: 'oslo-test-birch', collectionLabel: 'Oslo', hidden: true }];
  const result = create(fresh(), hidden);
  assert.equal(result.ok, false);
  assert.ok(result.errors.name);
  assertBilingual(result.errors);
});

test('creating a veneer whose file name is already used by another veneer is rejected', () => {
  // Cairo Tuscan shows the CANNES BIRCHWOOD files; a new "Cannes Birchwood"
  // would overwrite them even if no veneer had that id.
  const onlyTuscan = ALL_PRODUCTS.filter((p) => p.id === 'cairo-tuscan');
  const result = create(fresh({ name: 'Cannes Birchwood', collection: 'cannes' }), onlyTuscan);
  assert.equal(result.ok, false);
  assert.ok(result.errors.name);
});

// ---- updating ----

test('an update cannot change the name', () => {
  const existing = ALL_PRODUCTS.find((p) => p.id === 'berlin-pearl-stripes');
  const result = update({ ...existing, name: 'Berlin Pearl Lines' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.name);
  assertBilingual(result.errors);
});

test('an update must name a veneer that exists', () => {
  const result = update(fresh({ id: 'no-such-veneer' }));
  assert.equal(result.ok, false);
  assert.ok(result.errors.id);
});

test('an update can change the text and hide a veneer', () => {
  const existing = ALL_PRODUCTS.find((p) => p.id === 'berlin-pearl-stripes');
  const result = update({ ...existing, longDesc: 'New words.', hidden: true, collectionLabel: 'Wrong' });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.value.longDesc, 'New words.');
  assert.equal(result.value.hidden, true);
  assert.equal(result.value.collectionLabel, 'Berlin');
});

test('validateProduct refuses an unknown mode', () => {
  assert.throws(() => validateProduct(fresh(), { mode: 'delete' }));
});
