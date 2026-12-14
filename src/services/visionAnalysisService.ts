// Real-Time Computer Vision Service:
// - Pixel-level image quality analysis (Laplacian blur, luminance/glare, contrast, Sobel boundary density)
// - Connected-component object & boundary detection with bounding boxes
// - Browser Shape Detection (TextDetector) & Tesseract block fusion
// - Target positioning & alignment guidance

export interface DetectedObjectBox {
  id: string;
  label: string;
  category: 'meter' | 'odometer' | 'tag' | 'document' | 'number' | 'object';
  /** Normalized 0..1 coordinates relative to analyzed frame */
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
  extractedText?: string;
  numbersFound?: string[];
  source: 'cv_boundary' | 'text_detector' | 'tesseract' | 'gemini_vision';
}

export interface ImageQualityReport {
  qualityScore: number; // 0..100
  sharpnessScore: number; // 0..100
  laplacianVariance: number;
  isBlurry: boolean;
  focusState: 'SHARP' | 'FOCUSING' | 'BLURRY';
  brightnessScore: number; // 0..255
  contrastScore: number; // 0..100
  glareRatio: number; // 0..1
  darkRatio: number; // 0..1
  lightingState: 'GOOD' | 'TOO_DARK' | 'GLARE_OVEREXPOSED' | 'LOW_CONTRAST';
  boundaryClarity: number; // 0..100
  alignmentStatus:
    | 'ALIGNED'
    | 'MOVE_CLOSER'
    | 'MOVE_BACK'
    | 'CENTER_TARGET'
    | 'HOLD_STEADY'
    | 'NO_TARGET';
  positioningScore: number; // 0..100
  isProperlyPositioned: boolean;
  guidanceMessage: string;
  guidanceCue: 'READY' | 'ADJUST_LIGHT' | 'HOLD_STEADY' | 'REPOSITION' | 'SCANNING';
}

export interface FrameVisionAnalysis {
  timestamp: number;
  frameWidth: number;
  frameHeight: number;
  objects: DetectedObjectBox[];
  quality: ImageQualityReport;
  detectedNumbers: string[];
  detectedTextLines: string[];
}

export type ScanGuideMode = 'meter' | 'tag' | 'universal';

const GUIDE_ZONES: Record<ScanGuideMode, { x: number; y: number; width: number; height: number }> = {
  meter: { x: 0.14, y: 0.30, width: 0.72, height: 0.38 },
  tag: { x: 0.14, y: 0.28, width: 0.72, height: 0.42 },
  universal: { x: 0.08, y: 0.14, width: 0.84, height: 0.72 },
};

const NUMBER_TOKEN_REGEX = /\b\d+(?:[.,:/-]\d+)*\b/g;

export function extractNumericTokensFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(NUMBER_TOKEN_REGEX) || [];
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const m of matches) {
    const clean = m.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      ordered.push(clean);
    }
  }
  return ordered;
}

export class VisionAnalysisService {
  private static analysisCanvas: HTMLCanvasElement | null = null;
  private static textDetector: any = null;
  private static textDetectorChecked = false;

  private static getAnalysisCanvas(width: number, height: number): HTMLCanvasElement {
    if (!this.analysisCanvas) {
      this.analysisCanvas = document.createElement('canvas');
    }
    this.analysisCanvas.width = width;
    this.analysisCanvas.height = height;
    return this.analysisCanvas;
  }

  private static getTextDetector(): any {
    if (this.textDetectorChecked) return this.textDetector;
    this.textDetectorChecked = true;
    if (typeof window !== 'undefined' && (window as any).TextDetector) {
      try {
        this.textDetector = new (window as any).TextDetector();
      } catch {
        this.textDetector = null;
      }
    }
    return this.textDetector;
  }

  /**
   * Runs real-time pixel quality analysis + connected-component object/boundary detection
   * on a live video stream or image/canvas source.
   */
  static async analyzeFrame(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    mode: ScanGuideMode = 'meter',
    options?: { highRes?: boolean; includeTextDetector?: boolean }
  ): Promise<FrameVisionAnalysis | null> {
    const srcW =
      'videoWidth' in source
        ? source.videoWidth
        : 'naturalWidth' in source
        ? source.naturalWidth || source.width
        : source.width;
    const srcH =
      'videoHeight' in source
        ? source.videoHeight
        : 'naturalHeight' in source
        ? source.naturalHeight || source.height
        : source.height;

    if (!srcW || !srcH) return null;
    if ('readyState' in source && source.readyState < 2) return null;

    const targetW = options?.highRes ? 320 : 240;
    const targetH = Math.max(120, Math.round((targetW * srcH) / srcW));
    const canvas = this.getAnalysisCanvas(targetW, targetH);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(source, 0, 0, targetW, targetH);
    const imageData = ctx.getImageData(0, 0, targetW, targetH);

    const { quality: baseQuality, boxes: boundaryBoxes } = this.computePixelMetricsAndObjects(
      imageData.data,
      targetW,
      targetH,
      mode
    );

    const detectedBoxes: DetectedObjectBox[] = [...boundaryBoxes];
    const detectedNumbers: string[] = [];
    const detectedTextLines: string[] = [];

    if (options?.includeTextDetector !== false) {
      const detector = this.getTextDetector();
      if (detector) {
        try {
          const textRegions = await detector.detect(canvas);
          if (Array.isArray(textRegions)) {
            textRegions.slice(0, 12).forEach((item: any, idx: number) => {
              const raw = String(item?.rawValue || '').trim();
              const bb = item?.boundingBox;
              if (!bb || !raw) return;

              const nx = Math.max(0, Math.min(1, bb.x / targetW));
              const ny = Math.max(0, Math.min(1, bb.y / targetH));
              const nw = Math.max(0.03, Math.min(1 - nx, bb.width / targetW));
              const nh = Math.max(0.03, Math.min(1 - ny, bb.height / targetH));
              const nums = extractNumericTokensFromText(raw);
              nums.forEach((n) => {
                if (!detectedNumbers.includes(n)) detectedNumbers.push(n);
              });
              if (!detectedTextLines.includes(raw)) {
                detectedTextLines.push(raw);
              }

              const isFiveDigit = /^\d{5}$/.test(raw.replace(/\s+/g, ''));
              const category: DetectedObjectBox['category'] = isFiveDigit
                ? 'odometer'
                : nums.length > 0
                ? 'number'
                : 'tag';

              detectedBoxes.push({
                id: `td-${idx}-${Math.round(nx * 100)}`,
                label: isFiveDigit
                  ? `Odometer: ${raw.replace(/\s+/g, '')}`
                  : nums.length > 0
                  ? `Number: ${nums[0]}`
                  : `Text: ${raw.slice(0, 18)}`,
                category,
                x: nx,
                y: ny,
                width: nw,
                height: nh,
                confidence: isFiveDigit ? 0.96 : 0.9,
                extractedText: raw,
                numbersFound: nums,
                source: 'text_detector',
              });
            });
          }
        } catch {
          // Ignore TextDetector transient frame failure
        }
      }
    }

    // Prioritize OCR/text detections first, then distinct boundary objects (up to 6 boxes to prevent clutter)
    const mergedObjects = this.deduplicateBoxes(detectedBoxes).slice(0, 6);

    // Refine positioning using best matching box if boundary boxes were soft
    const refinedQuality = this.refinePositioningWithObjects(baseQuality, mergedObjects, mode);

    return {
      timestamp: Date.now(),
      frameWidth: srcW,
      frameHeight: srcH,
      objects: mergedObjects,
      quality: refinedQuality,
      detectedNumbers,
      detectedTextLines,
    };
  }

  /**
   * Analyzes an already captured base64/dataURL image for quality, blur, lighting, and object boundaries.
   */
  static async analyzeDataUrl(
    imageDataUrl: string,
    mode: ScanGuideMode = 'universal'
  ): Promise<FrameVisionAnalysis | null> {
    if (!imageDataUrl) return null;
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = async () => {
        try {
          const result = await this.analyzeFrame(img, mode, { highRes: true, includeTextDetector: true });
          resolve(result);
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = imageDataUrl;
    });
  }

  /**
   * Pure pixel-buffer entry point for blur, lighting, contrast, boundary clarity,
   * connected-component object bounding boxes, and positioning/alignment analysis.
   * Runs identically in browser and headless Node unit tests.
   */
  static analyzeRgbaBuffer(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    mode: ScanGuideMode = 'universal'
  ): { quality: ImageQualityReport; boxes: DetectedObjectBox[] } {
    return this.computePixelMetricsAndObjects(rgba, width, height, mode);
  }

  /**
   * Core CV kernel: Grayscale -> Luminance histogram -> Laplacian blur variance ->
   * Sobel gradients -> 30x22 spatial grid connected components -> object bounding boxes.
   */
  private static computePixelMetricsAndObjects(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    mode: ScanGuideMode
  ): { quality: ImageQualityReport; boxes: DetectedObjectBox[] } {
    const pixelCount = width * height;
    const gray = new Float32Array(pixelCount);
    const histogram = new Uint32Array(64);

    let sumLum = 0;
    let darkPixels = 0;
    let glarePixels = 0;

    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
      const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      gray[p] = lum;
      sumLum += lum;
      if (lum < 38) darkPixels++;
      if (lum > 240) glarePixels++;
      const bin = Math.min(63, Math.max(0, Math.floor(lum / 4)));
      histogram[bin]++;
    }

    const meanLum = sumLum / Math.max(1, pixelCount);
    const darkRatio = darkPixels / Math.max(1, pixelCount);
    const glareRatio = glarePixels / Math.max(1, pixelCount);

    // 5th and 95th percentile contrast spread
    let cum = 0;
    let p5 = 0;
    let p95 = 255;
    const target5 = pixelCount * 0.05;
    const target95 = pixelCount * 0.95;
    let found5 = false;
    for (let b = 0; b < 64; b++) {
      cum += histogram[b];
      if (!found5 && cum >= target5) {
        p5 = b * 4;
        found5 = true;
      }
      if (cum >= target95) {
        p95 = b * 4 + 3;
        break;
      }
    }
    const contrastSpread = Math.max(0, p95 - p5);
    const contrastScore = Math.round(Math.min(100, (contrastSpread / 185) * 100));

    // Focus / Blur via Laplacian variance inside the target guide zone
    const guide = GUIDE_ZONES[mode];
    const gx0 = Math.max(1, Math.floor(guide.x * width));
    const gx1 = Math.min(width - 2, Math.floor((guide.x + guide.width) * width));
    const gy0 = Math.max(1, Math.floor(guide.y * height));
    const gy1 = Math.min(height - 2, Math.floor((guide.y + guide.height) * height));

    let lapSum = 0;
    let lapSqSum = 0;
    let lapCount = 0;

    for (let y = gy0; y <= gy1; y++) {
      const rowOffset = y * width;
      for (let x = gx0; x <= gx1; x++) {
        const idx = rowOffset + x;
        const lap =
          gray[idx - width] +
          gray[idx + width] +
          gray[idx - 1] +
          gray[idx + 1] -
          4 * gray[idx];
        lapSum += lap;
        lapSqSum += lap * lap;
        lapCount++;
      }
    }

    const lapMean = lapSum / Math.max(1, lapCount);
    const laplacianVariance = Math.max(0, lapSqSum / Math.max(1, lapCount) - lapMean * lapMean);

    // Normalized sharpness score (calibrated for 240..320px analysis canvas)
    const sharpnessScore = Math.round(Math.min(100, (laplacianVariance / 320) * 100));
    const isBlurry = laplacianVariance < 42;
    const focusState: ImageQualityReport['focusState'] =
      laplacianVariance < 42 ? 'BLURRY' : laplacianVariance < 95 ? 'FOCUSING' : 'SHARP';

    // Lighting state classification
    let lightingState: ImageQualityReport['lightingState'] = 'GOOD';
    if (meanLum < 56 || darkRatio > 0.62) {
      lightingState = 'TOO_DARK';
    } else if (glareRatio > 0.20 || meanLum > 224) {
      lightingState = 'GLARE_OVEREXPOSED';
    } else if (contrastSpread < 46) {
      lightingState = 'LOW_CONTRAST';
    }

    // Spatial grid (30 x 22) for Sobel edge energy & connected-component object detection
    const cols = 30;
    const rows = 22;
    const cellEdge = new Float32Array(cols * rows);
    const cellCounts = new Uint16Array(cols * rows);
    const cellLumSum = new Float32Array(cols * rows);
    const cellLumSq = new Float32Array(cols * rows);

    let totalSobel = 0;
    let sobelCount = 0;
    let guideSobel = 0;
    let guideSobelCount = 0;

    for (let y = 1; y < height - 1; y++) {
      const rowOff = y * width;
      const gr = Math.min(rows - 1, Math.floor((y / height) * rows));
      for (let x = 1; x < width - 1; x++) {
        const idx = rowOff + x;
        const gx =
          -gray[idx - width - 1] +
          gray[idx - width + 1] -
          2 * gray[idx - 1] +
          2 * gray[idx + 1] -
          gray[idx + width - 1] +
          gray[idx + width + 1];
        const gy =
          -gray[idx - width - 1] -
          2 * gray[idx - width] -
          gray[idx - width + 1] +
          gray[idx + width - 1] +
          2 * gray[idx + width] +
          gray[idx + width + 1];
        const mag = Math.abs(gx) + Math.abs(gy);

        const gc = Math.min(cols - 1, Math.floor((x / width) * cols));
        const gIdx = gr * cols + gc;
        const lum = gray[idx];

        cellEdge[gIdx] += mag;
        cellLumSum[gIdx] += lum;
        cellLumSq[gIdx] += lum * lum;
        cellCounts[gIdx]++;

        totalSobel += mag;
        sobelCount++;

        if (x >= gx0 && x <= gx1 && y >= gy0 && y <= gy1) {
          guideSobel += mag;
          guideSobelCount++;
        }
      }
    }

    const avgEdge = totalSobel / Math.max(1, sobelCount);
    const guideAvgEdge = guideSobel / Math.max(1, guideSobelCount);
    const boundaryClarity = Math.round(Math.min(100, (guideAvgEdge / 135) * 100));

    // Identify active feature cells (high edge energy or sharp local contrast)
    const activeGrid = new Uint8Array(cols * rows);
    const edgeThreshold = Math.max(42, avgEdge * 1.32);

    for (let i = 0; i < cols * rows; i++) {
      const c = cellCounts[i];
      if (c === 0) continue;
      const meanCellEdge = cellEdge[i] / c;
      const meanCellLum = cellLumSum[i] / c;
      const cellVar = Math.max(0, cellLumSq[i] / c - meanCellLum * meanCellLum);
      if (meanCellEdge > edgeThreshold || (meanCellEdge > 30 && cellVar > 420)) {
        activeGrid[i] = 1;
      }
    }

    // 8-connected BFS clustering to find bounded physical objects
    const visited = new Uint8Array(cols * rows);
    const rawBoxes: DetectedObjectBox[] = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const startIdx = r * cols + c;
        if (!activeGrid[startIdx] || visited[startIdx]) continue;

        const queue: number[] = [startIdx];
        visited[startIdx] = 1;
        let minR = r;
        let maxR = r;
        let minC = c;
        let maxC = c;
        let cellTotal = 0;
        let edgeSum = 0;

        while (queue.length > 0) {
          const cur = queue.pop()!;
          const cr = Math.floor(cur / cols);
          const cc = cur % cols;
          cellTotal++;
          edgeSum += cellEdge[cur] / Math.max(1, cellCounts[cur]);

          if (cr < minR) minR = cr;
          if (cr > maxR) maxR = cr;
          if (cc < minC) minC = cc;
          if (cc > maxC) maxC = cc;

          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (dr === 0 && dc === 0) continue;
              const nr = cr + dr;
              const nc = cc + dc;
              if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
              const nIdx = nr * cols + nc;
              if (activeGrid[nIdx] && !visited[nIdx]) {
                visited[nIdx] = 1;
                queue.push(nIdx);
              }
            }
          }
        }

        // Ignore noise specks (< 3 cells) or single-cell artifacts
        if (cellTotal < 3) continue;

        const nx = Math.max(0.01, minC / cols);
        const ny = Math.max(0.01, minR / rows);
        const nw = Math.min(1 - nx, (maxC - minC + 1) / cols);
        const nh = Math.min(1 - ny, (maxR - minR + 1) / rows);
        const area = nw * nh;

        // Ignore tiny boxes or full-frame background noise (> 88% frame)
        if (area < 0.015 || area > 0.88) continue;

        const aspect = nw / Math.max(0.05, nh);
        const meanRegionEdge = edgeSum / Math.max(1, cellTotal);
        const conf = Math.min(0.95, Math.max(0.55, 0.52 + meanRegionEdge / 260));

        let category: DetectedObjectBox['category'] = 'object';
        let label = 'Object Boundary';

        if (mode === 'meter') {
          if (aspect >= 1.55 && area >= 0.03 && area <= 0.35) {
            category = 'odometer';
            label = 'Register / Dial Window';
          } else if (area >= 0.14) {
            category = 'meter';
            label = 'Water Meter Assembly';
          } else {
            category = 'tag';
            label = 'Meter Feature / Label';
          }
        } else if (mode === 'tag') {
          if (aspect >= 1.4 && area < 0.32) {
            category = 'tag';
            label = 'Tag / Serial Plate';
          } else {
            category = 'meter';
            label = 'Meter Housing';
          }
        } else {
          if (area >= 0.22 && aspect >= 0.55 && aspect <= 1.9) {
            category = 'document';
            label = 'Document / Object Surface';
          } else if (aspect >= 1.65) {
            category = 'number';
            label = 'Text / Number Strip';
          } else {
            category = 'object';
            label = 'Detected Object';
          }
        }

        rawBoxes.push({
          id: `cv-${rawBoxes.length}-${minC}-${minR}`,
          label,
          category,
          x: nx,
          y: ny,
          width: nw,
          height: nh,
          confidence: Number(conf.toFixed(2)),
          source: 'cv_boundary',
        });
      }
    }

    // Sort by area & edge confidence (most prominent foreground object first)
    const boxes = rawBoxes
      .sort((a, b) => b.width * b.height * b.confidence - a.width * a.height * a.confidence)
      .slice(0, 5);

    // Overall Quality Score
    const lightingPenalty =
      lightingState === 'GOOD' ? 0 : lightingState === 'LOW_CONTRAST' ? 16 : 28;
    const exposureScore = Math.max(
      0,
      Math.min(100, 100 - Math.abs(meanLum - 128) * 0.65 - glareRatio * 80 - lightingPenalty)
    );
    const qualityScore = Math.round(
      sharpnessScore * 0.48 + exposureScore * 0.32 + contrastScore * 0.20
    );

    const baseReport: ImageQualityReport = {
      qualityScore,
      sharpnessScore,
      laplacianVariance: Number(laplacianVariance.toFixed(1)),
      isBlurry,
      focusState,
      brightnessScore: Math.round(meanLum),
      contrastScore,
      glareRatio: Number(glareRatio.toFixed(3)),
      darkRatio: Number(darkRatio.toFixed(3)),
      lightingState,
      boundaryClarity,
      alignmentStatus: 'NO_TARGET',
      positioningScore: 0,
      isProperlyPositioned: false,
      guidanceMessage: 'Point camera at meter, document, or numbered object',
      guidanceCue: 'SCANNING',
    };

    return {
      quality: this.refinePositioningWithObjects(baseReport, boxes, mode),
      boxes,
    };
  }

  private static refinePositioningWithObjects(
    quality: ImageQualityReport,
    objects: DetectedObjectBox[],
    mode: ScanGuideMode
  ): ImageQualityReport {
    const guide = GUIDE_ZONES[mode];
    const guideCx = guide.x + guide.width / 2;
    const guideCy = guide.y + guide.height / 2;
    const guideArea = guide.width * guide.height;

    if (objects.length === 0) {
      if (quality.lightingState === 'TOO_DARK') {
        return {
          ...quality,
          alignmentStatus: 'NO_TARGET',
          positioningScore: 15,
          isProperlyPositioned: false,
          guidanceMessage: 'Too dark — turn on Torch or add light',
          guidanceCue: 'ADJUST_LIGHT',
        };
      }
      if (quality.lightingState === 'GLARE_OVEREXPOSED') {
        return {
          ...quality,
          alignmentStatus: 'NO_TARGET',
          positioningScore: 15,
          isProperlyPositioned: false,
          guidanceMessage: 'Glare / overexposure detected — tilt camera slightly or shade the surface',
          guidanceCue: 'ADJUST_LIGHT',
        };
      }
      return {
        ...quality,
        alignmentStatus: 'NO_TARGET',
        positioningScore: 20,
        isProperlyPositioned: false,
        guidanceMessage:
          mode === 'meter'
            ? 'Center the 5-digit meter dial inside the frame'
            : mode === 'tag'
            ? 'Center the meter tag or serial badge inside the frame'
            : 'Frame the meter, document, or numbered object inside the guide',
        guidanceCue: 'SCANNING',
      };
    }

    // Choose best foreground object overlapping or closest to the guide center
    let primary = objects[0];
    let bestScore = -Infinity;
    for (const obj of objects) {
      const cx = obj.x + obj.width / 2;
      const cy = obj.y + obj.height / 2;
      const dist = Math.hypot(cx - guideCx, cy - guideCy);
      const textBonus = obj.source !== 'cv_boundary' ? 0.35 : 0;
      const areaBonus = Math.min(0.4, obj.width * obj.height);
      const score = textBonus + areaBonus - dist;
      if (score > bestScore) {
        bestScore = score;
        primary = obj;
      }
    }

    const cx = primary.x + primary.width / 2;
    const cy = primary.y + primary.height / 2;
    const dx = cx - guideCx;
    const dy = cy - guideCy;
    const areaRatio = (primary.width * primary.height) / Math.max(0.05, guideArea);
    const touchesEdge =
      primary.x <= 0.02 ||
      primary.y <= 0.02 ||
      primary.x + primary.width >= 0.98 ||
      primary.y + primary.height >= 0.98;

    let alignmentStatus: ImageQualityReport['alignmentStatus'] = 'ALIGNED';
    let directionalHint = 'Target aligned in frame';

    if (quality.isBlurry) {
      alignmentStatus = 'HOLD_STEADY';
      directionalHint = 'Blurry image — hold camera steady to focus';
    } else if (touchesEdge && areaRatio > 1.35) {
      alignmentStatus = 'MOVE_BACK';
      directionalHint = 'Too close — move camera back slightly';
    } else if (areaRatio < 0.08 && primary.source === 'cv_boundary') {
      alignmentStatus = 'MOVE_CLOSER';
      directionalHint = 'Target too small — move camera closer';
    } else if (Math.abs(dx) > 0.22 || Math.abs(dy) > 0.22) {
      alignmentStatus = 'CENTER_TARGET';
      if (Math.abs(dx) >= Math.abs(dy)) {
        directionalHint = dx > 0 ? 'Shift camera slightly right' : 'Shift camera slightly left';
      } else {
        directionalHint = dy > 0 ? 'Tilt camera slightly down' : 'Tilt camera slightly up';
      }
    }

    const centeringPenalty = Math.min(45, (Math.abs(dx) + Math.abs(dy)) * 85);
    const blurPenalty = quality.isBlurry ? 30 : 0;
    const positioningScore = Math.round(Math.max(10, Math.min(100, 100 - centeringPenalty - blurPenalty)));
    const isProperlyPositioned =
      alignmentStatus === 'ALIGNED' &&
      !quality.isBlurry &&
      quality.lightingState !== 'TOO_DARK';

    let guidanceCue: ImageQualityReport['guidanceCue'] = 'READY';
    let guidanceMessage = directionalHint;

    if (quality.lightingState === 'TOO_DARK') {
      guidanceCue = 'ADJUST_LIGHT';
      guidanceMessage = 'Low light detected — enable Torch for clearer scan';
    } else if (quality.lightingState === 'GLARE_OVEREXPOSED') {
      guidanceCue = 'ADJUST_LIGHT';
      guidanceMessage = 'Glass glare detected — angle camera slightly to reduce reflection';
    } else if (quality.isBlurry) {
      guidanceCue = 'HOLD_STEADY';
      guidanceMessage = 'Image is blurry — hold steady to sharpen focus';
    } else if (!isProperlyPositioned) {
      guidanceCue = 'REPOSITION';
    } else {
      guidanceCue = 'READY';
      guidanceMessage = 'Focus sharp & target centered — ready to capture';
    }

    return {
      ...quality,
      alignmentStatus,
      positioningScore,
      isProperlyPositioned,
      guidanceMessage,
      guidanceCue,
    };
  }

  private static deduplicateBoxes(boxes: DetectedObjectBox[]): DetectedObjectBox[] {
    const sorted = [...boxes].sort((a, b) => {
      // Text/OCR detections take precedence over generic CV boundary boxes
      const rank = (s: DetectedObjectBox['source']) =>
        s === 'gemini_vision' ? 4 : s === 'text_detector' ? 3 : s === 'tesseract' ? 2 : 1;
      return rank(b.source) - rank(a.source) || b.confidence - a.confidence;
    });

    const kept: DetectedObjectBox[] = [];
    for (const candidate of sorted) {
      const overlaps = kept.some((existing) => {
        if (existing.source !== candidate.source && existing.source !== 'cv_boundary') {
          return false;
        }
        const ix0 = Math.max(existing.x, candidate.x);
        const iy0 = Math.max(existing.y, candidate.y);
        const ix1 = Math.min(existing.x + existing.width, candidate.x + candidate.width);
        const iy1 = Math.min(existing.y + existing.height, candidate.y + candidate.height);
        if (ix1 <= ix0 || iy1 <= iy0) return false;
        const inter = (ix1 - ix0) * (iy1 - iy0);
        const union =
          existing.width * existing.height +
          candidate.width * candidate.height -
          inter;
        return inter / Math.max(0.0001, union) > 0.62;
      });
      if (!overlaps) kept.push(candidate);
    }
    return kept;
  }
}
