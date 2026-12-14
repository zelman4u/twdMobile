import React from 'react';
import { 
  ArrowLeft, 
  MapPin, 
  Phone, 
  Camera, 
  CheckCircle2, 
  Clock, 
  FileText, 
  History, 
  ShieldAlert, 
  Lock,
  AlertCircle,
  ChevronRight
} from 'lucide-react';
import { Consumer, MeterReading, StaffUser, ActiveScreen } from '../types';
import { 
  isValidatedForFieldReading, 
  getConsumerDeactivationReason,
  formatOdometerReading,
  parseReadingTimestamp,
} from '../constants/routes';
import {
  isConsumerStatusActive,
  formatConsumerStatusLabel,
} from '../services/moduleConsistency';

interface ConsumerDetailsScreenProps {
  consumer: Consumer;
  readings: MeterReading[];
  user?: StaffUser | null;
  onStartReading: (consumer: Consumer) => void;
  onScanMeter: (consumer: Consumer) => void;
  onNavigate: (screen: ActiveScreen) => void;
  onBack?: () => void;
  backLabel?: string;
}

export const ConsumerDetailsScreen: React.FC<ConsumerDetailsScreenProps> = ({
  consumer,
  readings,
  onStartReading,
  onScanMeter,
  onNavigate,
  onBack,
  backLabel = 'Consumers Directory',
}) => {
  const seenIds = new Set<string>();
  // Consumer's readings sorted newest first (deduplicated by reading ID)
  const consumerReadings = (readings || [])
    .filter((r) => {
      const matchId = Boolean(r.consumerId && consumer.id && r.consumerId.toLowerCase() === consumer.id.toLowerCase());
      const matchAcc = Boolean(
        r.accountNumber &&
          consumer.accountNumber &&
          r.accountNumber.trim().toLowerCase() === consumer.accountNumber.trim().toLowerCase()
      );
      if (!matchId && !matchAcc) return false;
      if (r.id && seenIds.has(r.id)) return false;
      if (r.id) seenIds.add(r.id);
      return true;
    })
    .sort((a, b) => {
      const timeA = parseReadingTimestamp(a);
      const timeB = parseReadingTimestamp(b);
      if (timeB !== timeA) return timeB - timeA;
      return (b.id || '').localeCompare(a.id || '');
    });

  const isReadyForReading = isValidatedForFieldReading(consumer);
  const deactivationReason = getConsumerDeactivationReason(consumer);

  const isReadingApproved = (r: MeterReading) => r.approvalStatus === 'approved' || r.status === 'APPROVED';
  const isReadingRejected = (r: MeterReading) => r.approvalStatus === 'rejected' || r.status === 'REJECTED';

  const latestRecorded =
    consumerReadings.find((r) => !isReadingRejected(r)) ||
    (consumer.currentMonthReading && !isReadingRejected(consumer.currentMonthReading)
      ? consumer.currentMonthReading
      : undefined);

  const activeBaseline = latestRecorded ? latestRecorded.currentReading : consumer.previousReading;
  const activeBaselineDate = latestRecorded
    ? `${latestRecorded.readingDate}${latestRecorded.readingTime ? ` ${latestRecorded.readingTime}` : ''}`
    : consumer.previousReadingDate;

  const displayedCurrentReading = latestRecorded || consumer.currentMonthReading;

  return (
    <div className="p-4 sm:p-5 max-w-4xl mx-auto w-full space-y-4 pb-20">
      {/* Top Header & Breadcrumb */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => (onBack ? onBack() : onNavigate('consumers'))}
          className="min-h-[44px] inline-flex items-center gap-2 pr-3 text-sm font-semibold text-sky-300 hover:text-sky-200 transition active:scale-95 cursor-pointer"
        >
          <span className="w-9 h-9 rounded-full bg-white/[0.06] border border-white/[0.08] flex items-center justify-center">
            <ArrowLeft className="w-4 h-4" />
          </span>
          <span className="truncate">{backLabel}</span>
        </button>

        <div className="flex items-center gap-2 text-xs font-semibold shrink-0">
          {consumer.meterStatus && !isConsumerStatusActive(consumer.meterStatus) && (
            <>
              <span className="text-rose-400 capitalize">Meter: {consumer.meterStatus}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
            </>
          )}
          <span className={isConsumerStatusActive(consumer.status) ? 'text-emerald-400' : 'text-rose-400'}>
            {formatConsumerStatusLabel(consumer.status)}
          </span>
        </div>
      </div>

      {/* Main Consumer Profile Card (Single Elevation, Zero Nested Boxes) */}
      <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-5 space-y-4">
        <div className="space-y-1.5">
          <h2 className="text-xl font-bold text-white leading-snug">
            {consumer.name}
          </h2>
          <div className="flex items-center gap-1.5 flex-wrap text-xs sm:text-sm text-slate-300">
            <span className="font-mono font-semibold text-sky-300">{consumer.accountNumber}</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>{consumer.category}</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className="font-mono text-slate-300">Route {consumer.routeCode} #{consumer.sequenceNo}</span>
          </div>
          <div className="text-xs sm:text-sm text-slate-300 flex items-center gap-1.5 pt-0.5">
            <MapPin className="w-4 h-4 text-slate-500 shrink-0" />
            <span>{consumer.address}</span>
          </div>
          {consumer.contactNumber && (
            <div className="text-xs sm:text-sm text-slate-300 flex items-center gap-1.5 font-mono">
              <Phone className="w-4 h-4 text-slate-500 shrink-0" />
              <span>{consumer.contactNumber}</span>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        {!isReadyForReading ? (
          <div className="pt-3.5 border-t border-white/[0.07] flex items-start gap-2.5 text-xs text-rose-300">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <span className="font-semibold block">Reading Disabled</span>
              <p className="text-rose-200/80 leading-relaxed">
                {deactivationReason || 'This account or water meter is inactive and withheld from field reading capture.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onScanMeter(consumer)}
                className="min-h-[48px] px-3.5 bg-white/[0.08] hover:bg-white/[0.12] border border-white/[0.08] text-white rounded-2xl text-sm font-semibold flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
              >
                <Camera className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Scan Camera</span>
              </button>

              <button
                type="button"
                onClick={() => onStartReading(consumer)}
                className="min-h-[48px] px-3.5 bg-sky-400 hover:bg-sky-300 text-slate-950 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 shadow-[0_8px_22px_-6px_rgba(56,189,248,0.45)] transition active:scale-[0.98] cursor-pointer"
              >
                <FileText className="w-4 h-4 shrink-0" />
                <span>{latestRecorded ? 'New Reading' : 'Enter Reading'}</span>
              </button>
            </div>

            {latestRecorded && (
              <div className="flex items-center justify-between gap-2 text-xs text-slate-400 pt-0.5">
                <span>
                  Active baseline:{' '}
                  <strong className="font-mono font-bold text-white tabular-nums">
                    {formatOdometerReading(latestRecorded.currentReading)} m³
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('history')}
                  className="min-h-[36px] text-sky-300 hover:text-sky-200 font-semibold inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                >
                  <span>All Readings</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Hairline Meter Specs Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 pt-4 border-t border-white/[0.07] font-mono">
          <div className="min-w-0">
            <span className="text-[11px] font-sans font-medium text-slate-400 block">Meter Tag</span>
            <span className="font-semibold text-sky-300 text-sm block mt-0.5 truncate">
              {consumer.meterNumber || consumer.meterSerial || 'TAG-N/A'}
            </span>
          </div>

          <div className="min-w-0">
            <span className="text-[11px] font-sans font-medium text-slate-400 block">Meter Size</span>
            <span className="font-semibold text-slate-100 text-sm block mt-0.5">
              {consumer.meterSize || '1/2"'}
            </span>
          </div>

          <div className="min-w-0">
            <span className="text-[11px] font-sans font-medium text-slate-400 block">
              {latestRecorded ? 'Active Baseline' : 'Previous Reading'}
            </span>
            <span className="font-semibold text-slate-100 text-sm block mt-0.5 tabular-nums">
              {formatOdometerReading(activeBaseline)} m³
            </span>
          </div>

          <div className="min-w-0">
            <span className="text-[11px] font-sans font-medium text-slate-400 block">3-Mo Average</span>
            <span className="font-semibold text-emerald-400 text-sm block mt-0.5 tabular-nums">
              {consumer.averageConsumption} m³
            </span>
          </div>
        </div>
      </div>

      {/* Latest Reading Summary Card */}
      {displayedCurrentReading ? (
        <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-5 space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-base text-white">Latest Reading</h3>
              <span className="text-xs text-slate-400 font-mono">
                {displayedCurrentReading.readingDate}
                {displayedCurrentReading.readingTime ? ` · ${displayedCurrentReading.readingTime}` : ''}
              </span>
            </div>

            {isReadingApproved(displayedCurrentReading) ? (
              <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1 shrink-0 whitespace-nowrap">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>Approved</span>
              </span>
            ) : isReadingRejected(displayedCurrentReading) ? (
              <span className="text-xs font-semibold text-rose-300 flex items-center gap-1 shrink-0 whitespace-nowrap">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                <span>Flagged</span>
              </span>
            ) : (
              <span className="text-xs font-semibold text-amber-300 flex items-center gap-1 shrink-0 whitespace-nowrap">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                <span>Pending</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 divide-x divide-white/[0.07] border-t border-white/[0.07] pt-3.5 text-center font-mono">
            <div className="min-w-0 px-1.5 flex flex-col items-center">
              <span className="text-[11px] font-sans font-medium text-slate-400">Previous</span>
              <span className="text-[15px] sm:text-base font-semibold text-slate-100 tabular-nums mt-0.5">
                {formatOdometerReading(displayedCurrentReading.previousReading ?? consumer.previousReading)}
              </span>
            </div>

            <div className="min-w-0 px-1.5 flex flex-col items-center">
              <span className="text-[11px] font-sans font-medium text-sky-300">Present</span>
              <span className="text-[15px] sm:text-base font-bold text-white tabular-nums mt-0.5">
                {formatOdometerReading(displayedCurrentReading.currentReading)}
              </span>
            </div>

            <div className="min-w-0 px-1.5 flex flex-col items-center">
              <span className="text-[11px] font-sans font-medium text-emerald-300">Consumed</span>
              <span className="text-[15px] sm:text-base font-bold text-emerald-400 tabular-nums mt-0.5">
                +{displayedCurrentReading.consumption} <span className="text-[11px] font-sans font-normal text-slate-400">m³</span>
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06] text-xs text-slate-400">
            <span className="truncate">
              Reader: <strong className="text-slate-200 font-medium">{displayedCurrentReading.readerName || 'Field Reader'}</strong>
            </span>
            {isReadyForReading && (
              <button
                type="button"
                onClick={() => onStartReading(consumer)}
                className="min-h-[36px] text-sky-300 hover:text-sky-200 font-semibold flex items-center gap-0.5 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <span>Record Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-semibold text-sm text-white">No Reading Recorded Yet</div>
            <div className="text-xs text-slate-400 font-mono mt-0.5 tabular-nums">
              Baseline: {formatOdometerReading(consumer.previousReading)} m³
            </div>
          </div>

          {isReadyForReading ? (
            <button
              type="button"
              onClick={() => onStartReading(consumer)}
              className="min-h-[44px] px-4 bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold rounded-2xl text-xs transition flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap active:scale-[0.98]"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Enter Reading</span>
            </button>
          ) : (
            <span className="text-xs text-rose-400 flex items-center gap-1 shrink-0 font-semibold">
              <Lock className="w-3.5 h-3.5" />
              <span>Locked</span>
            </span>
          )}
        </div>
      )}

      {/* Reading History Section (Unified Single-Card List) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <History className="w-4 h-4 text-sky-400" />
            <span>Reading History</span>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {consumerReadings.length} {consumerReadings.length === 1 ? 'record' : 'records'}
          </span>
        </div>

        {consumerReadings.length === 0 ? (
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-6 text-center text-slate-400 text-xs space-y-1.5">
            <div className="font-semibold text-slate-200 text-sm">Initial Baseline Active</div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Starting baseline: <strong className="text-slate-200 font-mono">{formatOdometerReading(consumer.previousReading)} m³</strong>
              {activeBaselineDate ? ` (${activeBaselineDate})` : ''}. Future readings logged for this account will appear here.
            </p>
          </div>
        ) : (
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl divide-y divide-white/[0.07] overflow-hidden">
            {consumerReadings.map((reading) => {
              const isApproved = isReadingApproved(reading);
              const isRejected = isReadingRejected(reading);

              return (
                <div key={reading.id} className="p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs sm:text-sm font-semibold text-white font-mono">
                      {reading.readingDate}
                      {reading.readingTime ? ` · ${reading.readingTime}` : ''}
                    </span>

                    {isApproved ? (
                      <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1 whitespace-nowrap">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Approved</span>
                      </span>
                    ) : isRejected ? (
                      <span className="text-xs font-semibold text-rose-300 flex items-center gap-1 whitespace-nowrap">
                        <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                        <span>Flagged</span>
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-amber-300 flex items-center gap-1 whitespace-nowrap">
                        <Clock className="w-3.5 h-3.5 text-amber-400" />
                        <span>Pending</span>
                      </span>
                    )}
                  </div>

                  {/* Clean 3-Column Readings-Only Row */}
                  <div className="grid grid-cols-3 divide-x divide-white/[0.07] text-center font-mono items-center">
                    <div className="min-w-0 px-1.5 flex flex-col justify-center">
                      <span className="text-[11px] font-sans font-medium text-slate-400">Previous</span>
                      <span className="text-[15px] font-semibold text-slate-100 tabular-nums mt-0.5">
                        {formatOdometerReading(reading.previousReading)}
                      </span>
                    </div>
                    <div className="min-w-0 px-1.5 flex flex-col justify-center">
                      <span className="text-[11px] font-sans font-medium text-sky-300">Present</span>
                      <span className="text-[15px] font-bold text-white tabular-nums mt-0.5">
                        {formatOdometerReading(reading.currentReading)}
                      </span>
                    </div>
                    <div className="min-w-0 px-1.5 flex flex-col justify-center">
                      <span className="text-[11px] font-sans font-medium text-emerald-300">Consumed</span>
                      <span className="text-[15px] font-bold text-emerald-400 tabular-nums mt-0.5">
                        +{reading.consumption} <span className="text-[11px] font-sans font-normal text-slate-400">m³</span>
                      </span>
                    </div>
                  </div>

                  <div className="text-xs text-slate-400 flex flex-wrap items-center justify-between gap-1.5">
                    <span>
                      Reader: <strong className="text-slate-200 font-medium">{reading.readerName || reading.readerId}</strong>
                    </span>
                    {reading.approvedBy && isApproved && (
                      <span className="text-emerald-400">Verified by {reading.approvedBy}</span>
                    )}
                    {reading.remarks && (
                      <span className="text-slate-400 italic w-full">Note: {reading.remarks}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default ConsumerDetailsScreen;
