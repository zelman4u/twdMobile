import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { MOTION_EASE, SPRING_TAB_INDICATOR } from '../services/screenMotion';
import {
  ArrowLeft,
  Bell,
  Users,
  RefreshCw,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Search,
  ChevronRight,
  MapPin,
  Droplets,
  Wifi,
  WifiOff,
  Lock,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  SyncState,
  ActiveScreen,
  Consumer,
  MeterReading,
  StaffUser,
} from '../types';
import {
  formatOdometerReading,
  isValidatedForFieldReading,
  isConsumerDisconnected,
  getConsumerDeactivationReason,
  parseReadingTimestamp,
} from '../constants/routes';
import { formatFriendlyTimestamp } from '../services/moduleConsistency';

interface DebugScreenProps {
  syncState: SyncState;
  consumers?: Consumer[];
  allRouteConsumers?: Consumer[];
  readings?: MeterReading[];
  pendingSyncCount?: number;
  user?: StaffUser | null;
  onNavigate: (screen: ActiveScreen) => void;
  onSelectConsumer?: (consumer: Consumer) => void;
  onResetDatabase?: () => void;
  onSyncTrigger: () => void;
}

type ViewTab = 'updates' | 'consumers';
type ConsumerFilter = 'all' | 'unread' | 'read';

export const DebugScreen: React.FC<DebugScreenProps> = ({
  syncState,
  consumers = [],
  allRouteConsumers = [],
  readings = [],
  pendingSyncCount,
  user,
  onNavigate,
  onSelectConsumer,
  onSyncTrigger,
}) => {
  const effectivePendingCount = pendingSyncCount ?? syncState.pendingCount;
  const [activeTab, setActiveTab] = useState<ViewTab>('updates');
  const [consumerFilter, setConsumerFilter] = useState<ConsumerFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const { activeConsumers, blockedConsumers, allRouteDeduplicated } = useMemo(() => {
    const rawSource = allRouteConsumers.length > 0 ? allRouteConsumers : consumers;
    const seen = new Set<string>();
    const list: Consumer[] = [];
    for (const c of rawSource) {
      const key = (c.accountNumber || '').trim().toLowerCase() || c.id;
      if (!seen.has(key)) {
        seen.add(key);
        list.push(c);
      }
    }
    const sorted = list.sort((a, b) => {
      const seqA = a.sequenceNo ?? 99999;
      const seqB = b.sequenceNo ?? 99999;
      if (seqA !== seqB) return seqA - seqB;
      return (a.accountNumber || '').localeCompare(b.accountNumber || '');
    });

    const active: Consumer[] = [];
    const blocked: Consumer[] = [];
    for (const c of sorted) {
      if (isValidatedForFieldReading(c)) {
        active.push(c);
      } else {
        blocked.push(c);
      }
    }

    return {
      activeConsumers: active,
      blockedConsumers: blocked,
      allRouteDeduplicated: sorted,
    };
  }, [consumers, allRouteConsumers]);

  const readCount = useMemo(
    () => activeConsumers.filter((c) => c.isReadThisMonth).length,
    [activeConsumers]
  );
  const unreadCount = Math.max(0, activeConsumers.length - readCount);

  const filteredConsumers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    // Only display active consumers when not searching; when searching include blocked/unavailable accounts too.
    const pool = q ? allRouteDeduplicated : activeConsumers;
    return pool.filter((c) => {
      const matchSearch =
        !q ||
        (c.name || '').toLowerCase().includes(q) ||
        (c.accountNumber || '').toLowerCase().includes(q) ||
        (c.meterNumber || c.meterSerial || '').toLowerCase().includes(q) ||
        (c.barangay || '').toLowerCase().includes(q);
      if (!matchSearch) return false;

      if (!isValidatedForFieldReading(c)) {
        return Boolean(q);
      }

      if (consumerFilter === 'unread' && c.isReadThisMonth) return false;
      if (consumerFilter === 'read' && !c.isReadThisMonth) return false;
      return true;
    });
  }, [activeConsumers, allRouteDeduplicated, consumerFilter, searchQuery]);

  // Latest reading updates (approvals, flags, pending submissions)
  const readingUpdates = useMemo(() => {
    const consumerByAcc = new Map<string, Consumer>();
    for (const c of allRouteDeduplicated) {
      if (c.accountNumber) {
        consumerByAcc.set(c.accountNumber.trim().toLowerCase(), c);
      }
    }

    const sortedReadings = [...readings]
      .sort((a, b) => parseReadingTimestamp(b) - parseReadingTimestamp(a))
      .slice(0, 25);

    return sortedReadings.map((r) => {
      const accKey = (r.accountNumber || '').trim().toLowerCase();
      const matchedConsumer = consumerByAcc.get(accKey);
      const isApproved = r.approvalStatus === 'approved' || r.status === 'APPROVED';
      const isRejected = r.approvalStatus === 'rejected' || r.status === 'REJECTED';
      const formattedReading = formatOdometerReading(r.currentReading);

      return {
        id: `rdg-${r.id}`,
        kind: (isApproved ? 'approved' : isRejected ? 'flagged' : 'pending') as 'approved' | 'flagged' | 'pending',
        title: `${r.consumerName || matchedConsumer?.name || 'Consumer'}`,
        subtitle: `Acc #${r.accountNumber} · ${r.barangay || matchedConsumer?.barangay || 'Assigned Route'}`,
        metric: `${formattedReading} cu.m. (+${r.consumption || 0} cu.m.)`,
        timeLabel: r.readingDate || 'Recent',
        consumer: matchedConsumer,
      };
    });
  }, [allRouteDeduplicated, readings]);

  const totalUpdatesCount = blockedConsumers.length + readingUpdates.length;

  const handleRefreshUpdates = async () => {
    setIsRefreshing(true);
    try {
      await Promise.resolve(onSyncTrigger());
    } finally {
      setTimeout(() => setIsRefreshing(false), 450);
    }
  };

  const handleOpenConsumer = (c?: Consumer) => {
    if (!c) return;
    if (onSelectConsumer) {
      onSelectConsumer(c);
    } else {
      onNavigate('consumers');
    }
  };

  const routeLabel =
    user?.assignedRoutes && user.assignedRoutes.length > 0
      ? user.assignedRoutes.join(', ')
      : user?.zone || 'Assigned Area';
  const shouldReduceMotion = useReducedMotion();

  return (
    <div className="p-4 sm:p-5 max-w-4xl mx-auto w-full space-y-4 pb-20 text-slate-200">
      {/* Compact Header Row */}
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
              Updates
            </h2>
            <p className="text-[11px] font-mono text-sky-300/90 truncate">
              {routeLabel}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleRefreshUpdates}
          disabled={isRefreshing || syncState.syncInProgress}
          className="min-h-[42px] px-3.5 rounded-2xl bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition active:scale-95 cursor-pointer shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${
              isRefreshing || syncState.syncInProgress ? 'animate-spin' : ''
            }`}
          />
          <span>{isRefreshing || syncState.syncInProgress ? 'Updating...' : 'Refresh'}</span>
        </button>
      </div>

      {/* Connection & Sync Summary Strip */}
      <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {syncState.isOnline ? (
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
              <Wifi className="w-4 h-4" />
            </div>
          ) : (
            <div className="w-10 h-10 rounded-2xl bg-amber-500/12 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
              <WifiOff className="w-4 h-4" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">
              {syncState.isOnline ? 'Connected to Central Office' : 'Offline Mode Active'}
            </p>
            <p className="text-xs text-slate-400 truncate mt-0.5">
              {syncState.lastSyncTime
                ? `Last synced ${formatFriendlyTimestamp(syncState.lastSyncTime)}`
                : 'Tap Refresh to pull latest consumer updates'}
            </p>
          </div>
        </div>

        {effectivePendingCount > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('batch_submission')}
            className="min-h-[38px] px-3 rounded-xl bg-amber-500/12 border border-amber-500/30 text-amber-300 text-xs font-semibold shrink-0 cursor-pointer tabular-nums"
          >
            {effectivePendingCount} Queued
          </button>
        )}
      </div>

      {/* Unified 3-Metric Consumer Summary Strip */}
      <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl grid grid-cols-3 divide-x divide-white/[0.07] py-3.5 text-center">
        <div className="px-2">
          <span className="text-[11px] font-medium text-slate-400 block">Consumers</span>
          <span className="text-lg font-bold font-mono text-white tabular-nums mt-0.5 block">
            {activeConsumers.length}
          </span>
        </div>
        <div className="px-2">
          <span className="text-[11px] font-medium text-sky-300 block">Unread</span>
          <span className="text-lg font-bold font-mono text-sky-300 tabular-nums mt-0.5 block">
            {unreadCount}
          </span>
        </div>
        <div className="px-2">
          <span className="text-[11px] font-medium text-emerald-300 block">Read</span>
          <span className="text-lg font-bold font-mono text-emerald-400 tabular-nums mt-0.5 block">
            {readCount}
          </span>
        </div>
      </div>

      {/* Unified Segmented Switcher: Updates vs Consumers */}
      <div className="grid grid-cols-2 p-1 rounded-2xl bg-white/[0.05] border border-white/[0.08] relative">
        <button
          type="button"
          onClick={() => setActiveTab('updates')}
          className={`relative min-h-[42px] px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            activeTab === 'updates'
              ? 'text-slate-950 font-bold'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          {activeTab === 'updates' && (
            <motion.span
              layoutId="updates-section-pill"
              transition={shouldReduceMotion ? { duration: 0 } : SPRING_TAB_INDICATOR}
              className="absolute inset-0 rounded-xl bg-sky-400 shadow-sm"
              aria-hidden="true"
            />
          )}
          <Bell className="w-4 h-4 relative z-10" />
          <span className="relative z-10">Updates</span>
          <span
            className={`relative z-10 font-mono text-[11px] tabular-nums ${
              activeTab === 'updates' ? 'text-slate-950/75' : 'text-slate-500'
            }`}
          >
            {totalUpdatesCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('consumers')}
          className={`relative min-h-[42px] px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            activeTab === 'consumers'
              ? 'text-slate-950 font-bold'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          {activeTab === 'consumers' && (
            <motion.span
              layoutId="updates-section-pill"
              transition={shouldReduceMotion ? { duration: 0 } : SPRING_TAB_INDICATOR}
              className="absolute inset-0 rounded-xl bg-sky-400 shadow-sm"
              aria-hidden="true"
            />
          )}
          <Users className="w-4 h-4 relative z-10" />
          <span className="relative z-10">Consumers</span>
          <span
            className={`relative z-10 font-mono text-[11px] tabular-nums ${
              activeTab === 'consumers' ? 'text-slate-950/75' : 'text-slate-500'
            }`}
          >
            {activeConsumers.length}
          </span>
        </button>
      </div>

      <AnimatePresence mode="wait" initial={false}>
      {/* TAB 1: UPDATES */}
      {activeTab === 'updates' && (
        <motion.div
          key="debug-tab-updates"
          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, x: -14 }}
          animate={{ opacity: 1, x: 0 }}
          exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: 14 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: MOTION_EASE }}
          className="space-y-4"
        >
          {/* Blocked & Unavailable Accounts Section */}
          {blockedConsumers.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <h3 className="text-sm font-semibold text-rose-300 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Blocked &amp; Unavailable ({blockedConsumers.length})</span>
                </h3>
                <span className="text-xs text-slate-400">Hidden in directory</span>
              </div>

              {blockedConsumers.map((c) => {
                const reason =
                  getConsumerDeactivationReason(c) ||
                  'Blocked or unavailable for field readings by Central Admin.';
                const disconnected = isConsumerDisconnected(c);

                return (
                  <button
                    key={`blocked-${c.id || c.accountNumber}`}
                    type="button"
                    onClick={() => handleOpenConsumer(c)}
                    className="w-full text-left bg-rose-950/15 hover:bg-rose-950/25 border border-rose-500/25 hover:border-rose-500/45 rounded-3xl p-4 flex items-center justify-between gap-3 transition active:scale-[0.99] cursor-pointer"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center shrink-0">
                        <Lock className="w-4 h-4" />
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-sm font-semibold text-white truncate">
                            {c.name}
                          </h4>
                          <span className="text-xs font-semibold text-rose-300 shrink-0 whitespace-nowrap">
                            {disconnected ? 'Disconnected' : 'Unavailable'}
                          </span>
                        </div>

                        <p className="text-xs font-mono text-slate-400 truncate">
                          <strong className="text-sky-300">{c.accountNumber}</strong> · Tag {c.meterNumber || c.meterSerial || '—'} · {c.barangay || 'Route'}
                        </p>

                        <p className="text-xs text-rose-200/90 leading-snug">
                          {reason}
                        </p>
                      </div>
                    </div>

                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  </button>
                );
              })}
            </div>
          )}

          {/* Reading Approvals & Submission Updates */}
          {readingUpdates.length > 0 && (
            <div className="space-y-2.5">
              {blockedConsumers.length > 0 && (
                <h3 className="text-sm font-semibold text-white px-1">
                  Recent Reading Updates ({readingUpdates.length})
                </h3>
              )}

              <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl divide-y divide-white/[0.07] overflow-hidden">
                {readingUpdates.map((item) => {
                  const rowBody = (
                    <>
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
                            item.kind === 'approved'
                              ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-400'
                              : item.kind === 'flagged'
                              ? 'bg-rose-500/12 border-rose-500/30 text-rose-400'
                              : 'bg-sky-400/12 border-sky-400/25 text-sky-300'
                          }`}
                        >
                          {item.kind === 'approved' ? (
                            <CheckCircle2 className="w-4 h-4" />
                          ) : item.kind === 'flagged' ? (
                            <AlertTriangle className="w-4 h-4" />
                          ) : (
                            <Clock className="w-4 h-4" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-white truncate">
                              {item.title}
                            </h3>
                            <span
                              className={`text-xs font-semibold shrink-0 whitespace-nowrap ${
                                item.kind === 'approved'
                                  ? 'text-emerald-300'
                                  : item.kind === 'flagged'
                                  ? 'text-rose-300'
                                  : 'text-amber-300'
                              }`}
                            >
                              {item.kind === 'approved'
                                ? 'Approved'
                                : item.kind === 'flagged'
                                ? 'Flagged'
                                : 'Pending'}
                            </span>
                          </div>

                          <p className="text-xs font-mono text-slate-400 truncate">
                            {item.subtitle}
                          </p>

                          {item.metric && (
                            <p className="text-xs font-mono font-semibold text-sky-300 tabular-nums">
                              {item.metric.replace(/cu\.m\./g, 'm³')}
                              <span className="text-slate-400 font-sans font-normal ml-2">
                                · {item.timeLabel}
                              </span>
                            </p>
                          )}
                        </div>
                      </div>

                      {item.consumer && (
                        <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                      )}
                    </>
                  );

                  return item.consumer ? (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleOpenConsumer(item.consumer)}
                      className="w-full text-left p-4 flex items-center justify-between gap-3 transition hover:bg-white/[0.03] cursor-pointer active:scale-[0.995]"
                    >
                      {rowBody}
                    </button>
                  ) : (
                    <div
                      key={item.id}
                      className="p-4 flex items-center justify-between gap-3"
                    >
                      {rowBody}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {totalUpdatesCount === 0 && (
            <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-8 text-center space-y-2">
              <Bell className="w-7 h-7 text-slate-500 mx-auto" />
              <p className="text-sm font-semibold text-white">No recent updates yet</p>
              <p className="text-xs text-slate-400">
                Blocked accounts, reading approvals, and route updates will appear here.
              </p>
            </div>
          )}
        </motion.div>
      )}

      {/* TAB 2: CONSUMERS */}
      {activeTab === 'consumers' && (
        <motion.div
          key="debug-tab-consumers"
          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, x: 14 }}
          animate={{ opacity: 1, x: 0 }}
          exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: -14 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: MOTION_EASE }}
          className="space-y-3"
        >
          {/* Search & Status Filter */}
          <div className="space-y-2.5">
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
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search consumer name, account #, or tag..."
                className="w-full h-11 bg-white/[0.06] border border-white/[0.1] focus:border-sky-400 rounded-2xl pl-10 pr-10 text-[16px] sm:text-sm text-white placeholder:text-slate-500 focus:outline-none transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute inset-y-0 right-0 w-10 flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 p-1 rounded-2xl bg-white/[0.05] border border-white/[0.08]">
              {(['all', 'unread', 'read'] as ConsumerFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setConsumerFilter(f)}
                  className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    consumerFilter === f
                      ? 'bg-sky-400 text-slate-950 font-bold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {f === 'all'
                    ? `All (${activeConsumers.length})`
                    : f === 'unread'
                    ? `Unread (${unreadCount})`
                    : `Read (${readCount})`}
                </button>
              ))}
            </div>
          </div>

          {filteredConsumers.length === 0 ? (
            <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-8 text-center space-y-1.5">
              <Users className="w-7 h-7 text-slate-500 mx-auto" />
              <p className="text-sm font-semibold text-white">No matching consumers</p>
              <p className="text-xs text-slate-400">
                Try clearing the search box or switching the filter above.
              </p>
            </div>
          ) : (
            <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl divide-y divide-white/[0.07] overflow-hidden">
              {filteredConsumers.slice(0, 80).map((c) => {
                const canRead = isValidatedForFieldReading(c);
                const disconnected = isConsumerDisconnected(c);
                const reason = !canRead ? getConsumerDeactivationReason(c) : null;
                const latestReadingVal =
                  c.currentMonthReading?.currentReading ?? c.previousReading ?? 0;

                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleOpenConsumer(c)}
                    className="w-full text-left p-4 flex items-center justify-between gap-3 transition hover:bg-white/[0.03] active:scale-[0.995] cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-white truncate">
                          {c.name}
                        </span>
                        <span
                          className={`text-xs font-semibold shrink-0 whitespace-nowrap ${
                            !canRead
                              ? 'text-rose-300'
                              : c.isReadThisMonth
                              ? 'text-emerald-300'
                              : 'text-sky-300'
                          }`}
                        >
                          {!canRead
                            ? disconnected
                              ? 'Disconnected'
                              : 'Blocked'
                            : c.isReadThisMonth
                            ? 'Read'
                            : 'Unread'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 text-xs font-mono text-slate-400 flex-wrap">
                        <strong className="font-semibold text-sky-300">{c.accountNumber}</strong>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span>Tag {c.meterNumber || c.meterSerial || '—'}</span>
                      </div>

                      {reason && (
                        <p className="text-xs text-rose-200/90 truncate">{reason}</p>
                      )}

                      <div className="flex items-center gap-3 text-xs text-slate-400">
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          {c.barangay || 'Assigned Route'}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono font-semibold text-white shrink-0 tabular-nums">
                          <Droplets className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          {formatOdometerReading(latestReadingVal)} m³
                        </span>
                      </div>
                    </div>

                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  </button>
                );
              })}
            </div>
          )}
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
};
