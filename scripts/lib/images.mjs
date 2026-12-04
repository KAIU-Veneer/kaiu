/**
 * How the site's photographs are encoded, in one place.
 *
 * The build scripts (npm run images, textures, rooms, rooms:renders) and the
 * publish script (scripts/publish-product.mjs, used by the admin page) all
 * convert through these functions, so a veneer added from the admin page is
 * encoded exactly like one the developer added by hand.
 *
 * Each function takes a file path or a Buffer and returns a sharp pipeline;
 * the caller decides whether to write it to a file (`.toFile`) or keep it in
 * memory (`.toBuffer`). `input` options (such as limitInputPixels) are passed
 * straight to sharp.
 */
import sharp from 'sharp';

/** The w400 / w800 copies of a swatch or project photograph (npm run images). */
export const SIZED_COPY_QUALITY = 78;
export const SWATCH_COPY_WIDTHS = [400, 800];

export const sizedCopy = (input, width, options) =>
  sharp(input, options)
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: SIZED_COPY_QUALITY, effort: 6 });

/** The web copy of a hi-res sheet, for the page preview and the 3D room (npm run textures). */
export const WEB_SHEET_LONG_SIDE = 3072; // ~1.25 px per mm across a 2440 mm sheet
export const WEB_SHEET_QUALITY = 82;

export const webSheet = (input, options) =>
  sharp(input, options)
    .rotate() // honour EXIF orientation
    .resize({ width: WEB_SHEET_LONG_SIDE, height: WEB_SHEET_LONG_SIDE, fit: 'inside', withoutEnlargement: true })
    .removeAlpha() // sheets are opaque; alpha only costs bytes
    .webp({ quality: WEB_SHEET_QUALITY, effort: 5 });

/** A room view, from a Blender render or a composite (npm run rooms:renders, npm run rooms). */
export const ROOM_VIEW_QUALITY = 84;

export const roomView = (input, options) =>
  sharp(input, options).webp({ quality: ROOM_VIEW_QUALITY, effort: 5 });
