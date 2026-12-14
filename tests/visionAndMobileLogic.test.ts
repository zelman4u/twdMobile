import test from 'node:test';
import assert from 'node:assert/strict';
import {
  projectBoxForObjectCover,
  clampProjectedRect,
  validateOdometerCandidate,
  extractStructuredNumbers,
  fuseServerAndClientQuality,
} from '../src/utils/visionGeometry';
import { VisionAnalysisService } from '../src/services/visionAnalysisService';
import { CalculationService } from '../src/services/calculationService';
import {
  isConsumerStatusActive,
  formatConsumerStatusLabel,
  isSyncedOrApprovedReading,
  isPendingSyncReading,
  resolveActiveBaseline,
  computeRouteSummaryMetrics,
  formatFriendlyTimestamp,
} from '../src/services/moduleConsistency';

function createRgbaFrame(
  width: number,
  height: number,
  bgLuma: number
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    buf[idx] = bgLuma;
    buf[idx + 1] = bgLuma;
    buf[idx + 2] = bgLuma;
    buf[idx + 3] = 255;
  }
  return buf;
}

function drawRect(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  luma: number
): void {
  const sx = Math.max(0, Math.floor(x0));
  const sy = Math.max(0, Math.floor(y0));
  const ex = Math.min(width, Math.ceil(x1));
  const ey = Math.min(height, Math.ceil(y1));
  for (let y = sy; y < ey; y++) {
    for (let x = sx; x < ex; x++) {
      const idx = (y * width + x) * 4;
      buf[idx] = luma;
      buf[idx + 1] = luma;
      buf[idx + 2] = luma;
      buf[idx + 3] = 255;
    }
  }
}

function drawSharpTargetMeter(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  cxNorm: number,
  cyNorm: number,
  wNorm: number,
  hNorm: number
): void {
  const x0 = Math.round((cxNorm - wNorm / 2) * width);
  const y0 = Math.round((cyNorm - hNorm / 2) * height);
  const x1 = Math.round((cxNorm + wNorm / 2) * width);
  const y1 = Math.round((cyNorm + hNorm / 2) * height);

  // High-contrast outer bezel & inner white dial window
  drawRect(buf, width, height, x0, y0, x1, y1, 20);
  drawRect(buf, width, height, x0 + 4, y0 + 4, x1 - 4, y1 - 4, 235);

  // Crisp alternating dark/light digit strokes inside the dial to simulate sharp odometer numbers
  const innerW = Math.max(10, x1 - x0 - 16);
  const innerH = Math.max(8, y1 - y0 - 16);
  const stepX = Math.max(3, Math.floor(innerW / 12));
  for (let i = 0; i < 10; i++) {
    const bx0 = x0 + 8 + i * stepX;
    const bx1 = bx0 + Math.max(2, Math.floor(stepX * 0.55));
    const by0 = y0 + 8 + (i % 2 === 0 ? 0 : 2);
    const by1 = y0 + 8 + innerH - (i % 2 === 0 ? 2 : 0);
    drawRect(buf, width, height, bx0, by0, bx1, by1, 18);
    // Mid horizontal bar
    const midY = Math.floor((by0 + by1) / 2);
    drawRect(buf, width, height, bx0, midY, bx1 + 2, midY + 2, 240);
  }
}

test('projectBoxForObjectCover accurately projects 16:9 video into 4:3 container and scales zoom', () => {
  // 16:9 video (1920x1080) inside 4:3 container (400x300):
  // baseScale = max(400/1920, 300/1080) = 300/1080 = 0.27778
  // renderedWidth = 533.33, offsetX = (400 - 533.33)/2 = -66.67 (1/6 of renderedWidth cropped on each side)
  const centerBox = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
  const p1x = projectBoxForObjectCover(centerBox, 1920, 1080, 400, 300, 1);

  assert.equal(p1x.visible, true);
  assert.ok(Math.abs(p1x.topPct - 25) < 0.2, `Expected topPct ~25, got ${p1x.topPct}`);
  assert.ok(Math.abs(p1x.heightPct - 50) < 0.2, `Expected heightPct ~50, got ${p1x.heightPct}`);
  // Horizontal box widens from 50% of video to 50% * (533.33/400) = 66.67% of container
  assert.ok(Math.abs(p1x.widthPct - 66.67) < 0.3, `Expected widthPct ~66.67, got ${p1x.widthPct}`);
  assert.ok(Math.abs(p1x.leftPct - 16.67) < 0.3, `Expected leftPct ~16.67, got ${p1x.leftPct}`);

  // At 2x zoom, a smaller centered box doubles in visible width & height
  const smallBox = { x: 0.4, y: 0.4, width: 0.2, height: 0.2 };
  const z1 = projectBoxForObjectCover(smallBox, 1280, 720, 400, 300, 1);
  const z2 = projectBoxForObjectCover(smallBox, 1280, 720, 400, 300, 2);
  assert.ok(Math.abs(z2.heightPct - z1.heightPct * 2) < 0.3);
  assert.ok(Math.abs(z2.widthPct - z1.widthPct * 2) < 0.3);

  // Box located far inside the cropped-off left margin of 16:9 video becomes invisible
  const croppedOff = projectBoxForObjectCover(
    { x: 0.01, y: 0.4, width: 0.05, height: 0.2 },
    1920,
    1080,
    400,
    300,
    1
  );
  assert.equal(croppedOff.visible, false);
});

test('clampProjectedRect flips labels cleanly at top and right viewport edges', () => {
  const topTall = clampProjectedRect(0.1, 0.02, 0.3, 0.3);
  assert.equal(topTall.labelPlacement, 'inside-top');
  assert.equal(topTall.labelAlign, 'left');

  const topShort = clampProjectedRect(0.2, 0.03, 0.25, 0.08);
  assert.equal(topShort.labelPlacement, 'below');

  const rightEdge = clampProjectedRect(0.75, 0.4, 0.22, 0.2);
  assert.equal(rightEdge.labelPlacement, 'above');
  assert.equal(rightEdge.labelAlign, 'right');

  const outOfBounds = clampProjectedRect(-0.5, 0.2, 0.2, 0.2);
  assert.equal(outOfBounds.visible, false);
});

test('VisionAnalysisService.analyzeRgbaBuffer detects sharp centered target, blur, darkness, glare, and off-center objects', () => {
  const W = 240;
  const H = 180;

  // 1. Sharp centered meter target on balanced gray background
  const sharpFrame = createRgbaFrame(W, H, 132);
  drawSharpTargetMeter(sharpFrame, W, H, 0.5, 0.5, 0.52, 0.28);
  const sharpRes = VisionAnalysisService.analyzeRgbaBuffer(sharpFrame, W, H, 'meter');
  assert.equal(sharpRes.quality.isBlurry, false);
  assert.equal(sharpRes.quality.lightingState, 'GOOD');
  assert.ok(sharpRes.boxes.length >= 1, 'Expected at least 1 detected object bounding box');
  assert.ok(sharpRes.quality.sharpnessScore >= 40, `Expected high sharpness, got ${sharpRes.quality.sharpnessScore}`);

  // 2. Uniform / blurry frame with no crisp edges
  const blurryFrame = createRgbaFrame(W, H, 128);
  const blurryRes = VisionAnalysisService.analyzeRgbaBuffer(blurryFrame, W, H, 'universal');
  assert.equal(blurryRes.quality.isBlurry, true);
  assert.equal(blurryRes.quality.focusState, 'BLURRY');

  // 3. Very dark frame
  const darkFrame = createRgbaFrame(W, H, 18);
  const darkRes = VisionAnalysisService.analyzeRgbaBuffer(darkFrame, W, H, 'meter');
  assert.equal(darkRes.quality.lightingState, 'TOO_DARK');
  assert.equal(darkRes.quality.guidanceCue, 'ADJUST_LIGHT');

  // 4. Glare / overexposed frame
  const glareFrame = createRgbaFrame(W, H, 250);
  const glareRes = VisionAnalysisService.analyzeRgbaBuffer(glareFrame, W, H, 'meter');
  assert.equal(glareRes.quality.lightingState, 'GLARE_OVEREXPOSED');
  assert.equal(glareRes.quality.guidanceCue, 'ADJUST_LIGHT');

  // 5. Sharp object positioned far in the top-left corner -> prompts centering
  const offCenterFrame = createRgbaFrame(W, H, 130);
  drawSharpTargetMeter(offCenterFrame, W, H, 0.18, 0.2, 0.24, 0.18);
  const offCenterRes = VisionAnalysisService.analyzeRgbaBuffer(offCenterFrame, W, H, 'meter');
  assert.ok(offCenterRes.boxes.length >= 1);
  assert.equal(offCenterRes.quality.isProperlyPositioned, false);
});

test('fuseServerAndClientQuality merges server blur/glare/misalignment warnings with local CV telemetry', () => {
  const W = 240;
  const H = 180;
  const sharpFrame = createRgbaFrame(W, H, 132);
  drawSharpTargetMeter(sharpFrame, W, H, 0.5, 0.5, 0.52, 0.28);
  const { quality: clientQ } = VisionAnalysisService.analyzeRgbaBuffer(sharpFrame, W, H, 'meter');

  const fused = fuseServerAndClientQuality(clientQ, {
    isBlurry: true,
    lighting: 'glare',
    properlyPositioned: false,
    guidance: 'Tilt phone slightly to remove glare on meter glass.',
  });

  assert.ok(fused);
  assert.equal(fused.isBlurry, true);
  assert.equal(fused.focusState, 'BLURRY');
  assert.equal(fused.lightingState, 'GLARE_OVEREXPOSED');
  assert.equal(fused.isProperlyPositioned, false);
  assert.equal(fused.laplacianVariance, clientQ.laplacianVariance);
  assert.match(fused.guidanceMessage, /glare/i);
});

test('extractStructuredNumbers and validateOdometerCandidate parse documents and 5-digit rollovers accurately', () => {
  const extracted = extractStructuredNumbers(
    'TWD WATER BILL Ref 011-102-056 Reading 00452 Amount 1,245.50 Serial 98765432 Qty 12'
  );
  const values = extracted.map((c) => c.value);
  assert.ok(values.includes('011-102-056'));
  assert.ok(values.includes('00452'));
  assert.ok(values.includes('1,245.50'));
  assert.ok(values.includes('98765432'));
  assert.equal(extracted.find((c) => c.value === '00452')?.category, 'odometer');
  assert.equal(extracted.find((c) => c.value === '1,245.50')?.category, 'decimal');
  assert.equal(extracted.find((c) => c.value === '011-102-056')?.category, 'reference');

  // Normal reading
  const normal = validateOdometerCandidate(1245, 1200);
  assert.deepEqual(normal, { isValid: true, isRollover: false, consumption: 45 });

  // Valid 5-digit mechanical rollover: 99980 -> 00015 = 35 cu.m
  const rollover = validateOdometerCandidate(15, 99980);
  assert.deepEqual(rollover, { isValid: true, isRollover: true, consumption: 35 });

  // Invalid backward reading
  const backward = validateOdometerCandidate(1150, 1200);
  assert.equal(backward.isValid, false);
});

test('CalculationService validates 5-digit rollover and computes LWUA water bills consistently', () => {
  const rolloverCalc = CalculationService.calculateConsumption(99980, 15);
  assert.equal(rolloverCalc.isValid, true);
  assert.equal(rolloverCalc.isRollover, true);
  assert.equal(rolloverCalc.consumption, 35);

  const backwardCalc = CalculationService.calculateConsumption(4400, 4350);
  assert.equal(backwardCalc.isValid, false);

  const residentialBill = CalculationService.calculateWaterBill('Residential', 1000, 1025);
  assert.equal(residentialBill.consumption, 25);
  assert.ok(residentialBill.totalAmountDue > 0);
  assert.ok(residentialBill.breakdown.length >= 2);
});

test('moduleConsistency normalizes consumer statuses case-insensitively and classifies synced vs approved readings', () => {
  // Lowercase 'active' from Central Portal must evaluate active and render title-cased
  assert.equal(isConsumerStatusActive('active'), true);
  assert.equal(isConsumerStatusActive('Active'), true);
  assert.equal(isConsumerStatusActive('Disconnected'), false);
  assert.equal(formatConsumerStatusLabel('active'), 'Active');
  assert.equal(formatConsumerStatusLabel('inactive'), 'Disconnected');

  // Approved readings remain included in Synced tab alongside SYNCED readings; rejected and pending are excluded
  assert.equal(isSyncedOrApprovedReading({ status: 'SYNCED', approvalStatus: 'pending_approval' }), true);
  assert.equal(isSyncedOrApprovedReading({ status: 'APPROVED', approvalStatus: 'approved' }), true);
  assert.equal(isSyncedOrApprovedReading({ status: 'PENDING_SYNC', approvalStatus: 'pending_approval' }), false);
  assert.equal(isSyncedOrApprovedReading({ status: 'REJECTED', approvalStatus: 'rejected' }), false);
  assert.equal(isPendingSyncReading({ status: 'PENDING_SYNC' }), true);
});

test('moduleConsistency.resolveActiveBaseline ignores rejected readings and computeRouteSummaryMetrics matches across screens', () => {
  // Rejected currentMonthReading must NEVER poison next baseline
  const baselineWithRejected = resolveActiveBaseline({
    previousReading: 120,
    previousReadingDate: '2026-10-25',
    previousConsumption: 15,
    currentMonthReading: {
      id: 'R-BAD',
      consumerId: 'C1',
      accountNumber: '01-001',
      consumerName: 'Test',
      meterSerial: 'M-1',
      previousReading: 120,
      currentReading: 9999,
      consumption: 9879,
      readingDate: '2026-11-25',
      readingTime: '10:00 AM',
      meterCondition: 'NORMAL',
      gpsCoordinates: { lat: 8.5, lng: 124.7 },
      readerId: 'R1',
      readerName: 'Reader',
      status: 'REJECTED',
      approvalStatus: 'rejected',
      isAnomaly: true,
      category: 'Residential',
      barangay: 'Poblacion',
      routeCode: 'R-01',
      billCalculation: CalculationService.calculateWaterBill('Residential', 120, 9999),
    },
  });
  assert.equal(baselineWithRejected.baselineValue, 120);
  assert.equal(baselineWithRejected.source, 'consumerRecord');

  // Valid history reading takes precedence
  const baselineFromHistory = resolveActiveBaseline(
    { previousReading: 120, previousReadingDate: '2026-10-25' },
    { currentReading: 145, readingDate: '2026-11-25', consumption: 25, status: 'APPROVED', approvalStatus: 'approved' }
  );
  assert.equal(baselineFromHistory.baselineValue, 145);
  assert.equal(baselineFromHistory.source, 'history');

  // Consistent summary metrics across Dashboard, Consumers, Sync Queue, History, Updates
  const metrics = computeRouteSummaryMetrics(
    [{ isReadThisMonth: true }, { isReadThisMonth: false }, { isReadThisMonth: false }],
    [
      { status: 'PENDING_SYNC', approvalStatus: 'pending_approval', isAnomaly: false },
      { status: 'SYNCED', approvalStatus: 'pending_approval', isAnomaly: false },
      { status: 'APPROVED', approvalStatus: 'approved', isAnomaly: false },
    ]
  );
  assert.equal(metrics.totalConsumers, 3);
  assert.equal(metrics.readCount, 1);
  assert.equal(metrics.unreadCount, 2);
  assert.equal(metrics.pendingSyncCount, 1);
  assert.equal(metrics.syncedOrApprovedCount, 2);
  assert.equal(metrics.approvedCount, 1);
  assert.equal(metrics.pendingApprovalCount, 2);

  // Human-readable timestamp instead of raw ISO UTC string
  const friendly = formatFriendlyTimestamp('2026-12-08T09:27:56.300Z');
  assert.ok(!friendly.includes('T09:27:56.300Z'), `Expected human-readable timestamp, got ${friendly}`);
});

test('screenMotion resolves directional transitions and enforces compositor-only reduced-motion specs', async () => {
  const { resolveScreenTransition, getScreenMotionSpec } = await import('../src/services/screenMotion');

  // Lateral bottom-tab rail navigation
  assert.equal(resolveScreenTransition('dashboard', 'consumers'), 'tab-right');
  assert.equal(resolveScreenTransition('consumers', 'batch_submission'), 'tab-right');
  assert.equal(resolveScreenTransition('debug', 'history'), 'tab-left');
  assert.equal(resolveScreenTransition('history', 'dashboard'), 'tab-left');

  // Hierarchical drill-in push / pop-back
  assert.equal(resolveScreenTransition('landing', 'login'), 'push');
  assert.equal(resolveScreenTransition('login', 'landing'), 'pop');
  assert.equal(resolveScreenTransition('consumers', 'consumer_details'), 'push');
  assert.equal(resolveScreenTransition('consumer_details', 'reading_entry'), 'push');
  assert.equal(resolveScreenTransition('reading_entry', 'consumer_details'), 'pop');
  assert.equal(resolveScreenTransition('consumer_details', 'consumers'), 'pop');

  // Camera capture sheet modal-up / modal-down
  assert.equal(resolveScreenTransition('dashboard', 'scan_meter'), 'modal-up');
  assert.equal(resolveScreenTransition('reading_entry', 'scan_meter'), 'modal-up');
  assert.equal(resolveScreenTransition('scan_meter', 'reading_entry'), 'modal-down');
  assert.equal(resolveScreenTransition('scan_meter', 'dashboard'), 'modal-down');

  // Same screen or initial boot falls back cleanly to fade
  assert.equal(resolveScreenTransition(null, 'dashboard'), 'fade');
  assert.equal(resolveScreenTransition('dashboard', 'dashboard'), 'fade');

  // Motion specs use strictly compositor-only properties (opacity, x, y, scale) and snappy durations
  const allowedKeys = new Set(['opacity', 'x', 'y', 'scale']);
  const kinds = ['tab-right', 'tab-left', 'push', 'pop', 'modal-up', 'modal-down', 'fade'] as const;
  for (const kind of kinds) {
    const spec = getScreenMotionSpec(kind, false);
    assert.ok(spec.enterDuration > 0 && spec.enterDuration <= 0.25, `Enter duration too slow for ${kind}`);
    assert.ok(spec.exitDuration > 0 && spec.exitDuration <= 0.15, `Exit duration too slow for ${kind}`);
    for (const key of [
      ...Object.keys(spec.initial),
      ...Object.keys(spec.animate),
      ...Object.keys(spec.exit),
    ]) {
      assert.ok(allowedKeys.has(key), `Non-compositor property "${key}" used in ${kind}`);
    }

    const reduced = getScreenMotionSpec(kind, true);
    assert.equal(reduced.enterDuration, 0);
    assert.equal(reduced.exitDuration, 0);
    assert.equal(reduced.initial.opacity, 1);
  }
});

test('imageEnhancement deblurs soft meter frames, handles uneven shadows via adaptive threshold, and computes zoom-aware crops', async () => {
  const {
    computeZoomAwareCropRect,
    computeRgbaSharpness,
    unsharpMaskAndNormalizeRgba,
    adaptiveThresholdRgba,
  } = await import('../src/utils/imageEnhancement');

  // 1. Zoom-aware crop at 2x zoom extracts exact central 50% span
  const crop1x = computeZoomAwareCropRect(1280, 720, 1, { x: 0.1, y: 0.2, width: 0.8, height: 0.6 });
  assert.deepEqual(crop1x, { sx: 128, sy: 144, sw: 1024, sh: 432 });

  const crop2x = computeZoomAwareCropRect(1280, 720, 2, { x: 0, y: 0, width: 1, height: 1 });
  assert.deepEqual(crop2x, { sx: 320, sy: 180, sw: 640, sh: 360 });

  // 2. Soft/hazy low-contrast frame gains measurable Laplacian sharpness after non-destructive unsharpMaskAndNormalizeRgba
  const W = 120;
  const H = 80;
  const softFrame = createRgbaFrame(W, H, 138);
  drawRect(softFrame, W, H, 20, 20, 100, 60, 156);
  drawRect(softFrame, W, H, 30, 28, 42, 52, 118);
  drawRect(softFrame, W, H, 52, 28, 64, 52, 118);
  drawRect(softFrame, W, H, 74, 28, 86, 52, 118);

  const originalCopy = new Uint8ClampedArray(softFrame);
  const beforeSharp = computeRgbaSharpness(softFrame, W, H);
  const deblurred = unsharpMaskAndNormalizeRgba(softFrame, W, H, { sharpenAmount: 1.75 });
  const afterSharp = computeRgbaSharpness(deblurred, W, H);

  assert.deepEqual(softFrame, originalCopy, 'Original RGBA buffer must never be mutated in-place');
  assert.ok(afterSharp > beforeSharp * 3, `Expected deblurring to boost sharpness significantly (${beforeSharp} -> ${afterSharp})`);

  // 3. Adaptive local thresholding preserves dark digit strokes inside both bright and shadowed halves
  const shadowed = createRgbaFrame(W, H, 210);
  drawRect(shadowed, W, H, 0, 0, 60, H, 75); // Left half in deep shadow
  drawRect(shadowed, W, H, 22, 30, 30, 50, 30); // Dark digit stroke inside shadow
  drawRect(shadowed, W, H, 82, 30, 90, 50, 145); // Darker digit stroke inside bright glare
  const binarized = adaptiveThresholdRgba(shadowed, W, H, 9, 8);

  // Both strokes should binarize to black (0) while their immediate backgrounds stay white (255)
  assert.equal(binarized[(40 * W + 26) * 4], 0, 'Stroke in shadowed half should stay dark');
  assert.equal(binarized[(40 * W + 10) * 4], 255, 'Shadowed background should binarize light');
  assert.equal(binarized[(40 * W + 86) * 4], 0, 'Stroke in bright half should stay dark');
  assert.equal(binarized[(40 * W + 105) * 4], 255, 'Bright background should binarize light');

  // 4. White-on-black odometer isolator suppresses red decimal drums and rejects uniform blurry frames
  const { extractBlackOdometerRegion } = await import('../src/utils/imageEnhancement');
  const flatBlur = createRgbaFrame(200, 120, 90);
  assert.equal(extractBlackOdometerRegion(flatBlur, 200, 120), null, 'Uniform blurry image must return null');

  const dialW = 240;
  const dialH = 140;
  const dial = createRgbaFrame(dialW, dialH, 225);
  // 5 black drums (x: 30..150, y: 45..90) with white digit strokes inside
  drawRect(dial, dialW, dialH, 30, 45, 150, 90, 18);
  for (let d = 0; d < 5; d++) {
    drawRect(dial, dialW, dialH, 36 + d * 24, 52, 46 + d * 24, 83, 245);
  }
  // 3 red decimal drums immediately to the right (x: 154..214, y: 45..90)
  for (let y = 45; y < 90; y++) {
    for (let x = 154; x < 214; x++) {
      const i = (y * dialW + x) * 4;
      dial[i] = 175;
      dial[i + 1] = 28;
      dial[i + 2] = 28;
      dial[i + 3] = 255;
    }
  }
  const isolated = extractBlackOdometerRegion(dial, dialW, dialH);
  assert.ok(isolated !== null, 'Expected valid black-drum isolation');
  assert.ok(isolated.redPixelsSuppressed > 1500, 'Expected red decimal drum pixels to be detected & suppressed');
  assert.ok(isolated.width < 175, `Expected isolated crop to exclude red decimal wheels, got width ${isolated.width}`);
});

test('scanConsensus enforces zero-assumption tag matching and multi-frame dial/tag temporal agreement', async () => {
  const {
    matchConsumerByTagStrict,
    DialScanConsensusTracker,
    TagScanConsensusTracker,
  } = await import('../src/utils/scanConsensus');

  const consumers = [
    { id: 'c1', name: 'Stephen Curry', accountNumber: '01-101-001', meterNumber: 'MT-39837', meterSerial: 'SN-39837' },
    { id: 'c2', name: 'Maria Clara', accountNumber: '01-101-002', meterNumber: 'TAG-10482', meterSerial: 'SN-10482' },
    { id: 'c3', name: 'Jose Rizal', accountNumber: '01-101-003', meterNumber: 'TAG-20482', meterSerial: 'SN-20482' },
  ] as any[];

  // Generic labels and years must never match any consumer
  assert.equal(matchConsumerByTagStrict('TWD', consumers).consumer, null);
  assert.equal(matchConsumerByTagStrict('2026', consumers).consumer, null);
  assert.equal(matchConsumerByTagStrict('ISO4064', consumers).consumer, null);

  // Exact match resolves uniquely
  const exact = matchConsumerByTagStrict('MT-39837', consumers);
  assert.equal(exact.consumer?.id, 'c1');
  assert.equal(exact.matchQuality, 'exact');

  // Unique 5-digit suffix resolves cleanly even if prefix is slightly blurred
  const uniqueDigits = matchConsumerByTagStrict('39837', consumers);
  assert.equal(uniqueDigits.consumer?.id, 'c1');
  assert.equal(uniqueDigits.matchQuality, 'digits_unique');

  // Ambiguous partial digits matching multiple accounts MUST NOT assume the first consumer
  const ambiguous = matchConsumerByTagStrict('0482', consumers);
  assert.equal(ambiguous.consumer, null);
  assert.equal(ambiguous.matchQuality, 'none');

  const duplicatePool = [
    ...consumers,
    { id: 'c4', name: 'Dup Account', accountNumber: '01-101-004', meterNumber: 'MT-39837', meterSerial: 'SN-99999' },
  ] as any[];
  const dupMatch = matchConsumerByTagStrict('MT-39837', duplicatePool);
  assert.equal(dupMatch.consumer, null);
  assert.equal(dupMatch.matchQuality, 'ambiguous');
  assert.equal(dupMatch.ambiguousCount, 2);

  // DialScanConsensusTracker: rejects fluctuating digits, requires 2 identical sharp frames or 3 blurry frames
  const dialTracker = new DialScanConsensusTracker();
  const d1 = dialTracker.observe({ readingValue: 412, confidence: 0.94, isBlurry: false, timestamp: 1000 }, 390);
  assert.equal(d1.accepted, true);
  assert.equal(d1.locked, false);
  assert.equal(d1.consecutiveMatches, 1);

  // Fluctuating frame (489 instead of 412) MUST reset streak to 1 instead of locking!
  const dFluctuate = dialTracker.observe({ readingValue: 489, confidence: 0.95, isBlurry: false, timestamp: 1400 }, 390);
  assert.equal(dFluctuate.locked, false);
  assert.equal(dFluctuate.consecutiveMatches, 1);

  // Identical second sharp frame locks cleanly
  const dLock = dialTracker.observe({ readingValue: 489, confidence: 0.93, isBlurry: false, timestamp: 1800 }, 390);
  assert.equal(dLock.locked, true);
  assert.equal(dLock.readingValue, 489);

  // Blurry feed demands 3 identical frames before locking
  dialTracker.reset();
  const b1 = dialTracker.observe({ readingValue: 500, confidence: 0.91, isBlurry: true, timestamp: 2000 }, 390);
  const b2 = dialTracker.observe({ readingValue: 500, confidence: 0.91, isBlurry: true, timestamp: 2400 }, 390);
  assert.equal(b1.locked, false);
  assert.equal(b2.locked, false);
  assert.equal(b2.requiredMatches, 3);
  const b3 = dialTracker.observe({ readingValue: 500, confidence: 0.91, isBlurry: true, timestamp: 2800 }, 390);
  assert.equal(b3.locked, true);

  // Backward reading is immediately rejected and resets streak
  const backward = dialTracker.observe({ readingValue: 350, confidence: 0.98, isBlurry: false, timestamp: 3000 }, 390);
  assert.equal(backward.accepted, false);
  assert.equal(backward.locked, false);

  // TagScanConsensusTracker: blurry or digits_unique matches require 3 agreeing frames
  const tagTracker = new TagScanConsensusTracker();
  const t1 = tagTracker.observe({ consumerId: 'c1', tagDetected: 'MT-39837', confidence: 0.90, matchQuality: 'digits_unique', isBlurry: true, timestamp: 1000 });
  const t2 = tagTracker.observe({ consumerId: 'c1', tagDetected: 'MT-39837', confidence: 0.90, matchQuality: 'digits_unique', isBlurry: true, timestamp: 1400 });
  assert.equal(t1.locked, false);
  assert.equal(t2.locked, false);
  const t3 = tagTracker.observe({ consumerId: 'c1', tagDetected: 'MT-39837', confidence: 0.91, matchQuality: 'digits_unique', isBlurry: true, timestamp: 1800 });
  assert.equal(t3.locked, true);
});



