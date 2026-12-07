/**
 * Checks a photo in the browser before it is uploaded, so a person hears
 * "this photo is 900 px wide, it needs 1600" now rather than after waiting for
 * an upload and a publish run to refuse it.
 *
 * The limits are the publish script's own: they come from src/uploadLimits.js,
 * the file that script and the admin API also import. The server and the script
 * check again; this is only the friendly first line.
 *
 * Plain JavaScript with the browser parts passed in (`decode`), so the node
 * tests can run every rule. The real decoder, readImageInfo's default, is
 * createImageBitmap.
 *
 *   sniffType      the real type of a file from its first bytes, never its name
 *   checkImage     the rule check: returns null, or { code, ...numbers }
 *   problemText    the plain-words message for a problem, in either language
 *   readImageInfo  reads a File: type, size and pixel size
 *   inspectImage   readImageInfo + checkImage in one go
 */
import {
  LIMITS,
  MAX_INPUT_PIXELS,
  MB,
  ROOM_ASPECT_TOLERANCE,
  ROOM_VIEW_SIZE,
} from '../uploadLimits.js';

/** The three file types the site accepts, and the extension each is uploaded under. */
export const IMAGE_TYPES = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
export const EXTENSIONS = { png: 'png', jpeg: 'jpg', webp: 'webp' };

/** The value for an <input type="file" accept>. */
export const ACCEPT = Object.values(IMAGE_TYPES).join(',');

const startsWith = (bytes, signature, offset = 0) => signature.every((b, i) => bytes[offset + i] === b);
const ascii = (bytes, from, to) => String.fromCharCode(...bytes.slice(from, to));

/**
 * The real type of a file, from its first bytes: 'png', 'jpeg' or 'webp' for
 * the three the site accepts, a name ('gif', 'heic', 'svg', 'pdf', 'bmp',
 * 'tiff') for a few common ones people pick by mistake, or null for anything
 * else. The file's name and the browser's MIME header are not looked at.
 */
export function sniffType(bytes) {
  if (!bytes || bytes.length < 4) return null;
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'webp';
  if (ascii(bytes, 0, 3) === 'GIF') return 'gif';
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp' && /^(heic|heix|hevc|mif1|msf1|heim|heis)/.test(ascii(bytes, 8, 12))) return 'heic';
  if (ascii(bytes, 0, 4) === '%PDF') return 'pdf';
  if (ascii(bytes, 0, 2) === 'BM') return 'bmp';
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])) return 'tiff';
  // SVG is text: look for an opening tag in the first bytes (after an optional byte-order mark and spaces).
  const head = ascii(bytes, 0, Math.min(bytes.length, 256)).replace(/^﻿|^\xEF\xBB\xBF/, '').trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg')) || head.startsWith('<!doctype svg')) return 'svg';
  return null;
}

/**
 * Checks one photo against the rules for its kind.
 *
 *   kind   'swatch' | 'hires' | 'render'
 *   info   { type, size, width, height } as readImageInfo returns it; type is
 *          the sniffed type, width/height are null when the file could not be decoded
 *
 * Returns null when it is fine, otherwise { code, ...values } with a code from
 * PROBLEM_CODES and the real numbers to put in the message.
 */
export function checkImage(kind, info) {
  const limit = LIMITS[kind];
  if (!limit) throw new Error(`checkImage: unknown kind "${kind}"`);
  const { type, size, width, height } = info;

  if (size === 0) return { code: 'empty' };
  if (!(type in IMAGE_TYPES)) return { code: 'wrong_type', found: type };
  if (size > limit.maxBytes) return { code: 'too_big', size, max: limit.maxBytes };
  if (!width || !height) return { code: 'unreadable' };
  if (width * height > MAX_INPUT_PIXELS) return { code: 'too_many_pixels', width, height };

  if (kind === 'hires') {
    const long = Math.max(width, height);
    const short = Math.min(width, height);
    if (long < limit.minLongSide || short < limit.minShortSide) {
      return { code: 'too_small_sheet', width, height, minLong: limit.minLongSide, minShort: limit.minShortSide };
    }
  } else if (width < limit.minWidth || height < limit.minHeight) {
    return { code: 'too_small', width, height, minWidth: limit.minWidth, minHeight: limit.minHeight };
  }

  if (kind === 'render') {
    const [w, h] = ROOM_VIEW_SIZE;
    if (Math.abs(width / height - w / h) > (w / h) * ROOM_ASPECT_TOLERANCE) {
      return { code: 'wrong_shape', width, height, shape: `${w} x ${h}` };
    }
  }
  return null;
}

/** Every code checkImage can return. studioText.js has a message for each. */
export const PROBLEM_CODES = ['empty', 'wrong_type', 'too_big', 'unreadable', 'too_many_pixels', 'too_small_sheet', 'too_small', 'wrong_shape'];

/** '37.2 MB', '640 KB'. */
export function formatBytes(bytes) {
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (whole, key) => (key in values ? String(values[key]) : whole));

/**
 * The plain-words message for a problem, from the `problems` block of
 * studioText.js (so English and Indonesian both live there). Numbers are the
 * real ones: "This photo is 900 px wide..." never "too small".
 */
export function problemText(problem, problems) {
  const values = {
    ...problem,
    size: problem.size != null ? formatBytes(problem.size) : '',
    max: problem.max != null ? formatBytes(problem.max) : '',
    found: problem.found ? String(problem.found).toUpperCase() : '',
  };
  let text;
  if (problem.code === 'wrong_type') text = problem.found ? problems.wrong_type_named : problems.wrong_type;
  else if (problem.code === 'too_small') {
    // Say which side is short, in the words people use: "900 px wide ... needs at least 1600".
    const narrow = problem.width < problem.minWidth;
    text = narrow ? problems.too_narrow : problems.too_short;
  } else text = problems[problem.code];
  return fill(text || problems.unreadable, values);
}

/**
 * Reads a File without trusting its name or MIME type: the type is sniffed
 * from its first bytes and the pixel size comes from decoding it. `decode`
 * defaults to createImageBitmap, which applies the photo's EXIF rotation, the
 * same orientation the publish script measures.
 */
export async function readImageInfo(file, { decode = decodeWithBrowser } = {}) {
  const head = new Uint8Array(await file.slice(0, 300).arrayBuffer());
  const type = sniffType(head);
  const info = { type, size: file.size, width: null, height: null };
  if (type in IMAGE_TYPES && file.size > 0) {
    try {
      const { width, height } = await decode(file);
      info.width = width;
      info.height = height;
    } catch {
      // Leave the size empty: checkImage reports "could not be read".
    }
  }
  return info;
}

async function decodeWithBrowser(file) {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  bitmap.close?.();
  return { width, height };
}

/** readImageInfo and checkImage together: { info, problem } where problem is null if the photo is fine. */
export async function inspectImage(kind, file, deps) {
  const info = await readImageInfo(file, deps);
  return { info, problem: checkImage(kind, info) };
}
