/* Import a picture from the phone: decode (EXIF orientation applied), then keep a 2048 px
 * JPEG original and a 320 px thumbnail. Nothing leaves the phone. */

export const ORIGINAL_MAX = 2048;
export const THUMB_MAX = 320;
const ORIGINAL_QUALITY = 0.9;
const THUMB_QUALITY = 0.8;

export class UnreadableImageError extends Error {
  constructor(cause) {
    super("Unreadable image");
    this.name = "UnreadableImageError";
    this.cause = cause;
  }
}

/** Largest size within max x max with the same aspect; never enlarges. */
export function fitWithin(width, height, max) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function decodeWithImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      // <img> applies EXIF orientation by default in current Safari and Chrome.
      resolve({ width: img.naturalWidth, height: img.naturalHeight, source: img, close: () => URL.revokeObjectURL(url) });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode failed")); };
    img.src = url;
  });
}

/** Default decoder: createImageBitmap with EXIF orientation, falling back to <img>. */
export async function decodeImage(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
    } catch (_) { /* older engines: try <img> */ }
  }
  return decodeWithImage(blob);
}

/** Default encoder: draw scaled onto a canvas and export JPEG. */
export function encodeJpeg(source, width, height, quality) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff"; // transparent PNGs become white paper, as on the desktop
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

const baseName = (fileName) => {
  const name = String(fileName || "").replace(/\.[^.]+$/, "").trim();
  return name || "TraceLens";
};

export async function importPicture(file, deps = {}) {
  const decode = deps.decode || decodeImage;
  const encode = deps.encode || encodeJpeg;
  let decoded;
  try {
    decoded = await decode(file);
  } catch (err) {
    throw new UnreadableImageError(err);
  }
  try {
    if (!decoded || !decoded.width || !decoded.height) throw new Error("empty image");
    const big = fitWithin(decoded.width, decoded.height, ORIGINAL_MAX);
    const original = await encode(decoded.source, big.width, big.height, ORIGINAL_QUALITY);
    const small = fitWithin(decoded.width, decoded.height, THUMB_MAX);
    const thumb = await encode(decoded.source, small.width, small.height, THUMB_QUALITY);
    if (!original || !thumb) throw new Error("encode failed");
    return { name: baseName(file.name), original, thumb };
  } catch (err) {
    throw new UnreadableImageError(err);
  } finally {
    if (decoded && decoded.close) decoded.close();
  }
}
