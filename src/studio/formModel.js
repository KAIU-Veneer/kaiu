/**
 * What the product form holds, and how it becomes a Publish request.
 *
 * Kept free of React so it can be tested on its own: the mapping from what a
 * person typed to what the server is sent is exactly the kind of logic that
 * breaks quietly (a field left out, a default sent by mistake, a cleared field
 * that the server keeps because it was never mentioned).
 *
 *   emptyForm / formFromProduct   the form's starting values
 *   validateForm                  runs the shared validateProduct on the form
 *   productFromForm               the product object sent to the server
 *   photoRules                    which photos of an existing veneer cannot be changed here
 *   summarizeChanges              the "what will change" list shown before Publish
 *   buildPublishBody              the whole body of op=publish
 */
import { DEFAULT_DIMENSION } from '../data.js';
import {
  PRODUCT_FIELDS,
  cleanText,
  nameToFileBase,
  nameToId,
  validateProduct,
} from '../productSchema.js';
import { MAX_RENDERS } from '../uploadLimits.js';

/** The text fields shown as an English / Indonesian pair, in the order they appear. */
export const TEXT_PAIRS = [
  { key: 'species', en: 'species', id: 'idSpecies', rows: 1 },
  { key: 'bestFor', en: 'bestFor', id: 'idBestFor', rows: 2 },
  { key: 'finish', en: 'finish', id: 'idFinish', rows: 1 },
  { key: 'longDesc', en: 'longDesc', id: 'idLongDesc', rows: 6 },
];

const TEXT_FIELDS = ['name', 'species', 'idSpecies', 'bestFor', 'idBestFor', 'finish', 'idFinish', 'longDesc', 'idLongDesc', 'dimension'];

/** A blank form for a new veneer. The size starts as the site's usual one. */
export function emptyForm() {
  return {
    name: '',
    collection: '',
    tones: [],
    species: '',
    idSpecies: '',
    bestFor: '',
    idBestFor: '',
    finish: '',
    idFinish: '',
    longDesc: '',
    idLongDesc: '',
    dimension: DEFAULT_DIMENSION,
  };
}

/** The form for an existing veneer. A veneer with no size of its own shows the default. */
export function formFromProduct(product) {
  const form = emptyForm();
  for (const key of TEXT_FIELDS) if (typeof product[key] === 'string') form[key] = product[key];
  form.collection = product.collection || '';
  form.tones = Array.isArray(product.tones) ? [...product.tones] : [];
  form.dimension = product.dimension || DEFAULT_DIMENSION;
  return form;
}

/** A form with its text tidied the way the server will tidy it, for comparing two forms. */
function normalized(form) {
  const out = { collection: form.collection, tones: [...form.tones].sort() };
  for (const key of TEXT_FIELDS) out[key] = cleanText(form[key]);
  if (out.dimension === DEFAULT_DIMENSION) out.dimension = '';
  return out;
}

/** Which form fields differ from the stored product (names, as in PRODUCT_FIELDS, plus collection and tones). */
export function changedFields(product, form) {
  const before = normalized(formFromProduct(product));
  const after = normalized(form);
  return Object.keys(after).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

/**
 * The product object for a Publish request.
 *
 * - The size equal to the site's default is left out, as it is for every
 *   veneer in the catalogue today. When editing a veneer that had its own
 *   size, going back to the default sends an empty size, which tells the
 *   server to drop it (a field that is not mentioned would be kept).
 * - Optional fields cleared by the person (best for, finish) are sent empty
 *   for the same reason: on an edit, "not mentioned" means "unchanged".
 */
export function productFromForm(form, { mode, original } = {}) {
  const product = {};
  for (const key of TEXT_FIELDS) product[key] = cleanText(form[key]);
  product.collection = form.collection;
  product.tones = [...form.tones];

  if (product.dimension === DEFAULT_DIMENSION || !product.dimension) {
    if (mode === 'update' && original?.dimension) product.dimension = '';
    else delete product.dimension;
  }
  if (mode === 'update') {
    product.id = original.id;
    product.name = original.name; // the name cannot change: the form shows it read-only
  } else {
    // A new veneer has no empty optional fields: they are simply left out.
    for (const key of ['bestFor', 'idBestFor', 'finish', 'idFinish']) if (!product[key]) delete product[key];
  }
  return product;
}

/**
 * Checks the form with the same validateProduct the server and the publish
 * script use, so what is flagged here is what would be refused there.
 * Returns errors keyed by field, each { en, id }.
 */
export function validateForm(form, { mode, original, existing }) {
  const input = productFromForm(form, { mode, original });
  // validateProduct wants the dimension as text; "not mentioned" is fine for it too.
  const result = validateProduct(input, { existingProducts: existing, mode });
  return result.errors;
}

/** The address a veneer will have, shown as the person types its name: /products/berlin-pearl-stripes. */
export const addressFor = (name) => (nameToId(name) ? `/products/${nameToId(name)}` : '');

/** True when the name does not start with its collection, which every other veneer's does (a hint, not a rule). */
export function nameLooksOff(name, collection) {
  const text = cleanText(name);
  if (!text || !collection) return false;
  return !text.toLowerCase().startsWith(`${collection.toLowerCase()} `);
}

/** The base of a stored image path: '/assets/image/CAIRO TUSCAN.webp?v=2' -> 'CAIRO TUSCAN'. */
export function fileBaseOfPath(path) {
  if (!path) return '';
  const file = String(path).split('?')[0].split('/').pop();
  try {
    return decodeURIComponent(file).replace(/\.[^.]+$/, '').toUpperCase();
  } catch {
    return file.replace(/\.[^.]+$/, '').toUpperCase();
  }
}

/**
 * Which photos of an existing veneer this page cannot change, mirroring the
 * publish script so the person is told before they upload rather than after.
 *
 *   swatchTakenBy / hiresTakenBy  another veneer owns the file named after this one
 *   rendersNeedOwnSheet           this veneer uses another veneer's hi-res sheet,
 *                                 so room views also need its own sheet uploaded
 *
 * A new veneer has no such restrictions (its name is checked as a whole).
 */
export function photoRules(product, allProducts) {
  if (!product) return { swatchTakenBy: null, hiresTakenBy: null, rendersNeedOwnSheet: false, sheetOwnerBase: '' };
  const NAME = nameToFileBase(product.name);
  const others = allProducts.filter((p) => p.id !== product.id);
  const swatchOwner = others.find((p) => fileBaseOfPath(p.image) === NAME);
  const hiresOwner = others.find((p) => p.hiResImage && fileBaseOfPath(p.hiResImage) === NAME);
  const sheetBase = product.hiResImage ? fileBaseOfPath(product.hiResImage) : '';
  return {
    swatchTakenBy: swatchOwner ? swatchOwner.name : null,
    hiresTakenBy: hiresOwner ? hiresOwner.name : null,
    rendersNeedOwnSheet: Boolean(sheetBase) && sheetBase !== NAME,
    sheetOwnerBase: sheetBase,
  };
}

/**
 * The chosen photos, as the form keeps them:
 *   swatch / hires   null, or { file, info, url } (url is a blob: preview)
 *   renders          the new room views in viewing order, same shape
 *   removeRenders    true to delete the existing room views without adding new ones
 */
export const emptyPhotos = () => ({ swatch: null, hires: null, renders: [], removeRenders: false });

/**
 * The problems that stop a Publish for reasons the text checks cannot see:
 * a new veneer needs a swatch, and a veneer on another veneer's hi-res sheet
 * needs its own sheet before it can have room views. Keyed like the server's
 * errors so they show in the same place; each is { en, id }.
 */
export function photoErrors({ mode, photos, original, allProducts }) {
  const errors = {};
  if (mode === 'create' && !photos.swatch) {
    errors.swatch = { en: 'A new veneer needs a swatch photo.', id: 'Veneer baru memerlukan foto swatch.' };
  }
  if (photos.renders.length > MAX_RENDERS) {
    errors.renders = { en: `At most ${MAX_RENDERS} room views.`, id: `Maksimal ${MAX_RENDERS} tampilan ruangan.` };
  }
  if (mode === 'update' && photos.renders.length && !photos.hires) {
    const rules = photoRules(original, allProducts);
    if (rules.rendersNeedOwnSheet) {
      errors.renders = {
        en: `This veneer uses the hi-res sheet of another veneer (${rules.sheetOwnerBase}). Add its own hi-res sheet together with the room views.`,
        id: `Veneer ini memakai lembar hi-res veneer lain (${rules.sheetOwnerBase}). Tambahkan lembar hi-res miliknya bersama tampilan ruangan.`,
      };
    }
  }
  return errors;
}

/**
 * The list shown under "What will change". Each item is { key, ...params };
 * studioText.js has the sentence for each key in both languages.
 */
export function summarizeChanges({ mode, original, form, photos, existingPhotos }) {
  const out = [];
  if (mode === 'create') out.push({ key: 'newProduct' });
  else {
    const fields = changedFields(original, form);
    if (fields.length) out.push({ key: 'detailsChanged', fields });
  }
  if (photos.swatch) out.push({ key: mode === 'create' ? 'addingSwatch' : 'replacingSwatch' });
  if (photos.hires) out.push({ key: existingPhotos?.hiRes ? 'replacingHires' : 'addingHires' });

  const existingViews = existingPhotos?.roomViews || 0;
  if (photos.renders.length) {
    out.push(existingViews && mode === 'update'
      ? { key: 'replacingRenders', old: existingViews, count: photos.renders.length }
      : { key: 'addingRenders', count: photos.renders.length });
  } else if (photos.removeRenders && existingViews) {
    out.push({ key: 'removingRenders', count: existingViews });
  }
  return out;
}

/** True when an edit changes nothing at all, so Publish would only repeat what is already live. */
export const hasNothingToPublish = (summary) => summary.length === 0;

/**
 * The body of `op=publish`. `files` holds the fixed upload names and is built
 * by uploadPlan.js once the photos are uploaded (it knows each file's type
 * after the room views have been shrunk); pass null for a job with no photos.
 *
 * Room views: names listed -> they replace the old ones; an empty list ->
 * remove them all; no `renders` key -> leave them alone.
 */
export function buildPublishBody({ jobId, action, product, files, removeRenders = false }) {
  const body = { jobId, action, product };
  const out = {};
  if (files?.swatch) out.swatch = files.swatch;
  if (files?.hires) out.hires = files.hires;
  if (files?.renders?.length) out.renders = files.renders;
  else if (removeRenders) out.renders = [];
  if (Object.keys(out).length) body.files = out;
  return body;
}

/** The limits shown next to each field, straight from the shared rules. */
export const fieldMax = (field) => PRODUCT_FIELDS[field]?.max ?? null;
export const isRequired = (field) => Boolean(PRODUCT_FIELDS[field]?.required);
