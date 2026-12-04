/**
 * The rules every veneer in src/products.json follows, in one place, so the
 * admin page, the admin API and the publish script all check a product the
 * same way.
 *
 * Plain JavaScript with no browser-only or Node-only APIs: it is imported by
 * React code, by Vercel functions and by Node scripts alike.
 *
 * What it gives:
 *   - PRODUCT_FIELDS: the fields a person fills in, which are required and
 *     how long each may be;
 *   - COLLECTIONS and TONES: the allowed values;
 *   - nameToId / nameToFileBase: how a veneer's name becomes its address
 *     (`Berlin Pearl Stripes` -> `berlin-pearl-stripes`) and its file names
 *     (`BERLIN PEARL STRIPES.webp`);
 *   - validateProduct: checks a product and returns { ok, errors, value },
 *     where errors are keyed by field with an English and an Indonesian
 *     message, and value is the cleaned product to save.
 *
 * Image paths (`image`, `hiResImage`) are not form fields: the publish script
 * sets them from the generated file name, so nothing here accepts them.
 */
import { COLLECTION_INFO } from './data.js';

/** The collections a veneer can belong to, e.g. 'athens'. */
export const COLLECTIONS = Object.keys(COLLECTION_INFO);

/** The tones the products page filters by. A veneer has one or more. */
export const TONES = ['light', 'warm', 'cool', 'dark', 'colorful'];

/** 'athens' -> 'Athens'. Always derived, never taken from input. */
export const collectionLabel = (collection) => collection.charAt(0).toUpperCase() + collection.slice(1);

/**
 * The text fields a person fills in. Fields starting with `id` are the
 * Indonesian versions. A few existing veneers have no bestFor or finish, so
 * those stay optional. Limits leave room above the longest text in use today.
 */
export const PRODUCT_FIELDS = {
  name: { required: true, max: 60, label: { en: 'Name', id: 'Nama' } },
  species: { required: true, max: 100, label: { en: 'Species', id: 'Spesies (Inggris)' } },
  idSpecies: { required: true, max: 100, label: { en: 'Species (Indonesian)', id: 'Spesies' } },
  bestFor: { required: false, max: 200, label: { en: 'Best for', id: 'Cocok untuk (Inggris)' } },
  idBestFor: { required: false, max: 200, label: { en: 'Best for (Indonesian)', id: 'Cocok untuk' } },
  finish: { required: false, max: 60, label: { en: 'Finish', id: 'Finishing (Inggris)' } },
  idFinish: { required: false, max: 60, label: { en: 'Finish (Indonesian)', id: 'Finishing' } },
  longDesc: { required: true, max: 1000, label: { en: 'Description', id: 'Deskripsi (Inggris)' } },
  idLongDesc: { required: true, max: 1000, label: { en: 'Description (Indonesian)', id: 'Deskripsi' } },
  dimension: { required: false, max: 40, label: { en: 'Sheet size', id: 'Ukuran lembar' } },
};

/** The order fields are written to products.json, matching the existing file. */
export const FIELD_ORDER = [
  'id', 'name', 'collection', 'collectionLabel', 'tones', 'dimension',
  'species', 'idSpecies', 'hiResImage', 'image',
  'bestFor', 'idBestFor', 'finish', 'idFinish', 'longDesc', 'idLongDesc', 'hidden',
];

/** Letters, digits, spaces, hyphens and apostrophes; must start with a letter or digit. */
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 '\-]*$/;

/** Trims and turns any run of whitespace (spaces, tabs, new lines) into one space. */
export const cleanText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** 'Berlin Pearl Stripes' -> 'berlin-pearl-stripes'. Apostrophes are dropped. */
export const nameToId = (name) =>
  cleanText(name)
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** 'Berlin Pearl Stripes' -> 'BERLIN PEARL STRIPES', the base of every file name. */
export const nameToFileBase = (name) => cleanText(name).toUpperCase();

/** '/assets/image/CANNES RUSSET.webp?v=2' -> 'CANNES RUSSET'. */
const fileBaseOf = (path) => {
  if (!path) return '';
  const file = String(path).split('?')[0].split('/').pop();
  return file.replace(/\.[^.]+$/, '').toUpperCase();
};

/** An error for one field, in both languages. */
const err = (en, id) => ({ en, id });

/**
 * Checks a product and returns { ok, errors, value }.
 *
 *   input            the fields from the form (untrusted)
 *   existingProducts every product, hidden ones included (ALL_PRODUCTS)
 *   mode             'create' for a new veneer, 'update' to change one;
 *                    an update names the veneer by input.id
 *
 * errors is keyed by field: { name: { en, id }, ... }. value is the cleaned
 * product (text tidied, id and collectionLabel derived), in file order, ready
 * to save once the publish script has added the image paths.
 */
export function validateProduct(input, { existingProducts = [], mode = 'create' } = {}) {
  const errors = {};
  const value = {};
  const src = input && typeof input === 'object' ? input : {};

  if (mode !== 'create' && mode !== 'update') {
    throw new Error(`validateProduct: mode must be 'create' or 'update', not '${mode}'`);
  }

  // ---- text fields ----
  for (const [field, rule] of Object.entries(PRODUCT_FIELDS)) {
    const raw = src[field];
    if (raw != null && typeof raw !== 'string') {
      errors[field] = err(`${rule.label.en} must be text.`, `${rule.label.id} harus berupa teks.`);
      continue;
    }
    const text = cleanText(raw);
    if (!text) {
      if (rule.required) {
        errors[field] = err(`${rule.label.en} is required.`, `${rule.label.id} wajib diisi.`);
      }
      continue;
    }
    if (/[<>]/.test(text)) {
      errors[field] = err(
        `${rule.label.en} cannot contain < or >.`,
        `${rule.label.id} tidak boleh berisi < atau >.`
      );
      continue;
    }
    // Control characters other than whitespace (already collapsed above).
    if (/[\u0000-\u001f\u007f]/.test(text)) {
      errors[field] = err(
        `${rule.label.en} contains a character that is not allowed.`,
        `${rule.label.id} berisi karakter yang tidak diizinkan.`
      );
      continue;
    }
    if (text.length > rule.max) {
      errors[field] = err(
        `${rule.label.en} is too long: ${text.length} characters, the most is ${rule.max}.`,
        `${rule.label.id} terlalu panjang: ${text.length} karakter, maksimal ${rule.max}.`
      );
      continue;
    }
    value[field] = text;
  }

  // ---- the name, the id and the file names it makes ----
  if (value.name && !NAME_PATTERN.test(value.name)) {
    errors.name = err(
      'Name may only use letters A-Z, numbers, spaces, hyphens (-) and apostrophes (\'), and must start with a letter or number.',
      'Nama hanya boleh berisi huruf A-Z, angka, spasi, tanda hubung (-) dan apostrof (\'), dan harus diawali huruf atau angka.'
    );
    delete value.name;
  }

  if (mode === 'create' && value.name) {
    const id = nameToId(value.name);
    const fileBase = nameToFileBase(value.name);
    const idTaken = existingProducts.some((p) => p.id === id);
    const fileTaken = existingProducts.some(
      (p) =>
        nameToFileBase(p.name) === fileBase ||
        fileBaseOf(p.image) === fileBase ||
        fileBaseOf(p.hiResImage) === fileBase
    );
    if (idTaken || fileTaken) {
      errors.name = err(
        'A veneer with this name already exists (it may be hidden). Choose another name.',
        'Veneer dengan nama ini sudah ada (mungkin sedang disembunyikan). Pilih nama lain.'
      );
    } else {
      value.id = id;
    }
  }

  if (mode === 'update') {
    const existing = existingProducts.find((p) => p.id === src.id);
    if (!existing) {
      errors.id = err('This veneer no longer exists.', 'Veneer ini sudah tidak ada.');
    } else {
      value.id = existing.id;
      if (value.name && value.name !== existing.name) {
        errors.name = err(
          'The name of an existing veneer cannot be changed. To rename it, add a new veneer and hide this one.',
          'Nama veneer yang sudah ada tidak dapat diubah. Untuk menggantinya, tambahkan veneer baru dan sembunyikan yang ini.'
        );
      }
    }
  }

  // ---- collection ----
  const collection = typeof src.collection === 'string' ? src.collection.trim() : '';
  if (!COLLECTIONS.includes(collection)) {
    errors.collection = err(
      `Choose a collection: ${COLLECTIONS.map(collectionLabel).join(', ')}.`,
      `Pilih koleksi: ${COLLECTIONS.map(collectionLabel).join(', ')}.`
    );
  } else {
    value.collection = collection;
    value.collectionLabel = collectionLabel(collection);
  }

  // ---- tones ----
  const tones = Array.isArray(src.tones) ? src.tones : [];
  if (!tones.length) {
    errors.tones = err('Choose at least one tone.', 'Pilih minimal satu nuansa warna.');
  } else if (!tones.every((t) => TONES.includes(t))) {
    errors.tones = err(
      `Tones must be from: ${TONES.join(', ')}.`,
      `Nuansa warna harus dari: ${TONES.join(', ')}.`
    );
  } else {
    // Unique, keeping the order given, so an unchanged veneer saves unchanged.
    value.tones = [...new Set(tones)];
  }

  // ---- hidden ----
  if (src.hidden != null && typeof src.hidden !== 'boolean') {
    errors.hidden = err('Hidden must be yes or no.', 'Sembunyikan harus ya atau tidak.');
  } else if (src.hidden === true) {
    value.hidden = true;
  }

  const ok = Object.keys(errors).length === 0;
  return { ok, errors, value: ok ? orderFields(value) : null };
}

/** The product with its fields in file order; fields not listed go last. */
export function orderFields(product) {
  const out = {};
  for (const key of FIELD_ORDER) if (product[key] !== undefined) out[key] = product[key];
  for (const key of Object.keys(product)) if (!(key in out)) out[key] = product[key];
  return out;
}
