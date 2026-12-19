/* Canvas helpers shared by the studio and the trace screen (browser only). */
import { decodeImage, fitWithin } from "./importer.js";
import { overlayAlpha } from "../shared/sketch.js";

export const WORKING_MAX = 1600;

/** Decode a stored picture and return its RGBA pixels at most WORKING_MAX on the long side. */
export async function workingRgba(blob, max = WORKING_MAX) {
  const decoded = await decodeImage(blob);
  try {
    const size = fitWithin(decoded.width, decoded.height, max);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(decoded.source, 0, 0, size.width, size.height);
    const image = ctx.getImageData(0, 0, size.width, size.height);
    releaseCanvas(canvas);
    return { width: image.width, height: image.height, data: image.data };
  } finally {
    if (decoded.close) decoded.close();
  }
}

/** Gray -> ImageData (opaque gray). */
export function grayToImageData(gray) {
  const out = new ImageData(gray.width, gray.height);
  for (let i = 0, p = 0; i < gray.data.length; i++, p += 4) {
    const v = gray.data[i];
    out.data[p] = v; out.data[p + 1] = v; out.data[p + 2] = v; out.data[p + 3] = 255;
  }
  return out;
}

/**
 * Paint a Gray into an existing canvas (resized to fit), so repeated previews reuse one
 * canvas instead of allocating a new one each time (Safari caps total canvas memory).
 * paper=true shows what tracing shows: lines at overlay strength on white paper.
 */
export function paintGray(target, gray, { paper = false } = {}) {
  if (target.width !== gray.width) target.width = gray.width;
  if (target.height !== gray.height) target.height = gray.height;
  const image = new ImageData(gray.width, gray.height);
  const alpha = paper ? overlayAlpha(gray) : null;
  for (let i = 0, p = 0; i < gray.data.length; i++, p += 4) {
    const v = paper ? 255 - alpha[i] : gray.data[i];
    image.data[p] = v; image.data[p + 1] = v; image.data[p + 2] = v; image.data[p + 3] = 255;
  }
  target.getContext("2d").putImageData(image, 0, 0);
  return target;
}

/** Give a temporary canvas's memory back to Safari right away. */
export function releaseCanvas(canvas) {
  if (canvas) { canvas.width = 0; canvas.height = 0; }
}

/** Gray -> canvas of black lines whose alpha is line strength (the tracing overlay). */
export function overlayCanvas(gray) {
  const alpha = overlayAlpha(gray);
  const canvas = document.createElement("canvas");
  canvas.width = gray.width;
  canvas.height = gray.height;
  const image = new ImageData(gray.width, gray.height);
  for (let i = 0, p = 3; i < alpha.length; i++, p += 4) image.data[p] = alpha[i];
  canvas.getContext("2d").putImageData(image, 0, 0);
  return canvas;
}

export function grayToCanvas(gray) {
  const canvas = document.createElement("canvas");
  canvas.width = gray.width;
  canvas.height = gray.height;
  canvas.getContext("2d").putImageData(grayToImageData(gray), 0, 0);
  return canvas;
}

export function grayToPngBlob(gray) {
  return new Promise((resolve, reject) => {
    grayToCanvas(gray).toBlob((blob) => (blob ? resolve(blob) : reject(new Error("encode failed"))), "image/png");
  });
}

/** Stored PNG stage -> Gray (red channel). */
export async function blobToGray(blob) {
  const rgba = await workingRgba(blob, Number.MAX_SAFE_INTEGER);
  const data = new Uint8ClampedArray(rgba.width * rgba.height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) data[i] = rgba.data[p];
  return { width: rgba.width, height: rgba.height, data };
}

/** Draw `source` centred and contained inside `canvas` (CSS pixel size × devicePixelRatio). */
export function drawContained(canvas, source, background = null) {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!source) return;
  const scale = Math.min(canvas.width / source.width, canvas.height / source.height);
  const w = source.width * scale;
  const h = source.height * scale;
  const x = (canvas.width - w) / 2;
  const y = (canvas.height - h) / 2;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(x, y, w, h);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, x, y, w, h);
}
