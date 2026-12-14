import { Consumer } from '../types';
import { createWorker } from 'tesseract.js';
import { formatOdometerReading } from '../constants/routes';
import { DetectedObjectBox, extractNumericTokensFromText } from './visionAnalysisService';
import { universalApiFetch } from './apiConfig';
import { validateOdometerCandidate } from '../utils/visionGeometry';
import {
  computeZoomAwareCropRect,
  computeRgbaSharpness,
  createDeblurredCanvas,
  createBlackWheelOdometerCanvas,
} from '../utils/imageEnhancement';
import { matchConsumerByTagStrict, StrictTagMatchResult } from '../utils/scanConsensus';

export interface RealTimeTagResult {
  matchedConsumer: Consumer | null;
  tagDetected: string;
  entitiesDetected?: string[];
  matchQuality: StrictTagMatchResult['matchQuality'];
  confidence: number;
  source: string;
}

export interface RealTimeDialResult {
  readingValue: number;
  formatted5Digits: string;
  digits: string[];
  confidence: number;
  source: string;
}

export class RealTimeScanner {
  private static canvas: HTMLCanvasElement | null = null;
  private static textDetector: any = null;
  private static isTextDetectorSupported: boolean | null = null;
  private static tesseractWorker: any = null;
  private static isWorkerInitializing: boolean = false;
  private static lastServerScanTime: number = 0;
  private static isServerScanBusy: boolean = false;

  private static isTesseractDisabled: boolean = false;
  private static isWorkerBusy: boolean = false;

  private static getCanvas(): HTMLCanvasElement {
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
    }
    return this.canvas;
  }

  /**
   * Initializes browser-native TextDetector if supported (Chrome/Android Web platform)
   */
  private static getTextDetector(): any {
    if (this.isTextDetectorSupported === false) return null;
    if (this.textDetector) return this.textDetector;

    if (typeof window !== 'undefined' && (window as any).TextDetector) {
      try {
        this.textDetector = new (window as any).TextDetector();
        this.isTextDetectorSupported = true;
        return this.textDetector;
      } catch {
        this.isTextDetectorSupported = false;
      }
    } else {
      this.isTextDetectorSupported = false;
    }
    return null;
  }

  /**
   * Lazy initialization for in-browser client Tesseract OCR worker with fail-safe flag
   */
  private static async getTesseractWorker(): Promise<any> {
    if (this.tesseractWorker) return this.tesseractWorker;
    if (this.isTesseractDisabled) return null;
    const isOffline =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      (typeof window !== 'undefined' && window.localStorage?.getItem('twd_simulated_offline') === 'true');
    if (isOffline) return null;
    if (this.isWorkerInitializing) return null;

    this.isWorkerInitializing = true;
    try {
      const worker = await createWorker('eng');
      this.tesseractWorker = worker;
      this.isWorkerInitializing = false;
      return worker;
    } catch (err) {
      console.info('Client-side Tesseract worker unavailable, fallback to stream detector:', err);
      this.isTesseractDisabled = true;
      this.isWorkerInitializing = false;
      return null;
    }
  }

  /**
   * Strictly extracts a unique valid 5-digit odometer reading from candidate text lines.
   * Rejects any line containing letters/symbols AND rejects ambiguous frames with >= 2 distinct 5-digit candidates.
   */
  private static extractUniqueFiveDigitReading(
    candidates: string[],
    previousReading: number
  ): number | null {
    const validUnique = new Set<number>();
    for (const raw of candidates) {
      const trimmed = (raw || '').trim();
      if (!trimmed) continue;
      // Water meter odometers have strictly 5 numeric wheels — reject mixed letters/symbols
      // (Allow only vertical pipe '|' drum-divider artifacts & whitespace between wheels)
      if (/[a-zA-Z#$\-_/\\~`!@%^&*+=()[\]{}:;"'<>,.?]/.test(trimmed)) {
        continue;
      }
      const cleanDigits = trimmed.replace(/[\s|]+/g, '');
      if (/^\d{5}$/.test(cleanDigits)) {
        const numVal = parseInt(cleanDigits, 10);
        if (!Number.isNaN(numVal) && validateOdometerCandidate(numVal, previousReading).isValid) {
          validUnique.add(numVal);
        }
      }
    }
    if (validUnique.size === 1) {
      return Array.from(validUnique)[0];
    }
    return null;
  }

  /**
   * Real-time frame extraction for tag detection (Automatic Live Detection).
   * Non-destructively keeps a clean zoom-aware RGB canvas for Server Vision while using
   * separate unsharp+adaptive canvases for on-device OCR.
   */
  static async scanFrameForTag(
    videoElement: HTMLVideoElement,
    allConsumers: Consumer[],
    zoomLevel: number = 1
  ): Promise<RealTimeTagResult | null> {
    if (!videoElement || videoElement.readyState < 2 || videoElement.videoWidth === 0 || allConsumers.length === 0) {
      return null;
    }

    const vw = videoElement.videoWidth;
    const vh = videoElement.videoHeight;
    const canvas = this.getCanvas();

    // High-clarity crop matching the zoomed viewfinder tag guide
    canvas.width = 640;
    canvas.height = 420;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    const crop = computeZoomAwareCropRect(vw, vh, zoomLevel, {
      x: 0.1,
      y: 0.14,
      width: 0.8,
      height: 0.72,
    });
    ctx.drawImage(videoElement, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);

    // Measure sharpness on the clean RGB frame to decide whether to boost deblurring
    const frameImgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const frameSharpness = computeRgbaSharpness(frameImgData.data, canvas.width, canvas.height);
    const isFrameSoft = frameSharpness < 65;

    // Non-destructive deblurred color copy (never mutates `canvas`!)
    const deblurredColorCanvas = createDeblurredCanvas(canvas, {
      sharpenAmount: isFrameSoft ? 2.0 : 1.4,
      grayscale: false,
    });

    // --- STEP 1: Fast Native Browser TextDetector (on both clean & deblurred frames) ---
    const detector = this.getTextDetector();
    if (detector) {
      for (const surface of [canvas, deblurredColorCanvas]) {
        try {
          const detectedTexts = await detector.detect(surface);
          if (detectedTexts && detectedTexts.length > 0) {
            for (const item of detectedTexts) {
              const rawVal = (item.rawValue || '').trim().toUpperCase();
              if (!rawVal || rawVal.length < 3) continue;

              const match = matchConsumerByTagStrict(rawVal, allConsumers);
              if (match.consumer && match.matchedTag) {
                return {
                  matchedConsumer: match.consumer,
                  tagDetected: match.matchedTag,
                  matchQuality: match.matchQuality,
                  confidence: match.matchQuality === 'exact' ? 0.96 : 0.91,
                  source: surface === canvas ? 'native_live_detector' : 'native_live_detector_deblurred',
                };
              }
            }
          }
        } catch {
          // Continue to next layer
        }
      }
    }

    // --- STEP 2: Client In-Browser Tesseract OCR on separate adaptive-threshold canvas ---
    if (!this.isWorkerBusy) {
      try {
        const worker = await this.getTesseractWorker();
        if (worker) {
          this.isWorkerBusy = true;
          const adaptiveCanvas = createDeblurredCanvas(canvas, {
            sharpenAmount: isFrameSoft ? 2.0 : 1.5,
            grayscale: true,
            adaptiveBinary: true,
          });
          const result = await worker.recognize(adaptiveCanvas);
          this.isWorkerBusy = false;
          const text = result?.data?.text || '';
          if (text && text.trim().length >= 3) {
            const lines = text.toUpperCase().split(/\r?\n/);
            for (const line of lines) {
              const match = matchConsumerByTagStrict(line, allConsumers);
              if (match.consumer && match.matchedTag) {
                return {
                  matchedConsumer: match.consumer,
                  tagDetected: match.matchedTag,
                  matchQuality: match.matchQuality,
                  confidence: match.matchQuality === 'exact' ? 0.93 : 0.89,
                  source: 'tesseract_live_ocr',
                };
              }
            }
          }
        }
      } catch {
        this.isWorkerBusy = false;
      }
    }

    // --- STEP 3: Live Server Dual-View Optical Stream (Clean RGB + Deblurred Companion) ---
    const isOffline =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      (typeof window !== 'undefined' && window.localStorage?.getItem('twd_simulated_offline') === 'true');
    const now = Date.now();
    if (!isOffline && !this.isServerScanBusy && now - this.lastServerScanTime > 1250) {
      this.lastServerScanTime = now;
      this.isServerScanBusy = true;
      try {
        // Send pristine clean RGB frame + deblurred companion (NEVER a broken binary bitmap!)
        const base64Data = canvas.toDataURL('image/jpeg', 0.84);
        const enhancedBase64 = deblurredColorCanvas.toDataURL('image/jpeg', 0.86);
        const response = await universalApiFetch('/api/ocr/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: base64Data,
            enhancedImageBase64: enhancedBase64,
            mode: 'tag',
          }),
        });

        if (response.ok) {
          const data = await response.json().catch(() => null);
          if (data && data.success && data.tagDetected && !data.isOfflineFallback) {
            const candidateTokens: string[] = Array.from(
              new Set([
                String(data.tagDetected).trim(),
                ...(Array.isArray(data.entitiesDetected) ? data.entitiesDetected.map((e: any) => String(e).trim()) : []),
              ])
            ).filter(Boolean);

            for (const token of candidateTokens) {
              const match = matchConsumerByTagStrict(token, allConsumers);
              if (match.consumer && match.matchedTag) {
                this.isServerScanBusy = false;
                return {
                  matchedConsumer: match.consumer,
                  tagDetected: match.matchedTag,
                  entitiesDetected: candidateTokens,
                  matchQuality: match.matchQuality,
                  confidence: Number(data.confidence) || 0.94,
                  source: 'live_stream_ocr',
                };
              }
            }
          }
        }
      } catch {
        // Silent
      } finally {
        this.isServerScanBusy = false;
      }
    }

    return null;
  }

  /**
   * Real-time frame extraction for mechanical 5-digit odometer reading.
   * Preserves clean RGB color crop (to distinguish black whole wheels vs red decimal wheels)
   * and pairs it with a non-destructive unsharp-masked companion for blurry/foggy dials.
   */
  static async scanFrameForDialReading(
    videoElement: HTMLVideoElement,
    previousReading: number = 0,
    zoomLevel: number = 1
  ): Promise<RealTimeDialResult | null> {
    if (!videoElement || videoElement.readyState < 2 || videoElement.videoWidth === 0) {
      return null;
    }

    const vw = videoElement.videoWidth;
    const vh = videoElement.videoHeight;
    const canvas = this.getCanvas();

    canvas.width = 560;
    canvas.height = 240;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    // Zoom-aware crop centered on the mechanical odometer window
    const crop = computeZoomAwareCropRect(vw, vh, zoomLevel, {
      x: 0.14,
      y: 0.28,
      width: 0.72,
      height: 0.42,
    });
    ctx.drawImage(videoElement, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);

    const frameImgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const frameSharpness = computeRgbaSharpness(frameImgData.data, canvas.width, canvas.height);
    const isFrameSoft = frameSharpness < 65;

    // Non-destructive deblurred color copy (keeps red decimal wheel color intact!)
    const deblurredColorCanvas = createDeblurredCanvas(canvas, {
      sharpenAmount: isFrameSoft ? 2.05 : 1.45,
      grayscale: false,
    });

    // --- STEP 1: Native TextDetector (Clean + Deblurred pass) ---
    const detector = this.getTextDetector();
    if (detector) {
      for (const surface of [canvas, deblurredColorCanvas]) {
        try {
          const detectedTexts = await detector.detect(surface);
          if (detectedTexts && detectedTexts.length > 0) {
            const rawLines = detectedTexts.map((i: any) => String(i?.rawValue || ''));
            const uniqueVal = this.extractUniqueFiveDigitReading(rawLines, previousReading);
            if (uniqueVal !== null) {
              const formatted = formatOdometerReading(uniqueVal);
              return {
                readingValue: uniqueVal,
                formatted5Digits: formatted,
                digits: formatted.split(''),
                confidence: isFrameSoft ? 0.91 : 0.96,
                source: surface === canvas ? 'native_dial_detector' : 'native_dial_detector_deblurred',
              };
            }
          }
        } catch {
          // Continue
        }
      }
    }

    // --- STEP 2: Client In-Browser Tesseract OCR on isolated black-wheel + adaptive canvases ---
    if (!this.isWorkerBusy) {
      try {
        const worker = await this.getTesseractWorker();
        if (worker) {
          this.isWorkerBusy = true;
          const blackWheelCanvas = createBlackWheelOdometerCanvas(canvas);
          const adaptiveCanvas = createDeblurredCanvas(canvas, {
            sharpenAmount: isFrameSoft ? 2.0 : 1.5,
            grayscale: true,
            adaptiveBinary: true,
          });
          const surfaces = blackWheelCanvas ? [blackWheelCanvas, adaptiveCanvas] : [adaptiveCanvas];
          for (const surface of surfaces) {
            const result = await worker.recognize(surface);
            const text = result?.data?.text || '';
            if (text) {
              const lines = text.split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean);
              const uniqueVal = this.extractUniqueFiveDigitReading(lines, previousReading);
              if (uniqueVal !== null) {
                this.isWorkerBusy = false;
                const formatted = formatOdometerReading(uniqueVal);
                return {
                  readingValue: uniqueVal,
                  formatted5Digits: formatted,
                  digits: formatted.split(''),
                  confidence: isFrameSoft ? 0.9 : 0.94,
                  source:
                    surface === blackWheelCanvas
                      ? 'tesseract_odometer_isolated'
                      : 'tesseract_dial_ocr',
                };
              }
            }
          }
          this.isWorkerBusy = false;
        }
      } catch {
        this.isWorkerBusy = false;
      }
    }

    // --- STEP 3: Blind Dual-View Server Optical Stream (Clean RGB + Deblurred Companion) ---
    const isOffline =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      (typeof window !== 'undefined' && window.localStorage?.getItem('twd_simulated_offline') === 'true');
    const now = Date.now();
    if (!isOffline && !this.isServerScanBusy && now - this.lastServerScanTime > 1250) {
      this.lastServerScanTime = now;
      this.isServerScanBusy = true;
      try {
        // Send pristine color frame + deblurred companion (never corrupted binary bitmap!)
        const base64Data = canvas.toDataURL('image/jpeg', 0.85);
        const enhancedBase64 = deblurredColorCanvas.toDataURL('image/jpeg', 0.88);
        const response = await universalApiFetch('/api/ocr/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: base64Data,
            enhancedImageBase64: enhancedBase64,
            mode: 'reading',
            previousReading,
          }),
        });

        if (response.ok) {
          const data = await response.json().catch(() => null);
          if (
            data &&
            data.success &&
            !data.isOfflineFallback &&
            data.readingValue !== null &&
            data.readingValue !== undefined &&
            Number(data.confidence || 0) >= 0.78
          ) {
            const rawDigits = String(data.odometerFormatted || data.readingValue).trim();
            if (!/[a-zA-Z#$\-_/\\~`!@%^&*+=()[\]{}|:;"'<>,.?]/.test(rawDigits)) {
              const cleanDigits = rawDigits.replace(/\s+/g, '');
              if (/^\d{1,5}$/.test(cleanDigits)) {
                const numVal = Math.min(99999, Math.max(0, parseInt(cleanDigits, 10)));
                const check = validateOdometerCandidate(numVal, previousReading);
                if (!check.isValid) {
                  this.isServerScanBusy = false;
                  return null;
                }
                const formatted = formatOdometerReading(numVal);
                this.isServerScanBusy = false;
                return {
                  readingValue: numVal,
                  formatted5Digits: formatted,
                  digits: formatted.split(''),
                  confidence: Number(data.confidence) || 0.94,
                  source: 'live_stream_dial_ocr',
                };
              }
            }
          }
        }
      } catch {
        // Silent
      } finally {
        this.isServerScanBusy = false;
      }
    }

    return null;
  }

  /**
   * Real-time universal frame scanner: detects objects, bounding boxes, and numbers live
   * from meters, documents, or physical objects during live camera preview.
   */
  static async scanFrameForUniversal(
    videoElement: HTMLVideoElement,
    zoomLevel: number = 1
  ): Promise<{ numbers: string[]; boxes: DetectedObjectBox[]; source: string } | null> {
    if (!videoElement || videoElement.readyState < 2 || videoElement.videoWidth === 0) {
      return null;
    }

    const canvas = this.getCanvas();
    const crop = computeZoomAwareCropRect(videoElement.videoWidth, videoElement.videoHeight, zoomLevel);
    const w = 540;
    const h = Math.max(240, Math.round((w * crop.sh) / Math.max(1, crop.sw)));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(videoElement, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);

    // 1. Server Vision Object & Number stream (debounced every 2.2s when online)
    const isOffline =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      (typeof window !== 'undefined' && window.localStorage?.getItem('twd_simulated_offline') === 'true');
    const now = Date.now();
    if (!isOffline && !this.isServerScanBusy && now - this.lastServerScanTime > 2200) {
      this.lastServerScanTime = now;
      this.isServerScanBusy = true;
      try {
        const base64Data = canvas.toDataURL('image/jpeg', 0.72);
        const deblurred = createDeblurredCanvas(canvas, { sharpenAmount: 1.5, grayscale: false });
        const enhancedBase64 = deblurred.toDataURL('image/jpeg', 0.76);
        const response = await universalApiFetch('/api/ocr/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: base64Data,
            enhancedImageBase64: enhancedBase64,
            mode: 'universal',
          }),
        });
        if (response.ok) {
          const data = await response.json().catch(() => null);
          if (data && !data.isOfflineFallback && data.status !== 'AI_UNAVAILABLE' && data.status !== 'AI_UPSTREAM_ERROR') {
            const boxes: DetectedObjectBox[] = Array.isArray(data.detectedObjects) ? data.detectedObjects : [];
            const numbers: string[] = Array.isArray(data.numbersDetected)
              ? data.numbersDetected.map((n: any) => String(n?.value || '')).filter(Boolean)
              : [];
            if (boxes.length > 0 || numbers.length > 0) {
              return { numbers, boxes, source: data.source || 'live_universal_vision' };
            }
          }
        }
      } catch {
        // Fall back quietly to on-device CV/Tesseract
      } finally {
        this.isServerScanBusy = false;
      }
    }

    // 2. On-device Tesseract fallback when TextDetector is unavailable
    if (!this.isWorkerBusy && !this.getTextDetector()) {
      try {
        const worker = await this.getTesseractWorker();
        if (worker) {
          this.isWorkerBusy = true;
          const enhanced = createDeblurredCanvas(canvas, { sharpenAmount: 1.5, grayscale: true });
          const result = await worker.recognize(enhanced);
          this.isWorkerBusy = false;
          const text = String(result?.data?.text || '').trim();
          const numbers = extractNumericTokensFromText(text);
          const boxes: DetectedObjectBox[] = [];
          const words: any[] = Array.isArray(result?.data?.words) ? result.data.words : [];
          words.slice(0, 12).forEach((word: any, idx: number) => {
            const wText = String(word?.text || '').trim();
            const bbox = word?.bbox;
            if (!wText || !bbox || Number(word?.confidence || 0) < 50) return;
            const nums = extractNumericTokensFromText(wText);
            if (nums.length === 0) return;
            const nx = Math.max(0, Math.min(1, bbox.x0 / w));
            const ny = Math.max(0, Math.min(1, bbox.y0 / h));
            boxes.push({
              id: `live-tess-${idx}`,
              label: `Number: ${nums[0]}`,
              category: /^\d{5}$/.test(wText) ? 'odometer' : 'number',
              x: nx,
              y: ny,
              width: Math.max(0.03, Math.min(1 - nx, (bbox.x1 - bbox.x0) / w)),
              height: Math.max(0.03, Math.min(1 - ny, (bbox.y1 - bbox.y0) / h)),
              confidence: Math.min(0.96, Math.max(0.55, Number(word.confidence || 75) / 100)),
              extractedText: wText,
              numbersFound: nums,
              source: 'tesseract',
            });
          });
          if (numbers.length > 0 || boxes.length > 0) {
            return { numbers, boxes, source: 'tesseract_live_universal' };
          }
        }
      } catch {
        this.isWorkerBusy = false;
      }
    }

    return null;
  }

  /**
   * Runs on-device OCR (TextDetector + Deblurred & Adaptive-Thresholded Tesseract) on any photographed dataUrl
   * to extract text, numbers, and normalized bounding boxes from meters, documents, or objects.
   */
  static async recognizeDataUrl(imageDataUrl: string): Promise<{
    text: string;
    lines: string[];
    tokens: string[];
    numbers: string[];
    boxes: DetectedObjectBox[];
  }> {
    const empty = { text: '', lines: [], tokens: [], numbers: [], boxes: [] as DetectedObjectBox[] };
    if (!imageDataUrl) return empty;

    return new Promise((resolve) => {
      const img = new Image();
      img.onload = async () => {
        try {
          const w = Math.min(1024, img.naturalWidth || img.width || 640);
          const h = Math.max(240, Math.round((w * (img.naturalHeight || img.height || 480)) / Math.max(1, img.naturalWidth || img.width || 640)));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            resolve(empty);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);

          // Non-destructive deblurred color + adaptive grayscale versions for blurry/foggy recovery
          const deblurredCanvas = createDeblurredCanvas(canvas, { sharpenAmount: 1.85, grayscale: false });
          const adaptiveCanvas = createDeblurredCanvas(canvas, {
            sharpenAmount: 1.85,
            grayscale: true,
            adaptiveBinary: true,
          });

          const boxes: DetectedObjectBox[] = [];
          const textPieces: string[] = [];

          // 1. Native Shape Detection TextDetector (Original + Deblurred)
          const detector = this.getTextDetector();
          if (detector) {
            for (const surface of [canvas, deblurredCanvas]) {
              try {
                const detected = await detector.detect(surface);
                if (Array.isArray(detected)) {
                  detected.slice(0, 16).forEach((item: any, idx: number) => {
                    const raw = String(item?.rawValue || '').trim();
                    const bb = item?.boundingBox;
                    if (!raw) return;
                    textPieces.push(raw);
                    if (bb && surface === canvas) {
                      const nx = Math.max(0, Math.min(1, bb.x / w));
                      const ny = Math.max(0, Math.min(1, bb.y / h));
                      const nums = extractNumericTokensFromText(raw);
                      boxes.push({
                        id: `photo-td-${idx}`,
                        label: nums.length > 0 ? `Number: ${nums[0]}` : `Text: ${raw.slice(0, 20)}`,
                        category: /^\d{5}$/.test(raw.replace(/\s+/g, ''))
                          ? 'odometer'
                          : nums.length > 0
                          ? 'number'
                          : 'document',
                        x: nx,
                        y: ny,
                        width: Math.max(0.03, Math.min(1 - nx, bb.width / w)),
                        height: Math.max(0.03, Math.min(1 - ny, bb.height / h)),
                        confidence: 0.92,
                        extractedText: raw,
                        numbersFound: nums,
                        source: 'text_detector',
                      });
                    }
                  });
                }
              } catch {
                // continue
              }
            }
          }

          // 2. Tesseract OCR (Deblurred Grayscale + Adaptive Binarized fallback for blurry/low-contrast meters)
          if (!this.isWorkerBusy) {
            try {
              const worker = await this.getTesseractWorker();
              if (worker) {
                this.isWorkerBusy = true;
                for (const surface of [deblurredCanvas, adaptiveCanvas]) {
                  const result = await worker.recognize(surface);
                  const tText = String(result?.data?.text || '').trim();
                  if (tText) {
                    textPieces.push(tText);
                  }
                  const words: any[] = Array.isArray(result?.data?.words) ? result.data.words : [];
                  words.slice(0, 24).forEach((word: any, idx: number) => {
                    const wText = String(word?.text || '').trim();
                    const bbox = word?.bbox;
                    if (!wText || !bbox || Number(word?.confidence || 0) < 52) return;
                    const nums = extractNumericTokensFromText(wText);
                    if (nums.length === 0 && wText.length < 3) return;
                    const nx = Math.max(0, Math.min(1, bbox.x0 / w));
                    const ny = Math.max(0, Math.min(1, bbox.y0 / h));
                    const nw = Math.max(0.03, Math.min(1 - nx, (bbox.x1 - bbox.x0) / w));
                    const nh = Math.max(0.03, Math.min(1 - ny, (bbox.y1 - bbox.y0) / h));
                    boxes.push({
                      id: `photo-tess-${surface === deblurredCanvas ? 'd' : 'a'}-${idx}`,
                      label: nums.length > 0 ? `OCR: ${nums[0]}` : wText.slice(0, 18),
                      category: /^\d{5}$/.test(wText) ? 'odometer' : nums.length > 0 ? 'number' : 'document',
                      x: nx,
                      y: ny,
                      width: nw,
                      height: nh,
                      confidence: Math.min(0.98, Math.max(0.55, Number(word.confidence || 75) / 100)),
                      extractedText: wText,
                      numbersFound: nums,
                      source: 'tesseract',
                    });
                  });
                }
                this.isWorkerBusy = false;
              }
            } catch {
              this.isWorkerBusy = false;
            }
          }

          const combinedText = textPieces.join('\n').trim();
          const lines = Array.from(
            new Set(
              combinedText
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
            )
          );
          const tokens = Array.from(
            new Set(
              combinedText
                .split(/[\s,;]+/)
                .map((t) => t.trim())
                .filter(Boolean)
            )
          );
          const numbers = extractNumericTokensFromText(combinedText);

          resolve({ text: combinedText, lines, tokens, numbers, boxes });
        } catch {
          resolve(empty);
        }
      };
      img.onerror = () => resolve(empty);
      img.src = imageDataUrl;
    });
  }

  /**
   * Attempts on-device 5-digit odometer recognition from a static photo dataUrl via
   * black-drum isolation (white-on-black wheels with red decimal suppression) + deblurred OCR.
   * Strict zero-ambiguity rule: returns a reading ONLY when exactly ONE valid 5-digit number is found.
   */
  static async recognizeMeterFromDataUrl(
    imageDataUrl: string,
    previousReading: number = 0
  ): Promise<RealTimeDialResult | null> {
    // Pass 1: Dedicated white-on-black odometer drum isolator (strips red decimal drums & bezel noise)
    const isolatedResult = await new Promise<RealTimeDialResult | null>((resolve) => {
      if (!imageDataUrl || typeof document === 'undefined') {
        resolve(null);
        return;
      }
      const img = new Image();
      img.onload = async () => {
        try {
          const w = Math.min(1024, img.naturalWidth || img.width || 640);
          const h = Math.max(
            240,
            Math.round((w * (img.naturalHeight || img.height || 480)) / Math.max(1, img.naturalWidth || img.width || 640))
          );
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);

          const blackWheelCanvas = createBlackWheelOdometerCanvas(canvas);
          if (!blackWheelCanvas) {
            resolve(null);
            return;
          }

          // Try native TextDetector on isolated black-on-white strip first
          const detector = this.getTextDetector();
          if (detector) {
            try {
              const detected = await detector.detect(blackWheelCanvas);
              if (Array.isArray(detected) && detected.length > 0) {
                const rawLines = detected.map((d: any) => String(d?.rawValue || ''));
                const uniqueVal = this.extractUniqueFiveDigitReading(rawLines, previousReading);
                if (uniqueVal !== null) {
                  const formatted = formatOdometerReading(uniqueVal);
                  resolve({
                    readingValue: uniqueVal,
                    formatted5Digits: formatted,
                    digits: formatted.split(''),
                    confidence: 0.94,
                    source: 'native_odometer_isolated',
                  });
                  return;
                }
              }
            } catch {
              // continue to Tesseract
            }
          }

          // Try Tesseract on the clean isolated grayscale black-on-white 5-digit strip
          if (!this.isWorkerBusy) {
            try {
              const worker = await this.getTesseractWorker();
              if (worker) {
                this.isWorkerBusy = true;
                let tText = '';
                try {
                  const result = await worker.recognize(blackWheelCanvas);
                  tText = String(result?.data?.text || '').trim();
                } finally {
                  this.isWorkerBusy = false;
                }
                if (tText) {
                  const candidates = [
                    tText,
                    ...tText.split(/\r?\n/).map((l) => l.trim()),
                    ...tText.split(/[\s,;]+/).map((t) => t.trim()),
                  ].filter(Boolean);
                  const uniqueVal = this.extractUniqueFiveDigitReading(candidates, previousReading);
                  if (uniqueVal !== null) {
                    const formatted = formatOdometerReading(uniqueVal);
                    resolve({
                      readingValue: uniqueVal,
                      formatted5Digits: formatted,
                      digits: formatted.split(''),
                      confidence: 0.92,
                      source: 'tesseract_odometer_isolated',
                    });
                    return;
                  }
                }
              }
            } catch {
              this.isWorkerBusy = false;
            }
          }
          resolve(null);
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = imageDataUrl;
    });

    if (isolatedResult) {
      return isolatedResult;
    }

    // Pass 2: Full-frame deblurred + adaptive OCR fallback (for dark-on-white meter dials)
    const res = await this.recognizeDataUrl(imageDataUrl);
    const uniqueVal = this.extractUniqueFiveDigitReading([...res.lines, ...res.tokens], previousReading);
    if (uniqueVal !== null) {
      const formatted = formatOdometerReading(uniqueVal);
      return {
        readingValue: uniqueVal,
        formatted5Digits: formatted,
        digits: formatted.split(''),
        confidence: 0.9,
        source: 'tesseract_photo_ocr_deblurred',
      };
    }
    return null;
  }
}
