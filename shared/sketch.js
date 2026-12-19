/* TraceLens sketch engine: a faithful JavaScript port of core/sketch_engine.py.
 *
 * Pure functions with no DOM access, so they run in a Web Worker and in Node tests.
 * Images are plain objects: RGBA {width, height, data: Uint8ClampedArray(w*h*4)}
 * and Gray {width, height, data: Uint8ClampedArray(w*h)}.
 */

export const DEFAULT_CONFIG = Object.freeze({
  mode: "pencil", detail: 55, threshold: 50, brightness: 0, contrast: 100, invert: false,
});

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const toByte = (v) => clamp(Math.round(v), 0, 255);

function makeGray(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height) };
}

/** Same as _odd_kernel: clamp, then bump even values up to the next odd number. */
export function oddKernel(value, min = 3, max = 51) {
  const clamped = clamp(Math.trunc(value), min, max);
  return clamped % 2 === 1 ? clamped : clamped + 1;
}

/** convertScaleAbs(alpha, beta) per channel, then OpenCV's fixed-point BGR2GRAY. */
export function toGray(rgba, brightness = 0, contrast = 100) {
  const alpha = clamp(contrast / 100, 0.2, 2.5);
  const beta = clamp(brightness, -100, 100);
  const identity = alpha === 1 && beta === 0;
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) lut[i] = identity ? i : toByte(Math.abs(alpha * i + beta));
  const { width, height, data } = rgba;
  const out = makeGray(width, height);
  for (let p = 0, q = 0; q < out.data.length; p += 4, q++) {
    const r = lut[data[p]], g = lut[data[p + 1]], b = lut[data[p + 2]];
    out.data[q] = (r * 4899 + g * 9617 + b * 1868 + 8192) >> 14;
  }
  return out;
}

/** OpenCV getGaussianKernel(k, sigma<=0): fixed tables up to 7, sigma formula above. */
function gaussianKernel(k) {
  const small = {
    1: [1],
    3: [0.25, 0.5, 0.25],
    5: [0.0625, 0.25, 0.375, 0.25, 0.0625],
    7: [0.03125, 0.109375, 0.21875, 0.28125, 0.21875, 0.109375, 0.03125],
  };
  if (small[k]) return Float64Array.from(small[k]);
  const sigma = 0.3 * ((k - 1) * 0.5 - 1) + 0.8;
  const kernel = new Float64Array(k);
  const half = (k - 1) / 2;
  let sum = 0;
  for (let i = 0; i < k; i++) {
    const x = i - half;
    kernel[i] = Math.exp(-(x * x) / (2 * sigma * sigma));
    sum += kernel[i];
  }
  for (let i = 0; i < k; i++) kernel[i] /= sum;
  return kernel;
}

/** Index of a pixel outside [0, n) under BORDER_REFLECT_101 or BORDER_REPLICATE. */
function borderIndex(i, n, replicate) {
  if (n === 1) return 0;
  if (replicate) return clamp(i, 0, n - 1);
  while (i < 0 || i >= n) {
    if (i < 0) i = -i;
    if (i >= n) i = 2 * n - 2 - i;
  }
  return i;
}

function blurChannel(src, width, height, k, replicate) {
  const kernel = gaussianKernel(k);
  const half = (k - 1) >> 1;
  const tmp = new Float32Array(width * height);
  const out = new Uint8ClampedArray(width * height);
  const xIdx = new Int32Array(width + 2 * half);
  for (let i = -half; i < width + half; i++) xIdx[i + half] = borderIndex(i, width, replicate);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let j = 0; j < k; j++) acc += kernel[j] * src[row + xIdx[x + j]];
      tmp[row + x] = acc;
    }
  }
  const yIdx = new Int32Array(height + 2 * half);
  for (let i = -half; i < height + half; i++) yIdx[i + half] = borderIndex(i, height, replicate);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let j = 0; j < k; j++) acc += kernel[j] * tmp[yIdx[y + j] * width + x];
      out[y * width + x] = toByte(acc);
    }
  }
  return out;
}

/** cv2.GaussianBlur(gray, (k, k), 0) with BORDER_REFLECT_101. */
export function gaussianBlur(g, k, { replicate = false } = {}) {
  return { width: g.width, height: g.height, data: blurChannel(g.data, g.width, g.height, k, replicate) };
}

/** cv2.GaussianBlur on a color image: each RGB channel separately, alpha kept. */
export function blurRgba(rgba, k) {
  const { width, height, data } = rgba;
  const n = width * height;
  const out = new Uint8ClampedArray(data.length);
  const channel = new Uint8ClampedArray(n);
  for (let c = 0; c < 4; c++) {
    for (let i = 0; i < n; i++) channel[i] = data[i * 4 + c];
    const blurred = c === 3 ? channel : blurChannel(channel, width, height, k, false);
    for (let i = 0; i < n; i++) out[i * 4 + c] = blurred[i];
  }
  return { width, height, data: out };
}

/** cv2.medianBlur(gray, 3): 3x3 median with replicated borders. */
export function medianBlur3(g) {
  const { width, height, data } = g;
  const out = makeGray(width, height);
  const win = new Uint8Array(9);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = clamp(y + dy, 0, height - 1) * width;
        for (let dx = -1; dx <= 1; dx++) win[n++] = data[yy + clamp(x + dx, 0, width - 1)];
      }
      win.sort();
      out.data[y * width + x] = win[4];
    }
  }
  return out;
}

/** cv2.adaptiveThreshold(..., 255, ADAPTIVE_THRESH_GAUSSIAN_C, THRESH_BINARY, block, C). */
export function adaptiveThresholdGaussian(g, blockSize, C) {
  const mean = gaussianBlur(g, blockSize, { replicate: true }).data;
  const delta = Math.ceil(C);
  const out = makeGray(g.width, g.height);
  for (let i = 0; i < out.data.length; i++) out.data[i] = g.data[i] - mean[i] > -delta ? 255 : 0;
  return out;
}

/** cv2.Canny(g, low, high): 3x3 Sobel (replicated borders), L1 magnitude,
 * non-maximum suppression as in OpenCV's canny.cpp, then 8-neighbour hysteresis. */
export function canny(g, low, high) {
  const { width: w, height: h, data } = g;
  if (low > high) [low, high] = [high, low];
  low = Math.floor(low);
  high = Math.floor(high);
  const px = (x, y) => data[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
  const dx = new Int32Array(w * h);
  const dy = new Int32Array(w * h);
  // Magnitudes with a zero frame of one pixel all around, as OpenCV pads its buffers.
  const mw = w + 2;
  const mag = new Int32Array(mw * (h + 2));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = px(x - 1, y - 1), b = px(x, y - 1), c = px(x + 1, y - 1);
      const d = px(x - 1, y), f = px(x + 1, y);
      const gg = px(x - 1, y + 1), hh = px(x, y + 1), ii = px(x + 1, y + 1);
      const gx = (c + 2 * f + ii) - (a + 2 * d + gg);
      const gy = (gg + 2 * hh + ii) - (a + 2 * b + c);
      const i = y * w + x;
      dx[i] = gx;
      dy[i] = gy;
      mag[(y + 1) * mw + x + 1] = Math.abs(gx) + Math.abs(gy);
    }
  }
  const TG22 = 13573; // round(tan(22.5deg) * 2^15)
  // 0 = weak candidate, 1 = not an edge, 2 = edge.
  const map = new Uint8Array(w * h).fill(1);
  const stack = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const mi = (y + 1) * mw + x + 1;
      const m = mag[mi];
      if (m <= low) continue;
      const gx = dx[i], gy = dy[i];
      const xs = Math.abs(gx), ys = Math.abs(gy);
      const tg22x = xs * TG22;
      const yv = ys * 32768;
      let keep;
      if (yv < tg22x) {
        keep = m > mag[mi - 1] && m >= mag[mi + 1];
      } else {
        const tg67x = tg22x + xs * 65536;
        if (yv > tg67x) {
          keep = m > mag[mi - mw] && m >= mag[mi + mw];
        } else {
          const s = (gx ^ gy) < 0 ? -1 : 1;
          keep = m > mag[mi - mw - s] && m > mag[mi + mw + s];
        }
      }
      if (!keep) continue;
      if (m > high) { map[i] = 2; stack.push(i); } else { map[i] = 0; }
    }
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w, y = (i - x) / w;
    for (let ny = y - 1; ny <= y + 1; ny++) {
      if (ny < 0 || ny >= h) continue;
      for (let nx = x - 1; nx <= x + 1; nx++) {
        if (nx < 0 || nx >= w) continue;
        const j = ny * w + nx;
        if (map[j] === 0) { map[j] = 2; stack.push(j); }
      }
    }
  }
  const out = makeGray(w, h);
  for (let i = 0; i < out.data.length; i++) out.data[i] = map[i] === 2 ? 255 : 0;
  return out;
}

function pencil(gray, detail, threshold) {
  const blurK = oddKernel(Math.trunc(7 + (100 - detail) * 0.38), 5, 49);
  const inverted = makeGray(gray.width, gray.height);
  for (let i = 0; i < inverted.data.length; i++) inverted.data[i] = 255 - gray.data[i];
  const blurred = gaussianBlur(inverted, blurK).data;
  const gamma = 0.7 + (threshold / 100) * 1.1;
  const out = makeGray(gray.width, gray.height);
  for (let i = 0; i < out.data.length; i++) {
    const denom = 255 - blurred[i];
    // cv2.divide(gray, 255 - blurred, scale=256): rounded and saturated, 0 when dividing by 0.
    const divided = denom === 0 ? 0 : toByte((gray.data[i] * 256) / denom);
    const normalized = divided / 255;
    out.data[i] = Math.floor(Math.pow(normalized, gamma) * 255); // np.uint8 truncates
  }
  return out;
}

function edges(gray, detail, threshold) {
  const smoothK = oddKernel(Math.trunc(3 + (100 - detail) * 0.06), 3, 9);
  const smoothed = gaussianBlur(gray, smoothK);
  const low = Math.max(8, Math.trunc(95 - threshold * 0.85));
  const high = Math.max(low + 20, Math.trunc(175 - threshold * 1.25));
  let found = canny(smoothed, low, high);
  if (detail > 60) found = dilate2x2(found);
  const out = makeGray(gray.width, gray.height);
  for (let i = 0; i < out.data.length; i++) out.data[i] = 255 - found.data[i];
  return out;
}

/** cv2.dilate with np.ones((2, 2)): anchor (1, 1), so each pixel takes max of itself, left, up, up-left. */
export function dilate2x2(g) {
  const { width, height, data } = g;
  const out = makeGray(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let m = data[y * width + x];
      if (x > 0) m = Math.max(m, data[y * width + x - 1]);
      if (y > 0) {
        m = Math.max(m, data[(y - 1) * width + x]);
        if (x > 0) m = Math.max(m, data[(y - 1) * width + x - 1]);
      }
      out.data[y * width + x] = m;
    }
  }
  return out;
}

function highContrast(gray, detail, threshold) {
  const blockSize = oddKernel(Math.trunc(9 + (100 - detail) * 0.28), 7, 39);
  const c = 2 + Math.trunc(threshold * 0.14);
  return adaptiveThresholdGaussian(medianBlur3(gray), blockSize, c);
}

/** convert_to_sketch: returns a Gray image of dark lines on white. */
export function convertToSketch(rgba, config = DEFAULT_CONFIG) {
  if (!rgba || !rgba.width || !rgba.height) throw new Error("Input image is empty");
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const gray = toGray(rgba, cfg.brightness, cfg.contrast);
  const detail = clamp(cfg.detail, 1, 100);
  const threshold = clamp(cfg.threshold, 1, 100);
  let sketch;
  if (cfg.mode === "pencil") sketch = pencil(gray, detail, threshold);
  else if (cfg.mode === "edges") sketch = edges(gray, detail, threshold);
  else if (cfg.mode === "high_contrast") sketch = highContrast(gray, detail, threshold);
  else throw new Error("Unsupported sketch mode: " + cfg.mode);
  if (cfg.invert) for (let i = 0; i < sketch.data.length; i++) sketch.data[i] = 255 - sketch.data[i];
  return sketch;
}

/** sketch_to_transparent_overlay alpha: dark lines opaque, paper (>= 240) transparent. */
export function overlayAlpha(g) {
  const out = new Uint8ClampedArray(g.data.length);
  for (let i = 0; i < out.length; i++) out[i] = clamp(Math.floor(((240 - g.data[i]) * 255) / 200), 0, 255);
  return out;
}

/** Titles and instructions of the four stages, copied from generate_auto_steps. */
export const STEP_TEXTS = Object.freeze([
  {
    titleAr: "الخطوط الأساسية والنسب",
    titleEn: "Base Outlines & Proportions",
    instructionAr: "ارسم الإطار الخارجي والخطوط الكبيرة بخفة دون ضغط على القلم.",
    instructionEn: "Lightly sketch the outer silhouette and major shapes first.",
  },
  {
    titleAr: "تحديد الملامح الرئيسية",
    titleEn: "Main Structural Features",
    instructionAr: "أضف العناصر الرئيسية والانحناءات الداخلية لتثبيت النسب.",
    instructionEn: "Add key internal landmarks and proportions to anchor the drawing.",
  },
  {
    titleAr: "التفاصيل الدقيقة",
    titleEn: "Fine Line Details",
    instructionAr: "ثبّت الخطوط الواضحة وأكمل التفاصيل الصغيرة بدقة.",
    instructionEn: "Refine the crisp contours and complete smaller inner details.",
  },
  {
    titleAr: "التظليل واللمسات النهائية",
    titleEn: "Shading & Final Touches",
    instructionAr: "أضف التظليل الناعم والتباين لإبراز العمق والواقعية.",
    instructionEn: "Layer soft shading and contrast to bring depth to your sketch.",
  },
]);

/** generate_auto_steps: four fixed stages that ignore the studio settings. */
export function autoSteps(rgba) {
  const edgesCfg = (detail, threshold, contrast) => ({ ...DEFAULT_CONFIG, mode: "edges", detail, threshold, contrast });
  return [
    { order: 1, gray: convertToSketch(blurRgba(rgba, 15), edgesCfg(22, 32, 115)) },
    { order: 2, gray: convertToSketch(blurRgba(rgba, 7), edgesCfg(52, 52, 110)) },
    { order: 3, gray: convertToSketch(rgba, edgesCfg(78, 68, 105)) },
    { order: 4, gray: convertToSketch(rgba, { ...DEFAULT_CONFIG, mode: "pencil", detail: 72, threshold: 65, contrast: 110 }) },
  ];
}
