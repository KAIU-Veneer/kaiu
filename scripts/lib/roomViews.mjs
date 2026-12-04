/**
 * The manifest the site reads to know which veneers have room images and how
 * many views each one has. Every room-view writer (npm run rooms,
 * npm run rooms:renders and the publish script) writes it through here, so it
 * always describes what is actually on disk.
 *
 * Paths are relative to the repository root. Every function takes an
 * optional `root` (default: the current folder, which is the repo root when
 * run through npm); the publish script's tests point it at a scratch copy.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ROOM_VIEWS_DIR } from '../../src/roomViewPaths.js';

export const OUT = path.join('public', ROOM_VIEWS_DIR);
export const MANIFEST = 'src/roomViews.json';

/**
 * A file in a veneer's room-views folder that says its views were published
 * from the admin page (scripts/publish-product.mjs). Those are hand renders
 * someone uploaded, so `npm run rooms` must never replace them with a
 * composite; it skips any folder holding this file. Delete the file to let
 * `npm run rooms` composite that veneer again.
 */
export const ADMIN_MARKER = '.admin-room-views';

/** Whether a veneer's room views are managed from the admin page. */
export const adminManaged = (name, root = '.') => fs.existsSync(path.join(root, OUT, name, ADMIN_MARKER));

/** Views present for one veneer: 1.webp, 2.webp, ... counted until a gap. */
export function viewCount(name, root = '.') {
  let n = 0;
  while (fs.existsSync(path.join(root, OUT, name, `${n + 1}.webp`))) n += 1;
  return n;
}

/** Every veneer folder that holds at least one view, sorted by name. */
export function veneersOnDisk(root = '.') {
  const dir = path.join(root, OUT);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

/**
 * The manifest for what is on disk under `root`, as an object.
 *
 * `planned` ({ NAME: count }) describes changes not yet on disk, for the
 * publish script's --dry-run: it replaces those veneers' counts (0 drops one)
 * and counts as the newest change, so the version still moves.
 */
export async function buildManifest({ root = '.', planned = {} } = {}) {
  const veneers = {};
  let newest = 0;
  for (const name of veneersOnDisk(root)) {
    if (name in planned) continue;
    const views = viewCount(name, root);
    if (!views) continue;
    veneers[name] = views;
    for (let i = 1; i <= views; i += 1) {
      newest = Math.max(newest, fs.statSync(path.join(root, OUT, name, `${i}.webp`)).mtimeMs);
    }
  }
  for (const [name, views] of Object.entries(planned)) {
    if (views) veneers[name] = views;
    newest = Math.max(newest, Date.now());
  }
  const sorted = Object.fromEntries(Object.keys(veneers).sort().map((name) => [name, veneers[name]]));

  // The size of the first veneer's first view sets the viewer's aspect ratio.
  const first = Object.keys(sorted).find((name) => !(name in planned));
  // Read through a buffer: sharp given a path keeps the file open in its
  // cache, and on Windows an open file cannot be deleted or replaced.
  const size = first ? await sharp(fs.readFileSync(path.join(root, OUT, first, '1.webp'))).metadata() : { width: 0, height: 0 };

  return {
    // Changes whenever an image does, so browsers fetch the fresh ones.
    version: Math.round(newest).toString(36),
    size: [size.width, size.height],
    veneers: sorted,
  };
}

/** The manifest as the text written to src/roomViews.json. */
export const manifestText = (manifest) => `${JSON.stringify(manifest, null, 2)}\n`;

/**
 * Writes src/roomViews.json from the folders in public/assets/room-views.
 * `write(relativePath, text)` replaces the plain file write; the publish
 * script passes its own so every write goes through its allowed-paths check.
 */
export async function writeManifest({ root = '.', write, quiet = false } = {}) {
  const manifest = await buildManifest({ root });
  const text = manifestText(manifest);
  if (write) write(MANIFEST, text);
  else fs.writeFileSync(path.join(root, MANIFEST), text);
  if (!quiet) {
    const total = Object.values(manifest.veneers).reduce((a, b) => a + b, 0);
    console.log(`Wrote ${MANIFEST}: ${Object.keys(manifest.veneers).length} veneers, ${total} images\n`);
  }
  return manifest;
}
