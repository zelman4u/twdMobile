import React, { useState, useMemo, useEffect } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { SPRING_TAB_INDICATOR } from '../services/screenMotion';
import {
  ArrowLeft,
  Search,
  History,
  CheckCircle2,
  Clock,
  AlertCircle,
  RefreshCw,
  ShieldCheck,
  ChevronRight,
  Lock,
  X
} from 'lucide-react';
import { MeterReading, ActiveScreen, Consumer } from '../types';
import {
  formatOdometerReading,
  parseReadingTimestamp,
  isValidatedForFieldReading,
  isConsumerDisconnected,
  isConsumerUnverified
} from '../constants/routes';
import { SyncService } from '../services/syncService';
import { SwipeableAlertBanner, AnimatePresence } from '../components/SwipeDismiss';

export const isReadingApproved = (r: MeterReading) => r.approvalStatus === 'approved' || r.status === 'APPROVED';
export const isReadingRejected = (r: MeterReading) => r.approvalStatus === 'rejected' || r.status === 'REJECTED';
export const isReadingPending = (r: MeterReading) => !isReadingApproved(r) && !isReadingRejected(r);

export interface ReadingHistoryRowProps {
  reading: MeterReading;
  consumer?: Consumer;
  accountReadingCount: number;
  onSelectConsumer?: (consumer: Consumer) => void;
}

const buildFallbackConsumerFromReading = (reading: MeterReading): Consumer => ({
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

/**
 * Memoized single reading row component.
 * Displays the latest reading summary per consumer account so the list never duplicates accounts,
 * while tapping the row or consumer name opens that account's complete reading history.
 */
export const ReadingHistoryRow: React.FC<ReadingHistoryRowProps> = React.memo(
  ({ reading, consumer, accountReadingCount, onSelectConsumer }) => {
    const isApproved = isReadingApproved(reading);
    const isRejected = isReadingRejected(reading);
    const isPending = isReadingPending(reading);

    const isAccountDisconnected = Boolean(consumer && isConsumerDisconnected(consumer));
    const isAccountUnverified = Boolean(consumer && isConsumerUnverified(consumer));
    const displayName = consumer?.name || reading.consumerName;

    const handleRowClick = () => {
      if (!onSelectConsumer) return;
      onSelectConsumer(consumer || buildFallbackConsumerFromReading(reading));
    };

    return (
      <button
        type="button"
        onClick={handleRowClick}
        title={`View ${displayName}'s complete reading history (${accountReadingCount} record${accountReadingCount === 1 ? '' : 's'})`}
        className={`w-full text-left reading-card rounded-3xl p-4 sm:p-5 space-y-3.5 border transition-colors cursor-pointer ${
          isAccountDisconnected || isAccountUnverified
            ? 'bg-rose-950/15 border-rose-500/25 hover:border-amber-400/45'
            : 'bg-slate-900/75 border-white/[0.08] hover:border-sky-400/35'
        }`}
      >
        {/* Row 1: Consumer Name + Clean Unboxed Status */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <h4 className="font-semibold text-[16px] text-white leading-snug truncate">
              {displayName}
            </h4>
            <div className="flex items-center gap-1.5 text-xs text-slate-400 flex-wrap">
              <span className="font-mono font-semibold text-sky-300">{reading.accountNumber}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="font-mono text-slate-300">{reading.meterSerial}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="tabular-nums text-slate-400">
                {accountReadingCount} {accountReadingCount === 1 ? 'log' : 'logs'}
              </span>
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

        {/* Row 2: Hairline 3-Column Odometer Metrics */}
        <div className="grid grid-cols-3 divide-x divide-white/[0.07] border-t border-white/[0.07] pt-3 text-center font-mono">
          <div className="min-w-0 px-1.5 flex flex-col items-center">
            <span className="text-[11px] font-sans font-medium text-slate-400">
              Previous
            </span>
            <span className="text-[15px] sm:text-base font-semibold text-slate-100 tabular-nums mt-0.5">
              {formatOdometerReading(reading.previousReading)}
            </span>
          </div>

          <div className="min-w-0 px-1.5 flex flex-col items-center">
            <span className="text-[11px] font-sans font-medium text-sky-300">
              Present
            </span>
            <span className="text-[15px] sm:text-base font-bold text-white tabular-nums mt-0.5">
              {formatOdometerReading(reading.currentReading)}
            </span>
          </div>

          <div className="min-w-0 px-1.5 flex flex-col items-center">
            <span className="text-[11px] font-sans font-medium text-emerald-300">
              Consumed
            </span>
            <span className="text-[15px] sm:text-base font-bold text-emerald-400 tabular-nums mt-0.5">
              +{reading.consumption} <span className="text-[11px] font-sans font-normal text-slate-400">m³</span>
            </span>
          </div>
        </div>

        {/* Row 3: Quiet Footer Metadata & History Cue */}
        <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06] text-xs text-slate-400">
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            <span className="font-mono shrink-0">{reading.readingDate}</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className="truncate">{reading.readerName || reading.readerId}</span>
            {isApproved && (
              <>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="text-emerald-300 font-medium inline-flex items-center gap-1 shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Verified</span>
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(isAccountDisconnected || isAccountUnverified) && (
              <span className="text-rose-300 font-medium inline-flex items-center gap-1 whitespace-nowrap">
                <Lock className="w-3.5 h-3.5" />
                <span>{isAccountDisconnected ? 'Disconnected' : 'Unverified'}</span>
              </span>
            )}
            <span className="text-sky-300 font-semibold inline-flex items-center gap-0.5 whitespace-nowrap">
              <span>Details</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </div>
      </button>
    );
  },
  (prevProps, nextProps) => {
    const r1 = prevProps.reading;
    const r2 = nextProps.reading;
    const c1 = prevProps.consumer;
    const c2 = nextProps.consumer;

    if (r1.id !== r2.id) return false;
    if (r1.approvalStatus !== r2.approvalStatus) return false;
    if (r1.status !== r2.status) return false;
    if (r1.currentReading !== r2.currentReading) return false;
    if (r1.previousReading !== r2.previousReading) return false;
    if (r1.consumption !== r2.consumption) return false;
    if (r1.approvedBy !== r2.approvedBy) return false;
    if (r1.approvedAt !== r2.approvedAt) return false;
    if (r1.remarks !== r2.remarks) return false;
    if (r1.readingDate !== r2.readingDate) return false;
    if (r1.readingTime !== r2.readingTime) return false;
    if (prevProps.accountReadingCount !== nextProps.accountReadingCount) return false;

    if (c1?.id !== c2?.id) return false;
    if (c1?.name !== c2?.name) return false;
    if (c1?.meterStatus !== c2?.meterStatus) return false;
    if (c1?.status !== c2?.status) return false;
    if (Boolean(c1 && isConsumerDisconnected(c1)) !== Boolean(c2 && isConsumerDisconnected(c2))) return false;
    if (Boolean(c1 && isConsumerUnverified(c1)) !== Boolean(c2 && isConsumerUnverified(c2))) return false;
    if (Boolean(c1 && isValidatedForFieldReading(c1)) !== Boolean(c2 && isValidatedForFieldReading(c2))) return false;

    if (prevProps.onSelectConsumer !== nextProps.onSelectConsumer) return false;

    return true;
  }
);

ReadingHistoryRow.displayName = 'ReadingHistoryRow';

interface HistoryScreenProps {
  readings: MeterReading[];
  consumers?: Consumer[];
  initialFilter?: 'ALL' | 'pending' | 'approved' | 'flagged';
  onNavigate: (screen: ActiveScreen) => void;
  onSelectConsumer?: (consumer: Consumer) => void;
  onReload?: () => void;
}

export const HistoryScreen: React.FC<HistoryScreenProps> = ({
  readings,
  consumers = [],
  initialFilter = 'ALL',
  onNavigate,
  onSelectConsumer,
  onReload,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [filterApproval, setFilterApproval] = useState<'ALL' | 'pending' | 'approved' | 'rejected'>(
    initialFilter === 'flagged' ? 'rejected' : initialFilter
  );
  const [isCheckingApprovals, setIsCheckingApprovals] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    setFilterApproval(initialFilter === 'flagged' ? 'rejected' : initialFilter);
  }, [initialFilter]);

  const handleManualCheckApprovals = async () => {
    if (isCheckingApprovals) return;
    setIsCheckingApprovals(true);
    setSyncFeedback(null);
    try {
      const res = await SyncService.syncNow(false);
      if (onReload) await onReload();
      setSyncFeedback(res.message || 'Approvals synchronized from Central Admin.');
      setTimeout(() => setSyncFeedback(null), 3500);
    } catch {
      setSyncFeedback('Unable to reach Central Server. Queue safely stored locally.');
      setTimeout(() => setSyncFeedback(null), 3500);
    } finally {
      setIsCheckingApprovals(false);
    }
  };

  const consumerMap = useMemo(() => {
    const map = new Map<string, Consumer>();
    for (const c of consumers) {
      if (c.accountNumber) map.set(c.accountNumber.trim().toLowerCase(), c);
      if (c.id) map.set(c.id.toLowerCase(), c);
      if (c.meterSerial) map.set(c.meterSerial.trim().toLowerCase(), c);
    }
    return map;
  }, [consumers]);

  const { deduplicatedReadings, readingsCountMap } = useMemo(() => {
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

    const seenAccounts = new Set<string>();
    const seenReadingIds = new Set<string>();
    const counts = new Map<string, number>();
    const list: MeterReading[] = [];

    for (const r of sorted) {
      if (r.id && seenReadingIds.has(r.id)) continue;
      if (r.id) seenReadingIds.add(r.id);

      const key =
        (r.accountNumber || '').trim().toLowerCase() ||
        (r.consumerId || '').trim().toLowerCase() ||
        r.id;

      counts.set(key, (counts.get(key) || 0) + 1);

      if (!seenAccounts.has(key)) {
        seenAccounts.add(key);
        list.push(r);
      }
    }

    return { deduplicatedReadings: list, readingsCountMap: counts };
  }, [readings]);

  const pendingCount = deduplicatedReadings.filter(isReadingPending).length;
  const approvedCount = deduplicatedReadings.filter(isReadingApproved).length;
  const rejectedCount = deduplicatedReadings.filter(isReadingRejected).length;

  const filteredReadings = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return deduplicatedReadings.filter((r) => {
      const accKey = (r.accountNumber || '').trim().toLowerCase();
      const idKey = (r.consumerId || '').toLowerCase();
      const linkedConsumer = consumerMap.get(accKey) || consumerMap.get(idKey);
      const resolvedName = (linkedConsumer?.name || r.consumerName || '').toLowerCase();

      const matchSearch =
        !query ||
        resolvedName.includes(query) ||
        (r.consumerName || '').toLowerCase().includes(query) ||
        (r.accountNumber || '').toLowerCase().includes(query) ||
        (r.meterSerial || '').toLowerCase().includes(query);

      const isApproved = isReadingApproved(r);
      const isRejected = isReadingRejected(r);
      const isPending = isReadingPending(r);

      const matchApproval =
        filterApproval === 'ALL' ||
        (filterApproval === 'pending' && isPending) ||
        (filterApproval === 'approved' && isApproved) ||
        (filterApproval === 'rejected' && isRejected);

      return matchSearch && matchApproval;
    });
  }, [deduplicatedReadings, consumerMap, searchTerm, filterApproval]);

  return (
    <div className="h-full min-h-0 flex flex-col max-w-4xl mx-auto w-full px-4 sm:px-5 pt-3">
      {/* Compact Pinned Top Controls */}
      <div className="shrink-0 space-y-2.5 pb-3 border-b border-white/[0.08] bg-[#050811]">
        {/* Row 1: Compact Back + Title + Sync Action */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              aria-label="Back to Dashboard"
              className="w-10 h-10 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-slate-200 flex items-center justify-center shrink-0 transition active:scale-95 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-white leading-tight truncate">
                Readings
              </h2>
              <p className="text-[11px] font-mono text-slate-400 tabular-nums truncate">
                {deduplicatedReadings.length} {deduplicatedReadings.length === 1 ? 'account' : 'accounts'} logged
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleManualCheckApprovals}
            disabled={isCheckingApprovals}
            className="min-h-[40px] px-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.09] text-sky-300 text-xs font-semibold flex items-center gap-1.5 transition disabled:opacity-50 active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
            title="Check Central Admin for newly approved readings"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCheckingApprovals ? 'animate-spin text-sky-400' : ''}`} />
            <span>{isCheckingApprovals ? 'Syncing...' : 'Sync'}</span>
          </button>
        </div>

        {/* Sync Feedback Toast */}
        <AnimatePresence>
          {syncFeedback && (
            <SwipeableAlertBanner
              key="history-sync-feedback"
              onDismiss={() => setSyncFeedback(null)}
              showCloseButton
              className="p-3 rounded-2xl bg-emerald-500/12 border border-emerald-500/25 text-emerald-200 text-xs flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="break-words">{syncFeedback}</span>
              </div>
            </SwipeableAlertBanner>
          )}
        </AnimatePresence>

        {/* Row 2: Search Input */}
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="search"
            inputMode="search"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck="false"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search account, name, or meter..."
            className="w-full h-11 bg-white/[0.06] border border-white/[0.1] focus:border-sky-400 rounded-2xl pl-10 pr-10 text-[16px] sm:text-sm text-white placeholder-slate-500 focus:outline-none transition font-sans"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              className="absolute inset-y-0 right-0 w-10 flex items-center justify-center text-slate-400 hover:text-white transition cursor-pointer"
              aria-label="Clear search query"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Row 3: Unified Segmented Filter Control */}
        <div className="grid grid-cols-4 p-1 bg-white/[0.05] border border-white/[0.08] rounded-2xl select-none relative">
          {(
            [
              { key: 'ALL' as const, label: 'All', count: deduplicatedReadings.length },
              { key: 'pending' as const, label: 'Pending', count: pendingCount },
              { key: 'approved' as const, label: 'Done', count: approvedCount },
              { key: 'rejected' as const, label: 'Flagged', count: rejectedCount },
            ]
          ).map(({ key, label, count }) => {
            const isActive = filterApproval === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilterApproval(key)}
                className={`relative min-h-[38px] px-1 rounded-xl text-[11px] sm:text-xs font-semibold transition-colors flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer tabular-nums ${
                  isActive ? 'text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="history-filter-pill"
                    transition={shouldReduceMotion ? { duration: 0 } : SPRING_TAB_INDICATOR}
                    className="absolute inset-0 rounded-xl bg-sky-400 shadow-sm"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{label}</span>
                <span
                  className={`relative z-10 font-mono text-[10px] sm:text-[11px] ${
                    isActive ? 'text-slate-950/75' : 'text-slate-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Native Flow Readings Scroll Viewport */}
      <div className="flex-1 min-h-0 overflow-y-auto twd-scroll-area overscroll-contain pt-3.5 pb-6 space-y-3 [overflow-anchor:auto]">
        {filteredReadings.length === 0 ? (
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-8 text-center text-slate-400 space-y-2">
            <History className="w-8 h-8 mx-auto text-slate-500" />
            <div className="font-semibold text-sm text-white">No Readings Found</div>
            <p className="text-xs text-slate-400">
              No matching field readings under the selected filter.
            </p>
          </div>
        ) : (
          filteredReadings.map((reading) => {
            const accKey = (reading.accountNumber || '').trim().toLowerCase();
            const idKey = (reading.consumerId || '').toLowerCase();
            const tagKey = (reading.meterSerial || '').trim().toLowerCase();
            const consumer = consumerMap.get(accKey) || consumerMap.get(idKey) || consumerMap.get(tagKey);
            const countKey = accKey || idKey || reading.id;
            const accountReadingCount = readingsCountMap.get(countKey) || 1;

            return (
              <ReadingHistoryRow
                key={reading.id || countKey}
                reading={reading}
                consumer={consumer}
                accountReadingCount={accountReadingCount}
                onSelectConsumer={onSelectConsumer}
              />
            );
          })
        )}
      </div>
    </div>
  );
};

export default HistoryScreen;
