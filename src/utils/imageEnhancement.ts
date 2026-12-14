// Pure Image Enhancement, Deblurring, Adaptive Binarization & Zoom-Aware Cropping Utilities
// Designed to recover legible meter tag numbers and 5-digit odometer wheels from blurry,
// foggy, shadowed, or low-contrast field captures without mutating the original image.

export interface NormalizedRoi {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PixelCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Computes exact pixel crop coordinates in raw video/image space that correspond to
 * a normalized guide ROI under a centered CSS `scale(zoom)` transform.
 */
export function computeZoomAwareCropRect(
  sourceWidth: number,
  sourceHeight: number,
  zoom: number = 1,
  roi: NormalizedRoi = { x: 0, y: 0, width: 1, height: 1 }
): PixelCropRect {
  const safeW = Math.max(1, Math.floor(sourceWidth));
  const safeH = Math.max(1, Math.floor(sourceHeight));
  const safeZoom = Number.isFinite(zoom) && zoom > 1 ? Math.min(4, zoom) : 1;

  // Under CSS scale(zoom) around center (0.5, 0.5), visible normalized region is:
  // visibleStart = 0.5 - 0.5 / zoom, visibleSpan = 1 / zoom
  const visSpan = 1 / safeZoom;
  const visX0 = 0.5 - visSpan / 2;
  const visY0 = 0.5 - visSpan / 2;

  const normX0 = Math.max(0, Math.min(1, visX0 + roi.x * visSpan));
  const normY0 = Math.max(0, Math.min(1, visY0 + roi.y * visSpan));
  const normX1 = Math.max(normX0, Math.min(1, visX0 + (roi.x + roi.width) * visSpan));
  const normY1 = Math.max(normY0, Math.min(1, visY0 + (roi.y + roi.height) * visSpan));

  const sx = Math.max(0, Math.min(safeW - 1, Math.floor(normX0 * safeW)));
  const sy = Math.max(0, Math.min(safeH - 1, Math.floor(normY0 * safeH)));
  const sw = Math.max(1, Math.min(safeW - sx, Math.round((normX1 - normX0) * safeW)));
  const sh = Math.max(1, Math.min(safeH - sy, Math.round((normY1 - normY0) * safeH)));

  return { sx, sy, sw, sh };
}

/**
 * Fast Laplacian focus variance inside a region of an RGBA buffer.
 * Higher values indicate sharper edges and less motion/defocus blur.
 */
export function computeRgbaSharpness(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  roi?: NormalizedRoi
): number {
  if (width < 3 || height < 3) return 0;
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    gray[p] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  }

  const r = roi || { x: 0.12, y: 0.22, width: 0.76, height: 0.56 };
  const x0 = Math.max(1, Math.floor(r.x * width));
  const y0 = Math.max(1, Math.floor(r.y * height));
  const x1 = Math.min(width - 2, Math.floor((r.x + r.width) * width));
  const y1 = Math.min(height - 2, Math.floor((r.y + r.height) * height));

  let sum = 0;
  let sqSum = 0;
  let count = 0;

  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      const idx = row + x;
      const lap =
        gray[idx - width] +
        gray[idx + width] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];
      sum += lap;
      sqSum += lap * lap;
      count++;
    }
  }

  if (count === 0) return 0;
  const mean = sum / count;
  return Math.max(0, sqSum / count - mean * mean);
}

/**
 * Non-destructive contrast normalization (2nd–98th percentile stretch) + 3×3 unsharp-mask deblurring.
 * Returns a NEW RGBA buffer so the original frame is never corrupted.
 * Recovers edge acuity on soft, motion-blurred, or misty/foggy water meter glass.
 */
export function unsharpMaskAndNormalizeRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options?: { sharpenAmount?: number; grayscale?: boolean }
): Uint8ClampedArray {
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(rgba.length);
  if (pixelCount === 0) return out;

  const amount = Math.max(0.4, Math.min(2.6, options?.sharpenAmount ?? 1.55));
  const toGray = Boolean(options?.grayscale);

  // 1. Build luminance histogram for robust 2nd–98th percentile contrast stretch
  const lum = new Float32Array(pixelCount);
  const hist = new Uint32Array(256);
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const l = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    lum[p] = l;
    hist[Math.min(255, Math.max(0, Math.round(l)))]++;
  }

  const lowTarget = pixelCount * 0.02;
  const highTarget = pixelCount * 0.98;
  let cum = 0;
  let pLow = 0;
  let pHigh = 255;
  let foundLow = false;
  for (let b = 0; b < 256; b++) {
    cum += hist[b];
    if (!foundLow && cum >= lowTarget) {
      pLow = b;
      foundLow = true;
    }
    if (cum >= highTarget) {
      pHigh = b;
      break;
    }
  }
  const span = Math.max(24, pHigh - pLow);
  const scale = 255 / span;

  // Normalize RGB channels preserving color hue (helps Gemini distinguish black whole-number wheels vs red decimal wheels)
  const normR = new Float32Array(pixelCount);
  const normG = new Float32Array(pixelCount);
  const normB = new Float32Array(pixelCount);

  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    if (toGray) {
      const v = Math.max(0, Math.min(255, (lum[p] - pLow) * scale));
      normR[p] = v;
      normG[p] = v;
      normB[p] = v;
    } else {
      normR[p] = Math.max(0, Math.min(255, (rgba[i] - pLow) * scale));
      normG[p] = Math.max(0, Math.min(255, (rgba[i + 1] - pLow) * scale));
      normB[p] = Math.max(0, Math.min(255, (rgba[i + 2] - pLow) * scale));
    }
  }

  // 2. Separable 3×3 Gaussian blur [1, 2, 1]/4 for unsharp mask detail extraction
  const blurChannel = (src: Float32Array): Float32Array => {
    const tmp = new Float32Array(pixelCount);
    const dst = new Float32Array(pixelCount);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const xm = x > 0 ? x - 1 : 0;
        const xp = x < width - 1 ? x + 1 : width - 1;
        tmp[row + x] = (src[row + xm] + 2 * src[row + x] + src[row + xp]) * 0.25;
      }
    }
    for (let y = 0; y < height; y++) {
      const ym = (y > 0 ? y - 1 : 0) * width;
      const y0 = y * width;
      const yp = (y < height - 1 ? y + 1 : height - 1) * width;
      for (let x = 0; x < width; x++) {
        dst[y0 + x] = (tmp[ym + x] + 2 * tmp[y0 + x] + tmp[yp + x]) * 0.25;
      }
    }
    return dst;
  };

  const blurR = blurChannel(normR);
  const blurG = toGray ? blurR : blurChannel(normG);
  const blurB = toGray ? blurR : blurChannel(normB);

  // 3. Apply unsharp mask: sharp = norm + amount * (norm - blur), with subtle noise gate (|diff| > 2.5)
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const dr = normR[p] - blurR[p];
    const dg = normG[p] - blurG[p];
    const db = normB[p] - blurB[p];

    const sr = Math.abs(dr) > 2.5 ? normR[p] + amount * dr : normR[p];
    const sg = Math.abs(dg) > 2.5 ? normG[p] + amount * dg : normG[p];
    const sb = Math.abs(db) > 2.5 ? normB[p] + amount * db : normB[p];

    out[i] = Math.max(0, Math.min(255, Math.round(sr)));
    out[i + 1] = Math.max(0, Math.min(255, Math.round(sg)));
    out[i + 2] = Math.max(0, Math.min(255, Math.round(sb)));
    out[i + 3] = rgba[i + 3];
  }

  return out;
}

/**
 * Integral-image adaptive local-mean thresholding for on-device Tesseract OCR.
 * Unlike a global cutoff (`gray > 128`), this preserves crisp digits across uneven shadows,
 * meter bezel reflections, and low-contrast blurry regions.
 */
export function adaptiveThresholdRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  windowRadius: number = 9,
  biasOffset: number = 7
): Uint8ClampedArray {
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(rgba.length);
  if (pixelCount === 0) return out;

  // Build grayscale & summed-area table (integral image) of size (w+1) x (h+1)
  const gray = new Float32Array(pixelCount);
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const rowIdx = y * width;
    const intRow = (y + 1) * stride;
    const prevIntRow = y * stride;
    for (let x = 0; x < width; x++) {
      const i = (rowIdx + x) * 4;
      const g = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      gray[rowIdx + x] = g;
      rowSum += g;
      integral[intRow + x + 1] = integral[prevIntRow + x + 1] + rowSum;
    }
  }

  const rad = Math.max(3, Math.min(24, Math.floor(windowRadius)));

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - rad);
    const y1 = Math.min(height - 1, y + rad);
    const rowIdx = y * width;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(width - 1, x + rad);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * stride + (x1 + 1)] -
        integral[y0 * stride + (x1 + 1)] -
        integral[(y1 + 1) * stride + x0] +
        integral[y0 * stride + x0];
      const localMean = sum / Math.max(1, area);
      const v = gray[rowIdx + x] > localMean - biasOffset ? 255 : 0;
      const i = (rowIdx + x) * 4;
      out[i] = v;
      out[i + 1] = v;
      out[i + 2] = v;
      out[i + 3] = 255;
    }
  }

  return out;
}

/**
 * Creates a non-destructive enhanced (deblurred + contrast-stretched) canvas copy of a source canvas.
 */
export function createDeblurredCanvas(
  sourceCanvas: HTMLCanvasElement,
  options?: { sharpenAmount?: number; grayscale?: boolean; adaptiveBinary?: boolean }
): HTMLCanvasElement {
  const outCanvas = document.createElement('canvas');
  outCanvas.width = sourceCanvas.width;
  outCanvas.height = sourceCanvas.height;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx || !srcCtx || !sourceCanvas.width || !sourceCanvas.height) {
    return outCanvas;
  }

  try {
    const imgData = srcCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
    const sharpened = unsharpMaskAndNormalizeRgba(
      imgData.data,
      sourceCanvas.width,
      sourceCanvas.height,
      {
        sharpenAmount: options?.sharpenAmount ?? 1.65,
        grayscale: options?.grayscale ?? false,
      }
    );
    const finalPixels = options?.adaptiveBinary
      ? adaptiveThresholdRgba(sharpened, sourceCanvas.width, sourceCanvas.height, 9, 7)
      : sharpened;

    const outputImageData = outCtx.createImageData(sourceCanvas.width, sourceCanvas.height);
    outputImageData.data.set(finalPixels);
    outCtx.putImageData(outputImageData, 0, 0);
  } catch {
    outCtx.drawImage(sourceCanvas, 0, 0);
  }
  return outCanvas;
}

export interface IsolatedOdometerBuffer {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  redPixelsSuppressed: number;
}

/**
 * Pure pixel-level isolator for mechanical water meters with WHITE digits on BLACK drums
 * adjacent to RED decimal wheels (standard LWUA / ISO 4064 Class B meters).
 * 1. Suppresses red decimal drum regions (including white digits inside red drums).
 * 2. Locates the neutral dark odometer drum cluster.
 * 3. Crops tightly, applies contrast stretch + unsharp mask, and inverts polarity to crisp
 *    BLACK digits on a clean WHITE background for maximum OCR reliability.
 * Returns null if no dark-drum register with sufficient edge contrast is present.
 */
export function extractBlackOdometerRegion(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): IsolatedOdometerBuffer | null {
  if (width < 40 || height < 30) return null;

  // 1. Identify red decimal drum region and neutral dark drum pixels
  let redCount = 0;
  let redMinX = width;
  let redMaxX = 0;
  let redMinY = height;
  let redMaxY = 0;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = (row + x) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      // Strong red/crimson drum chroma
      if (r >= 85 && r - Math.max(g, b) >= 38 && r >= g * 1.32 && r >= b * 1.32) {
        redCount++;
        if (x < redMinX) redMinX = x;
        if (x > redMaxX) redMaxX = x;
        if (y < redMinY) redMinY = y;
        if (y > redMaxY) redMaxY = y;
      }
    }
  }

  const hasRedRegion = redCount >= Math.max(25, Math.floor(width * height * 0.0005));
  const redPad = Math.max(4, Math.round(Math.min(width, height) * 0.012));
  const rx0 = hasRedRegion ? Math.max(0, redMinX - redPad) : -1;
  const rx1 = hasRedRegion ? Math.min(width - 1, redMaxX + redPad) : -1;
  const ry0 = hasRedRegion ? Math.max(0, redMinY - redPad) : -1;
  const ry1 = hasRedRegion ? Math.min(height - 1, redMaxY + redPad) : -1;

  // 2. Scan central dial region (avoiding dark outer corners & circular bezel edges)
  const searchX0 = Math.floor(width * 0.14);
  const searchX1 = Math.ceil(width * 0.86);
  const searchY0 = Math.floor(height * 0.24);
  const searchY1 = Math.ceil(height * 0.76);

  const rowDarkCounts = new Uint32Array(height);
  const colDarkCounts = new Uint32Array(width);
  let totalDark = 0;

  for (let y = searchY0; y < searchY1; y++) {
    const row = y * width;
    for (let x = searchX0; x < searchX1; x++) {
      if (hasRedRegion && x >= rx0 && x <= rx1 && y >= ry0 && y <= ry1) continue;
      const i = (row + x) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      // True black/charcoal odometer drums under outdoor/LED tint (red drums already excluded above)
      if (luma < 56 && chroma < 55) {
        rowDarkCounts[y]++;
        colDarkCounts[x]++;
        totalDark++;
      }
    }
  }

  if (totalDark < Math.max(120, Math.floor(width * height * 0.002))) {
    return null;
  }

  // Find contiguous vertical band with highest dark-drum pixel density
  let peakRow = searchY0;
  let peakRowVal = 0;
  for (let y = searchY0; y < searchY1; y++) {
    if (rowDarkCounts[y] > peakRowVal) {
      peakRowVal = rowDarkCounts[y];
      peakRow = y;
    }
  }
  if (peakRowVal < Math.max(12, Math.floor(width * 0.05))) {
    return null;
  }

  const rowThresh = Math.max(8, Math.floor(peakRowVal * 0.42));
  let bandY0 = peakRow;
  let bandY1 = peakRow;
  while (bandY0 > searchY0 && rowDarkCounts[bandY0 - 1] >= rowThresh) bandY0--;
  while (bandY1 < searchY1 - 1 && rowDarkCounts[bandY1 + 1] >= rowThresh) bandY1++;

  const bandH = bandY1 - bandY0 + 1;
  if (bandH < 12) return null;

  // Inside that vertical band, measure column dark density to find horizontal span of the 5 black drums
  const bandColDark = new Uint32Array(width);
  let peakColVal = 0;
  for (let y = bandY0; y <= bandY1; y++) {
    const row = y * width;
    for (let x = searchX0; x < searchX1; x++) {
      if (hasRedRegion && x >= rx0 && x <= rx1 && y >= ry0 && y <= ry1) continue;
      const i = (row + x) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (luma < 56 && chroma < 55) {
        bandColDark[x]++;
        if (bandColDark[x] > peakColVal) peakColVal = bandColDark[x];
      }
    }
  }

  const colThresh = Math.max(4, Math.floor(bandH * 0.42));
  let bandX0 = searchX1;
  let bandX1 = searchX0;
  for (let x = searchX0; x < searchX1; x++) {
    if (bandColDark[x] >= colThresh) {
      if (x < bandX0) bandX0 = x;
      if (x > bandX1) bandX1 = x;
    }
  }

  // If red region sits immediately to the right of the black drums, clamp bandX1 left of rx0
  if (hasRedRegion && rx0 > bandX0 + 20 && rx0 <= bandX1 + 16) {
    bandX1 = Math.max(bandX0 + 20, rx0 - 2);
  }

  const cropW = bandX1 - bandX0 + 1;
  if (cropW < Math.max(36, bandH * 1.4)) return null;

  // 3. Extract cropped strip, invert white-on-black to black-on-white, add white quiet margin
  const pad = Math.max(16, Math.round(bandH * 0.28));
  const outW = cropW + pad * 2;
  const outH = bandH + pad * 2;
  const rawCrop = new Uint8ClampedArray(cropW * bandH * 4);

  for (let y = 0; y < bandH; y++) {
    const sy = bandY0 + y;
    const isRimRow = y < 3 || y >= bandH - 3;
    for (let x = 0; x < cropW; x++) {
      const sx = bandX0 + x;
      const si = (sy * width + sx) * 4;
      const di = (y * cropW + x) * 4;
      const inRed = hasRedRegion && sx >= rx0 && sx <= rx1 && sy >= ry0 && sy <= ry1;
      const isInterDrumGap = bandColDark[sx] < colThresh;
      if (inRed || isInterDrumGap || isRimRow) {
        // Keep red decimal zone, light inter-drum gaps, and horizontal rim lines pure white
        // so inter-drum gaps never invert into dark vertical bars between digits!
        rawCrop[di] = 255;
        rawCrop[di + 1] = 255;
        rawCrop[di + 2] = 255;
        rawCrop[di + 3] = 255;
      } else {
        // Invert luminance: dark drum (luma ~15) -> white background (~240), bright digit (luma ~245) -> black ink (~10)
        const luma = 0.299 * rgba[si] + 0.587 * rgba[si + 1] + 0.114 * rgba[si + 2];
        const inv = Math.max(0, Math.min(255, Math.round(255 - luma)));
        rawCrop[di] = inv;
        rawCrop[di + 1] = inv;
        rawCrop[di + 2] = inv;
        rawCrop[di + 3] = 255;
      }
    }
  }

  // Verify the cropped black-drum strip actually has sharp digit strokes (never pass flat blurry noise)
  const sharpenedCrop = unsharpMaskAndNormalizeRgba(rawCrop, cropW, bandH, {
    sharpenAmount: 1.85,
    grayscale: true,
  });
  const stripSharpness = computeRgbaSharpness(sharpenedCrop, cropW, bandH, {
    x: 0.04,
    y: 0.08,
    width: 0.92,
    height: 0.84,
  });
  if (stripSharpness < 24) {
    return null;
  }

  // Preserve smooth anti-aliased grayscale digit strokes for Tesseract LSTM neural OCR
  // while snapping drum background & light-gray metallic dividers (> 165) cleanly to pure white (255).
  const out = new Uint8ClampedArray(outW * outH * 4);
  out.fill(255);
  for (let y = 0; y < bandH; y++) {
    for (let x = 0; x < cropW; x++) {
      const si = (y * cropW + x) * 4;
      const g = sharpenedCrop[si];
      const v = g > 165 ? 255 : Math.max(0, Math.min(255, Math.round((g / 165) * 215)));
      const di = ((y + pad) * outW + (x + pad)) * 4;
      out[di] = v;
      out[di + 1] = v;
      out[di + 2] = v;
      out[di + 3] = 255;
    }
  }

  return {
    rgba: out,
    width: outW,
    height: outH,
    redPixelsSuppressed: redCount,
  };
}

/**
 * Builds an upscaled black-on-white canvas of ONLY the 5 black whole-number odometer drums
 * (with red decimal wheels suppressed) for high-accuracy on-device Tesseract reading.
 */
export function createBlackWheelOdometerCanvas(
  sourceCanvas: HTMLCanvasElement
): HTMLCanvasElement | null {
  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx || !sourceCanvas.width || !sourceCanvas.height) return null;

  try {
    const imgData = srcCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
    const isolated = extractBlackOdometerRegion(
      imgData.data,
      sourceCanvas.width,
      sourceCanvas.height
    );
    if (!isolated) return null;

    const rawCanvas = document.createElement('canvas');
    rawCanvas.width = isolated.width;
    rawCanvas.height = isolated.height;
    const rawCtx = rawCanvas.getContext('2d');
    if (!rawCtx) return null;
    const outData = rawCtx.createImageData(isolated.width, isolated.height);
    outData.data.set(isolated.rgba);
    rawCtx.putImageData(outData, 0, 0);

    // Upscale small strips to >= 420px wide so Tesseract segments every digit cleanly
    const scale = isolated.width < 420 ? Math.min(2.5, 480 / isolated.width) : 1;
    if (scale <= 1.05) return rawCanvas;

    const scaled = document.createElement('canvas');
    scaled.width = Math.round(isolated.width * scale);
    scaled.height = Math.round(isolated.height * scale);
    const sCtx = scaled.getContext('2d');
    if (!sCtx) return rawCanvas;
    sCtx.imageSmoothingEnabled = true;
    sCtx.drawImage(rawCanvas, 0, 0, scaled.width, scaled.height);
    return scaled;
  } catch {
    return null;
  }
}

/**
 * Generates a deblurred & contrast-enhanced JPEG dataURL from an existing captured image dataURL
 * (optionally focusing on a central ROI crop for blurry water meters).
 */
export async function createDeblurredDataUrl(
  imageDataUrl: string,
  options?: { sharpenAmount?: number; roi?: NormalizedRoi; maxDim?: number }
): Promise<string | null> {
  if (!imageDataUrl || typeof document === 'undefined') return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const natW = img.naturalWidth || img.width;
        const natH = img.naturalHeight || img.height;
        if (!natW || !natH) {
          resolve(null);
          return;
        }
        const rect = options?.roi
          ? computeZoomAwareCropRect(natW, natH, 1, options.roi)
          : { sx: 0, sy: 0, sw: natW, sh: natH };

        const maxDim = options?.maxDim ?? 1280;
        let outW = rect.sw;
        let outH = rect.sh;
        if (outW > maxDim || outH > maxDim) {
          const scale = maxDim / Math.max(outW, outH);
          outW = Math.max(64, Math.round(outW * scale));
          outH = Math.max(64, Math.round(outH * scale));
        }

        const workCanvas = document.createElement('canvas');
        workCanvas.width = outW;
        workCanvas.height = outH;
        const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, outW, outH);
        const enhanced = createDeblurredCanvas(workCanvas, {
          sharpenAmount: options?.sharpenAmount ?? 1.75,
          grayscale: false,
        });
        resolve(enhanced.toDataURL('image/jpeg', 0.92));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imageDataUrl;
  });
}
