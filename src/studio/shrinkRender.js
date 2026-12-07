/**
 * Makes a room render smaller before it is uploaded: a PNG or JPEG is redrawn
 * in the browser and saved as WebP at full resolution (quality 0.95). A Blender
 * PNG of 1080 x 1350 is several megabytes; as WebP it is a few hundred
 * kilobytes, which cuts upload time and Blob storage.
 *
 * It is only a courtesy. The publish run re-encodes every room view anyway, so
 * if anything about the conversion is doubtful the ORIGINAL goes up instead:
 * the browser cannot make a WebP (older Safari hands back a PNG), the result is
 * not smaller, or drawing fails. Swatches and hi-res sheets are never touched
 * here: they go up as the originals.
 */

export const WEBP_QUALITY = 0.95;

/**
 * Returns { file, mime, shrunk }: the file to upload and its type.
 * `convert(file, quality)` should resolve to a Blob (or null); the default
 * draws on a canvas.
 */
export async function shrinkRender(file, info, { convert = convertWithCanvas, quality = WEBP_QUALITY } = {}) {
  const original = { file, mime: file.type || mimeOfType(info.type), shrunk: false };
  if (info.type === 'webp') return original; // already as small as this gets

  let blob;
  try {
    blob = await convert(file, quality);
  } catch {
    return original;
  }
  if (!blob || blob.type !== 'image/webp' || blob.size === 0 || blob.size >= file.size) return original;

  const name = String(file.name || 'render').replace(/\.[^.]+$/, '') + '.webp';
  return { file: new File([blob], name, { type: 'image/webp' }), mime: 'image/webp', shrunk: true };
}

const mimeOfType = (type) => ({ png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' })[type];

/** Draws the photo at its own size on a canvas and saves it as WebP. */
async function convertWithCanvas(file, quality) {
  const bitmap = await createImageBitmap(file); // applies the photo's rotation, like the check did
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
  } finally {
    bitmap.close?.();
  }
}
