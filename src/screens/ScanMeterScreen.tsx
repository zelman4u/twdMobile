import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { 
  ArrowLeft, 
  Camera, 
  RefreshCw, 
  CheckCircle2, 
  AlertTriangle, 
  Zap, 
  ChevronRight, 
  XCircle, 
  Tag, 
  RotateCw, 
  User, 
  MapPin, 
  Send, 
  Check,
  Smartphone,
  CheckCheck,
  Clock,
  Droplets,
  Layers,
  Search,
  Scan,
  Sliders,
  CheckSquare,
  ShieldAlert,
  PowerOff,
  Keyboard,
  ScanText,
  Copy,
  Crosshair,
  Sun,
  Upload,
  Users,
  X
} from 'lucide-react';
import { Consumer, ActiveScreen, MeterReading, StaffUser } from '../types';
import { 
  isValidatedForFieldReading, 
  getConsumerDeactivationReason,
  formatOdometerReading,
  cleanOdometerInput,
  parseOdometerReading,
  extractReaderRoutes,
} from '../constants/routes';
import { OCRService, OCRResult, UniversalOCRResult } from '../services/ocrService';
import {
  VisionAnalysisService,
  DetectedObjectBox,
  ImageQualityReport,
} from '../services/visionAnalysisService';
import { RealTimeScanner } from '../services/realTimeScanner';
import { ScanOverlay } from '../components/ScanOverlay';
import { DatabaseHelper } from '../services/databaseHelper';
import { CalculationService } from '../services/calculationService';
import { LocationService } from '../services/locationService';
import { WebSocketService } from '../services/websocketService';
import { SyncService } from '../services/syncService';
import { LoggerService } from '../services/loggerService';
import { clampProjectedRect, validateOdometerCandidate } from '../utils/visionGeometry';
import {
  DialScanConsensusTracker,
  TagScanConsensusTracker,
  matchConsumerByTagStrict,
} from '../utils/scanConsensus';

interface ScanMeterScreenProps {
  consumer?: Consumer | null;
  consumers?: Consumer[];
  allRouteConsumers?: Consumer[];
  currentUser?: StaffUser | null;
  onNavigate: (screen: ActiveScreen) => void;
  onOCRComplete?: (data: { readingValue: number; photoUrl: string; confidence: number }) => void;
  onSelectConsumer?: (consumer: Consumer | null) => void;
  onSaveReading?: (reading: MeterReading) => Promise<void> | void;
  onReloadData?: () => void;
}

type ScanWorkflowStep = 'IDENTIFY_TAG' | 'CONFIRM_CONSUMER' | 'SCAN_METER' | 'SCAN_UNIVERSAL' | 'SUBMITTED';

const normalizeIdentifier = (value?: string | null): string =>
  (value || '').trim().toLowerCase().replace(/[\s\-_]/g, '');

const getConsumerIdentifierKeys = (c: Consumer): string[] =>
  [c.id, c.accountNumber, c.meterNumber, c.meterSerial]
    .map((v) => normalizeIdentifier(v))
    .filter((v) => v.length > 0);

export const ScanMeterScreen: React.FC<ScanMeterScreenProps> = ({
  consumer: initialConsumer,
  consumers: consumersProp,
  allRouteConsumers: allRouteConsumersProp,
  currentUser,
  onNavigate,
  onOCRComplete,
  onSelectConsumer,
  onSaveReading,
  onReloadData,
}) => {
  const [selectedConsumer, setSelectedConsumer] = useState<Consumer | null>(initialConsumer || null);
  const [allConsumers, setAllConsumers] = useState<Consumer[]>(consumersProp || []);
  const [fullRouteConsumers, setFullRouteConsumers] = useState<Consumer[]>(allRouteConsumersProp || consumersProp || []);
  const scannedKeysRef = useRef<Set<string>>(new Set());
  const [scannedVersion, setScannedVersion] = useState(0);
  
  // Camera state & stream configuration
  const videoRef = useRef<HTMLVideoElement>(null);
  const viewfinderRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const cameraStartTokenRef = useRef<number>(0);
  const [cameraActive, setCameraActive] = useState(false);
  const [videoDimensions, setVideoDimensions] = useState<{ width: number; height: number } | null>(null);
  const [containerDimensions, setContainerDimensions] = useState<{ width: number; height: number } | null>(null);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchOn, setTorchOn] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Multi-Stage Workflow: IDENTIFY_TAG -> CONFIRM_CONSUMER -> SCAN_METER -> SUBMITTED
  const [scanStep, setScanStep] = useState<ScanWorkflowStep>(
    initialConsumer ? 'SCAN_METER' : 'IDENTIFY_TAG'
  );
  const [identifiedTagNumber, setIdentifiedTagNumber] = useState<string>(
    initialConsumer?.meterNumber || initialConsumer?.meterSerial || ''
  );
  const [identifiedEntities, setIdentifiedEntities] = useState<string[]>([]);
  const [tagStatusMessage, setTagStatusMessage] = useState<string | null>(null);
  const [deactivationBlock, setDeactivationBlock] = useState<{
    consumer: Consumer;
    reason: string;
    tag: string;
  } | null>(null);

  const [pendingApprovalBlock, setPendingApprovalBlock] = useState<{
    consumer: Consumer;
    pendingReading: MeterReading;
  } | null>(null);

  const [latestApprovedReading, setLatestApprovedReading] = useState<MeterReading | null>(null);
  
  // Real-Time Optical Identification States
  const [liveAutoScanActive, setLiveAutoScanActive] = useState(true);
  const [liveTagDetected, setLiveTagDetected] = useState<string | null>(null);
  const [liveDetectedConsumer, setLiveDetectedConsumer] = useState<Consumer | null>(null);
  const [liveReadingDigits, setLiveReadingDigits] = useState<string[] | null>(null);
  const [liveReadingValue, setLiveReadingValue] = useState<number | null>(null);
  const [liveConfidence, setLiveConfidence] = useState<number>(0.92);
  const [isReadingClear, setIsReadingClear] = useState<boolean>(false);
  const [clearConfidenceCount, setClearConfidenceCount] = useState<number>(0);
  const [requiredLockFrames, setRequiredLockFrames] = useState<number>(2);

  // Temporal Consensus & Autofocus Recovery Refs (prevent single-frame glitches & autofocus lockup)
  const dialConsensusRef = useRef(new DialScanConsensusTracker());
  const tagConsensusRef = useRef(new TagScanConsensusTracker());
  const liveQualityReportRef = useRef<ImageQualityReport | null>(null);
  const blurStreakStartRef = useRef<number | null>(null);
  const lastAutoFocusPulseRef = useRef<number>(0);
  const continuousAfRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Real-Time Computer Vision Object Detection & Image Quality Analysis States
  const [liveDetectedObjects, setLiveDetectedObjects] = useState<DetectedObjectBox[]>([]);
  const [liveQualityReport, setLiveQualityReport] = useState<ImageQualityReport | null>(null);
  const [liveDetectedNumbers, setLiveDetectedNumbers] = useState<string[]>([]);
  const [focusReticle, setFocusReticle] = useState<{ x: number; y: number; active: boolean } | null>(null);

  // OCR & Final Reading State
  const [ocrResult, setOcrResult] = useState<OCRResult | null>(null);
  const [universalResult, setUniversalResult] = useState<UniversalOCRResult | null>(null);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [isSendingToAdmin, setIsSendingToAdmin] = useState(false);
  const [lastSubmittedReading, setLastSubmittedReading] = useState<MeterReading | null>(null);
  const galleryUploadInputRef = useRef<HTMLInputElement>(null);

  // Quick manual tag input fallback
  const [manualTagQuery, setManualTagQuery] = useState('');
  const [showManualTagInput, setShowManualTagInput] = useState(false);

  // Network & Simulated Offline state
  const [isOffline, setIsOffline] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return !navigator.onLine || window.localStorage?.getItem('twd_simulated_offline') === 'true';
  });

  useEffect(() => {
    const handleStatus = () => {
      const offline = !navigator.onLine || window.localStorage?.getItem('twd_simulated_offline') === 'true';
      setIsOffline(offline);
    };
    const unsubscribeSync = SyncService.subscribe((state) => {
      setIsOffline(!state.isOnline || state.isSimulatedOffline);
    });
    window.addEventListener('online', handleStatus);
    window.addEventListener('offline', handleStatus);
    return () => {
      unsubscribeSync();
      window.removeEventListener('online', handleStatus);
      window.removeEventListener('offline', handleStatus);
    };
  }, []);

  // Track viewfinder dimensions for accurate object-cover bounding-box projection
  useEffect(() => {
    const el = viewfinderRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerDimensions({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const refreshConsumers = useCallback(async () => {
    const routes = extractReaderRoutes(currentUser);
    const [activeList, fullList] = await Promise.all([
      DatabaseHelper.getConsumersForReader(routes),
      DatabaseHelper.getAllConsumersForRoute(routes),
    ]);
    setAllConsumers(activeList);
    setFullRouteConsumers(fullList);
  }, [currentUser]);

  // Keep consumers synchronized with parent props and active reader routes
  useEffect(() => {
    if (consumersProp && consumersProp.length > 0) {
      setAllConsumers(consumersProp);
      if (allRouteConsumersProp && allRouteConsumersProp.length > 0) {
        setFullRouteConsumers(allRouteConsumersProp);
      }
    } else {
      refreshConsumers();
    }
  }, [consumersProp, allRouteConsumersProp, refreshConsumers]);

  useEffect(() => {
    if (allRouteConsumersProp && allRouteConsumersProp.length > 0) {
      setFullRouteConsumers(allRouteConsumersProp);
    }
  }, [allRouteConsumersProp]);

  // Keep scannedKeysRef in sync with consumers whose reading is already logged (unless explicitly rejected for re-inspection)
  const isConsumerAlreadyScanned = useCallback(
    (c: Consumer): boolean => {
      const keys = getConsumerIdentifierKeys(c);
      if (keys.some((k) => scannedKeysRef.current.has(k))) {
        return true;
      }
      if (c.isReadThisMonth) {
        const approval = c.currentMonthReading?.approvalStatus;
        const status = c.currentMonthReading?.status;
        if (approval !== 'rejected' && status !== 'REJECTED') {
          return true;
        }
      }
      return false;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scannedVersion]
  );

  // Eligible unread consumers for tag detection and selection (strictly excludes scanned/read accounts)
  const scannableConsumers = useMemo(
    () => allConsumers.filter((c) => isValidatedForFieldReading(c) && !isConsumerAlreadyScanned(c)),
    [allConsumers, isConsumerAlreadyScanned]
  );

  // Clear stale internal selection if parent clears initialConsumer while we are in SCAN_METER
  const prevInitialConsumerRef = useRef<Consumer | null | undefined>(initialConsumer);
  useEffect(() => {
    if (prevInitialConsumerRef.current && !initialConsumer && scanStep === 'SCAN_METER') {
      setSelectedConsumer(null);
      setIdentifiedTagNumber('');
      setScanStep('IDENTIFY_TAG');
    }
    prevInitialConsumerRef.current = initialConsumer;
  }, [initialConsumer, scanStep]);

  // Load latest recorded reading as the active baseline for the selected consumer
  useEffect(() => {
    let isMounted = true;
    if (selectedConsumer && scanStep !== 'SUBMITTED') {
      DatabaseHelper.getLatestRecordedReading(
        selectedConsumer.accountNumber,
        selectedConsumer.meterNumber || selectedConsumer.meterSerial
      ).then((latest) => {
        if (!isMounted) return;
        setLatestApprovedReading(latest);
        setPendingApprovalBlock(null);
      });
    } else if (!selectedConsumer) {
      setPendingApprovalBlock(null);
      setLatestApprovedReading(null);
    }
    return () => {
      isMounted = false;
    };
  }, [selectedConsumer, scanStep]);

  const effectiveBaselineReading = useMemo(() => {
    if (!selectedConsumer) return 0;
    if (latestApprovedReading && latestApprovedReading.currentReading !== undefined) {
      return latestApprovedReading.currentReading;
    }
    if (selectedConsumer.currentMonthReading?.currentReading !== undefined) {
      return selectedConsumer.currentMonthReading.currentReading;
    }
    return selectedConsumer.previousReading || 0;
  }, [selectedConsumer, latestApprovedReading]);

  // Audio / Haptic feedback for smart tag or reading match
  const playMatchFeedback = useCallback(() => {
    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([40, 60, 40]);
      }
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioContextClass) {
        const ctx = new AudioContextClass();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
        osc.start();
        osc.stop(ctx.currentTime + 0.18);
      }
    } catch {
      // Ignore audio failure
    }
  }, []);

  const stopActiveCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      } catch {}
    }
  }, []);

  const requestUserMediaWithLegacyFallback = (
    constraints: MediaStreamConstraints
  ): Promise<MediaStream> => {
    if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
      return navigator.mediaDevices.getUserMedia(constraints);
    }
    const legacyGetUserMedia =
      (navigator as any).getUserMedia ||
      (navigator as any).webkitGetUserMedia ||
      (navigator as any).mozGetUserMedia ||
      (navigator as any).msGetUserMedia;

    if (!legacyGetUserMedia) {
      return Promise.reject(Object.assign(new Error('getUserMedia unavailable'), { name: 'NotSupportedError' }));
    }

    return new Promise((resolve, reject) => {
      legacyGetUserMedia.call(navigator, constraints, resolve, reject);
    });
  };

  // Cross-device Camera initialization with progressive constraints, deviceId fallback & non-blocking tuning
  const startCamera = useCallback(async (facing: 'environment' | 'user' = facingMode) => {
    const startToken = ++cameraStartTokenRef.current;
    setIsStartingCamera(true);
    setCameraError(null);
    setTorchOn(false);

    try {
      stopActiveCameraStream();
      // Give Android/iOS camera HAL a short moment to release hardware locks before reopening
      await new Promise((r) => setTimeout(r, 120));
      if (startToken !== cameraStartTokenRef.current) return;

      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        setCameraActive(false);
        setCameraError(
          'Live camera preview requires a secure HTTPS connection. Tap "Phone Camera App" below to snap a meter photo directly.'
        );
        return;
      }

      const hasMediaApi =
        Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) ||
        Boolean(
          (navigator as any).getUserMedia ||
            (navigator as any).webkitGetUserMedia ||
            (navigator as any).mozGetUserMedia
        );

      if (!hasMediaApi) {
        setCameraActive(false);
        setCameraError(
          'Live camera preview is blocked in this browser/WebView. Tap "Phone Camera App" below or open in Chrome/Safari.'
        );
        return;
      }

      const constraintAttempts: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        },
        {
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        {
          video: { facingMode: { ideal: facing } },
          audio: false,
        },
        {
          video: { facingMode: facing },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let stream: MediaStream | null = null;
      let lastErr: any = null;

      for (const constraints of constraintAttempts) {
        if (startToken !== cameraStartTokenRef.current) return;
        try {
          stream = await requestUserMediaWithLegacyFallback(constraints);
          if (stream) break;
        } catch (err: any) {
          lastErr = err;
          // Stop retrying immediately if user explicitly denied permission
          if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
            break;
          }
        }
      }

      // Multi-lens fallback via enumerateDevices() when generic constraints fail (e.g. Xiaomi/Samsung/Tecno/Safari)
      if (
        !stream &&
        lastErr?.name !== 'NotAllowedError' &&
        lastErr?.name !== 'PermissionDeniedError' &&
        navigator.mediaDevices?.enumerateDevices
      ) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === 'videoinput');
          const prioritized = [...videoInputs].sort((a, b) => {
            const labelA = (a.label || '').toLowerCase();
            const labelB = (b.label || '').toLowerCase();
            const preferRear = facing === 'environment';
            const score = (lbl: string) => {
              let s = 0;
              if (preferRear && /(back|rear|environment|main|wide)/.test(lbl)) s += 10;
              if (!preferRear && /(front|user|selfie)/.test(lbl)) s += 10;
              if (/(macro|depth|ir|tele|tof)/.test(lbl)) s -= 5;
              return s;
            };
            return score(labelB) - score(labelA);
          });

          for (const cam of prioritized) {
            if (!cam.deviceId || startToken !== cameraStartTokenRef.current) continue;
            try {
              stream = await requestUserMediaWithLegacyFallback({
                video: { deviceId: { exact: cam.deviceId } },
                audio: false,
              });
              if (stream) break;
            } catch (deviceErr) {
              lastErr = deviceErr;
            }
          }
        } catch {
          // Ignore enumerateDevices failures
        }
      }

      if (!stream) {
        throw lastErr || new Error('Unable to acquire camera stream');
      }

      if (startToken !== cameraStartTokenRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;

      if (videoRef.current) {
        const videoEl = videoRef.current;
        videoEl.setAttribute('playsinline', 'true');
        videoEl.setAttribute('webkit-playsinline', 'true');
        videoEl.muted = true;
        videoEl.autoplay = true;
        videoEl.srcObject = stream;

        try {
          await videoEl.play();
        } catch (playErr) {
          console.warn('Video play deferred until metadata/gesture:', playErr);
        }
      }

      setCameraActive(true);

      // Non-blocking continuous autofocus/exposure tuning AFTER stream is live
      const track = stream.getVideoTracks()[0];
      if (track && 'applyConstraints' in track) {
        setTimeout(() => {
          try {
            if (startToken !== cameraStartTokenRef.current || track.readyState !== 'live') return;
            const capabilities = (track.getCapabilities && track.getCapabilities()) as any;
            const advancedProps: any = {};
            if (capabilities?.focusMode?.includes('continuous')) {
              advancedProps.focusMode = 'continuous';
            }
            if (capabilities?.exposureMode?.includes('continuous')) {
              advancedProps.exposureMode = 'continuous';
            }
            if (capabilities?.whiteBalanceMode?.includes('continuous')) {
              advancedProps.whiteBalanceMode = 'continuous';
            }
            if (Object.keys(advancedProps).length > 0) {
              (track as any).applyConstraints({ advanced: [advancedProps] }).catch(() => {});
            }
          } catch {
            // Ignore unsupported hardware constraints
          }
        }, 250);
      }
    } catch (err: any) {
      if (startToken !== cameraStartTokenRef.current) return;
      console.warn('Camera stream error:', err);
      setCameraActive(false);

      const errName = err?.name || '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setCameraError(
          'Camera permission blocked. Allow Camera in browser site settings, or tap "Phone Camera App" below.'
        );
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError' || errName === 'AbortError') {
        setCameraError(
          'Camera is busy in another app or browser tab. Close other camera apps and tap "Enable Camera", or use "Phone Camera App".'
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError' || errName === 'OverconstrainedError') {
        setCameraError(
          'Could not open this camera lens. Try switching Front/Back lens or use "Phone Camera App" below.'
        );
      } else {
        setCameraError(
          'Camera access unavailable on this browser. Tap "Enable Camera" to retry or use "Phone Camera App" below.'
        );
      }
    } finally {
      if (startToken === cameraStartTokenRef.current) {
        setIsStartingCamera(false);
      }
    }
  }, [facingMode, stopActiveCameraStream]);

  useEffect(() => {
    startCamera(facingMode);
    return () => {
      cameraStartTokenRef.current += 1;
      if (continuousAfRestoreTimerRef.current) {
        clearTimeout(continuousAfRestoreTimerRef.current);
        continuousAfRestoreTimerRef.current = null;
      }
      stopActiveCameraStream();
    };
  }, []);

  // Handle Tag identification and display Consumer Info first (CONFIRM_CONSUMER) before meter reading
  const handleTagIdentified = useCallback((matchedConsumer: Consumer, tagStr: string) => {
    // ENFORCE DEACTIVATION & WATER METER STATUS GATE:
    if (!isValidatedForFieldReading(matchedConsumer)) {
      const reason = getConsumerDeactivationReason(matchedConsumer) || 'Account or Water Meter deactivated by Admin.';
      setDeactivationBlock({
        consumer: matchedConsumer,
        reason,
        tag: tagStr,
      });
      setTagStatusMessage(`DEACTIVATED BY ADMIN: ${reason}`);
      setLiveTagDetected(null);
      setLiveDetectedConsumer(null);
      return;
    }

    // ENFORCE PENDING APPROVAL & ALREADY-SCANNED GATE:
    // Prevent a previously scanned/submitted consumer from reappearing in tag identification
    if (isConsumerAlreadyScanned(matchedConsumer)) {
      const existingReading = matchedConsumer.currentMonthReading;
      if (
        existingReading &&
        existingReading.approvalStatus !== 'approved' &&
        existingReading.status !== 'APPROVED'
      ) {
        setPendingApprovalBlock({
          consumer: matchedConsumer,
          pendingReading: existingReading,
        });
      }
      setTagStatusMessage(
        `Already scanned this cycle: ${matchedConsumer.name} (Tag #${tagStr}). Aim at an unread water meter.`
      );
      setLiveTagDetected(null);
      setLiveDetectedConsumer(null);
      return;
    }

    setDeactivationBlock(null);
    setPendingApprovalBlock(null);
    setOcrResult(null);
    setCapturedPhoto(null);
    setLiveReadingDigits(null);
    setLiveReadingValue(null);
    setIsReadingClear(false);
    setClearConfidenceCount(0);
    setSelectedConsumer(matchedConsumer);
    setIdentifiedTagNumber(tagStr);
    setScanStep('CONFIRM_CONSUMER');
    setTagStatusMessage(null);
    setLiveTagDetected(null);
    setLiveDetectedConsumer(null);
    playMatchFeedback();

    WebSocketService.notifyProcessEvent('TAG_IDENTIFIED_AUTO', 'COMPLETED', {
      tag: tagStr,
      accountNumber: matchedConsumer.accountNumber,
      ownerName: matchedConsumer.name,
      previousReading: matchedConsumer.previousReading,
    });
  }, [isConsumerAlreadyScanned, playMatchFeedback]);

  // Explicit confirmation action after reviewing Consumer Info Card -> Stage 'SCAN_METER'
  const handleProceedToScanMeter = useCallback(() => {
    if (!selectedConsumer) return;
    if (!isValidatedForFieldReading(selectedConsumer) || isConsumerAlreadyScanned(selectedConsumer)) {
      return;
    }
    dialConsensusRef.current.reset();
    tagConsensusRef.current.reset();
    setOcrResult(null);
    setCapturedPhoto(null);
    setLiveReadingDigits(null);
    setLiveReadingValue(null);
    setIsReadingClear(false);
    setClearConfidenceCount(0);
    setRequiredLockFrames(2);
    setTagStatusMessage(null);
    if (onSelectConsumer) {
      onSelectConsumer(selectedConsumer);
    }
    setScanStep('SCAN_METER');
    playMatchFeedback();
  }, [selectedConsumer, isConsumerAlreadyScanned, onSelectConsumer, playMatchFeedback]);

  // ⚡ REAL-TIME OPTICAL SCANNER LOOP (Runs during active IDENTIFY_TAG, SCAN_METER, or SCAN_UNIVERSAL)
  useEffect(() => {
    if (
      !cameraActive ||
      isProcessing ||
      ocrResult ||
      universalResult ||
      scanStep === 'CONFIRM_CONSUMER' ||
      scanStep === 'SUBMITTED' ||
      !liveAutoScanActive ||
      deactivationBlock ||
      pendingApprovalBlock
    ) {
      return;
    }

    // Reset temporal consensus whenever scan step or consumer context changes
    dialConsensusRef.current.reset();
    tagConsensusRef.current.reset();

    let isScanning = false;
    let autoLockTimer: ReturnType<typeof setTimeout> | null = null;

    const interval = setInterval(async () => {
      if (isScanning || !videoRef.current || videoRef.current.videoWidth === 0) return;
      isScanning = true;

      try {
        const isCurrentFrameBlurry = Boolean(liveQualityReportRef.current?.isBlurry);

        if (scanStep === 'IDENTIFY_TAG' && !selectedConsumer) {
          // Real-time Stage 1: Search frame ONLY against unread & active scannableConsumers
          if (scannableConsumers.length === 0) return;
          const tagResult = await RealTimeScanner.scanFrameForTag(
            videoRef.current,
            scannableConsumers,
            zoomLevel
          );
          if (tagResult && tagResult.tagDetected && tagResult.matchedConsumer) {
            if (isConsumerAlreadyScanned(tagResult.matchedConsumer)) {
              tagConsensusRef.current.reset();
              return;
            }
            const matched = tagResult.matchedConsumer;
            const tagDetected = tagResult.tagDetected;
            const decision = tagConsensusRef.current.observe({
              consumerId: matched.id,
              tagDetected,
              confidence: tagResult.confidence,
              matchQuality: tagResult.matchQuality,
              isBlurry: isCurrentFrameBlurry,
              timestamp: Date.now(),
            });

            setLiveTagDetected(tagDetected);
            setLiveDetectedConsumer(matched);
            setLiveConfidence(tagResult.confidence);

            if (decision.locked) {
              playMatchFeedback();
              setTagStatusMessage(`Verified Tag #${tagDetected} — ${matched.name}`);
              if (!autoLockTimer) {
                autoLockTimer = setTimeout(() => {
                  handleTagIdentified(matched, tagDetected);
                }, 260);
              }
            } else {
              setTagStatusMessage(
                `Verifying Tag #${tagDetected} (${decision.consecutiveMatches}/${decision.requiredMatches}) — hold steady`
              );
            }
          } else if (tagResult && tagResult.matchQuality === 'ambiguous') {
            tagConsensusRef.current.reset();
            setLiveTagDetected(null);
            setLiveDetectedConsumer(null);
            setTagStatusMessage(
              `Partial tag "${tagResult.tagDetected}" matches multiple accounts — move closer to read full tag.`
            );
          }
        } else if (scanStep === 'SCAN_METER' && selectedConsumer) {
          // Real-time Stage 2: Identify 5-digit mechanical dial numbers using strict multi-frame temporal consensus
          const prev = effectiveBaselineReading;
          const dialResult = await RealTimeScanner.scanFrameForDialReading(
            videoRef.current,
            prev,
            zoomLevel
          );
          if (dialResult && dialResult.digits && dialResult.digits.length === 5) {
            const decision = dialConsensusRef.current.observe(
              {
                readingValue: dialResult.readingValue,
                confidence: dialResult.confidence,
                isBlurry: isCurrentFrameBlurry,
                timestamp: Date.now(),
              },
              prev
            );

            setRequiredLockFrames(decision.requiredMatches);

            if (!decision.accepted) {
              setLiveReadingDigits(null);
              setLiveReadingValue(null);
              setIsReadingClear(false);
              setClearConfidenceCount(0);
              return;
            }

            setLiveReadingDigits(dialResult.digits);
            setLiveReadingValue(dialResult.readingValue);
            setLiveConfidence(dialResult.confidence);
            setIsReadingClear(true);
            setClearConfidenceCount(decision.consecutiveMatches);

            if (decision.locked && !autoLockTimer && videoRef.current) {
              const lockedValue = dialResult.readingValue;
              const lockedDigits = dialResult.digits;
              const lockedFormatted = dialResult.formatted5Digits;
              const lockedConfidence = dialResult.confidence || 0.95;
              const lockedFrames = decision.consecutiveMatches;
              playMatchFeedback();
              autoLockTimer = setTimeout(() => {
                if (videoRef.current && selectedConsumer) {
                  const photo = OCRService.captureFrameFromVideo(videoRef.current, zoomLevel);
                  setCapturedPhoto(photo);
                  setOcrResult({
                    success: true,
                    status: 'SUCCESS',
                    readingValue: lockedValue,
                    odometerFormatted: lockedFormatted,
                    confidence: lockedConfidence,
                    digits: lockedDigits,
                    meterSerialDetected: selectedConsumer.meterSerial || selectedConsumer.meterNumber,
                    meterCondition: 'Normal',
                    potentialLeak: false,
                    source: 'live_realtime_autolock',
                    message: `Consistent ${lockedFrames}-frame lock: ${lockedFormatted} cu.m. (${Math.round(lockedConfidence * 100)}%)`,
                  });
                }
              }, 240);
            }
          } else {
            dialConsensusRef.current.reset();
            setIsReadingClear(false);
            setClearConfidenceCount(0);
          }
        } else if (scanStep === 'SCAN_UNIVERSAL') {
          const liveUniversal = await RealTimeScanner.scanFrameForUniversal(videoRef.current, zoomLevel);
          if (liveUniversal) {
            if (liveUniversal.numbers.length > 0) {
              setLiveDetectedNumbers((prevNums) =>
                Array.from(new Set([...liveUniversal.numbers, ...prevNums])).slice(0, 6)
              );
            }
            if (liveUniversal.boxes.length > 0) {
              setLiveDetectedObjects(liveUniversal.boxes.slice(0, 6));
            }
          }
        }
      } catch {
        // Continuous scan tick silent handler
      } finally {
        isScanning = false;
      }
    }, 380);

    return () => {
      clearInterval(interval);
      if (autoLockTimer) clearTimeout(autoLockTimer);
    };
  }, [
    cameraActive,
    isProcessing,
    ocrResult,
    universalResult,
    scanStep,
    selectedConsumer,
    scannableConsumers,
    effectiveBaselineReading,
    liveAutoScanActive,
    deactivationBlock,
    pendingApprovalBlock,
    zoomLevel,
    isConsumerAlreadyScanned,
    handleTagIdentified,
    playMatchFeedback,
  ]);

  // 🎯 REAL-TIME OBJECT DETECTION, BOUNDARY TRACKING, QUALITY ANALYSIS & AUTOFOCUS RECOVERY LOOP
  useEffect(() => {
    if (
      !cameraActive ||
      capturedPhoto ||
      ocrResult ||
      universalResult ||
      scanStep === 'CONFIRM_CONSUMER' ||
      scanStep === 'SUBMITTED' ||
      deactivationBlock ||
      pendingApprovalBlock
    ) {
      blurStreakStartRef.current = null;
      return;
    }

    let isAnalyzing = false;
    const guideMode =
      scanStep === 'SCAN_UNIVERSAL' ? 'universal' : scanStep === 'SCAN_METER' ? 'meter' : 'tag';

    const interval = setInterval(async () => {
      if (isAnalyzing || !videoRef.current || videoRef.current.videoWidth === 0) return;
      isAnalyzing = true;
      try {
        const analysis = await VisionAnalysisService.analyzeFrame(videoRef.current, guideMode);
        if (analysis) {
          liveQualityReportRef.current = analysis.quality;
          setLiveDetectedObjects(analysis.objects);
          setLiveQualityReport(analysis.quality);
          setLiveDetectedNumbers(analysis.detectedNumbers);

          // Gentle autofocus recovery pulse if camera remains blurry for > 2.2s
          const now = Date.now();
          if (analysis.quality.isBlurry) {
            if (blurStreakStartRef.current === null) {
              blurStreakStartRef.current = now;
            } else if (
              now - blurStreakStartRef.current > 2200 &&
              now - lastAutoFocusPulseRef.current > 4500 &&
              streamRef.current
            ) {
              lastAutoFocusPulseRef.current = now;
              blurStreakStartRef.current = now;
              const track = streamRef.current.getVideoTracks()[0];
              const capabilities = (track && track.getCapabilities && (track as any).getCapabilities()) as any;
              if (track && capabilities?.focusMode?.length) {
                try {
                  if (capabilities.focusMode.includes('single-shot')) {
                    await (track as any).applyConstraints({
                      advanced: [{ focusMode: 'single-shot', ...(capabilities.pointsOfInterest ? { pointsOfInterest: [{ x: 0.5, y: 0.5 }] } : {}) }],
                    });
                    if (capabilities.focusMode.includes('continuous')) {
                      if (continuousAfRestoreTimerRef.current) {
                        clearTimeout(continuousAfRestoreTimerRef.current);
                      }
                      continuousAfRestoreTimerRef.current = setTimeout(() => {
                        if (track.readyState === 'live') {
                          (track as any).applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
                        }
                      }, 900);
                    }
                  } else if (capabilities.focusMode.includes('continuous')) {
                    await (track as any).applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
                  }
                } catch {
                  // Ignore unsupported lens AF re-trigger
                }
              }
            }
          } else {
            blurStreakStartRef.current = null;
          }
        }
      } catch {
        // Silent frame tick handler
      } finally {
        isAnalyzing = false;
      }
    }, 280);

    return () => clearInterval(interval);
  }, [
    cameraActive,
    capturedPhoto,
    ocrResult,
    universalResult,
    scanStep,
    deactivationBlock,
    pendingApprovalBlock,
  ]);

  // Direct manual tag query matcher (matches exact tag/serial/account against unread scannable + blocked route consumers)
  const handleDirectTagInput = async (value: string) => {
    setManualTagQuery(value);
    const clean = value.trim();
    if (clean.length >= 4) {
      const norm = normalizeIdentifier(clean);
      const exactUnread = scannableConsumers.find(
        (c) =>
          normalizeIdentifier(c.meterNumber) === norm ||
          normalizeIdentifier(c.meterSerial) === norm ||
          normalizeIdentifier(c.accountNumber) === norm
      );
      if (exactUnread) {
        handleTagIdentified(exactUnread, exactUnread.meterNumber || clean);
        return;
      }
      const routeLookupPool = fullRouteConsumers.length > 0 ? fullRouteConsumers : allConsumers;
      const exactAny = routeLookupPool.find(
        (c) =>
          normalizeIdentifier(c.meterNumber) === norm ||
          normalizeIdentifier(c.meterSerial) === norm ||
          normalizeIdentifier(c.accountNumber) === norm
      );
      if (exactAny) {
        if (!isValidatedForFieldReading(exactAny)) {
          handleTagIdentified(exactAny, exactAny.meterNumber || exactAny.meterSerial || clean);
          return;
        }
        if (isConsumerAlreadyScanned(exactAny)) {
          setTagStatusMessage(
            `Already scanned this cycle: ${exactAny.name} (${exactAny.meterNumber || exactAny.accountNumber}). Select an unread meter.`
          );
        }
      }
    }
  };

  const handleFlipCamera = () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    startCamera(nextFacing);
  };

  const handleToggleTorch = async () => {
    if (streamRef.current) {
      const track = streamRef.current.getVideoTracks()[0];
      const capabilities = (track.getCapabilities && track.getCapabilities()) as any;
      if (capabilities && capabilities.torch) {
        try {
          const nextTorch = !torchOn;
          await (track as any).applyConstraints({
            advanced: [{ torch: nextTorch }],
          });
          setTorchOn(nextTorch);
        } catch (e) {
          console.warn('Torch error:', e);
        }
      } else {
        setTorchOn(!torchOn);
      }
    } else {
      setTorchOn(!torchOn);
    }
  };

  const handleSetZoom = async (newZoom: number) => {
    setZoomLevel(newZoom);
    if (streamRef.current) {
      const track = streamRef.current.getVideoTracks()[0];
      const capabilities = (track && track.getCapabilities && (track as any).getCapabilities()) as any;
      if (capabilities && capabilities.zoom) {
        try {
          await (track as any).applyConstraints({
            advanced: [{ zoom: newZoom }],
          });
        } catch (e) {
          console.debug('Hardware zoom constraint note:', e);
        }
      }
    }
  };

  const handleTapToFocus = useCallback(async (nx: number, ny: number) => {
    setFocusReticle({ x: nx, y: ny, active: true });
    setTimeout(() => {
      setFocusReticle((prev) => (prev && prev.x === nx && prev.y === ny ? null : prev));
    }, 1100);

    if (streamRef.current) {
      const track = streamRef.current.getVideoTracks()[0];
      const capabilities = (track && track.getCapabilities && (track as any).getCapabilities()) as any;
      if (capabilities?.focusMode?.length) {
        try {
          const advanced: any = {};
          const usedSingleShot = capabilities.focusMode.includes('single-shot');
          if (usedSingleShot) {
            advanced.focusMode = 'single-shot';
          } else if (capabilities.focusMode.includes('continuous')) {
            advanced.focusMode = 'continuous';
          }
          if (capabilities.pointsOfInterest) {
            advanced.pointsOfInterest = [{ x: nx, y: ny }];
          }
          await (track as any).applyConstraints({ advanced: [advanced] });

          // Restore continuous autofocus after single-shot lock so moving to a new distance never stays blurry
          if (usedSingleShot && capabilities.focusMode.includes('continuous')) {
            if (continuousAfRestoreTimerRef.current) {
              clearTimeout(continuousAfRestoreTimerRef.current);
            }
            continuousAfRestoreTimerRef.current = setTimeout(() => {
              if (track.readyState === 'live') {
                (track as any).applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
              }
            }, 900);
          }
        } catch {
          // Hardware tap-to-focus not supported on all lenses
        }
      }
    }
  }, []);

  // Accept Real-Time Lock Directly
  const handleAcceptRealTimeTag = () => {
    if (liveDetectedConsumer && liveTagDetected) {
      handleTagIdentified(liveDetectedConsumer, liveTagDetected);
    }
  };

  const handleAcceptRealTimeReading = () => {
    if (liveReadingValue !== null && selectedConsumer) {
      const prev = effectiveBaselineReading;
      const isNormal = liveReadingValue >= prev;
      const isRollover = prev >= 90000 && liveReadingValue < 10000;
      if (prev > 0 && !isNormal && !isRollover) {
        // Prevent accepting invalid / smaller numbers
        setOcrResult({
          success: false,
          status: 'REJECTED_INVALID_READING',
          readingValue: 0,
          odometerFormatted: '-----',
          digits: ['-', '-', '-', '-', '-'],
          confidence: 0,
          meterSerialDetected: selectedConsumer.meterSerial || selectedConsumer.meterNumber,
          meterCondition: 'Invalid Reading',
          potentialLeak: false,
          source: 'validation_error',
          message: `Invalid Reading Error: Detected value (${formatOdometerReading(liveReadingValue)} cu.m.) cannot be less than previous record (${formatOdometerReading(prev)} cu.m.). Please frame dials properly or type reading manually.`,
        });
        return;
      }

      const formatted5 = String(liveReadingValue).padStart(5, '0');
      const photo = videoRef.current ? OCRService.captureFrameFromVideo(videoRef.current, zoomLevel) : '';
      setCapturedPhoto(photo);
      setOcrResult({
        success: true,
        status: 'SUCCESS',
        readingValue: liveReadingValue,
        odometerFormatted: formatted5,
        confidence: liveConfidence || 0.94,
        digits: formatted5.split(''),
        meterSerialDetected: selectedConsumer.meterSerial || selectedConsumer.meterNumber,
        meterCondition: 'Normal',
        potentialLeak: false,
        source: 'real_time_optical_scanner',
        message: `Real-time verified: ${formatted5} cu.m.`,
      });
      playMatchFeedback();
    }
  };

  // Shared OCR processor for both live video frames and native phone camera photos
  const processCapturedPhoto = async (photo: string) => {
    if (!photo) return;

    if (scanStep === 'IDENTIFY_TAG' && !selectedConsumer) {
      // Stage 1: Analyze frame for Meter Tag / Serial Number and Entities
      setIsProcessing(true);
      setTagStatusMessage('Analyzing photo for meter tag & serial numbers...');
      try {
        const tagResult = await OCRService.analyzeTagPhoto(photo);
        if (tagResult.success && tagResult.tagDetected) {
          const tag = tagResult.tagDetected.trim();
          const entities = tagResult.entitiesDetected && tagResult.entitiesDetected.length > 0
            ? tagResult.entitiesDetected
            : [tag];

          setIdentifiedTagNumber(tag);
          setIdentifiedEntities(entities);

          const routeLookupPool = fullRouteConsumers.length > 0 ? fullRouteConsumers : allConsumers;
          const strictPrimary = matchConsumerByTagStrict(tag, routeLookupPool);
          let matched: Consumer | null = strictPrimary.consumer;
          let matchedTagStr: string = strictPrimary.matchedTag || tag;
          let wasAmbiguous = strictPrimary.matchQuality === 'ambiguous';

          // Step B: Check other detected entities strictly (never assume on ambiguity)
          if (!matched && entities.length > 1) {
            for (const entity of entities) {
              const strictEntity = matchConsumerByTagStrict(entity, routeLookupPool);
              if (strictEntity.consumer) {
                matched = strictEntity.consumer;
                matchedTagStr = strictEntity.matchedTag || entity;
                wasAmbiguous = false;
                break;
              }
              if (strictEntity.matchQuality === 'ambiguous') {
                wasAmbiguous = true;
              }
            }
          }

          // Fallback to IndexedDB strict lookup in case route list updated externally
          if (!matched && !wasAmbiguous) {
            const readerRoutes = extractReaderRoutes(currentUser);
            matched = await DatabaseHelper.getConsumerByTagOrMeterNumber(tag, readerRoutes);
            if (matched) {
              matchedTagStr = matched.meterNumber || matched.meterSerial || tag;
            }
          }

          if (matched) {
            setIdentifiedTagNumber(matchedTagStr);
            handleTagIdentified(matched, matchedTagStr);
            return;
          } else if (wasAmbiguous) {
            setTagStatusMessage(
              `Partial tag "${tag}" matches multiple accounts — no account was assumed. Hold closer to capture the full tag or search below.`
            );
            setManualTagQuery(tag);
            setShowManualTagInput(true);
            return;
          } else {
            // Authentic recognition from photo, but tag is not in reader's route
            setTagStatusMessage(`Identified Number "${tag}" from photo, but it is not in your current route. Search or select below.`);
            setManualTagQuery(tag);
            setShowManualTagInput(true);
            return;
          }
        } else {
          // Explicit blurry or unreadable rejection — NEVER assume a consumer
          setTagStatusMessage(
            tagResult.message ||
              'No clear tag or serial number detected in the photo. Hold steady with clear focus or select an account below.'
          );
        }
      } catch (e) {
        setTagStatusMessage('Could not analyze photo. Please frame the meter badge clearly with good lighting.');
      } finally {
        setIsProcessing(false);
      }
    } else if (scanStep === 'SCAN_UNIVERSAL') {
      // Universal Object, Document & Physical Number OCR + Image Quality & Bounding Boxes
      setIsProcessing(true);
      setCapturedPhoto(photo);
      setOcrResult(null);
      setUniversalResult(null);
      try {
        const res = await OCRService.analyzeUniversalPhoto(photo);
        setUniversalResult(res);
        if (res.success) {
          playMatchFeedback();
        }
      } catch (err) {
        console.warn('Universal capture analysis note:', err);
        setUniversalResult({
          success: false,
          subjectType: 'physical_object',
          primaryNumber: null,
          numbersDetected: [],
          fullText: '',
          detectedObjects: [],
          qualityReport: null,
          confidence: 0,
          message: 'Could not analyze image. Ensure clear lighting and try again.',
          source: 'universal_ocr_error',
        });
      } finally {
        setIsProcessing(false);
      }
    } else if (scanStep === 'SCAN_METER' && selectedConsumer) {
      // Stage 2: Analyze 5-digit Odometer Dial Reading ONLY
      setIsProcessing(true);
      setCapturedPhoto(photo);

      try {
        const result = await OCRService.analyzeMeterPhoto(
          photo,
          effectiveBaselineReading,
          selectedConsumer?.meterSerial || selectedConsumer?.meterNumber
        );

        // Strict Validation: If result detected a number but it is smaller than previousReading without rollover,
        // it is an INVALID reading. DO NOT fill random numbers into the input field! It must be an ERROR!
        if (result.success && result.readingValue !== null && selectedConsumer) {
          const prev = effectiveBaselineReading;
          const isNormal = result.readingValue >= prev;
          const isRollover = prev >= 90000 && result.readingValue < 10000;
          if (prev > 0 && !isNormal && !isRollover) {
            setOcrResult({
              success: false,
              status: 'REJECTED_INVALID_READING',
              readingValue: 0,
              odometerFormatted: '-----',
              digits: ['-', '-', '-', '-', '-'],
              confidence: 0,
              meterSerialDetected: selectedConsumer?.meterSerial || '',
              meterCondition: 'Invalid Reading',
              potentialLeak: false,
              detectedObjects: result.detectedObjects || [],
              qualityReport: result.qualityReport || null,
              source: 'validation_error',
              message: `Invalid Reading Error: Detected dial reading (${formatOdometerReading(result.readingValue)} cu.m.) cannot be smaller than the previous record (${formatOdometerReading(prev)} cu.m.). The system will not populate random numbers. Please retake photo with clear alignment or type the reading manually.`,
            });
            return;
          }
        }

        // Set genuine result (either success with valid detected digits or rejection with clear error)
        setOcrResult(result);
        if (result.success && result.readingValue !== null) {
          playMatchFeedback();
        }
      } catch (err) {
        console.error('Vision dial recognition error:', err);
        setOcrResult({
          success: false,
          status: 'FAIL_SAFE_MANUAL_REQUIRED',
          readingValue: 0,
          odometerFormatted: '-----',
          digits: ['-', '-', '-', '-', '-'],
          confidence: 0,
          meterSerialDetected: selectedConsumer?.meterSerial || '',
          meterCondition: 'Unclear',
          potentialLeak: false,
          notes: 'Camera analysis error. Please enter reading directly or retake photo.',
          source: 'camera_vision_ocr',
          message: 'Could not recognize 5 digits on the meter dial. Please retake photo with better lighting or enter manually.',
        });
      } finally {
        setIsProcessing(false);
      }
    }
  };

  // Capture Button Handler (3-frame sharpest-burst capture to defeat hand-shake blur)
  const handleCaptureButton = async () => {
    if (!videoRef.current || !cameraActive || videoRef.current.videoWidth === 0) {
      nativeCameraInputRef.current?.click();
      return;
    }

    const guideMode: 'meter' | 'tag' | 'universal' =
      scanStep === 'SCAN_UNIVERSAL' ? 'universal' : scanStep === 'SCAN_METER' ? 'meter' : 'tag';
    const photo = await OCRService.captureSharpestFrameFromVideo(
      videoRef.current,
      guideMode,
      zoomLevel
    );
    if (!photo) return;
    await processCapturedPhoto(photo);
  };

  // Native Phone Camera App Fallback (<input type="file" accept="image/*" capture="environment" />)
  const handleNativeCameraFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input so user can re-take using the same input later
    e.target.value = '';
    if (!file) return;

    setIsProcessing(true);
    try {
      const resizedDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read camera photo'));
        reader.onload = () => {
          const rawUrl = String(reader.result || '');
          const img = new Image();
          img.onerror = () => resolve(rawUrl);
          img.onload = () => {
            const maxDim = 1600;
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            if (w > maxDim || h > maxDim) {
              const scale = maxDim / Math.max(w, h);
              w = Math.round(w * scale);
              h = Math.round(h * scale);
            }
            const canvas = document.createElement('canvas');
            canvas.width = w || 1280;
            canvas.height = h || 720;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              resolve(canvas.toDataURL('image/jpeg', 0.88));
            } else {
              resolve(rawUrl);
            }
          };
          img.src = rawUrl;
        };
        reader.readAsDataURL(file);
      });

      await processCapturedPhoto(resizedDataUrl);
    } catch (err) {
      console.warn('Native phone camera capture failed:', err);
      setIsProcessing(false);
      setTagStatusMessage('Could not load photo from phone camera. Please try again or enter manually.');
    }
  };

  // Transmit Reading Directly to Central Admin Portal
  const handleSendToAdmin = async () => {
    if (!selectedConsumer || !ocrResult || !ocrResult.success || ocrResult.readingValue === null) {
      return;
    }

    const currentReading = ocrResult.readingValue;

    // Retrieve latest recorded reading so it becomes the baseline for this new reading
    const latestRecorded = await DatabaseHelper.getLatestRecordedReading(
      selectedConsumer.accountNumber,
      selectedConsumer.meterNumber || selectedConsumer.meterSerial
    );

    const previousReading =
      latestRecorded && latestRecorded.currentReading !== undefined
        ? latestRecorded.currentReading
        : (selectedConsumer.previousReading || 0);
    const calc = CalculationService.calculateConsumption(previousReading, currentReading);

    if (!calc.isValid) {
      setOcrResult({
        ...ocrResult,
        success: false,
        status: 'REJECTED_INVALID_READING',
        message: calc.error || `Strict Validation: Current reading (${currentReading} m³) cannot be less than previous reading (${previousReading} m³).`,
      });
      return;
    }

    setIsSendingToAdmin(true);
    let readingRecord: MeterReading | null = null;
    const submittedConsumer = selectedConsumer;

    const markConsumerAsScanned = (record: MeterReading) => {
      getConsumerIdentifierKeys(submittedConsumer).forEach((k) => scannedKeysRef.current.add(k));
      setScannedVersion((v) => v + 1);
      setAllConsumers((prevList) =>
        prevList.map((c) =>
          c.id === submittedConsumer.id || c.accountNumber === submittedConsumer.accountNumber
            ? {
                ...c,
                previousReading: record.previousReading,
                isReadThisMonth: true,
                currentMonthReading: record,
              }
            : c
        )
      );
    };

    try {
      const bill = CalculationService.calculateWaterBill(
        selectedConsumer.category,
        previousReading,
        currentReading
      );

      const location = await LocationService.getCurrentLocation();

      const recordId =
        latestRecorded && Number(latestRecorded.currentReading) === Number(currentReading)
          ? latestRecorded.id
          : `MR-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

      readingRecord = {
        id: recordId,
        consumerId: selectedConsumer.id,
        accountNumber: selectedConsumer.accountNumber,
        consumerName: selectedConsumer.name,
        meterSerial: selectedConsumer.meterSerial,
        meterNumber: selectedConsumer.meterNumber || identifiedTagNumber || selectedConsumer.meterSerial,
        category: selectedConsumer.category,
        barangay: selectedConsumer.barangay,
        routeCode: selectedConsumer.routeCode || 'WDT-P01',
        previousReading: previousReading,
        currentReading: currentReading,
        consumption: bill.consumption,
        readingDate: new Date().toISOString().split('T')[0],
        readingTime: new Date().toLocaleTimeString('en-US', { hour12: false }),
        readerId: currentUser?.id || 'WDT-FIELD-READER',
        readerName: currentUser?.name || 'Field Meter Reader',
        gpsCoordinates: location,
        photoUrl: capturedPhoto || '',
        ocrConfidence: ocrResult.confidence,
        ocrDetectedSerial: ocrResult.meterSerialDetected,
        meterCondition: 'NORMAL',
        status: 'PENDING_SYNC',
        approvalStatus: 'pending_approval',
        billCalculation: bill,
        syncTimestamp: new Date().toISOString(),
      };

      // Immediately mark as scanned in local session & consumer list so it can never reappear in Tag Scan
      markConsumerAsScanned(readingRecord);

      if (onSaveReading) {
        await onSaveReading(readingRecord);
      } else {
        await DatabaseHelper.saveReading(readingRecord);
      }

      WebSocketService.send('FIELD_READING_RECORDED', {
        readingId: readingRecord.id,
        accountNumber: readingRecord.accountNumber,
        consumerName: readingRecord.consumerName,
        currentReading: readingRecord.currentReading,
        previousReading: readingRecord.previousReading,
        consumption: readingRecord.consumption,
        totalAmountDue: readingRecord.billCalculation.totalAmountDue,
        readerName: currentUser?.name || 'Field Meter Reader',
        timestamp: new Date().toISOString(),
        approvalStatus: 'pending_approval',
      });

      await LoggerService.logAction(
        'METER_READING_SENT_TO_ADMIN',
        currentUser?.id || 'FIELD_READER',
        currentUser?.name || 'Field Reader',
        `Camera 2-Stage Verified for Account ${selectedConsumer.accountNumber} (${selectedConsumer.name}). Reading: ${currentReading} m³, Consumption: ${bill.consumption} m³.`
      );

      const syncRes = await SyncService.submitSingleReading(readingRecord).catch(() => null);
      if (syncRes?.reading && (syncRes.reading.approvalStatus === 'approved' || syncRes.reading.status === 'APPROVED')) {
        readingRecord.approvalStatus = 'approved';
        readingRecord.status = 'APPROVED';
        readingRecord.approvedAt = syncRes.reading.approvedAt;
        readingRecord.approvedBy = syncRes.reading.approvedBy;
      } else if (syncRes?.centralForwarded === true) {
        readingRecord.status = 'SYNCED';
      }

      if (!isOffline && !syncRes?.isOfflineSaved && !syncRes?.centralForwarded) {
        const isFlagged = Boolean(readingRecord.isAnomaly || readingRecord.meterCondition !== 'NORMAL' || readingRecord.consumption >= 20);
        WebSocketService.send('READING_SUBMITTED_FOR_APPROVAL', {
          readingId: readingRecord.id,
          accountNumber: readingRecord.accountNumber,
          consumerName: readingRecord.consumerName,
          consumption: readingRecord.consumption,
          amount: readingRecord.billCalculation.totalAmountDue,
          readerName: currentUser?.name || 'Field Meter Reader',
          reading: {
            ...readingRecord,
            presentReading: readingRecord.currentReading,
            meterReaderName: currentUser?.name || 'Field Meter Reader',
            route: readingRecord.barangay || 'Poblacion',
            status: isFlagged ? 'flagged_abnormal' : 'pending',
          },
          timestamp: new Date().toISOString(),
        });
      }

      if (onReloadData) onReloadData();

      setLastSubmittedReading({ ...readingRecord });
      setScanStep('SUBMITTED');
    } catch (err: any) {
      console.warn('Reading save offline note:', err);
      if (onReloadData) onReloadData();
      if (readingRecord) {
        markConsumerAsScanned(readingRecord);
        setLastSubmittedReading(readingRecord);
        setScanStep('SUBMITTED');
      }
    } finally {
      setIsSendingToAdmin(false);
    }
  };

  const handleResetScan = useCallback(() => {
    setSelectedConsumer(null);
    if (onSelectConsumer) {
      onSelectConsumer(null);
    }
    setIdentifiedTagNumber('');
    setIdentifiedEntities([]);
    setOcrResult(null);
    setUniversalResult(null);
    setCapturedPhoto(null);
    setLiveTagDetected(null);
    setLiveDetectedConsumer(null);
    setLiveReadingDigits(null);
    setLiveReadingValue(null);
    setLiveDetectedObjects([]);
    setLiveQualityReport(null);
    setLiveDetectedNumbers([]);
    dialConsensusRef.current.reset();
    tagConsensusRef.current.reset();
    blurStreakStartRef.current = null;
    setIsReadingClear(false);
    setClearConfidenceCount(0);
    setRequiredLockFrames(2);
    setLastSubmittedReading(null);
    setTagStatusMessage(null);
    setDeactivationBlock(null);
    setPendingApprovalBlock(null);
    setManualTagQuery('');
    setShowManualTagInput(false);
    setIsProcessing(false);
    setScanStep('IDENTIFY_TAG');
    refreshConsumers();
    startCamera(facingMode);
  }, [facingMode, onSelectConsumer, refreshConsumers]);

  const handleScanNextConsumer = () => {
    handleResetScan();
  };

  const handleSwitchScannerMode = (target: 'meter_flow' | 'universal') => {
    setOcrResult(null);
    setUniversalResult(null);
    setCapturedPhoto(null);
    setLiveDetectedObjects([]);
    setLiveDetectedNumbers([]);
    setIsProcessing(false);
    if (target === 'universal') {
      setScanStep('SCAN_UNIVERSAL');
    } else {
      setScanStep(selectedConsumer ? 'SCAN_METER' : 'IDENTIFY_TAG');
    }
  };

  const handleCopyDetectedNumber = async (val: string) => {
    try {
      await navigator.clipboard?.writeText(val);
      setCopiedValue(val);
      setTimeout(() => setCopiedValue((cur) => (cur === val ? null : cur)), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  const isLiveCameraMode =
    !capturedPhoto &&
    !ocrResult &&
    !universalResult &&
    scanStep !== 'CONFIRM_CONSUMER' &&
    scanStep !== 'SUBMITTED';

  const filteredUnreadConsumers = manualTagQuery
    ? scannableConsumers.filter((c) =>
        (c.name + ' ' + c.meterNumber + ' ' + c.meterSerial + ' ' + c.accountNumber)
          .toLowerCase()
          .includes(manualTagQuery.toLowerCase())
      )
    : scannableConsumers.slice(0, 10);

  const handleOpenManualEntry = () => {
    const photo =
      capturedPhoto ||
      (videoRef.current ? OCRService.captureFrameFromVideo(videoRef.current, zoomLevel) : '');
    if (selectedConsumer && onOCRComplete && photo) {
      onOCRComplete({
        readingValue: effectiveBaselineReading,
        photoUrl: photo,
        confidence: 0,
      });
    } else {
      onNavigate(selectedConsumer ? 'reading_entry' : 'consumers');
    }
  };

  const handleRetakeMeterPhoto = () => {
    setOcrResult(null);
    setCapturedPhoto(null);
    startCamera(facingMode);
  };

  const handleRetakeUniversalPhoto = () => {
    setUniversalResult(null);
    setCapturedPhoto(null);
    startCamera(facingMode);
  };

  const shutterActionLabel = isProcessing
    ? 'Analyzing'
    : !cameraActive
    ? 'Phone Camera'
    : scanStep === 'SCAN_UNIVERSAL'
    ? 'Scan Object'
    : selectedConsumer
    ? isReadingClear
      ? 'Capture Clear'
      : 'Capture Dial'
    : 'Identify Tag';

  const validMeterSubmission = Boolean(
    ocrResult?.success &&
      selectedConsumer &&
      CalculationService.calculateConsumption(effectiveBaselineReading, ocrResult.readingValue).isValid
  );

  const renderOpticalSummary = (report: ImageQualityReport) => {
    const focusLabel =
      report.focusState === 'SHARP'
        ? `Sharp ${report.sharpnessScore}%`
        : report.focusState === 'FOCUSING'
        ? `Soft ${report.sharpnessScore}%`
        : `Blurry ${report.sharpnessScore}%`;
    const lightLabel =
      report.lightingState === 'GOOD'
        ? 'Good light'
        : report.lightingState === 'TOO_DARK'
        ? 'Low light'
        : report.lightingState === 'GLARE_OVEREXPOSED'
        ? 'Glare'
        : 'Low contrast';
    const positionLabel = report.isProperlyPositioned
      ? `Aligned ${report.positioningScore}%`
      : `Off-center ${report.positioningScore}%`;

    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-slate-400">
        <span className={report.isBlurry ? 'text-rose-300' : 'text-emerald-300'}>{focusLabel}</span>
        <span className="text-white/25">·</span>
        <span className={report.lightingState === 'GOOD' ? 'text-slate-300' : 'text-amber-300'}>
          {lightLabel}
        </span>
        <span className="text-white/25">·</span>
        <span className={report.isProperlyPositioned ? 'text-slate-300' : 'text-amber-300'}>
          {positionLabel}
        </span>
      </div>
    );
  };

  return (
    <div className="relative w-full h-full min-h-0 max-h-full bg-black flex flex-col justify-start select-none overflow-hidden touch-pan-y">
      {/* Hidden File Inputs (Gallery Upload & Native OS Camera Fallback) */}
      <input
        ref={galleryUploadInputRef}
        type="file"
        accept="image/*"
        onChange={handleNativeCameraFile}
        className="hidden"
      />
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture={facingMode === 'user' ? 'user' : 'environment'}
        onChange={handleNativeCameraFile}
        className="hidden"
      />

      {/* TOP MODERN CAMERA BAR */}
      <header className="z-30 px-3 py-2 bg-black/95 backdrop-blur-xl border-b border-white/10 shrink-0">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              if (scanStep === 'SUBMITTED') {
                onNavigate('dashboard');
              } else if (selectedConsumer && initialConsumer) {
                onNavigate('consumer_details');
              } else {
                onNavigate('dashboard');
              }
            }}
            className="min-h-[44px] px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-medium flex items-center gap-1.5 transition active:scale-95 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4 text-white/90" />
            <span>Exit</span>
          </button>

          {/* Center Mode Switcher or Contextual Stage Title */}
          {isLiveCameraMode ? (
            <div className="flex items-center bg-white/[0.08] rounded-full p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => handleSwitchScannerMode('meter_flow')}
                className={`min-h-[34px] px-3 rounded-full transition cursor-pointer whitespace-nowrap ${
                  scanStep !== 'SCAN_UNIVERSAL'
                    ? 'bg-white text-slate-950 font-semibold'
                    : 'text-white/75 hover:text-white'
                }`}
              >
                Meter
              </button>
              <button
                type="button"
                onClick={() => handleSwitchScannerMode('universal')}
                className={`min-h-[34px] px-3 rounded-full transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  scanStep === 'SCAN_UNIVERSAL'
                    ? 'bg-amber-400 text-slate-950 font-semibold'
                    : 'text-white/75 hover:text-white'
                }`}
              >
                <ScanText className="w-3.5 h-3.5" />
                <span>Doc / Object</span>
              </button>
            </div>
          ) : (
            <span className="text-sm font-semibold text-white truncate">
              {scanStep === 'CONFIRM_CONSUMER'
                ? 'Confirm Account'
                : scanStep === 'SUBMITTED'
                ? 'Reading Saved'
                : scanStep === 'SCAN_UNIVERSAL'
                ? 'Scan Results'
                : ocrResult?.success
                ? 'Verify Reading'
                : 'Scan Review'}
            </span>
          )}

          {/* Right Controls: Auto/Manual + Reset */}
          <div className="flex items-center gap-1.5 shrink-0">
            {isLiveCameraMode && (scanStep === 'IDENTIFY_TAG' || scanStep === 'SCAN_METER') && (
              <button
                type="button"
                onClick={() => setLiveAutoScanActive(!liveAutoScanActive)}
                className={`min-h-[44px] px-3 rounded-full text-xs font-medium transition active:scale-95 cursor-pointer whitespace-nowrap ${
                  liveAutoScanActive
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                    : 'bg-white/[0.08] text-white/75 border border-white/10'
                }`}
                title="Toggle Continuous Real-Time Scan"
              >
                {liveAutoScanActive ? 'Auto' : 'Manual'}
              </button>
            )}

            <button
              type="button"
              onClick={handleResetScan}
              className="min-w-[44px] min-h-[44px] rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white/85 flex items-center justify-center transition active:scale-95 cursor-pointer"
              aria-label="Reset camera scan"
              title="Reset scan"
            >
              <RotateCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Compact Offline Notice */}
        {isOffline && (
          <div className="max-w-3xl mx-auto mt-2 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-between text-xs text-amber-200">
            <span className="font-medium">Offline mode · Readings will queue locally</span>
          </div>
        )}

        {/* Compact Active Consumer Bar During Dial Scan */}
        {isLiveCameraMode && selectedConsumer && scanStep === 'SCAN_METER' && (
          <div className="max-w-3xl mx-auto mt-2 px-3 py-2 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">{selectedConsumer.name}</div>
              <div className="text-xs font-mono tabular-nums text-slate-300 truncate">
                Tag #{identifiedTagNumber || selectedConsumer.meterNumber || selectedConsumer.meterSerial} · Prev{' '}
                {formatOdometerReading(effectiveBaselineReading)} m³
                {liveReadingValue !== null && liveReadingValue >= effectiveBaselineReading
                  ? ` · +${liveReadingValue - effectiveBaselineReading} m³`
                  : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={handleResetScan}
              className="min-h-[36px] px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-medium text-sky-300 shrink-0 transition cursor-pointer"
            >
              Change
            </button>
          </div>
        )}
      </header>

      {/* LIVE FULL-BLEED CAMERA STAGE (Stays mounted in DOM with 0 height during review sheets so stream stays warm) */}
      <div
        ref={viewfinderRef}
        className={
          isLiveCameraMode
            ? 'relative flex-1 min-h-0 w-full max-w-3xl mx-auto bg-black overflow-hidden flex items-center justify-center'
            : 'relative h-0 w-0 overflow-hidden opacity-0 pointer-events-none shrink-0'
        }
      >
        {/* Live Camera Video Feed */}
        <video
          ref={videoRef}
          playsInline
          autoPlay
          muted
          onLoadedMetadata={() => {
            const v = videoRef.current;
            if (v) {
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setVideoDimensions({ width: v.videoWidth, height: v.videoHeight });
              }
              v.play().catch(() => {});
            }
          }}
          style={{
            transform: `scale(${zoomLevel})`,
            transformOrigin: 'center center',
            transition: 'transform 0.2s ease-out',
          }}
          className={`w-full h-full object-cover transition-opacity duration-200 ${
            cameraActive && !capturedPhoto ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        />

        {/* Modern Camera HUD Overlay */}
        {isLiveCameraMode && cameraActive && !deactivationBlock && !pendingApprovalBlock && (
          <ScanOverlay
            onCapture={handleCaptureButton}
            onToggleTorch={handleToggleTorch}
            onFlipCamera={handleFlipCamera}
            onTapToFocus={handleTapToFocus}
            onTypeReading={() => onNavigate(selectedConsumer ? 'reading_entry' : 'consumers')}
            torchOn={torchOn}
            isProcessing={isProcessing}
            cameraActive={cameraActive}
            mode={scanStep === 'SCAN_UNIVERSAL' ? 'universal' : scanStep === 'SCAN_METER' ? 'meter' : 'tag'}
            isAutoScanning={liveAutoScanActive}
            liveTagDetected={liveTagDetected}
            liveReadingDigits={liveReadingDigits}
            liveReadingValue={liveReadingValue}
            liveConfidence={liveConfidence}
            zoom={zoomLevel}
            onSetZoom={handleSetZoom}
            isReadingClear={isReadingClear}
            clearConfidenceCount={clearConfidenceCount}
            requiredConfidenceCount={requiredLockFrames}
            detectedObjects={liveDetectedObjects}
            qualityReport={liveQualityReport}
            liveDetectedNumbers={liveDetectedNumbers}
            focusReticle={focusReticle}
            videoDimensions={videoDimensions}
            containerDimensions={containerDimensions}
          />
        )}

        {/* Calm Modern Camera Offline / Permission State */}
        {isLiveCameraMode && !cameraActive && !deactivationBlock && !pendingApprovalBlock && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 py-8 bg-slate-950 z-20">
            <div className="w-14 h-14 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center text-sky-400 mb-4">
              <Camera className="w-6 h-6" />
            </div>
            <h2 className="text-base font-semibold text-white">
              {isStartingCamera ? 'Starting camera…' : 'Camera preview unavailable'}
            </h2>
            <p className="text-xs text-slate-400 mt-1.5 max-w-xs leading-relaxed">
              {cameraError || 'Enable live camera access for real-time meter scanning, or capture a photo directly.'}
            </p>
            <div className="w-full max-w-xs mt-5 space-y-2.5">
              <button
                type="button"
                disabled={isStartingCamera}
                onClick={() => startCamera(facingMode)}
                className="w-full min-h-[46px] px-4 rounded-2xl bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
              >
                <RotateCw className={`w-4 h-4 ${isStartingCamera ? 'animate-spin' : ''}`} />
                <span>{isStartingCamera ? 'Starting…' : 'Enable Camera'}</span>
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => nativeCameraInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-white font-medium text-xs flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
                >
                  <Smartphone className="w-4 h-4 text-emerald-400" />
                  <span>Phone Camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryUploadInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-white font-medium text-xs flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-sky-400" />
                  <span>Upload Photo</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Live Detected Tag Quick-Accept Bar */}
        {isLiveCameraMode && scanStep === 'IDENTIFY_TAG' && liveTagDetected && !deactivationBlock && !pendingApprovalBlock && (
          <div className="absolute inset-x-3 bottom-16 z-30 flex justify-center pointer-events-auto">
            <div className="w-full max-w-sm bg-slate-950/90 backdrop-blur-xl border border-emerald-400/40 rounded-2xl p-2.5 flex items-center justify-between gap-2.5 shadow-xl">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 flex items-center justify-center text-emerald-400 shrink-0">
                  <Tag className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-[11px] font-medium text-emerald-300 block">Tag detected</span>
                  <span className="text-sm font-semibold text-white truncate block font-mono tabular-nums">
                    {liveTagDetected}
                    {liveDetectedConsumer ? ` · ${liveDetectedConsumer.name}` : ''}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={handleAcceptRealTimeTag}
                className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs flex items-center gap-1 transition active:scale-95 cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
                <span>View</span>
              </button>
            </div>
          </div>
        )}

        {/* Deactivation Block Modal */}
        {deactivationBlock && (
          <div className="absolute inset-0 z-40 bg-black/80 backdrop-blur-md p-4 flex items-center justify-center">
            <div className="w-full max-w-sm bg-slate-900 border border-rose-500/35 rounded-3xl p-5 space-y-4 shadow-2xl">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/15 flex items-center justify-center text-rose-400 shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-medium text-rose-300 block">Water meter deactivated</span>
                  <h3 className="text-base font-bold text-white truncate mt-0.5">
                    {deactivationBlock.consumer.name}
                  </h3>
                  <p className="text-xs font-mono text-slate-400 tabular-nums mt-0.5">
                    Acc #{deactivationBlock.consumer.accountNumber} · Tag #{deactivationBlock.tag}
                  </p>
                </div>
              </div>

              <div className="border-t border-white/10 pt-3 space-y-1.5">
                <p className="text-sm text-rose-200 leading-snug">{deactivationBlock.reason}</p>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Field reading input is blocked until reactivated by Central Admin.
                </p>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleResetScan}
                  className="flex-1 min-h-[46px] rounded-2xl bg-rose-500 hover:bg-rose-400 text-white font-semibold text-sm flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
                >
                  <RotateCw className="w-4 h-4" />
                  <span>Scan Next Meter</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('consumers')}
                  className="min-h-[46px] px-4 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-slate-200 text-sm font-medium transition cursor-pointer"
                >
                  Directory
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Pending Approval Block Modal */}
        {pendingApprovalBlock && (
          <div className="absolute inset-0 z-40 bg-black/80 backdrop-blur-md p-4 flex items-center justify-center">
            <div className="w-full max-w-sm bg-slate-900 border border-amber-500/35 rounded-3xl p-5 space-y-4 shadow-2xl">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/15 flex items-center justify-center text-amber-400 shrink-0">
                  <Clock className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-medium text-amber-300 block">Pending admin approval</span>
                  <h3 className="text-base font-bold text-white truncate mt-0.5">
                    {pendingApprovalBlock.consumer.name}
                  </h3>
                  <p className="text-xs font-mono text-slate-400 tabular-nums mt-0.5">
                    Acc #{pendingApprovalBlock.consumer.accountNumber} · Tag #
                    {pendingApprovalBlock.consumer.meterNumber || pendingApprovalBlock.consumer.meterSerial}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 py-3 border-y border-white/10 text-center font-mono tabular-nums">
                <div>
                  <span className="text-[11px] font-sans text-slate-400 block">Previous</span>
                  <strong className="text-sm text-slate-200 mt-0.5 block">
                    {formatOdometerReading(pendingApprovalBlock.pendingReading.previousReading)}
                  </strong>
                </div>
                <div>
                  <span className="text-[11px] font-sans text-amber-300 block">Present</span>
                  <strong className="text-sm text-amber-300 mt-0.5 block">
                    {formatOdometerReading(pendingApprovalBlock.pendingReading.currentReading)}
                  </strong>
                </div>
                <div>
                  <span className="text-[11px] font-sans text-emerald-300 block">Consumed</span>
                  <strong className="text-sm text-emerald-400 mt-0.5 block">
                    +{pendingApprovalBlock.pendingReading.consumption}
                  </strong>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                Logged {pendingApprovalBlock.pendingReading.readingDate}{' '}
                {pendingApprovalBlock.pendingReading.readingTime || ''}. Another reading cannot be submitted until admin approves this record.
              </p>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('history')}
                  className="flex-1 min-h-[46px] rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-sm flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
                >
                  <Clock className="w-4 h-4" />
                  <span>View Reading Logs</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetScan}
                  className="min-h-[46px] px-4 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-slate-200 text-sm font-medium transition cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* LIVE CAMERA BOTTOM DOCK: Unread Account Tray (Step 1) + Tactile Native Shutter */}
      {isLiveCameraMode && (
        <div className="z-30 bg-black border-t border-white/10 shrink-0 pointer-events-auto">
          {/* Thumb-Zone Unread Account Picker (Step 1: IDENTIFY_TAG) */}
          {!selectedConsumer && scanStep === 'IDENTIFY_TAG' && (
            <div className="max-w-3xl mx-auto px-3 pt-2.5 pb-1 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-300 font-medium truncate">
                  {scannableConsumers.length > 0
                    ? `${scannableConsumers.length} unread on route · aim at tag or select`
                    : 'All assigned meters scanned this cycle'}
                </span>
                {scannableConsumers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowManualTagInput(!showManualTagInput)}
                    className="min-h-[34px] px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-sky-300 flex items-center gap-1 cursor-pointer shrink-0 transition"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{showManualTagInput ? 'Hide' : 'Search'}</span>
                  </button>
                )}
              </div>

              {showManualTagInput && (
                <div className="flex items-center gap-2 bg-white/[0.08] border border-white/12 rounded-2xl px-3 min-h-[44px]">
                  <Search className="w-4 h-4 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={manualTagQuery}
                    onChange={(e) => handleDirectTagInput(e.target.value)}
                    placeholder="Filter by name, tag #, serial, or account…"
                    className="w-full bg-transparent text-sm text-white placeholder:text-slate-400 focus:outline-none"
                    autoFocus
                  />
                  {manualTagQuery && (
                    <button
                      type="button"
                      onClick={() => setManualTagQuery('')}
                      className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                      aria-label="Clear search"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}

              {tagStatusMessage && (
                <p className="text-xs text-amber-300 leading-snug">{tagStatusMessage}</p>
              )}

              {filteredUnreadConsumers.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                  {filteredUnreadConsumers.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleTagIdentified(c, c.meterNumber || c.meterSerial)}
                      className="px-3 py-2 min-h-[48px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-2xl text-left shrink-0 transition active:scale-95 cursor-pointer"
                    >
                      <span className="text-xs font-mono font-semibold text-emerald-400 block truncate max-w-[136px] tabular-nums">
                        {c.meterNumber || c.meterSerial}
                      </span>
                      <span className="text-xs font-medium text-white truncate max-w-[136px] block mt-0.5">
                        {c.name}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Native Tactile Camera Shutter Controls */}
          <div className="max-w-md mx-auto px-5 pt-2.5 pb-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            {/* Left Secondary Action */}
            <div className="flex justify-start">
              {scanStep === 'SCAN_METER' ? (
                <button
                  type="button"
                  onClick={handleOpenManualEntry}
                  className="min-h-[48px] px-3 rounded-2xl bg-white/[0.07] hover:bg-white/[0.14] text-white/90 flex items-center gap-2 text-xs font-medium transition active:scale-95 cursor-pointer"
                >
                  <Keyboard className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>Manual</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => galleryUploadInputRef.current?.click()}
                  className="min-h-[48px] px-3 rounded-2xl bg-white/[0.07] hover:bg-white/[0.14] text-white/90 flex items-center gap-2 text-xs font-medium transition active:scale-95 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>Upload</span>
                </button>
              )}
            </div>

            {/* Center Tactile Circular Shutter */}
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={handleCaptureButton}
                disabled={isProcessing}
                aria-label={shutterActionLabel}
                title={shutterActionLabel}
                className={`w-[68px] h-[68px] rounded-full p-1 border-[3px] flex items-center justify-center transition cursor-pointer disabled:opacity-50 ${
                  scanStep === 'SCAN_UNIVERSAL'
                    ? 'border-amber-400/90'
                    : isReadingClear || scanStep === 'IDENTIFY_TAG'
                    ? 'border-emerald-400/90'
                    : 'border-white/90'
                }`}
              >
                <span
                  className={`w-full h-full rounded-full flex items-center justify-center transition-transform active:scale-90 ${
                    scanStep === 'SCAN_UNIVERSAL'
                      ? 'bg-amber-400 text-slate-950'
                      : isReadingClear
                      ? 'bg-emerald-400 text-slate-950'
                      : 'bg-white text-slate-950'
                  }`}
                >
                  {isProcessing ? (
                    <RefreshCw className="w-6 h-6 animate-spin text-slate-950" />
                  ) : !cameraActive ? (
                    <Smartphone className="w-6 h-6 text-slate-950" />
                  ) : (
                    <span className="sr-only">{shutterActionLabel}</span>
                  )}
                </span>
              </button>
              <span className="text-[11px] font-medium text-white/75 tracking-tight">
                {shutterActionLabel}
              </span>
            </div>

            {/* Right Secondary Action */}
            <div className="flex justify-end">
              {scanStep === 'SCAN_METER' ? (
                <button
                  type="button"
                  onClick={() => galleryUploadInputRef.current?.click()}
                  className="min-h-[48px] px-3 rounded-2xl bg-white/[0.07] hover:bg-white/[0.14] text-white/90 flex items-center gap-2 text-xs font-medium transition active:scale-95 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Upload</span>
                </button>
              ) : scanStep === 'SCAN_UNIVERSAL' ? (
                <button
                  type="button"
                  onClick={() => nativeCameraInputRef.current?.click()}
                  className="min-h-[48px] px-3 rounded-2xl bg-white/[0.07] hover:bg-white/[0.14] text-white/90 flex items-center gap-2 text-xs font-medium transition active:scale-95 cursor-pointer"
                >
                  <Smartphone className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Camera</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('consumers')}
                  className="min-h-[48px] px-3 rounded-2xl bg-white/[0.07] hover:bg-white/[0.14] text-white/90 flex items-center gap-2 text-xs font-medium transition active:scale-95 cursor-pointer"
                >
                  <Users className="w-4 h-4 text-slate-300 shrink-0" />
                  <span>Accounts</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* POST-CAPTURE & CONFIRMATION WORKSPACE (Clean Single-Elevation Sheets, Zero Duplicate Actions) */}
      {!isLiveCameraMode && (
        <div className="flex-1 min-h-0 flex flex-col bg-slate-950">
          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
            <div className="max-w-md lg:max-w-xl mx-auto w-full space-y-4">
              {/* Captured Photo Stage with Bounding Box Projections */}
              {capturedPhoto && scanStep !== 'SUBMITTED' && scanStep !== 'CONFIRM_CONSUMER' && (
                <div
                  className={`w-full rounded-2xl overflow-hidden bg-black border flex items-center justify-center p-2 ${
                    ocrResult && !ocrResult.success ? 'border-rose-500/35' : 'border-white/10'
                  }`}
                >
                  <div className="relative max-h-[220px] sm:max-h-[260px] inline-flex items-center justify-center">
                    <img
                      src={capturedPhoto}
                      alt="Captured scan target"
                      className="max-h-[204px] sm:max-h-[244px] max-w-full w-auto h-auto rounded-xl object-contain"
                    />
                    {(universalResult?.detectedObjects || ocrResult?.detectedObjects || []).map((obj) => {
                      const projected = clampProjectedRect(obj.x, obj.y, obj.width, obj.height);
                      if (!projected.visible) return null;
                      const labelPos =
                        projected.labelPlacement === 'inside-top'
                          ? 'top-1'
                          : projected.labelPlacement === 'below'
                          ? '-bottom-5'
                          : '-top-5';
                      const labelAlign = projected.labelAlign === 'right' ? 'right-0' : 'left-0';
                      return (
                        <div
                          key={obj.id}
                          data-testid="captured-detection-box"
                          style={{
                            left: `${projected.leftPct}%`,
                            top: `${projected.topPct}%`,
                            width: `${projected.widthPct}%`,
                            height: `${projected.heightPct}%`,
                          }}
                          className={`absolute border-2 rounded-md pointer-events-none ${
                            obj.category === 'odometer' || obj.category === 'number'
                              ? 'border-sky-400'
                              : obj.category === 'tag'
                              ? 'border-emerald-400'
                              : 'border-amber-400'
                          }`}
                        >
                          <span
                            className={`absolute ${labelPos} ${labelAlign} bg-black/85 text-white text-[10px] font-mono px-1.5 py-0.5 rounded truncate max-w-[160px] leading-none tabular-nums`}
                          >
                            {obj.label} {Math.round((obj.confidence || 0.9) * 100)}%
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* STEP 2: CONSUMER ACCOUNT CONFIRMATION SHEET */}
              {scanStep === 'CONFIRM_CONSUMER' && selectedConsumer && !deactivationBlock && !pendingApprovalBlock && (
                <section className="bg-slate-900/90 border border-white/10 rounded-3xl p-5 space-y-4">
                  <div className="flex items-start gap-3.5">
                    <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 flex items-center justify-center text-emerald-400 shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="text-xs font-medium text-emerald-400 block">
                        Meter tag verified
                      </span>
                      <h2 className="text-xl font-bold text-white truncate mt-0.5">
                        {selectedConsumer.name}
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {selectedConsumer.category} · Route {selectedConsumer.routeCode || 'Active'}
                      </p>
                    </div>
                  </div>

                  <dl className="divide-y divide-white/8 text-sm">
                    <div className="py-3 flex items-center justify-between gap-4">
                      <dt className="text-slate-400">Meter Tag / Serial</dt>
                      <dd className="font-mono font-semibold text-emerald-300 tabular-nums text-right">
                        {identifiedTagNumber || selectedConsumer.meterNumber || selectedConsumer.meterSerial}
                      </dd>
                    </div>
                    <div className="py-3 flex items-center justify-between gap-4">
                      <dt className="text-slate-400">Account No.</dt>
                      <dd className="font-mono font-semibold text-white tabular-nums text-right">
                        {selectedConsumer.accountNumber}
                      </dd>
                    </div>
                    <div className="py-3 flex items-start justify-between gap-4">
                      <dt className="text-slate-400 shrink-0">Address</dt>
                      <dd className="text-slate-200 text-right leading-snug">
                        {selectedConsumer.address ? `${selectedConsumer.address}, ` : ''}
                        {selectedConsumer.barangay}
                      </dd>
                    </div>
                    <div className="py-3 flex items-center justify-between gap-4">
                      <dt className="text-slate-400">Previous Baseline</dt>
                      <dd className="font-mono font-bold text-sky-300 tabular-nums text-base">
                        {formatOdometerReading(effectiveBaselineReading)} m³
                      </dd>
                    </div>
                    <div className="pt-3 flex items-center justify-between gap-4">
                      <dt className="text-slate-400">Sequence</dt>
                      <dd className="font-mono text-slate-200 tabular-nums">
                        #{selectedConsumer.sequenceNo || '—'}
                      </dd>
                    </div>
                  </dl>
                </section>
              )}

              {/* STEP 3A: VERIFIED 5-DIGIT METER READING SHEET */}
              {ocrResult && ocrResult.success && scanStep !== 'SUBMITTED' && scanStep !== 'SCAN_UNIVERSAL' && (
                <section className="bg-slate-900/90 border border-white/10 rounded-3xl p-5 space-y-5">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 flex items-center justify-center text-emerald-400 shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <h2 className="text-base font-semibold text-white">5-Digit Reading Verified</h2>
                      <div className="text-xs font-mono tabular-nums text-slate-400">
                        {Math.round(ocrResult.confidence * 100)}% confidence
                        {ocrResult.qualityReport ? ` · ${ocrResult.qualityReport.sharpnessScore}% sharp` : ''}
                      </div>
                      {ocrResult.qualityReport && renderOpticalSummary(ocrResult.qualityReport)}
                    </div>
                  </div>

                  {/* Interactive Mechanical Wheel Steppers */}
                  <div className="space-y-3 pt-1">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span className="font-medium text-slate-300">Mechanical odometer wheels</span>
                      <span>Tap ▲/▼ to adjust</span>
                    </div>

                    <div className="flex items-center justify-center gap-2">
                      {ocrResult.digits.map((digit, i) => (
                        <div key={i} className="flex flex-col items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const cur = parseInt(digit, 10) || 0;
                              const next = (cur + 1) % 10;
                              const newDigits = [...ocrResult.digits];
                              newDigits[i] = String(next);
                              const newNum = parseInt(newDigits.join(''), 10);
                              setOcrResult({
                                ...ocrResult,
                                digits: newDigits,
                                readingValue: newNum,
                                odometerFormatted: newDigits.join(''),
                              });
                            }}
                            className="w-11 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-slate-200 flex items-center justify-center text-xs transition active:scale-95 cursor-pointer"
                            aria-label={`Increment digit ${i + 1}`}
                          >
                            ▲
                          </button>
                          <div className="w-11 h-14 rounded-xl bg-black border border-white/15 flex items-center justify-center font-mono font-bold text-2xl text-white tabular-nums select-none">
                            {digit}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const cur = parseInt(digit, 10) || 0;
                              const next = (cur - 1 + 10) % 10;
                              const newDigits = [...ocrResult.digits];
                              newDigits[i] = String(next);
                              const newNum = parseInt(newDigits.join(''), 10);
                              setOcrResult({
                                ...ocrResult,
                                digits: newDigits,
                                readingValue: newNum,
                                odometerFormatted: newDigits.join(''),
                              });
                            }}
                            className="w-11 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-slate-200 flex items-center justify-center text-xs transition active:scale-95 cursor-pointer"
                            aria-label={`Decrement digit ${i + 1}`}
                          >
                            ▼
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-center gap-2.5 pt-2">
                      <label htmlFor="verified-reading-input" className="text-xs text-slate-400">
                        Direct input
                      </label>
                      <input
                        id="verified-reading-input"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={5}
                        value={formatOdometerReading(ocrResult.readingValue)}
                        onChange={(e) => {
                          const clean = cleanOdometerInput(e.target.value);
                          const val = clean ? Math.min(99999, parseInt(clean, 10)) : 0;
                          const formatted = String(val).padStart(5, '0');
                          setOcrResult({
                            ...ocrResult,
                            readingValue: val,
                            odometerFormatted: formatted,
                            digits: formatted.slice(-5).split(''),
                          });
                        }}
                        className="w-28 min-h-[42px] bg-black border border-white/15 text-white font-mono font-bold text-lg px-3 rounded-xl text-center tabular-nums focus:outline-none focus:border-sky-400"
                      />
                      <span className="text-xs font-mono text-slate-400">m³</span>
                    </div>
                  </div>

                  {/* Clean Hairline Consumption Summary */}
                  {selectedConsumer && (() => {
                    const calc = CalculationService.calculateConsumption(
                      effectiveBaselineReading,
                      ocrResult.readingValue
                    );
                    return (
                      <div className="border-t border-white/10 pt-4 space-y-2.5">
                        <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
                          <div>
                            <span className="text-[11px] font-sans text-slate-400 block">Previous</span>
                            <span className="text-sm font-semibold text-slate-200 mt-0.5 block">
                              {formatOdometerReading(effectiveBaselineReading)} m³
                            </span>
                          </div>
                          <div>
                            <span className="text-[11px] font-sans text-slate-400 block">Present</span>
                            <span className="text-sm font-semibold text-sky-300 mt-0.5 block">
                              {formatOdometerReading(ocrResult.readingValue)} m³
                            </span>
                          </div>
                          <div>
                            <span className="text-[11px] font-sans text-slate-400 block">Consumption</span>
                            <span
                              className={`text-sm font-bold mt-0.5 block ${
                                calc.isValid ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {calc.isValid ? `+${calc.consumption} m³` : 'Invalid'}
                            </span>
                          </div>
                        </div>
                        {!calc.isValid && (
                          <p className="text-xs text-rose-300 text-center">
                            Present reading cannot be lower than previous record ({formatOdometerReading(effectiveBaselineReading)} m³).
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </section>
              )}

              {/* STEP 3B: BLURRY / REJECTED CAPTURE SHEET */}
              {ocrResult && !ocrResult.success && scanStep !== 'SUBMITTED' && scanStep !== 'SCAN_UNIVERSAL' && (
                <section className="bg-slate-900/90 border border-rose-500/30 rounded-3xl p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-rose-500/15 flex items-center justify-center text-rose-400 shrink-0">
                      <XCircle className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <h2 className="text-base font-semibold text-white">
                        {ocrResult.status === 'REJECTED_INVALID_READING'
                          ? 'Invalid Reading Rejected'
                          : ocrResult.status === 'REJECTED_BLURRY'
                          ? 'Blurry Capture Rejected'
                          : 'Digits Unclear'}
                      </h2>
                      <p className="text-xs text-rose-200/90">
                        No guessed digits were filled in.
                      </p>
                    </div>
                  </div>

                  <p className="text-sm text-slate-200 leading-relaxed">
                    {ocrResult.message || 'Hold the camera steady over the 5 mechanical digit wheels and capture again.'}
                  </p>

                  {ocrResult.qualityReport && (
                    <div className="border-t border-white/10 pt-3 space-y-1.5">
                      {renderOpticalSummary(ocrResult.qualityReport)}
                      <p className="text-xs text-slate-400">{ocrResult.qualityReport.guidanceMessage}</p>
                    </div>
                  )}

                  {selectedConsumer && (
                    <div className="border-t border-white/10 pt-3 flex items-center justify-between text-xs text-slate-300 font-mono tabular-nums">
                      <span>Previous: {formatOdometerReading(effectiveBaselineReading)} m³</span>
                      <span className="text-slate-400 font-sans">Must be ≥ previous</span>
                    </div>
                  )}
                </section>
              )}

              {/* UNIVERSAL DOCUMENT / OBJECT OCR RESULTS SHEET */}
              {scanStep === 'SCAN_UNIVERSAL' && universalResult && (
                <section className="bg-slate-900/90 border border-white/10 rounded-3xl p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                        universalResult.success
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-amber-500/15 text-amber-400'
                      }`}
                    >
                      {universalResult.success ? (
                        <CheckCircle2 className="w-5 h-5" />
                      ) : (
                        <AlertTriangle className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <h2 className="text-base font-semibold text-white">Object & Number Recognition</h2>
                      <div className="text-xs font-mono text-slate-400 tabular-nums">
                        {universalResult.subjectType.replace(/_/g, ' ')} · {universalResult.detectedObjects.length} object(s) ·{' '}
                        {Math.round(universalResult.confidence * 100)}%
                      </div>
                      {universalResult.qualityReport && renderOpticalSummary(universalResult.qualityReport)}
                    </div>
                  </div>

                  {universalResult.numbersDetected.length > 0 ? (
                    <div className="border-t border-white/10 pt-3 space-y-2">
                      <span className="text-xs font-medium text-slate-400 block">
                        Recognized numbers ({universalResult.numbersDetected.length})
                      </span>
                      <div className="divide-y divide-white/8">
                        {universalResult.numbersDetected.map((item, idx) => {
                          const cleanDigits = item.value.replace(/\D/g, '');
                          const canApplyToMeter =
                            Boolean(selectedConsumer) &&
                            /^\d{5}$/.test(cleanDigits) &&
                            validateOdometerCandidate(parseInt(cleanDigits, 10), effectiveBaselineReading).isValid;

                          return (
                            <div
                              key={`${item.value}-${idx}`}
                              className="py-2.5 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <span className="font-mono font-semibold text-sm text-sky-300 tabular-nums block truncate">
                                  {item.value}
                                </span>
                                <span className="text-xs text-slate-400 truncate block">
                                  {item.label}
                                  {item.context ? ` · ${item.context}` : ''}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {canApplyToMeter && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const val = parseInt(cleanDigits, 10);
                                      const formatted5 = formatOdometerReading(val);
                                      setOcrResult({
                                        success: true,
                                        status: 'SUCCESS',
                                        readingValue: val,
                                        odometerFormatted: formatted5,
                                        confidence: universalResult.confidence,
                                        digits: formatted5.split(''),
                                        meterSerialDetected: selectedConsumer?.meterSerial || '',
                                        meterCondition: 'Normal',
                                        source: 'universal_ocr_applied',
                                        detectedObjects: universalResult.detectedObjects,
                                        qualityReport: universalResult.qualityReport,
                                        message: `Applied ${formatted5} cu.m. from Universal OCR`,
                                      });
                                      setUniversalResult(null);
                                      setScanStep('SCAN_METER');
                                    }}
                                    className="min-h-[36px] px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold cursor-pointer"
                                  >
                                    Use Reading
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleCopyDetectedNumber(item.value)}
                                  className="min-h-[36px] px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-slate-200 flex items-center gap-1 cursor-pointer"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>{copiedValue === item.value ? 'Copied' : 'Copy'}</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-amber-200 border-t border-white/10 pt-3">
                      {universalResult.message}
                    </p>
                  )}

                  {universalResult.fullText && (
                    <div className="border-t border-white/10 pt-3 space-y-1.5">
                      <span className="text-xs font-medium text-slate-400 block">Extracted text</span>
                      <p className="text-xs font-mono text-slate-200 whitespace-pre-wrap break-words max-h-32 overflow-y-auto leading-relaxed">
                        {universalResult.fullText}
                      </p>
                    </div>
                  )}

                  {universalResult.detectedObjects.length > 0 && (
                    <div className="border-t border-white/10 pt-3 space-y-1.5">
                      <span className="text-xs font-medium text-slate-400 block">
                        Detected objects ({universalResult.detectedObjects.length})
                      </span>
                      <div className="space-y-1 text-xs font-mono tabular-nums">
                        {universalResult.detectedObjects.map((obj) => (
                          <div key={obj.id} className="flex items-center justify-between text-slate-300">
                            <span className="truncate">{obj.label}</span>
                            <span className="text-sky-300 shrink-0">{Math.round(obj.confidence * 100)}%</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* STEP 4: SUBMITTED CONFIRMATION SHEET */}
              {scanStep === 'SUBMITTED' && lastSubmittedReading && (
                <section className="bg-slate-900/90 border border-white/10 rounded-3xl p-6 space-y-5">
                  <div className="text-center space-y-2">
                    <div className="w-12 h-12 rounded-full bg-emerald-500/15 flex items-center justify-center mx-auto text-emerald-400">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <h2 className="text-lg font-bold text-white">
                      {isOffline ? 'Reading Saved Offline' : 'Reading Sent to Admin'}
                    </h2>
                    <p className="text-xs text-slate-400">
                      {isOffline
                        ? 'Queued locally and ready to sync when online.'
                        : 'Submitted to Central Billing Portal for admin approval.'}
                    </p>
                  </div>

                  <dl className="divide-y divide-white/8 text-sm">
                    <div className="py-3 flex items-center justify-between gap-4">
                      <dt className="text-slate-400">Consumer</dt>
                      <dd className="font-semibold text-white text-right truncate">
                        {lastSubmittedReading.consumerName}
                      </dd>
                    </div>
                    <div className="py-3 flex items-center justify-between gap-4">
                      <dt className="text-slate-400">Account No.</dt>
                      <dd className="font-mono text-slate-200 tabular-nums">
                        {lastSubmittedReading.accountNumber}
                      </dd>
                    </div>
                    <div className="py-3 flex items-center justify-between gap-4">
                      <dt className="text-slate-400">Previous Reading</dt>
                      <dd className="font-mono text-slate-300 tabular-nums">
                        {formatOdometerReading(lastSubmittedReading.previousReading)} m³
                      </dd>
                    </div>
                    <div className="py-3 flex items-center justify-between gap-4">
                      <dt className="text-slate-400">Present Reading</dt>
                      <dd className="font-mono font-semibold text-sky-300 tabular-nums">
                        {formatOdometerReading(lastSubmittedReading.currentReading)} m³
                      </dd>
                    </div>
                    <div className="pt-3 flex items-center justify-between gap-4">
                      <dt className="text-emerald-400 font-medium">Consumption</dt>
                      <dd className="font-mono font-bold text-emerald-400 text-base tabular-nums">
                        +{lastSubmittedReading.consumption} m³
                      </dd>
                    </div>
                  </dl>
                </section>
              )}
            </div>
          </div>

          {/* SINGLE STICKY ACTION BAR FOR REVIEW & CONFIRMATION SHEETS */}
          <div className="z-30 px-4 py-3 bg-slate-950/95 backdrop-blur-xl border-t border-white/10 shrink-0">
            <div className="max-w-md lg:max-w-xl mx-auto flex items-center gap-2.5">
              {scanStep === 'CONFIRM_CONSUMER' && selectedConsumer ? (
                <>
                  <button
                    type="button"
                    onClick={handleResetScan}
                    className="min-h-[48px] px-4 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-slate-200 text-sm font-medium flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer shrink-0"
                  >
                    <RotateCw className="w-4 h-4 text-slate-300" />
                    <span>Rescan</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleProceedToScanMeter}
                    className="flex-1 min-h-[48px] px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Proceed Scan Meter</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </>
              ) : scanStep === 'SCAN_UNIVERSAL' && universalResult ? (
                <>
                  <button
                    type="button"
                    onClick={() => galleryUploadInputRef.current?.click()}
                    className="min-h-[48px] px-4 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-slate-200 text-sm font-medium flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer shrink-0"
                  >
                    <Upload className="w-4 h-4 text-amber-400" />
                    <span>Upload</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRetakeUniversalPhoto}
                    className="flex-1 min-h-[48px] px-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Scan Another</span>
                  </button>
                </>
              ) : ocrResult && scanStep !== 'SUBMITTED' ? (
                validMeterSubmission ? (
                  <>
                    <button
                      type="button"
                      onClick={handleRetakeMeterPhoto}
                      className="min-h-[48px] px-4 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-slate-200 text-sm font-medium flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>Retake</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSendToAdmin}
                      disabled={isSendingToAdmin}
                      className="flex-1 min-h-[48px] px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
                    >
                      {isSendingToAdmin ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Saving…</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-4 h-4" />
                          <span>{isOffline ? 'Save to Offline Queue' : 'Send to Admin'}</span>
                        </>
                      )}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleRetakeMeterPhoto}
                      className="flex-1 min-h-[48px] px-4 rounded-2xl bg-white hover:bg-slate-100 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>Retake Photo</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenManualEntry}
                      className="min-h-[48px] px-4 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-white text-sm font-medium flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer shrink-0"
                    >
                      <Keyboard className="w-4 h-4 text-sky-400" />
                      <span>{selectedConsumer ? 'Type Manually' : 'Consumers'}</span>
                    </button>
                  </>
                )
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('history')}
                    className="min-h-[48px] px-3.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-slate-200 text-sm font-medium transition cursor-pointer shrink-0"
                  >
                    Logs
                  </button>
                  <button
                    type="button"
                    onClick={handleScanNextConsumer}
                    className="flex-1 min-h-[48px] px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Scan Next Meter</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
