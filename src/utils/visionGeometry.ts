// Pure geometry, coordinate projection, image-quality fusion, and number extraction utilities
// for Real-Time Object Detection, OCR, and Camera Guidance.

import type { DetectedObjectBox, ImageQualityReport } from '../services/visionAnalysisService';

export interface ProjectedBox {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  visible: boolean;
  labelPlacement: 'above' | 'inside-top' | 'below';
  labelAlign: 'left' | 'right';
}

export interface ServerImageAssessment {
  isBlurry?: boolean;
  lighting?: 'good' | 'too_dark' | 'glare' | 'low_contrast' | string;
  properlyPositioned?: boolean;
  guidance?: string;
}

export interface StructuredNumberCandidate {
  value: string;
  label: string;
  category: 'odometer' | 'decimal' | 'reference' | 'number';
}

/**
 * Projects normalized 0..1 coordinates from the raw camera video frame into the visible
 * CSS `object-cover` container viewport (also accounting for CSS `scale(zoom)` centered transform).
 */
export function projectBoxForObjectCover(
  box: Pick<DetectedObjectBox, 'x' | 'y' | 'width' | 'height'>,
  mediaWidth: number,
  mediaHeight: number,
  containerWidth: number,
  containerHeight: number,
  zoom: number = 1
): ProjectedBox {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;

  // Fallback to direct normalized mapping if container/media dimensions are not yet measured
  if (
    !Number.isFinite(mediaWidth) ||
    !Number.isFinite(mediaHeight) ||
    !Number.isFinite(containerWidth) ||
    !Number.isFinite(containerHeight) ||
    mediaWidth <= 0 ||
    mediaHeight <= 0 ||
    containerWidth <= 0 ||
    containerHeight <= 0
  ) {
    return clampProjectedRect(
      0.5 + (box.x - 0.5) * safeZoom,
      0.5 + (box.y - 0.5) * safeZoom,
      box.width * safeZoom,
      box.height * safeZoom
    );
  }

  // `object-cover` scales uniformly so the video fills the entire container, cropping overflow equally on both sides.
  const baseScale = Math.max(containerWidth / mediaWidth, containerHeight / mediaHeight);
  const renderedWidth = mediaWidth * baseScale;
  const renderedHeight = mediaHeight * baseScale;

  // Offset of the rendered video's top-left corner relative to the container's top-left (negative or 0)
  const offsetX = (containerWidth - renderedWidth) / 2;
  const offsetY = (containerHeight - renderedHeight) / 2;

  // Map raw normalized box corners into unzoomed container normalized coordinates (0..1)
  const unzoomedX0 = (offsetX + box.x * renderedWidth) / containerWidth;
  const unzoomedY0 = (offsetY + box.y * renderedHeight) / containerHeight;
  const unzoomedX1 = (offsetX + (box.x + box.width) * renderedWidth) / containerWidth;
  const unzoomedY1 = (offsetY + (box.y + box.height) * renderedHeight) / containerHeight;

  // Apply centered CSS scale(zoom)
  const zoomedX0 = 0.5 + (unzoomedX0 - 0.5) * safeZoom;
  const zoomedY0 = 0.5 + (unzoomedY0 - 0.5) * safeZoom;
  const zoomedX1 = 0.5 + (unzoomedX1 - 0.5) * safeZoom;
  const zoomedY1 = 0.5 + (unzoomedY1 - 0.5) * safeZoom;

  return clampProjectedRect(zoomedX0, zoomedY0, zoomedX1 - zoomedX0, zoomedY1 - zoomedY0);
}

/**
 * Clamps a normalized rectangle to visible viewport bounds and computes safe non-clipping label placement.
 */
export function clampProjectedRect(
  x: number,
  y: number,
  width: number,
  height: number
): ProjectedBox {
  const x0 = Math.max(0, Math.min(1, x));
  const y0 = Math.max(0, Math.min(1, y));
  const x1 = Math.max(0, Math.min(1, x + width));
  const y1 = Math.max(0, Math.min(1, y + height));

  const clampedW = x1 - x0;
  const clampedH = y1 - y0;
  const visible = clampedW >= 0.025 && clampedH >= 0.025;

  const leftPct = Number((x0 * 100).toFixed(2));
  const topPct = Number((y0 * 100).toFixed(2));
  const widthPct = Number(Math.max(0, Math.min(100 - leftPct, clampedW * 100)).toFixed(2));
  const heightPct = Number(Math.max(0, Math.min(100 - topPct, clampedH * 100)).toFixed(2));

  // If the box sits near the top edge (< 12%), place the label inside the top border so it never clips!
  // If the box is both near top and very short, place it below the box.
  let labelPlacement: ProjectedBox['labelPlacement'] = 'above';
  if (topPct < 12) {
    labelPlacement = heightPct < 14 && topPct + heightPct < 86 ? 'below' : 'inside-top';
  }

  const labelAlign: ProjectedBox['labelAlign'] = leftPct > 62 ? 'right' : 'left';

  return {
    leftPct,
    topPct,
    widthPct,
    heightPct,
    visible,
    labelPlacement,
    labelAlign,
  };
}

/**
 * Validates whether a 5-digit odometer reading candidate is sequentially valid against a previous baseline,
 * including mechanical 5-digit rollover (e.g., 99980 -> 00015).
 */
export function validateOdometerCandidate(
  candidate: number,
  previousReading: number = 0
): { isValid: boolean; isRollover: boolean; consumption: number } {
  if (!Number.isFinite(candidate) || candidate < 0 || candidate > 99999) {
    return { isValid: false, isRollover: false, consumption: 0 };
  }
  const prev = Math.max(0, Math.floor(previousReading || 0));
  const curr = Math.floor(candidate);

  if (prev === 0 || curr >= prev) {
    return { isValid: true, isRollover: false, consumption: curr - prev };
  }

  // Mechanical 5-digit rollover: meter crossed 99999 -> 00000
  if (prev >= 90000 && curr < 10000) {
    const rolloverConsumption = 100000 - prev + curr;
    if (rolloverConsumption >= 0 && rolloverConsumption <= 20000) {
      return { isValid: true, isRollover: true, consumption: rolloverConsumption };
    }
  }

  return { isValid: false, isRollover: false, consumption: 0 };
}

/**
 * Extracts and categorizes numbers (5-digit meter registers, decimals/measurements, references/dates, integers)
 * from OCR text across meters, documents, receipts, and physical labels.
 */
export function extractStructuredNumbers(text: string): StructuredNumberCandidate[] {
  if (!text) return [];
  const regex = /\b\d+(?:[.,:/-]\d+)*\b/g;
  const matches = text.match(regex) || [];
  const seen = new Set<string>();
  const results: StructuredNumberCandidate[] = [];

  for (const raw of matches) {
    const value = raw.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);

    const digitsOnly = value.replace(/\D/g, '');
    if (/^\d{5}$/.test(value)) {
      results.push({ value, label: '5-Digit Register / Code', category: 'odometer' });
    } else if (/^\d+\.\d+$/.test(value) || /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value)) {
      results.push({ value, label: 'Decimal / Amount', category: 'decimal' });
    } else if (value.includes('-') || value.includes('/') || value.includes(':')) {
      results.push({ value, label: 'Reference / Date / Serial', category: 'reference' });
    } else if (digitsOnly.length >= 6) {
      results.push({ value, label: 'Serial / Account ID', category: 'reference' });
    } else {
      results.push({ value, label: 'Detected Number', category: 'number' });
    }
  }

  return results;
}

/**
 * Fuses server Vision AI image assessment with local pixel-level CV quality metrics
 * so neither blurry/glare server warnings nor local Laplacian/luminance telemetry are lost.
 */
export function fuseServerAndClientQuality(
  clientQuality: ImageQualityReport | null | undefined,
  serverAssessment: ServerImageAssessment | null | undefined
): ImageQualityReport | null {
  if (!clientQuality && !serverAssessment) return null;

  if (!clientQuality && serverAssessment) {
    const isBlurry = Boolean(serverAssessment.isBlurry);
    const lightingRaw = String(serverAssessment.lighting || 'good').toLowerCase();
    const lightingState: ImageQualityReport['lightingState'] =
      lightingRaw === 'too_dark'
        ? 'TOO_DARK'
        : lightingRaw === 'glare' || lightingRaw === 'overexposed'
        ? 'GLARE_OVEREXPOSED'
        : lightingRaw === 'low_contrast'
        ? 'LOW_CONTRAST'
        : 'GOOD';
    const properlyPositioned = serverAssessment.properlyPositioned !== false;
    const qualityScore = Math.max(
      20,
      100 - (isBlurry ? 38 : 0) - (lightingState !== 'GOOD' ? 22 : 0) - (properlyPositioned ? 0 : 18)
    );
    return {
      qualityScore,
      sharpnessScore: isBlurry ? 28 : 86,
      laplacianVariance: isBlurry ? 22 : 160,
      isBlurry,
      focusState: isBlurry ? 'BLURRY' : 'SHARP',
      brightnessScore: lightingState === 'TOO_DARK' ? 42 : lightingState === 'GLARE_OVEREXPOSED' ? 232 : 132,
      contrastScore: lightingState === 'LOW_CONTRAST' ? 32 : 78,
      glareRatio: lightingState === 'GLARE_OVEREXPOSED' ? 0.28 : 0.02,
      darkRatio: lightingState === 'TOO_DARK' ? 0.68 : 0.08,
      lightingState,
      boundaryClarity: isBlurry ? 38 : 82,
      alignmentStatus: isBlurry ? 'HOLD_STEADY' : properlyPositioned ? 'ALIGNED' : 'CENTER_TARGET',
      positioningScore: properlyPositioned ? 88 : 48,
      isProperlyPositioned: properlyPositioned && !isBlurry,
      guidanceMessage:
        serverAssessment.guidance ||
        (isBlurry
          ? 'Photo is blurry — hold steady and retake.'
          : properlyPositioned
          ? 'Target clear and properly positioned.'
          : 'Center the target inside the scanning frame.'),
      guidanceCue: isBlurry
        ? 'HOLD_STEADY'
        : lightingState !== 'GOOD'
        ? 'ADJUST_LIGHT'
        : properlyPositioned
        ? 'READY'
        : 'REPOSITION',
    };
  }

  const base = clientQuality!;
  if (!serverAssessment) return base;

  const mergedBlurry = base.isBlurry || Boolean(serverAssessment.isBlurry);
  const lightingRaw = String(serverAssessment.lighting || '').toLowerCase();
  let mergedLighting = base.lightingState;
  if (mergedLighting === 'GOOD' && lightingRaw && lightingRaw !== 'good') {
    if (lightingRaw === 'too_dark') mergedLighting = 'TOO_DARK';
    else if (lightingRaw === 'glare' || lightingRaw === 'overexposed') mergedLighting = 'GLARE_OVEREXPOSED';
    else if (lightingRaw === 'low_contrast') mergedLighting = 'LOW_CONTRAST';
  }

  const serverSaysMisaligned = serverAssessment.properlyPositioned === false;
  const mergedPositioned = base.isProperlyPositioned && !serverSaysMisaligned && !mergedBlurry;

  let mergedScore = base.qualityScore;
  if (serverAssessment.isBlurry && !base.isBlurry) {
    mergedScore = Math.min(mergedScore, 48);
  }
  if (mergedLighting !== base.lightingState) {
    mergedScore = Math.max(15, mergedScore - 16);
  }
  if (serverSaysMisaligned && base.isProperlyPositioned) {
    mergedScore = Math.max(20, mergedScore - 12);
  }

  const mergedCue: ImageQualityReport['guidanceCue'] =
    mergedLighting === 'TOO_DARK' || mergedLighting === 'GLARE_OVEREXPOSED'
      ? 'ADJUST_LIGHT'
      : mergedBlurry
      ? 'HOLD_STEADY'
      : !mergedPositioned
      ? 'REPOSITION'
      : 'READY';

  return {
    ...base,
    qualityScore: Math.round(mergedScore),
    isBlurry: mergedBlurry,
    focusState: mergedBlurry ? 'BLURRY' : base.focusState,
    lightingState: mergedLighting,
    alignmentStatus: mergedBlurry
      ? 'HOLD_STEADY'
      : serverSaysMisaligned
      ? 'CENTER_TARGET'
      : base.alignmentStatus,
    isProperlyPositioned: mergedPositioned,
    guidanceCue: mergedCue,
    guidanceMessage:
      serverAssessment.guidance && (mergedBlurry || serverSaysMisaligned || mergedLighting !== 'GOOD')
        ? serverAssessment.guidance
        : base.guidanceMessage,
  };
}
