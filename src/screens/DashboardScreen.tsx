import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  CheckCircle2,
  Camera,
  FileText,
  ChevronRight,
  Clock,
  AlertCircle,
  CloudUpload,
  History,
  Lock,
  Wifi,
  WifiOff,
  MapPin
} from 'lucide-react';
import { Consumer, MeterReading, StaffUser, SyncState, ActiveScreen } from '../types';
import {
  extractReaderRoutes,
  formatOdometerReading,
  isValidatedForFieldReading,
  isConsumerDisconnected,
  isConsumerUnverified,
  parseReadingTimestamp,
} from '../constants/routes';
import { MOTION_EASE } from '../services/screenMotion';

interface DashboardScreenProps {
  user: StaffUser | null;
  consumers: Consumer[];
  allRouteConsumers?: Consumer[];
  readings: MeterReading[];
  pendingSyncCount?: number;
  syncState: SyncState;
  onNavigate: (screen: ActiveScreen) => void;
  onNavigateToConsumers?: (filter: 'READY' | 'UNREAD' | 'READ') => void;
  onNavigateToHistory?: (filter: 'ALL' | 'pending' | 'approved' | 'flagged') => void;
  onSelectConsumer?: (consumer: Consumer) => void;
  onStartReading?: (consumer: Consumer) => void;
  onSyncTrigger: () => void;
  onOpenApkModal?: () => void;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  user,
  consumers,
  allRouteConsumers,
  readings,
  pendingSyncCount,
  syncState,
  onNavigate,
  onNavigateToConsumers,
  onNavigateToHistory,
  onSelectConsumer,
  onStartReading,
}) => {
  const effectivePendingSyncCount = pendingSyncCount ?? syncState.pendingCount;
  const consumerLookupPool =
    allRouteConsumers && allRouteConsumers.length > 0 ? allRouteConsumers : consumers;
  const shouldReduceMotion = useReducedMotion();

  const deduplicatedConsumers = React.useMemo(() => {
    const seen = new Set<string>();
    const list: Consumer[] = [];
    for (const c of consumers) {
      const key = (c.accountNumber || '').trim().toLowerCase() || c.id;
      if (!seen.has(key)) {
        seen.add(key);
        list.push(c);
      }
    }
    return list.sort((a, b) => {
      const seqA = a.sequenceNo ?? 99999;
      const seqB = b.sequenceNo ?? 99999;
      if (seqA !== seqB) return seqA - seqB;
      return (a.accountNumber || '').localeCompare(b.accountNumber || '');
    });
  }, [consumers]);

  const totalAssigned = deduplicatedConsumers.length;
  const readCount = deduplicatedConsumers.filter((c: Consumer) => c.isReadThisMonth).length;
  const unreadCount = Math.max(0, totalAssigned - readCount);
  const percentComplete = totalAssigned > 0 ? Math.round((readCount / totalAssigned) * 100) : 0;

  const isReadingApproved = (r: MeterReading) => r.approvalStatus === 'approved' || r.status === 'APPROVED';
  const isReadingRejected = (r: MeterReading) => r.approvalStatus === 'rejected' || r.status === 'REJECTED';
  const isReadingPending = (r: MeterReading) => !isReadingApproved(r) && !isReadingRejected(r);

  const deduplicatedReadings = React.useMemo(() => {
    const sorted = [...readings].sort((a, b) => {
      const timeA = parseReadingTimestamp(a);
      const timeB = parseReadingTimestamp(b);
      if (timeB !== timeA) {
        return timeB - timeA;
      }
      const accA = a.accountNumber || a.consumerName || a.id;
      const accB = b.accountNumber || b.consumerName || b.id;
      return accA.localeCompare(accB);
    });

    const seen = new Set<string>();
    const list: MeterReading[] = [];
    for (const r of sorted) {
      const key = (r.accountNumber || '').trim().toLowerCase() || (r.consumerId || '').trim().toLowerCase() || r.id;
      if (!seen.has(key)) {
        seen.add(key);
        list.push(r);
      }
    }
    return list;
  }, [readings]);

  const approvedCount = deduplicatedReadings.filter(isReadingApproved).length;
  const pendingCount = deduplicatedReadings.filter(isReadingPending).length;

  const nextMetersOnRoute = React.useMemo(() => {
    return deduplicatedConsumers
      .filter((c) => isValidatedForFieldReading(c) && !c.isReadThisMonth)
      .slice(0, 3);
  }, [deduplicatedConsumers]);

  const recentReadings = deduplicatedReadings.slice(0, 3);

  const assignedRoutes = extractReaderRoutes(user);
  const routeLabel =
    assignedRoutes.length > 0
      ? assignedRoutes.join(', ')
      : user?.zone || 'Assigned Area';

  const ringRadius = 32;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (percentComplete / 100) * ringCircumference;

  const sectionEntrance = (delay: number) => ({
    initial: shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: shouldReduceMotion ? 0 : 0.22, delay: shouldReduceMotion ? 0 : delay, ease: MOTION_EASE },
  });

  return (
    <div className="flex-1 p-4 sm:p-5 max-w-4xl mx-auto w-full space-y-5 pb-20">
      {/* 1. HERO SHIFT CARD (Single Elevation, Zero Nested Boxes) */}
      <motion.section
        {...sectionEntrance(0)}
        className="rounded-3xl bg-gradient-to-br from-[#0e172a] via-[#0b1120] to-[#081529] border border-white/10 p-5 shadow-xl space-y-5"
      >
        {/* Top Row: Shift Title & Gateway Action */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-slate-400 font-medium truncate">
              <span className="text-slate-300">{user?.name || 'Field Staff'}</span>
              <span className="mx-1.5 text-slate-600">·</span>
              <span className="text-sky-300 font-mono">{routeLabel}</span>
            </p>
            <h2 className="text-2xl font-bold text-white tracking-tight mt-0.5">
              Today&apos;s Field Shift
            </h2>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('system_connection')}
            className="min-h-[44px] px-3.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold transition flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95"
            title="Check Central Server & Sync Gateway"
          >
            {syncState.isOnline ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-slate-200">Gateway</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                <span className="text-slate-300">Offline</span>
              </>
            )}
          </button>
        </div>

        {/* Open Progress Ring + Route Summary (No Nested Bordered Box) */}
        <div className="flex items-center gap-5 py-1">
          <div className="relative w-20 h-20 shrink-0 flex items-center justify-center">
            <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80" aria-hidden="true">
              <circle
                cx="40"
                cy="40"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="6"
                className="text-white/[0.08]"
              />
              <motion.circle
                cx="40"
                cy="40"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                initial={{ strokeDashoffset: ringCircumference }}
                animate={{ strokeDashoffset: ringOffset }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.45, ease: [0.16, 1, 0.3, 1] }}
                className="text-sky-400"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-base font-bold font-mono text-white tabular-nums leading-none">
                {percentComplete}%
              </span>
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-3xl font-bold font-mono text-white tabular-nums leading-none">
              {readCount}
              <span className="text-sm font-sans font-medium text-slate-400"> / {totalAssigned} meters</span>
            </div>
            <p className="text-xs sm:text-sm text-slate-300 leading-snug">
              {unreadCount === 0
                ? 'All assigned route meters captured for this cycle.'
                : `${unreadCount} meter${unreadCount === 1 ? '' : 's'} remaining on your route`}
            </p>
          </div>
        </div>

        {/* Primary & Secondary Capture Actions */}
        <div className="flex items-stretch gap-2.5 pt-1">
          <motion.button
            type="button"
            onClick={() => onNavigate('scan_meter')}
            whileTap={shouldReduceMotion ? undefined : { scale: 0.97 }}
            className="flex-1 min-h-[52px] px-5 py-3 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm transition flex items-center justify-center gap-2 shadow-lg shadow-sky-500/20 cursor-pointer"
          >
            <Camera className="w-5 h-5 shrink-0" />
            <span>Scan Meter</span>
          </motion.button>

          <button
            type="button"
            onClick={() => onNavigate('reading_entry')}
            className="min-h-[52px] px-4 py-3 rounded-2xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-white font-semibold text-sm transition flex items-center justify-center gap-2 active:scale-[0.98] cursor-pointer shrink-0"
            title="Manual Reading Entry"
          >
            <FileText className="w-4 h-4 text-sky-400 shrink-0" />
            <span>Manual</span>
          </button>
        </div>

        {/* Contextual Sync Alert Row */}
        {effectivePendingSyncCount > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('batch_submission')}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-amber-500/12 hover:bg-amber-500/18 border border-amber-400/25 text-amber-200 text-xs font-semibold flex items-center justify-between gap-2 transition cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CloudUpload className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate tabular-nums">
                {effectivePendingSyncCount} reading{effectivePendingSyncCount === 1 ? '' : 's'} waiting in Sync Queue
              </span>
            </div>
            <ChevronRight className="w-4 h-4 text-amber-400 shrink-0" />
          </button>
        )}
      </motion.section>

      {/* 2. COMPACT 3-METRIC STATUS STRIP */}
      <motion.section
        {...sectionEntrance(0.04)}
        aria-label="Reading status overview"
        className="grid grid-cols-3 divide-x divide-white/[0.07] bg-slate-900/75 border border-white/[0.08] rounded-3xl overflow-hidden"
      >
        <button
          type="button"
          onClick={() =>
            onNavigateToConsumers ? onNavigateToConsumers('UNREAD') : onNavigate('consumers')
          }
          className="min-h-[72px] px-2 py-3.5 flex flex-col items-center justify-center text-center hover:bg-white/[0.04] transition cursor-pointer"
        >
          <span className="text-2xl font-bold font-mono text-white tabular-nums leading-none">
            {unreadCount}
          </span>
          <span className="text-xs text-slate-400 font-medium mt-1.5">Unread</span>
        </button>

        <button
          type="button"
          onClick={() =>
            onNavigateToHistory ? onNavigateToHistory('pending') : onNavigate('history')
          }
          className="min-h-[72px] px-2 py-3.5 flex flex-col items-center justify-center text-center hover:bg-white/[0.04] transition cursor-pointer"
        >
          <span className="text-2xl font-bold font-mono text-amber-400 tabular-nums leading-none">
            {pendingCount}
          </span>
          <span className="text-xs text-slate-400 font-medium mt-1.5">Pending</span>
        </button>

        <button
          type="button"
          onClick={() =>
            onNavigateToHistory ? onNavigateToHistory('approved') : onNavigate('history')
          }
          className="min-h-[72px] px-2 py-3.5 flex flex-col items-center justify-center text-center hover:bg-white/[0.04] transition cursor-pointer"
        >
          <span className="text-2xl font-bold font-mono text-emerald-400 tabular-nums leading-none">
            {approvedCount}
          </span>
          <span className="text-xs text-slate-400 font-medium mt-1.5">Approved</span>
        </button>
      </motion.section>

      {/* 3. NEXT ON ROUTE */}
      <motion.section {...sectionEntrance(0.08)} className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-base font-semibold text-white">
            Next on Route
          </h3>
          <button
            type="button"
            onClick={() =>
              onNavigateToConsumers ? onNavigateToConsumers('READY') : onNavigate('consumers')
            }
            className="min-h-[40px] px-1 text-xs font-semibold text-sky-300 hover:text-sky-200 flex items-center gap-0.5 cursor-pointer"
          >
            <span>All {totalAssigned}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {nextMetersOnRoute.length === 0 ? (
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-6 text-center space-y-1.5">
            <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
            <p className="text-base font-semibold text-white">Route Shift Complete</p>
            <p className="text-xs text-slate-400">
              All verified meters on your route have been read.
            </p>
          </div>
        ) : (
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl divide-y divide-white/[0.07] overflow-hidden">
            {nextMetersOnRoute.map((consumer) => (
              <div
                key={consumer.id}
                className="p-4 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (onSelectConsumer) onSelectConsumer(consumer);
                  }}
                  className="min-w-0 flex-1 space-y-1 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-mono text-slate-400">
                    <span className="text-sky-300 font-semibold">{consumer.accountNumber}</span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span>Seq #{consumer.sequenceNo}</span>
                  </div>
                  <h4 className="text-base font-semibold text-white leading-snug truncate">
                    {consumer.name}
                  </h4>
                  <div className="flex items-center gap-1.5 text-xs text-slate-400 min-w-0">
                    <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="truncate">{consumer.address}</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (onStartReading) onStartReading(consumer);
                  }}
                  className="min-h-[44px] px-4 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold flex items-center gap-1 shrink-0 transition active:scale-95 cursor-pointer"
                >
                  <span>Read</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </motion.section>

      {/* 4. RECENT READINGS */}
      <motion.section {...sectionEntrance(0.12)} className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-base font-semibold text-white">
            Recent Readings
          </h3>
          <button
            type="button"
            onClick={() =>
              onNavigateToHistory ? onNavigateToHistory('ALL') : onNavigate('history')
            }
            className="min-h-[40px] px-1 text-xs font-semibold text-sky-300 hover:text-sky-200 flex items-center gap-0.5 cursor-pointer"
          >
            <span>View All ({deduplicatedReadings.length})</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {recentReadings.length === 0 ? (
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-6 text-center text-slate-400 flex items-center justify-center gap-2">
            <History className="w-4 h-4 text-slate-500 shrink-0" />
            <span className="text-xs">No meter readings logged on this device yet.</span>
          </div>
        ) : (
          <div className="space-y-3">
            {recentReadings.map((reading) => {
              const isApproved = isReadingApproved(reading);
              const isRejected = isReadingRejected(reading);
              const isPending = isReadingPending(reading);

              const consumer = (consumerLookupPool || []).find(
                (c) =>
                  (Boolean(c.accountNumber) &&
                    Boolean(reading.accountNumber) &&
                    c.accountNumber.trim().toLowerCase() === reading.accountNumber.trim().toLowerCase()) ||
                  (Boolean(c.id) && Boolean(reading.consumerId) && c.id.toLowerCase() === reading.consumerId.toLowerCase()) ||
                  (Boolean(c.meterSerial) &&
                    Boolean(reading.meterSerial) &&
                    c.meterSerial.trim().toLowerCase() === reading.meterSerial.trim().toLowerCase())
              );

              const isAccountDisconnected = Boolean(consumer && isConsumerDisconnected(consumer));
              const isAccountUnverified = Boolean(consumer && isConsumerUnverified(consumer));

              const handleOpenHistory = () => {
                if (!onSelectConsumer) return;
                if (consumer) {
                  onSelectConsumer(consumer);
                  return;
                }
                onSelectConsumer({
                  id: reading.consumerId || `CON-${reading.accountNumber}`,
                  accountNumber: reading.accountNumber,
                  name: reading.consumerName || 'Water Consumer',
                  address: reading.barangay ? `Brgy. ${reading.barangay}, Tagoloan` : 'Tagoloan, Misamis Oriental',
                  barangay: reading.barangay || 'Poblacion',
                  routeCode: reading.routeCode || 'R-01',
                  sequenceNo: 0,
                  category: 'Residential',
                  rateCode: 'RES-01',
                  meterSerial: reading.meterSerial || 'TAG-N/A',
                  meterNumber: reading.meterSerial || 'TAG-N/A',
                  meterSize: '1/2"',
                  meterStatus: 'active',
                  status: 'Active',
                  previousReading: reading.previousReading ?? 0,
                  previousReadingDate: reading.readingDate,
                  averageConsumption: reading.consumption ?? 0,
                  gpsCoordinates: reading.gpsCoordinates || { lat: 8.5382, lng: 124.7568 },
                  isReadThisMonth: true,
                  currentMonthReading: reading,
                  lastSyncDate: new Date().toISOString(),
                });
              };

              return (
                <button
                  type="button"
                  key={reading.id}
                  onClick={handleOpenHistory}
                  className="w-full text-left bg-slate-900/75 border border-white/[0.08] hover:border-sky-400/40 rounded-3xl p-4 space-y-3 transition cursor-pointer active:scale-[0.99]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <h4 className="text-base font-semibold text-white leading-snug truncate">
                        {reading.consumerName}
                      </h4>
                      <div className="flex items-center gap-1.5 text-xs text-slate-400">
                        <span className="font-mono font-semibold text-sky-300">{reading.accountNumber}</span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="font-mono truncate">{reading.meterSerial}</span>
                      </div>
                    </div>

                    {isPending && (
                      <span className="text-xs font-semibold text-amber-300 flex items-center gap-1 shrink-0 whitespace-nowrap pt-0.5">
                        <Clock className="w-3.5 h-3.5 text-amber-400" />
                        <span>Pending</span>
                      </span>
                    )}

                    {isApproved && (
                      <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1 shrink-0 whitespace-nowrap pt-0.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Approved</span>
                      </span>
                    )}

                    {isRejected && (
                      <span className="text-xs font-semibold text-rose-300 flex items-center gap-1 shrink-0 whitespace-nowrap pt-0.5">
                        <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                        <span>Flagged</span>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 divide-x divide-white/[0.07] border-t border-white/[0.07] pt-3 text-center font-mono">
                    <div className="min-w-0 px-1.5 flex flex-col items-center">
                      <span className="text-[11px] font-sans font-medium text-slate-400">
                        Previous
                      </span>
                      <span className="text-[15px] font-semibold text-slate-100 tabular-nums mt-0.5">
                        {formatOdometerReading(reading.previousReading)}
                      </span>
                    </div>

                    <div className="min-w-0 px-1.5 flex flex-col items-center">
                      <span className="text-[11px] font-sans font-medium text-sky-300">
                        Present
                      </span>
                      <span className="text-[15px] font-bold text-sky-200 tabular-nums mt-0.5">
                        {formatOdometerReading(reading.currentReading)}
                      </span>
                    </div>

                    <div className="min-w-0 px-1.5 flex flex-col items-center">
                      <span className="text-[11px] font-sans font-medium text-emerald-300">
                        Used
                      </span>
                      <span className="text-[15px] font-bold text-emerald-400 tabular-nums mt-0.5">
                        +{reading.consumption} <span className="text-xs font-sans font-normal text-slate-400">m³</span>
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-xs text-slate-400">
                    <span className="font-mono text-xs truncate">
                      {reading.readingDate}
                    </span>

                    <div className="flex items-center gap-2 shrink-0">
                      {(isAccountDisconnected || isAccountUnverified) && (
                        <span className="text-rose-300 font-medium text-xs inline-flex items-center gap-1 whitespace-nowrap">
                          <Lock className="w-3.5 h-3.5" />
                          <span>{isAccountDisconnected ? 'Disconnected' : 'Unverified'}</span>
                        </span>
                      )}
                      <span className="text-sky-300 font-semibold flex items-center gap-0.5 whitespace-nowrap">
                        <span>History</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </motion.section>
    </div>
  );
};

export default DashboardScreen;
