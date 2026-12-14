import React from 'react';
import {
  Zap,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Crosshair,
  Move,
} from 'lucide-react';
import { formatOdometerReading } from '../constants/routes';
import { DetectedObjectBox, ImageQualityReport } from '../services/visionAnalysisService';
import { projectBoxForObjectCover } from '../utils/visionGeometry';

interface ScanOverlayProps {
  onCapture: () => void;
  onToggleTorch?: () => void;
  onFlipCamera?: () => void;
  onTypeReading?: () => void;
  onTapToFocus?: (nx: number, ny: number) => void;
  torchOn?: boolean;
  isProcessing?: boolean;
  cameraActive?: boolean;
  mode?: 'meter' | 'tag' | 'universal';
  isAutoScanning?: boolean;
  liveTagDetected?: string | null;
  liveReadingDigits?: string[] | null;
  liveReadingValue?: number | null;
  liveConfidence?: number;
  zoom?: number;
  onSetZoom?: (zoom: number) => void;
  isReadingClear?: boolean;
  clearConfidenceCount?: number;
  requiredConfidenceCount?: number;
  detectedObjects?: DetectedObjectBox[];
  qualityReport?: ImageQualityReport | null;
  liveDetectedNumbers?: string[];
  focusReticle?: { x: number; y: number; active: boolean } | null;
  videoDimensions?: { width: number; height: number } | null;
  containerDimensions?: { width: number; height: number } | null;
}

const getBoxAccent = (category: DetectedObjectBox['category']) => {
  switch (category) {
    case 'odometer':
      return {
        border: 'border-sky-400/90',
        corner: 'border-sky-300',
        dot: 'bg-sky-400',
      };
    case 'tag':
      return {
        border: 'border-emerald-400/90',
        corner: 'border-emerald-300',
        dot: 'bg-emerald-400',
      };
    case 'number':
      return {
        border: 'border-amber-400/90',
        corner: 'border-amber-300',
        dot: 'bg-amber-400',
      };
    case 'document':
      return {
        border: 'border-teal-400/90',
        corner: 'border-teal-300',
        dot: 'bg-teal-400',
      };
    default:
      return {
        border: 'border-white/75',
        corner: 'border-white',
        dot: 'bg-sky-300',
      };
  }
};

export const ScanOverlay: React.FC<ScanOverlayProps> = ({
  onToggleTorch,
  onFlipCamera,
  onTapToFocus,
  torchOn = false,
  mode = 'meter',
  liveTagDetected,
  liveReadingDigits,
  liveReadingValue,
  liveConfidence = 0,
  zoom = 1,
  onSetZoom,
  isReadingClear = false,
  clearConfidenceCount = 0,
  requiredConfidenceCount = 2,
  detectedObjects = [],
  qualityReport = null,
  liveDetectedNumbers = [],
  focusReticle = null,
  videoDimensions = null,
  containerDimensions = null,
}) => {
  const displayDigits =
    liveReadingValue !== null && liveReadingValue !== undefined
      ? formatOdometerReading(liveReadingValue).split('')
      : liveReadingDigits && liveReadingDigits.length === 5
      ? liveReadingDigits
      : null;
  const isDigitsIdentified = Boolean(displayDigits && displayDigits.length === 5);
  const pct = Math.round(liveConfidence * 100);

  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onTapToFocus) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0.05, Math.min(0.95, (e.clientY - rect.top) / rect.height));
    onTapToFocus(nx, ny);
  };

  const focusText = !qualityReport
    ? 'Focusing'
    : qualityReport.focusState === 'SHARP'
    ? `Sharp ${qualityReport.sharpnessScore}%`
    : qualityReport.focusState === 'FOCUSING'
    ? `Soft ${qualityReport.sharpnessScore}%`
    : `Blur ${qualityReport.sharpnessScore}%`;

  const focusColor =
    qualityReport?.focusState === 'SHARP'
      ? 'text-emerald-300'
      : qualityReport?.focusState === 'BLURRY'
      ? 'text-rose-300'
      : 'text-slate-200';

  const lightText = !qualityReport
    ? 'Auto light'
    : qualityReport.lightingState === 'GOOD'
    ? 'Good light'
    : qualityReport.lightingState === 'TOO_DARK'
    ? 'Low light'
    : qualityReport.lightingState === 'GLARE_OVEREXPOSED'
    ? 'Glare'
    : 'Low contrast';

  const lightColor =
    !qualityReport || qualityReport.lightingState === 'GOOD'
      ? 'text-slate-200'
      : 'text-amber-300';

  const projectedBoxes = detectedObjects
    .map((obj) => ({
      obj,
      projected: projectBoxForObjectCover(
        obj,
        videoDimensions?.width || 0,
        videoDimensions?.height || 0,
        containerDimensions?.width || 0,
        containerDimensions?.height || 0,
        zoom
      ),
    }))
    .filter((entry) => entry.projected.visible);

  const cornerColor =
    mode === 'tag'
      ? qualityReport?.isProperlyPositioned || liveTagDetected
        ? 'border-emerald-400'
        : 'border-white/90'
      : mode === 'universal'
      ? qualityReport?.isProperlyPositioned
        ? 'border-emerald-400'
        : 'border-amber-300/90'
      : isReadingClear
      ? 'border-emerald-400'
      : isDigitsIdentified
      ? 'border-sky-400'
      : 'border-white/90';

  return (
    <div
      onClick={handleSurfaceClick}
      className="absolute inset-0 flex flex-col justify-between z-20 overflow-hidden select-none"
    >
      {/* Subtle Top & Bottom Optical Scrims for Daylight Legibility */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/70 via-black/25 to-transparent z-0" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t from-black/80 via-black/35 to-transparent z-0" />

      {/* REAL-TIME OBJECT DETECTION BOUNDING BOXES LAYER */}
      <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden">
        {projectedBoxes.map(({ obj, projected }) => {
          const accent = getBoxAccent(obj.category);
          const confPct = Math.round((obj.confidence || 0.75) * 100);
          const labelPosClass =
            projected.labelPlacement === 'inside-top'
              ? 'top-1.5'
              : projected.labelPlacement === 'below'
              ? '-bottom-6'
              : '-top-6';
          const labelAlignClass = projected.labelAlign === 'right' ? 'right-0' : 'left-0';

          return (
            <div
              key={obj.id}
              data-testid="live-detection-box"
              style={{
                left: `${projected.leftPct}%`,
                top: `${projected.topPct}%`,
                width: `${projected.widthPct}%`,
                height: `${projected.heightPct}%`,
              }}
              className={`absolute border ${accent.border} rounded-lg transition-all duration-150 bg-transparent`}
            >
              <span className={`absolute -top-0.5 -left-0.5 w-2.5 h-2.5 border-t-2 border-l-2 rounded-tl ${accent.corner}`} />
              <span className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 border-t-2 border-r-2 rounded-tr ${accent.corner}`} />
              <span className={`absolute -bottom-0.5 -left-0.5 w-2.5 h-2.5 border-b-2 border-l-2 rounded-bl ${accent.corner}`} />
              <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 border-b-2 border-r-2 rounded-br ${accent.corner}`} />

              <div
                className={`absolute ${labelPosClass} ${labelAlignClass} max-w-[180px] inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-md text-[10px] font-mono font-medium text-white leading-tight tabular-nums`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${accent.dot}`} />
                <span className="truncate">{obj.label}</span>
                <span className="text-white/70 shrink-0">{confPct}%</span>
              </div>
            </div>
          );
        })}

        {/* Tap-to-Focus Indicator */}
        {focusReticle?.active && (
          <div
            style={{
              left: `${focusReticle.x * 100}%`,
              top: `${focusReticle.y * 100}%`,
            }}
            className="absolute -translate-x-1/2 -translate-y-1/2 w-16 h-16 rounded-2xl border border-amber-300/90 flex items-center justify-center transition-transform duration-150"
          >
            <span className="absolute -top-0.5 -left-0.5 w-3 h-3 border-t-2 border-l-2 border-amber-300 rounded-tl-md" />
            <span className="absolute -top-0.5 -right-0.5 w-3 h-3 border-t-2 border-r-2 border-amber-300 rounded-tr-md" />
            <span className="absolute -bottom-0.5 -left-0.5 w-3 h-3 border-b-2 border-l-2 border-amber-300 rounded-bl-md" />
            <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 border-b-2 border-r-2 border-amber-300 rounded-br-md" />
            <Crosshair className="w-3.5 h-3.5 text-amber-300/90" />
          </div>
        )}
      </div>

      {/* TOP UNBOXED OPTICAL STATUS BAR */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-20 px-3 pt-2.5 flex items-center justify-center pointer-events-auto"
      >
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/55 backdrop-blur-md border border-white/12 text-[11px] font-mono tabular-nums text-white/90 max-w-full">
          <span className="font-sans font-medium text-white shrink-0">
            {mode === 'tag' ? 'Tag Scan' : mode === 'universal' ? 'Doc & Object' : '5-Digit Dial'}
          </span>
          <span className="text-white/30">·</span>
          <span className={`truncate ${focusColor}`}>{focusText}</span>
          <span className="text-white/30">·</span>
          <span className={`truncate ${lightColor}`}>{lightText}</span>
          {mode === 'meter' && isDigitsIdentified && (
            <>
              <span className="text-white/30">·</span>
              <span className="text-sky-300 font-semibold shrink-0">{pct}%</span>
            </>
          )}
          {projectedBoxes.length > 0 && mode === 'universal' && (
            <>
              <span className="text-white/30">·</span>
              <span className="text-amber-300 shrink-0">{projectedBoxes.length} found</span>
            </>
          )}
        </div>
      </div>

      {/* CENTER PRECISION VIEWFINDER RETICLE */}
      <div className="relative z-20 flex-1 flex flex-col items-center justify-center pointer-events-none px-5">
        {mode === 'tag' ? (
          <div className="relative w-full max-w-[300px] h-28 rounded-2xl border border-white/20 bg-black/10 flex items-center justify-center transition-colors duration-200">
            <span className={`absolute -top-0.5 -left-0.5 w-6 h-6 border-t-2 border-l-2 rounded-tl-2xl transition-colors ${cornerColor}`} />
            <span className={`absolute -top-0.5 -right-0.5 w-6 h-6 border-t-2 border-r-2 rounded-tr-2xl transition-colors ${cornerColor}`} />
            <span className={`absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-2 border-l-2 rounded-bl-2xl transition-colors ${cornerColor}`} />
            <span className={`absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-2 border-r-2 rounded-br-2xl transition-colors ${cornerColor}`} />

            <div className="absolute inset-x-6 top-1/2 -translate-y-1/2 h-px bg-white/15" />

            {liveTagDetected ? (
              <div className="bg-black/80 backdrop-blur-md border border-emerald-400/50 rounded-xl px-3.5 py-1.5 flex items-center gap-2 z-10">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="text-sm font-mono font-semibold text-white tracking-wide tabular-nums">
                  {liveTagDetected}
                </span>
              </div>
            ) : (
              <span className="text-xs font-medium text-white/90 bg-black/55 backdrop-blur-md px-3 py-1 rounded-full border border-white/10 z-10">
                Align meter tag inside frame
              </span>
            )}
          </div>
        ) : mode === 'universal' ? (
          <div className="relative w-full max-w-[340px] h-44 rounded-2xl border border-white/15 bg-black/5 flex flex-col items-center justify-center transition-colors duration-200">
            <span className={`absolute -top-0.5 -left-0.5 w-7 h-7 border-t-2 border-l-2 rounded-tl-2xl transition-colors ${cornerColor}`} />
            <span className={`absolute -top-0.5 -right-0.5 w-7 h-7 border-t-2 border-r-2 rounded-tr-2xl transition-colors ${cornerColor}`} />
            <span className={`absolute -bottom-0.5 -left-0.5 w-7 h-7 border-b-2 border-l-2 rounded-bl-2xl transition-colors ${cornerColor}`} />
            <span className={`absolute -bottom-0.5 -right-0.5 w-7 h-7 border-b-2 border-r-2 rounded-br-2xl transition-colors ${cornerColor}`} />

            {/* Subtle rule-of-thirds photography grid */}
            <div className="absolute inset-y-3 left-1/3 w-px bg-white/10" />
            <div className="absolute inset-y-3 right-1/3 w-px bg-white/10" />
            <div className="absolute inset-x-3 top-1/3 h-px bg-white/10" />
            <div className="absolute inset-x-3 bottom-1/3 h-px bg-white/10" />

            {liveDetectedNumbers.length > 0 ? (
              <div className="z-10 bg-black/75 backdrop-blur-md border border-white/15 rounded-xl px-3.5 py-2 text-center max-w-[88%]">
                <span className="text-[10px] font-medium text-amber-300 block">Numbers detected</span>
                <span className="text-sm font-mono font-semibold text-white truncate block tabular-nums mt-0.5">
                  {liveDetectedNumbers.slice(0, 3).join(' · ')}
                </span>
              </div>
            ) : (
              <span className="z-10 text-xs font-medium text-white/90 bg-black/55 backdrop-blur-md px-3 py-1 rounded-full border border-white/10">
                Frame document, label, or object
              </span>
            )}
          </div>
        ) : (
          <div className="relative w-full max-w-[330px] flex flex-col items-center">
            <div
              className={`relative w-full h-28 rounded-2xl border transition-colors duration-200 flex items-center justify-center ${
                isReadingClear
                  ? 'border-emerald-400/70 bg-emerald-950/20'
                  : 'border-white/20 bg-black/15'
              }`}
            >
              <span className={`absolute -top-0.5 -left-0.5 w-6 h-6 border-t-2 border-l-2 rounded-tl-2xl transition-colors ${cornerColor}`} />
              <span className={`absolute -top-0.5 -right-0.5 w-6 h-6 border-t-2 border-r-2 rounded-tr-2xl transition-colors ${cornerColor}`} />
              <span className={`absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-2 border-l-2 rounded-bl-2xl transition-colors ${cornerColor}`} />
              <span className={`absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-2 border-r-2 rounded-br-2xl transition-colors ${cornerColor}`} />

              {/* 5 Precision Odometer Drum Slots */}
              <div className="flex items-center justify-center gap-1.5 sm:gap-2 z-10">
                {[0, 1, 2, 3, 4].map((i) => {
                  const digit = displayDigits && displayDigits[i] ? displayDigits[i] : null;
                  return (
                    <div
                      key={i}
                      className={`w-10 sm:w-11 h-14 rounded-xl flex items-center justify-center font-mono font-bold text-2xl sm:text-3xl transition-colors tabular-nums ${
                        digit !== null
                          ? isReadingClear
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-white text-slate-950'
                          : 'bg-black/45 border border-white/20 text-white/40'
                      }`}
                    >
                      {digit !== null ? digit : '·'}
                    </div>
                  );
                })}
              </div>

              {/* Subtle center alignment hairline */}
              <div
                className={`absolute inset-x-4 top-1/2 -translate-y-1/2 h-px transition-colors ${
                  isReadingClear ? 'bg-emerald-400/50' : 'bg-white/20'
                }`}
              />
            </div>

            {/* Stability lock bar */}
            {isReadingClear && clearConfidenceCount > 0 && (
              <div className="w-48 mt-2 bg-white/15 rounded-full h-1 overflow-hidden">
                <div
                  className="bg-emerald-400 h-full transition-all duration-200"
                  style={{
                    width: `${Math.min(
                      100,
                      (clearConfidenceCount / Math.max(1, requiredConfidenceCount)) * 100
                    )}%`,
                  }}
                />
              </div>
            )}

            {liveReadingValue !== null && liveReadingValue !== undefined && (
              <div className="mt-2 inline-flex items-center gap-2 rounded-full bg-black/70 backdrop-blur-md border border-white/15 px-3 py-1 text-xs font-mono tabular-nums">
                <span className={`font-semibold ${isReadingClear ? 'text-emerald-300' : 'text-white'}`}>
                  {formatOdometerReading(liveReadingValue)} m³
                </span>
                <span className="text-white/35">·</span>
                <span className="text-white/75">{pct}%</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM FLOATING GUIDANCE & OPTICAL CONTROLS */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-20 px-3 pb-3 pointer-events-auto space-y-2.5"
      >
        {/* Minimalist Guidance Whisper + Quality Line */}
        {qualityReport && (
          <div className="mx-auto max-w-[356px] flex flex-col items-center gap-1">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/10 text-[11px] font-medium text-white/90 max-w-full">
              {qualityReport.guidanceCue === 'READY' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : qualityReport.guidanceCue === 'ADJUST_LIGHT' || qualityReport.guidanceCue === 'HOLD_STEADY' ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <Move className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              )}
              <span className="truncate">{qualityReport.guidanceMessage}</span>
              <span className="text-white/35">·</span>
              <span className="font-mono text-white/80 shrink-0 tabular-nums">
                {qualityReport.qualityScore}%
              </span>
            </div>
            <div className="w-32 h-0.5 bg-white/15 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  qualityReport.guidanceCue === 'READY'
                    ? 'bg-emerald-400'
                    : qualityReport.isBlurry
                    ? 'bg-rose-400'
                    : 'bg-amber-400'
                }`}
                style={{ width: `${Math.max(8, Math.min(100, qualityReport.qualityScore))}%` }}
              />
            </div>
          </div>
        )}

        {/* Native Camera Optical Controls: Flash · Zoom Wheel · Flip Lens */}
        <div className="flex items-center justify-between max-w-md mx-auto">
          {onToggleTorch ? (
            <button
              onClick={onToggleTorch}
              type="button"
              className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center backdrop-blur-md transition active:scale-95 cursor-pointer ${
                torchOn
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-black/55 border border-white/15 text-white hover:bg-black/75'
              }`}
              aria-label="Toggle Flashlight"
              title="Toggle Flashlight"
            >
              <Zap className={`w-4 h-4 ${torchOn ? 'fill-current' : ''}`} />
            </button>
          ) : (
            <div className="w-11 h-11" />
          )}

          {onSetZoom && (
            <div className="inline-flex items-center gap-0.5 bg-black/55 backdrop-blur-md border border-white/15 rounded-full p-1">
              {[1, 1.5, 2].map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => onSetZoom(z)}
                  className={`min-w-[40px] min-h-[34px] px-2.5 rounded-full text-xs font-mono font-semibold transition cursor-pointer tabular-nums ${
                    zoom === z
                      ? 'bg-white text-slate-950'
                      : 'text-white/80 hover:text-white'
                  }`}
                >
                  {z}×
                </button>
              ))}
            </div>
          )}

          {onFlipCamera ? (
            <button
              onClick={onFlipCamera}
              type="button"
              className="min-w-[44px] min-h-[44px] rounded-full bg-black/55 border border-white/15 text-white hover:bg-black/75 flex items-center justify-center backdrop-blur-md transition active:scale-95 cursor-pointer"
              aria-label="Flip Camera"
              title="Switch Camera"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          ) : (
            <div className="w-11 h-11" />
          )}
        </div>
      </div>
    </div>
  );
};
