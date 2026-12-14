import React, { useState, useMemo, useEffect } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { SPRING_TAB_INDICATOR } from '../services/screenMotion';
import {
  Search,
  MapPin,
  CheckCircle2,
  Clock,
  AlertCircle,
  ChevronRight,
  ArrowLeft,
  Droplet,
  ShieldAlert,
  Lock,
  X
} from 'lucide-react';
import { Consumer, ActiveScreen, StaffUser, MeterReading } from '../types';
import {
  extractReaderRoutes,
  isConsumerInAssignedAreas,
  areLocationsEqual,
  isValidatedForFieldReading,
  getConsumerDeactivationReason,
  isConsumerDisconnected,
  formatOdometerReading,
  parseReadingTimestamp,
} from '../constants/routes';
import { DatabaseHelper } from '../services/databaseHelper';

interface ConsumerCardProps {
  consumer: Consumer;
  readingCount: number;
  latestReading?: MeterReading;
  onSelectConsumer: (consumer: Consumer) => void;
  onStartReading: (consumer: Consumer) => void;
}

const ConsumerDirectoryCard: React.FC<ConsumerCardProps> = React.memo(
  ({ consumer, readingCount, latestReading, onSelectConsumer, onStartReading }) => {
    const isReadyForReading = isValidatedForFieldReading(consumer);
    const isDisconnected = isConsumerDisconnected(consumer);
    const deactivationReason = getConsumerDeactivationReason(consumer);

    const isLatestCurrentCycle = Boolean(
      latestReading &&
        (consumer.isReadThisMonth ||
          latestReading.approvalStatus === 'pending_approval' ||
          latestReading.status === 'PENDING_SYNC' ||
          consumer.currentMonthReading?.id === latestReading.id)
    );

    const activeReading =
      consumer.currentMonthReading && latestReading && consumer.currentMonthReading.id === latestReading.id
        ? latestReading
        : consumer.currentMonthReading || (isLatestCurrentCycle ? latestReading : undefined);
    const hasRecordedReading = Boolean(activeReading || consumer.isReadThisMonth);

    const displayedPreviousReading =
      activeReading?.previousReading !== undefined
        ? activeReading.previousReading
        : consumer.previousReading;

    const isApproved =
      Boolean(activeReading) &&
      (activeReading?.approvalStatus === 'approved' ||
        activeReading?.status === 'APPROVED');
    const isRejected =
      Boolean(activeReading) &&
      (activeReading?.approvalStatus === 'rejected' ||
        activeReading?.status === 'REJECTED');
    const isPendingApproval = hasRecordedReading && !isApproved && !isRejected;

    return (
      <div
        className={`consumer-card rounded-3xl p-4 sm:p-5 space-y-3.5 border transition-colors ${
          !isReadyForReading
            ? 'bg-rose-950/15 border-rose-500/25 hover:border-rose-500/40'
            : 'bg-slate-900/75 border-white/[0.08] hover:border-sky-400/35'
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectConsumer(consumer)}
          className="w-full text-left space-y-3 cursor-pointer"
        >
          {/* Row 1: Consumer Name + Clean Unboxed Status */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <h3 className="font-semibold text-[16px] text-white leading-snug truncate">
                {consumer.name}
              </h3>
              <div className="flex items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-400 flex-wrap">
                <span className="font-mono font-semibold text-sky-300">{consumer.accountNumber}</span>
                {consumer.sequenceNo ? (
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span className="font-mono">Seq #{consumer.sequenceNo}</span>
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span>{consumer.category}</span>
                </span>
                {readingCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span className="font-mono text-sky-300/90 tabular-nums">
                      {readingCount} {readingCount === 1 ? 'log' : 'logs'}
                    </span>
                  </span>
                )}
              </div>
            </div>

            {!isReadyForReading ? (
              <span className="text-xs font-semibold text-rose-300 flex items-center gap-1 shrink-0 whitespace-nowrap pt-0.5">
                <Lock className="w-3.5 h-3.5 text-rose-400" />
                <span>{isDisconnected ? 'Disconnected' : 'Blocked'}</span>
              </span>
            ) : isApproved ? (
              <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1 shrink-0 whitespace-nowrap pt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>Approved</span>
              </span>
            ) : isRejected ? (
              <span className="text-xs font-semibold text-rose-300 flex items-center gap-1 shrink-0 whitespace-nowrap pt-0.5">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                <span>Flagged</span>
              </span>
            ) : isPendingApproval ? (
              <span className="text-xs font-semibold text-amber-300 flex items-center gap-1 shrink-0 whitespace-nowrap pt-0.5">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                <span>Pending</span>
              </span>
            ) : (
              <span className="text-xs font-medium text-slate-400 shrink-0 whitespace-nowrap pt-0.5">
                Unread
              </span>
            )}
          </div>

          {/* Row 2: Address & Quiet Inactive Notice */}
          <div className="space-y-1">
            <div className="text-xs text-slate-300 flex items-center gap-1.5 min-w-0">
              <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="truncate">{consumer.address}</span>
            </div>

            {!isReadyForReading && (
              <div className="text-xs text-rose-200/90 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span className="truncate">
                  {deactivationReason || 'Blocked from field reading until reactivated by Admin.'}
                </span>
              </div>
            )}
          </div>

          {/* Row 3: Hairline 3-Column Odometer Metrics */}
          <div className="grid grid-cols-3 divide-x divide-white/[0.07] border-t border-white/[0.07] pt-3 text-center font-mono">
            <div className="min-w-0 px-1.5 flex flex-col items-center">
              <span className="text-[11px] font-sans font-medium text-slate-400">
                Previous
              </span>
              <span className="text-[15px] sm:text-base font-semibold text-slate-100 tabular-nums mt-0.5">
                {formatOdometerReading(displayedPreviousReading)}
              </span>
            </div>

            <div className="min-w-0 px-1.5 flex flex-col items-center">
              <span className="text-[11px] font-sans font-medium text-sky-300">
                Present
              </span>
              <span
                className={`text-[15px] sm:text-base tabular-nums mt-0.5 ${
                  hasRecordedReading ? 'font-bold text-white' : 'text-slate-500 font-medium'
                }`}
              >
                {activeReading
                  ? formatOdometerReading(activeReading.currentReading)
                  : '—'}
              </span>
            </div>

            <div className="min-w-0 px-1.5 flex flex-col items-center">
              <span className="text-[11px] font-sans font-medium text-emerald-300">
                Consumed
              </span>
              <span
                className={`text-[15px] sm:text-base font-bold tabular-nums mt-0.5 ${
                  activeReading ? 'text-emerald-400' : 'text-slate-500'
                }`}
              >
                {activeReading
                  ? (
                    <>
                      +{activeReading.consumption} <span className="text-[11px] font-sans font-normal text-slate-400">m³</span>
                    </>
                  )
                  : '—'}
              </span>
            </div>
          </div>
        </button>

        {/* Row 4: Quiet Footer & Single Primary Action */}
        <div className="flex items-center justify-between gap-2.5 pt-2.5 border-t border-white/[0.06]">
          <div className="text-xs text-slate-400 font-mono truncate min-w-0">
            <span>Tag {consumer.meterNumber || consumer.meterSerial}</span>
          </div>

          {!isReadyForReading ? (
            <button
              type="button"
              onClick={() => onSelectConsumer(consumer)}
              className="min-h-[44px] px-4 rounded-2xl text-xs font-semibold bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer transition active:scale-[0.98]"
            >
              <Lock className="w-3.5 h-3.5 text-rose-400" />
              <span>{readingCount > 0 ? 'History' : 'Locked'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (hasRecordedReading) {
                  onSelectConsumer(consumer);
                } else {
                  onStartReading(consumer);
                }
              }}
              className={`min-h-[44px] px-4 rounded-2xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap active:scale-[0.98] ${
                hasRecordedReading
                  ? 'bg-white/[0.08] hover:bg-white/[0.12] border border-white/[0.08] text-sky-300'
                  : 'bg-sky-400 hover:bg-sky-300 text-slate-950 shadow-[0_6px_18px_-6px_rgba(56,189,248,0.45)]'
              }`}
            >
              <span>{hasRecordedReading ? 'View History' : 'Enter Reading'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    );
  }
);

ConsumerDirectoryCard.displayName = 'ConsumerDirectoryCard';

interface ConsumersScreenProps {
  consumers: Consumer[];
  allRouteConsumers?: Consumer[];
  readings?: MeterReading[];
  currentUser?: StaffUser | null;
  initialFilter?: 'READY' | 'UNREAD' | 'READ';
  onSelectConsumer: (consumer: Consumer) => void;
  onNavigate: (screen: ActiveScreen) => void;
  onStartReading: (consumer: Consumer) => void;
}

export const ConsumersScreen: React.FC<ConsumersScreenProps> = ({
  consumers,
  allRouteConsumers: allRouteConsumersProp,
  readings = [],
  currentUser,
  initialFilter = 'READY',
  onSelectConsumer,
  onNavigate,
  onStartReading,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedBarangay, setSelectedBarangay] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState<'READY' | 'UNREAD' | 'READ'>(initialFilter);
  const [fallbackAllConsumers, setFallbackAllConsumers] = useState<Consumer[]>([]);
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    setFilterStatus(initialFilter);
  }, [initialFilter]);

  const readerRoutes = useMemo(() => extractReaderRoutes(currentUser), [currentUser]);

  useEffect(() => {
    if (allRouteConsumersProp !== undefined) return;
    DatabaseHelper.getAllConsumersForRoute(readerRoutes).then((list) => {
      setFallbackAllConsumers(list);
    });
  }, [allRouteConsumersProp, consumers, readerRoutes]);

  const effectiveAllRouteConsumers =
    allRouteConsumersProp !== undefined
      ? allRouteConsumersProp
      : fallbackAllConsumers.length > 0
      ? fallbackAllConsumers
      : consumers;

  const readingSummaryMap = useMemo(() => {
    const map = new Map<string, { count: number; latest?: MeterReading }>();
    const sorted = [...readings].sort((a, b) => parseReadingTimestamp(b) - parseReadingTimestamp(a));
    const seenIds = new Set<string>();

    for (const r of sorted) {
      if (r.id && seenIds.has(r.id)) continue;
      if (r.id) seenIds.add(r.id);

      const keys = [
        (r.accountNumber || '').trim().toLowerCase(),
        (r.consumerId || '').trim().toLowerCase(),
      ].filter(Boolean);

      for (const k of keys) {
        const existing = map.get(k);
        if (!existing) {
          map.set(k, {
            count: 1,
            latest: r.approvalStatus !== 'rejected' && r.status !== 'REJECTED' ? r : undefined,
          });
        } else {
          existing.count += 1;
          if (!existing.latest && r.approvalStatus !== 'rejected' && r.status !== 'REJECTED') {
            existing.latest = r;
          }
        }
      }
    }
    return map;
  }, [readings]);

  const { activeConsumers, searchableAllConsumers } = useMemo(() => {
    const dedupeAndSort = (raw: Consumer[]) => {
      const seen = new Set<string>();
      const unique: Consumer[] = [];
      for (const c of raw) {
        const key = (c.accountNumber || '').trim().toLowerCase() || c.id;
        if (!seen.has(key)) {
          seen.add(key);
          unique.push(c);
        }
      }
      return unique.sort((a, b) => {
        const seqA = a.sequenceNo ?? 99999;
        const seqB = b.sequenceNo ?? 99999;
        if (seqA !== seqB) return seqA - seqB;
        return (a.accountNumber || '').localeCompare(b.accountNumber || '');
      });
    };

    const routeFiltered = (raw: Consumer[]) =>
      readerRoutes.length > 0 ? raw.filter((c) => isConsumerInAssignedAreas(c, readerRoutes)) : [];

    const allSorted = dedupeAndSort(
      routeFiltered(effectiveAllRouteConsumers.length > 0 ? effectiveAllRouteConsumers : consumers)
    );
    const activeSorted = dedupeAndSort(
      routeFiltered(consumers.length > 0 ? consumers : allSorted).filter(isValidatedForFieldReading)
    );
    return {
      activeConsumers: activeSorted,
      searchableAllConsumers: allSorted,
    };
  }, [consumers, effectiveAllRouteConsumers, readerRoutes]);

  const assignedAreaOptions = useMemo(() => {
    if (readerRoutes.length > 0) {
      return [...readerRoutes].sort((a, b) => a.localeCompare(b));
    }
    return Array.from(new Set(searchableAllConsumers.map((c) => c.barangay).filter(Boolean))).sort();
  }, [readerRoutes, searchableAllConsumers]);

  useEffect(() => {
    if (assignedAreaOptions.length <= 1) {
      if (selectedBarangay !== 'ALL') setSelectedBarangay('ALL');
      return;
    }
    if (
      selectedBarangay !== 'ALL' &&
      !assignedAreaOptions.some((b) => areLocationsEqual(b, selectedBarangay))
    ) {
      setSelectedBarangay('ALL');
    }
  }, [assignedAreaOptions, selectedBarangay]);

  const trimmedQuery = searchTerm.trim();

  const filteredConsumers = useMemo(() => {
    const query = trimmedQuery.toLowerCase();
    // Blocked/unreadable consumers do NOT display in Consumers by default,
    // but remain searchable when user enters a search term.
    const pool = query ? searchableAllConsumers : activeConsumers;

    return pool.filter((c) => {
      const matchSearch =
        !query ||
        (c.name || '').toLowerCase().includes(query) ||
        (c.accountNumber || '').toLowerCase().includes(query) ||
        (c.meterSerial || '').toLowerCase().includes(query) ||
        (c.meterNumber && c.meterNumber.toLowerCase().includes(query)) ||
        (c.address || '').toLowerCase().includes(query) ||
        (c.barangay || '').toLowerCase().includes(query);

      if (!matchSearch) return false;

      const matchBarangay =
        selectedBarangay === 'ALL' || areLocationsEqual(c.barangay || '', selectedBarangay);
      if (!matchBarangay) return false;

      const isReady = isValidatedForFieldReading(c);
      if (!isReady) {
        // Blocked/unreadable accounts only appear when actively searching and always surface clearly as Locked.
        return Boolean(query);
      }

      if (filterStatus === 'READ') return Boolean(c.isReadThisMonth);
      if (filterStatus === 'UNREAD') return !c.isReadThisMonth;
      return true;
    });
  }, [activeConsumers, searchableAllConsumers, trimmedQuery, selectedBarangay, filterStatus]);

  const completedCount = useMemo(
    () => activeConsumers.filter((c) => Boolean(c.isReadThisMonth)).length,
    [activeConsumers]
  );
  const unreadCount = Math.max(0, activeConsumers.length - completedCount);

  const blockedSearchMatchCount = useMemo(() => {
    if (!trimmedQuery) return 0;
    return filteredConsumers.filter((c) => !isValidatedForFieldReading(c)).length;
  }, [filteredConsumers, trimmedQuery]);

  return (
    <div className="h-full min-h-0 flex flex-col max-w-4xl mx-auto w-full px-4 sm:px-5 pt-3">
      {/* Compact Pinned Search & Filter Controls */}
      <div className="shrink-0 space-y-2.5 pb-3 border-b border-white/[0.08] bg-[#050811]">
        {/* Row 1: Compact Back + Title + Live Count */}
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
                Consumers
              </h2>
              {currentUser && (
                <p className="text-[11px] font-mono text-sky-300/90 truncate">
                  {readerRoutes.length > 0
                    ? readerRoutes.join(', ')
                    : currentUser.zone || 'Assigned Route'}
                </p>
              )}
            </div>
          </div>

          <span className="text-xs font-mono text-slate-400 tabular-nums shrink-0">
            <strong className="text-white">{filteredConsumers.length}</strong> / {activeConsumers.length}
          </span>
        </div>

        {/* Row 2: Search + Optional Area Filter */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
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
              placeholder="Search consumers..."
              className="w-full h-11 bg-white/[0.06] border border-white/[0.1] focus:border-sky-400 rounded-2xl pl-10 pr-10 text-[16px] sm:text-sm text-white placeholder-slate-500 focus:outline-none transition font-sans"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute inset-y-0 right-0 w-10 flex items-center justify-center text-slate-400 hover:text-white transition cursor-pointer"
                title="Clear search"
                aria-label="Clear search query"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {assignedAreaOptions.length > 1 && (
            <select
              value={selectedBarangay}
              onChange={(e) => setSelectedBarangay(e.target.value)}
              aria-label="Filter by Assigned Barangay"
              className="h-11 max-w-[116px] sm:max-w-[176px] bg-white/[0.06] border border-white/[0.1] text-xs font-semibold text-slate-200 rounded-2xl px-2.5 sm:px-3 focus:outline-none focus:border-sky-400 shrink-0"
            >
              <option value="ALL" className="bg-[#0b1120]">All ({assignedAreaOptions.length})</option>
              {assignedAreaOptions.map((b) => (
                <option key={b} value={b} className="bg-[#0b1120]">
                  Brgy. {b}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Row 3: Unified Segmented Status Control */}
        <div className="grid grid-cols-3 p-1 rounded-2xl bg-white/[0.05] border border-white/[0.08]">
          {(
            [
              {
                key: 'READY' as const,
                label: 'Active',
                count: activeConsumers.length,
              },
              {
                key: 'UNREAD' as const,
                label: 'Unread',
                count: unreadCount,
              },
              {
                key: 'READ' as const,
                label: 'Done',
                count: completedCount,
              },
            ]
          ).map(({ key, label, count }) => {
            const isActive = filterStatus === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilterStatus(key)}
                aria-pressed={isActive}
                className={`relative min-h-[38px] px-2 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
                  isActive ? 'text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="consumers-filter-pill"
                    transition={shouldReduceMotion ? { duration: 0 } : SPRING_TAB_INDICATOR}
                    className="absolute inset-0 rounded-xl bg-sky-400 shadow-sm"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{label}</span>
                <span
                  className={`relative z-10 font-mono text-[11px] tabular-nums ${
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

      {/* Native Flow Scroll Viewport */}
      <div className="flex-1 min-h-0 overflow-y-auto twd-scroll-area overscroll-contain pt-3.5 pb-6 space-y-3 [overflow-anchor:auto]">
        {blockedSearchMatchCount > 0 && (
          <div className="bg-rose-500/12 border border-rose-500/25 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-rose-200">
            <span className="flex items-center gap-2 min-w-0 truncate">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
              <span className="truncate">
                Includes {blockedSearchMatchCount} blocked {blockedSearchMatchCount === 1 ? 'account' : 'accounts'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('debug')}
              className="text-rose-300 hover:text-white font-semibold underline shrink-0 cursor-pointer"
            >
              Updates
            </button>
          </div>
        )}

        {filteredConsumers.length === 0 ? (
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-8 text-center text-slate-400 space-y-3">
            <AlertCircle className="w-8 h-8 mx-auto text-slate-500" />
            <div className="font-semibold text-sm text-white">No Consumers Found</div>
            <p className="text-xs text-slate-400">
              {trimmedQuery
                ? `No matching records found for "${trimmedQuery}".`
                : selectedBarangay !== 'ALL'
                ? `No active consumers in Brgy. ${selectedBarangay} match this filter.`
                : 'No active consumers match the current filter.'}
            </p>
            {trimmedQuery && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold transition cursor-pointer active:scale-95"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear Search</span>
              </button>
            )}
          </div>
        ) : (
          filteredConsumers.map((consumer) => {
            const accKey = (consumer.accountNumber || '').trim().toLowerCase();
            const idKey = (consumer.id || '').trim().toLowerCase();
            const summary = readingSummaryMap.get(accKey) || readingSummaryMap.get(idKey);

            return (
              <ConsumerDirectoryCard
                key={consumer.id || accKey}
                consumer={consumer}
                readingCount={summary?.count || 0}
                latestReading={summary?.latest}
                onSelectConsumer={onSelectConsumer}
                onStartReading={onStartReading}
              />
            );
          })
        )}
      </div>
    </div>
  );
};

export default ConsumersScreen;
