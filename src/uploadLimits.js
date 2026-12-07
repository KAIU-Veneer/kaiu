/**
 * The upload limits for the three kinds of photograph, in one dependency-free
 * file. scripts/publish-product.mjs (which checks every photograph with sharp)
 * and the admin API (api/admin.js, which hands out upload permission) both
 * import it, so the size caps the browser is held to are the same ones the
 * publish script enforces. Plain JavaScript: nothing here loads sharp.
 */

export const MB = 1024 * 1024;

/** The most room views one veneer can have. */
export const MAX_RENDERS = 12;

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

