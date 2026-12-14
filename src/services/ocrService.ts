import { MeterRecognitionEngine } from './meterRecognitionEngine';
import { universalApiFetch } from './apiConfig';
import { formatOdometerReading } from '../constants/routes';
import {
  VisionAnalysisService,
  DetectedObjectBox,
  ImageQualityReport,
  ScanGuideMode,
  extractNumericTokensFromText,
} from './visionAnalysisService';
import { RealTimeScanner } from './realTimeScanner';
import {
  fuseServerAndClientQuality,
  extractStructuredNumbers,
  validateOdometerCandidate,
} from '../utils/visionGeometry';
import {
  computeZoomAwareCropRect,
  computeRgbaSharpness,
  createDeblurredDataUrl,
  NormalizedRoi,
} from '../utils/imageEnhancement';

export interface OCRResult {
  success: boolean;
  status:
    | 'SUCCESS'
    | 'REJECTED_NO_5_DIGITS'
    | 'REJECTED_INVALID_READING'
    | 'REJECTED_AMBIGUOUS_MULTIPLE'
    | 'REJECTED_BLURRY'
    | 'FAIL_SAFE_MANUAL_REQUIRED';
  readingValue: number;
  odometerFormatted: string;
  confidence: number;
  digits: string[];
  meterSerialDetected?: string;
  meterCondition?: string;
  potentialLeak?: boolean;
  notes?: string;
  source: string;
  message?: string;
  detectedObjects?: DetectedObjectBox[];
  qualityReport?: ImageQualityReport | null;
}

export interface TagOCRResult {
  success: boolean;
  status?: 'SUCCESS' | 'REJECTED_BLURRY' | 'REJECTED_NO_TAG';
  tagDetected?: string;
  entitiesDetected?: string[];
  confidence: number;
  message?: string;
  notes?: string;
  source?: string;
  detectedObjects?: DetectedObjectBox[];
  qualityReport?: ImageQualityReport | null;
}

export interface UniversalNumberItem {
  value: string;
  label: string;
  context?: string;
}

export interface UniversalOCRResult {
  success: boolean;
  subjectType: 'water_meter' | 'document' | 'receipt' | 'label' | 'physical_object';
  primaryNumber: string | null;
  numbersDetected: UniversalNumberItem[];
  fullText: string;
  detectedObjects: DetectedObjectBox[];
  qualityReport: ImageQualityReport | null;
  confidence: number;
  notes?: string;
  message: string;
  source: string;
}

const GUIDE_SHARPNESS_ROIS: Record<ScanGuideMode, NormalizedRoi> = {
  meter: { x: 0.14, y: 0.28, width: 0.72, height: 0.42 },
  tag: { x: 0.12, y: 0.24, width: 0.76, height: 0.5 },
  universal: { x: 0.08, y: 0.14, width: 0.84, height: 0.72 },
};

export class OCRService {
  /**
   * Captures a zoom-aware image snapshot from an HTML5 video stream and returns a JPEG base64 data URL.
   * When the viewfinder is digitally zoomed (1.5x / 2x), crops the matching central region so
   * OCR sees the exact framed target rather than an unzoomed wide shot.
   */
  static captureFrameFromVideo(videoElement: HTMLVideoElement, zoomLevel: number = 1): string {
    const vw = videoElement.videoWidth || 1280;
    const vh = videoElement.videoHeight || 720;
    const rect = computeZoomAwareCropRect(vw, vh, zoomLevel);

    const maxDim = 1600;
    let outW = rect.sw;
    let outH = rect.sh;
    if (outW > maxDim || outH > maxDim) {
      const scale = maxDim / Math.max(outW, outH);
      outW = Math.round(outW * scale);
      outH = Math.round(outH * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(320, outW);
    canvas.height = Math.max(240, outH);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoElement, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.92);
    }
    return '';
  }

  /**
   * Captures a rapid burst of 3 video frames (~65ms apart) and selects the single sharpest frame
   * based on Laplacian focus variance inside the target guide zone. Defeats hand-shake blur on phones.
   */
  static async captureSharpestFrameFromVideo(
    videoElement: HTMLVideoElement,
    mode: ScanGuideMode = 'meter',
    zoomLevel: number = 1,
    burstFrames: number = 3
  ): Promise<string> {
    if (!videoElement || videoElement.videoWidth === 0 || videoElement.videoHeight === 0) {
      return '';
    }

    const vw = videoElement.videoWidth;
    const vh = videoElement.videoHeight;
    const rect = computeZoomAwareCropRect(vw, vh, zoomLevel);
    const roi = GUIDE_SHARPNESS_ROIS[mode];

    const probeCanvas = document.createElement('canvas');
    const probeW = 240;
    const probeH = Math.max(120, Math.round((probeW * rect.sh) / Math.max(1, rect.sw)));
    probeCanvas.width = probeW;
    probeCanvas.height = probeH;
    const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });

    let bestDataUrl = '';
    let bestSharpness = -1;
    const framesToSample = Math.max(1, Math.min(4, burstFrames));

    for (let i = 0; i < framesToSample; i++) {
      if (i > 0) {
        await new Promise((r) => setTimeout(r, 65));
      }
      if (!videoElement || videoElement.videoWidth === 0) break;

      let sharpness = 0;
      if (probeCtx) {
        probeCtx.drawImage(videoElement, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, probeW, probeH);
        const imgData = probeCtx.getImageData(0, 0, probeW, probeH);
        sharpness = computeRgbaSharpness(imgData.data, probeW, probeH, roi);
      }

      if (sharpness >= bestSharpness || !bestDataUrl) {
        bestSharpness = sharpness;
        bestDataUrl = this.captureFrameFromVideo(videoElement, zoomLevel);
      }
    }

    return bestDataUrl;
  }

  /**
   * Client-side fallback analyzer using browser native TextDetector on both original and deblurred image.
   */
  private static async clientDetectDigits(imageBase64: string, previousReading: number = 0): Promise<number | null> {
    if (typeof window === 'undefined' || !(window as any).TextDetector) return null;

    const runOnUrl = (url: string): Promise<string[]> =>
      new Promise((resolve) => {
        const img = new Image();
        img.onload = async () => {
          const matches: string[] = [];
          try {
            const detector = new (window as any).TextDetector();
            const detected = await detector.detect(img);
            if (detected && detected.length > 0) {
              for (const item of detected) {
                const raw = (item.rawValue || '').trim();
                if (/[a-zA-Z#$\-_/\\~`!@%^&*+=()[\]{}|:;"'<>,.?]/.test(raw)) continue;
                const digits = raw.replace(/\s+/g, '');
                if (/^\d{5}$/.test(digits)) {
                  const val = parseInt(digits, 10);
                  if (!isNaN(val) && validateOdometerCandidate(val, previousReading).isValid) {
                    matches.push(digits);
                  }
                }
              }
            }
          } catch {}
          resolve(matches);
        };
        img.onerror = () => resolve([]);
        img.src = url;
      });

    const primaryMatches = await runOnUrl(imageBase64);
    const uniquePrimary = Array.from(new Set(primaryMatches));
    if (uniquePrimary.length === 1) {
      return parseInt(uniquePrimary[0], 10);
    }

    const enhancedUrl = await createDeblurredDataUrl(imageBase64, {
      sharpenAmount: 1.85,
      roi: GUIDE_SHARPNESS_ROIS.meter,
    });
    if (enhancedUrl) {
      const enhancedMatches = await runOnUrl(enhancedUrl);
      const uniqueEnhanced = Array.from(new Set(enhancedMatches));
      if (uniqueEnhanced.length === 1) {
        return parseInt(uniqueEnhanced[0], 10);
      }
    }
    return null;
  }

  /**
   * Identifies the physical meter Tag Number / Serial Number from camera photo.
   * Always prepares a deblurred/contrast-enhanced companion crop so blurry or low-contrast
   * tags can still be accurately verified without guessing.
   */
  static async analyzeTagPhoto(imageBase64: string): Promise<TagOCRResult> {
    const cvPromise = VisionAnalysisService.analyzeDataUrl(imageBase64, 'tag').catch(() => null);
    const enhancedPromise = createDeblurredDataUrl(imageBase64, {
      sharpenAmount: 1.8,
      roi: { x: 0.06, y: 0.1, width: 0.88, height: 0.8 },
    }).catch(() => null);

    const isOffline =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      (typeof window !== 'undefined' && window.localStorage?.getItem('twd_simulated_offline') === 'true');

    let serverExplicitlyRejected = false;
    let serverRejectResult: TagOCRResult | null = null;

    if (!isOffline) {
      try {
        const enhancedImageBase64 = await enhancedPromise;
        const response = await universalApiFetch('/api/ocr/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64,
            enhancedImageBase64: enhancedImageBase64 || undefined,
            mode: 'tag',
          }),
        });

        if (response.ok) {
          const data = await response.json().catch(() => ({}));
          const cv = await cvPromise;
          const fusedQuality = fuseServerAndClientQuality(cv?.quality, data?.imageAssessment);

          if (data && data.success && data.tagDetected && !data.isOfflineFallback) {
            const tag = String(data.tagDetected).trim();
            const entities: string[] =
              Array.isArray(data.entitiesDetected) && data.entitiesDetected.length > 0
                ? data.entitiesDetected
                : [tag];
            const boxes: DetectedObjectBox[] =
              Array.isArray(data.detectedObjects) && data.detectedObjects.length > 0
                ? data.detectedObjects
                : cv?.objects || [];

            return {
              success: true,
              status: 'SUCCESS',
              tagDetected: tag,
              entitiesDetected: entities,
              detectedObjects: boxes,
              qualityReport: fusedQuality,
              confidence: Number(data.confidence) || 0.94,
              message: `Identified Meter Tag: ${tag}`,
              notes: data.notes || 'Identified from meter badge.',
              source: data.source || 'server_ocr',
            };
          }

          if (data && (data.status === 'REJECTED_BLURRY' || data.status === 'REJECTED_NO_TAG')) {
            serverExplicitlyRejected = true;
            serverRejectResult = {
              success: false,
              status: data.status,
              tagDetected: undefined,
              entitiesDetected: [],
              detectedObjects:
                Array.isArray(data.detectedObjects) && data.detectedObjects.length > 0
                  ? data.detectedObjects
                  : cv?.objects || [],
              qualityReport: fusedQuality,
              confidence: 0,
              message:
                data.message ||
                (data.status === 'REJECTED_BLURRY'
                  ? 'Tag photo is too blurry to verify reliably (zero guessed tags). Hold steady and retake.'
                  : 'No meter tag or serial number clearly visible. Frame the meter badge directly or select account below.'),
              source: data.source || 'server_ocr',
            };
          }
        }
      } catch (err) {
        console.warn('Tag recognition error:', err);
      }
    }

    // If server Vision already analyzed both original + deblurred views and explicitly rejected,
    // do not fall back to noisy unverified guesses.
    if (serverExplicitlyRejected && serverRejectResult) {
      return serverRejectResult;
    }

    // On-device fallback when offline or server vision is unconfigured/unreachable
    const [cv, localOcr] = await Promise.all([
      cvPromise,
      RealTimeScanner.recognizeDataUrl(imageBase64).catch(() => null),
    ]);
    const combinedTokens = [
      ...(cv?.detectedTextLines || []),
      ...(localOcr?.lines || []),
      ...(localOcr?.tokens || []),
    ].filter(Boolean);

    if (combinedTokens.length > 0) {
      const scoredTags = MeterRecognitionEngine.scoreMeterTagCandidates(combinedTokens);
      // Require strong tag score (>= 45) to prevent random blurry noise from passing as a tag
      if (scoredTags.length > 0 && scoredTags[0].score >= 45) {
        const top = scoredTags[0];
        return {
          success: true,
          status: 'SUCCESS',
          tagDetected: top.tag,
          entitiesDetected: scoredTags.slice(0, 6).map((t) => t.tag),
          detectedObjects: [...(localOcr?.boxes || []), ...(cv?.objects || [])].slice(0, 6),
          qualityReport: cv?.quality || null,
          confidence: 0.89,
          message: `Identified Meter Tag locally: ${top.tag}`,
          notes: top.reason,
          source: 'on_device_ocr',
        };
      }
    }

    return {
      success: false,
      status: cv?.quality?.isBlurry ? 'REJECTED_BLURRY' : 'REJECTED_NO_TAG',
      tagDetected: undefined,
      entitiesDetected: [],
      detectedObjects: cv?.objects || [],
      qualityReport: cv?.quality || null,
      confidence: 0,
      message: cv?.quality?.isBlurry
        ? 'Photo is too blurry to verify tag reliably. Hold steady, tap viewfinder to focus, or select consumer below.'
        : 'No tag or serial detected. Frame the meter badge clearly or select the consumer account directly below.',
      source: 'offline_client',
    };
  }

  /**
   * Universal OCR & Number Recognition + Object Detection for ANY photographed meter, document, or physical object.
   */
  static async analyzeUniversalPhoto(imageBase64: string): Promise<UniversalOCRResult> {
    const cvPromise = VisionAnalysisService.analyzeDataUrl(imageBase64, 'universal').catch(() => null);
    const enhancedPromise = createDeblurredDataUrl(imageBase64, { sharpenAmount: 1.65 }).catch(() => null);
    const isOffline =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      (typeof window !== 'undefined' && window.localStorage?.getItem('twd_simulated_offline') === 'true');

    if (!isOffline) {
      try {
        const enhancedImageBase64 = await enhancedPromise;
        const response = await universalApiFetch('/api/ocr/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64,
            enhancedImageBase64: enhancedImageBase64 || undefined,
            mode: 'universal',
          }),
        });

        if (response.ok) {
          const data = await response.json().catch(() => ({}));
          const cv = await cvPromise;
          if (data && data.status !== 'AI_UNAVAILABLE' && data.status !== 'AI_UPSTREAM_ERROR' && !data.isOfflineFallback) {
            const serverBoxes: DetectedObjectBox[] = Array.isArray(data.detectedObjects)
              ? data.detectedObjects
              : [];
            const combinedBoxes = serverBoxes.length > 0 ? serverBoxes : cv?.objects || [];
            const numbersDetected: UniversalNumberItem[] = Array.isArray(data.numbersDetected)
              ? data.numbersDetected
              : [];
            const fullText = String(data.fullText || '').trim();
            const primaryNumber = data.primaryNumber || numbersDetected[0]?.value || null;

            const fusedQuality = fuseServerAndClientQuality(cv?.quality, data.imageAssessment);

            if (data.success || numbersDetected.length > 0 || fullText.length > 0) {
              return {
                success: true,
                subjectType: data.subjectType || 'physical_object',
                primaryNumber,
                numbersDetected,
                fullText,
                detectedObjects: combinedBoxes,
                qualityReport: fusedQuality,
                confidence: data.confidence || 0.93,
                notes: data.notes || fusedQuality?.guidanceMessage,
                message:
                  data.message ||
                  `Detected ${combinedBoxes.length} object(s) and ${numbersDetected.length} number(s).`,
                source: data.source || 'universal_vision_ocr_gemini',
              };
            }
          }
        }
      } catch (err) {
        console.warn('Universal Vision OCR network fallback to on-device OCR:', err);
      }
    }

    // Genuine on-device OCR (Native TextDetector + Deblurred Tesseract + Pixel CV boundary detection)
    const [cv, localOcr] = await Promise.all([
      cvPromise,
      RealTimeScanner.recognizeDataUrl(imageBase64).catch(() => null),
    ]);

    const allText = localOcr?.text || (cv?.detectedTextLines || []).join('\n');
    const rawNumbers = Array.from(
      new Set([
        ...(localOcr?.numbers || []),
        ...(cv?.detectedNumbers || []),
        ...extractNumericTokensFromText(allText),
      ])
    );

    const structuredFromText = extractStructuredNumbers(rawNumbers.join(' '));
    const numbersDetected: UniversalNumberItem[] = structuredFromText.map((item) => ({
      value: item.value,
      label: item.label,
    }));

    const detectedObjects = [...(localOcr?.boxes || []), ...(cv?.objects || [])].slice(0, 8);
    const hasReadableContent = numbersDetected.length > 0 || allText.trim().length > 0;
    const isBlurry = Boolean(cv?.quality?.isBlurry);

    return {
      success: hasReadableContent,
      subjectType: detectedObjects.some((o) => o.category === 'document')
        ? 'document'
        : detectedObjects.some((o) => o.category === 'odometer' || o.category === 'meter')
        ? 'water_meter'
        : 'physical_object',
      primaryNumber: numbersDetected[0]?.value || null,
      numbersDetected,
      fullText: allText.trim(),
      detectedObjects,
      qualityReport: cv?.quality || null,
      confidence: hasReadableContent ? 0.88 : 0,
      notes: cv?.quality?.guidanceMessage,
      message: hasReadableContent
        ? `On-device OCR extracted ${numbersDetected.length} number(s) across ${detectedObjects.length} detected region(s).`
        : isBlurry
        ? 'Image is blurry — hold steady and improve lighting to read numbers.'
        : 'No clear numbers detected. Try moving closer or adjusting lighting.',
      source: 'on_device_universal_ocr',
    };
  }

  /**
   * Analyzes the real captured meter photo via Dual-View (Original + Deblurred) Vision OCR + CV quality diagnostics.
   * ZERO ASSUMPTION POLICY: Never fabricates or defaults to `previousReading` when digits cannot be verified.
   */
  static async analyzeMeterPhoto(
    imageBase64: string,
    previousReading?: number,
    meterSerial?: string
  ): Promise<OCRResult> {
    const prev = previousReading || 0;
    const cvPromise = VisionAnalysisService.analyzeDataUrl(imageBase64, 'meter').catch(() => null);
    const enhancedPromise = createDeblurredDataUrl(imageBase64, {
      sharpenAmount: 1.85,
      roi: { x: 0.06, y: 0.14, width: 0.88, height: 0.72 },
    }).catch(() => null);

    const isOffline =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      (typeof window !== 'undefined' && window.localStorage?.getItem('twd_simulated_offline') === 'true');

    let serverExplicitlyRejected = false;
    let serverRejectResult: OCRResult | null = null;

    // 1. Try blind dual-view server OCR if online
    if (!isOffline) {
      try {
        const enhancedImageBase64 = await enhancedPromise;
        const response = await universalApiFetch('/api/ocr/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64,
            enhancedImageBase64: enhancedImageBase64 || undefined,
            mode: 'reading',
            previousReading: prev,
            meterSerial: meterSerial || '',
          }),
        });

        if (response.ok) {
          const data = await response.json().catch(() => ({}));
          const cv = await cvPromise;
          const fusedQuality = fuseServerAndClientQuality(cv?.quality, data?.imageAssessment);

          if (data && data.success && data.readingValue !== null && data.readingValue !== undefined && !data.isOfflineFallback) {
            const rawVal = String(data.odometerFormatted || data.readingValue).replace(/\D/g, '');
            if (/^\d{1,5}$/.test(rawVal)) {
              const readingVal = Math.min(99999, Math.max(0, parseInt(rawVal, 10)));
              const formatted5 = String(readingVal).padStart(5, '0');
              return {
                success: true,
                status: 'SUCCESS',
                readingValue: readingVal,
                odometerFormatted: formatted5,
                confidence: Number(data.confidence) || 0.94,
                digits: formatted5.split(''),
                meterSerialDetected: data.meterSerialDetected || meterSerial || '',
                meterCondition: data.meterCondition || 'Normal',
                potentialLeak: !!data.potentialLeak,
                notes: data.notes || fusedQuality?.guidanceMessage || 'Verified from camera image.',
                source: data.source || 'camera_vision_ocr',
                message: `Detected reading: ${formatted5} cu.m.`,
                detectedObjects:
                  Array.isArray(data.detectedObjects) && data.detectedObjects.length > 0
                    ? data.detectedObjects
                    : cv?.objects || [],
                qualityReport: fusedQuality,
              };
            }
          }

          if (
            data &&
            (data.status === 'REJECTED_INVALID_READING' ||
              data.status === 'REJECTED_BLURRY' ||
              data.status === 'REJECTED_NO_5_DIGITS')
          ) {
            serverExplicitlyRejected = true;
            serverRejectResult = {
              success: false,
              status: data.status,
              readingValue: 0,
              odometerFormatted: '-----',
              confidence: 0,
              digits: ['-', '-', '-', '-', '-'],
              meterSerialDetected: meterSerial || '',
              meterCondition:
                data.status === 'REJECTED_INVALID_READING'
                  ? 'Invalid Reading'
                  : data.status === 'REJECTED_BLURRY'
                  ? 'Blurry Capture'
                  : 'Unclear Dial',
              potentialLeak: false,
              notes: data.notes || fusedQuality?.guidanceMessage,
              source: data.source || 'camera_vision_ocr',
              message:
                data.message ||
                (data.status === 'REJECTED_INVALID_READING'
                  ? `Detected reading is less than previous record (${formatOdometerReading(prev)} cu.m.). Please check meter.`
                  : data.status === 'REJECTED_BLURRY'
                  ? 'Meter dial is too blurry to verify all 5 digits reliably (no assumed digits). Hold steady and retake.'
                  : 'Could not verify 5 whole-number odometer wheels. Retake with clear alignment or enter manually.'),
              detectedObjects:
                Array.isArray(data.detectedObjects) && data.detectedObjects.length > 0
                  ? data.detectedObjects
                  : cv?.objects || [],
              qualityReport: fusedQuality,
            };
          }
        }
      } catch (err) {
        console.warn('Camera OCR recognition network note:', err);
      }
    }

    // If server Vision already ran on BOTH original + deblurred frames and explicitly rejected
    // (invalid reading, blurry, or missing 5 digits), return that exact rejection with zero guessing.
    if (serverExplicitlyRejected && serverRejectResult) {
      return serverRejectResult;
    }

    // 2. Client-Side Offline Detection (Native TextDetector + Deblurred Adaptive Tesseract)
    const cv = await cvPromise;
    try {
      const clientVal = await this.clientDetectDigits(imageBase64, prev);
      if (clientVal !== null) {
        const formatted5 = formatOdometerReading(clientVal);
        return {
          success: true,
          status: 'SUCCESS',
          readingValue: clientVal,
          odometerFormatted: formatted5,
          confidence: 0.93,
          digits: formatted5.split(''),
          meterSerialDetected: meterSerial || '',
          meterCondition: 'Normal',
          potentialLeak: false,
          notes: 'Verified via device optical vision sensor.',
          source: 'device_optical_ocr',
          message: `Auto-identified: ${formatted5} cu.m. (Optical Vision)`,
          detectedObjects: cv?.objects || [],
          qualityReport: cv?.quality || null,
        };
      }

      const tessMeter = await RealTimeScanner.recognizeMeterFromDataUrl(imageBase64, prev);
      if (tessMeter) {
        return {
          success: true,
          status: 'SUCCESS',
          readingValue: tessMeter.readingValue,
          odometerFormatted: tessMeter.formatted5Digits,
          confidence: tessMeter.confidence,
          digits: tessMeter.digits,
          meterSerialDetected: meterSerial || '',
          meterCondition: 'Normal',
          potentialLeak: false,
          notes: 'Verified via deblurred on-device odometer OCR.',
          source: tessMeter.source,
          message: `Auto-identified: ${tessMeter.formatted5Digits} cu.m. (On-Device OCR)`,
          detectedObjects: cv?.objects || [],
          qualityReport: cv?.quality || null,
        };
      }
    } catch {}

    // 3. ZERO-ASSUMPTION FAIL-SAFE: Never return success:true or auto-populate `previousReading`!
    const isBlurry = Boolean(cv?.quality && (cv.quality.isBlurry || cv.quality.laplacianVariance < 32));
    return {
      success: false,
      status: isBlurry ? 'REJECTED_BLURRY' : 'FAIL_SAFE_MANUAL_REQUIRED',
      readingValue: 0,
      odometerFormatted: '-----',
      confidence: 0,
      digits: ['-', '-', '-', '-', '-'],
      meterSerialDetected: meterSerial || '',
      meterCondition: isBlurry ? 'Blurry Capture' : 'Unverified Dial',
      potentialLeak: false,
      notes: cv?.quality?.guidanceMessage || 'No 5-digit odometer reading verified.',
      source: isBlurry ? 'cv_blur_detector' : 'fail_safe_zero_assumption',
      message: isBlurry
        ? 'Photo is too blurry to verify all 5 digits reliably (no assumed reading filled). Hold camera steady, tap viewfinder to focus, or enter manually.'
        : 'Could not clearly verify all 5 odometer digits (no assumed reading filled). Retake with better alignment or tap "Enter Manually".',
      detectedObjects: cv?.objects || [],
      qualityReport: cv?.quality || null,
    };
  }
}
