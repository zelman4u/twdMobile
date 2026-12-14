import { Consumer, MeterReading } from '../types';

/**
 * Pure cross-module consistency helpers shared across Dashboard, Consumers,
 * Consumer Details, Reading Entry, Batch Submission, History, Updates, and SyncService.
 * Centralizing these rules prevents metric drift, case-sensitivity bugs, and
 * mismatched counts between screens.
 */

export function isConsumerStatusActive(status?: string | null): boolean {
  const normalized = String(status || '').trim().toLowerCase();
  return normalized === 'active' || normalized === 'normal' || normalized === 'connected';
}

export function formatConsumerStatusLabel(status?: string | null): string {
  const raw = String(status || '').trim();
  if (!raw) return 'Active';
  const lower = raw.toLowerCase();
  if (lower === 'active' || lower === 'connected' || lower === 'normal') return 'Active';
  if (lower === 'disconnected' || lower === 'inactive') return 'Disconnected';
  if (lower === 'suspended') return 'Suspended';
  if (lower === 'pending' || lower === 'pending_approval' || lower === 'pending approval') {
    return 'Pending';
  }
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function isRejectedReading(
  reading?: Pick<MeterReading, 'status' | 'approvalStatus'> | null
): boolean {
  if (!reading) return false;
  return (
    reading.status === 'REJECTED' ||
    String(reading.approvalStatus || '').toLowerCase() === 'rejected'
  );
}

export function isPendingSyncReading(
  reading?: Pick<MeterReading, 'status'> | null
): boolean {
  if (!reading) return false;
  return reading.status === 'PENDING_SYNC';
}

export function isSyncedOrApprovedReading(
  reading?: Pick<MeterReading, 'status' | 'approvalStatus'> | null
): boolean {
  if (!reading) return false;
  if (isRejectedReading(reading)) return false;
  return reading.status === 'SYNCED' || reading.status === 'APPROVED';
}

export function getReadingApprovalBucket(
  reading: Pick<MeterReading, 'status' | 'approvalStatus' | 'isAnomaly'>
): 'approved' | 'rejected' | 'flagged' | 'pending' {
  const ap = String(reading.approvalStatus || '').toLowerCase();
  if (ap === 'approved' || reading.status === 'APPROVED') return 'approved';
  if (ap === 'rejected' || reading.status === 'REJECTED') return 'rejected';
  if (reading.isAnomaly) return 'flagged';
  return 'pending';
}

export interface SafeBaselineResult {
  baselineValue: number;
  baselineDate: string;
  baselineConsumption: number;
  source: 'history' | 'currentMonth' | 'consumerRecord';
}

/**
 * Derives the authoritative previous baseline for a new meter reading entry.
 * Always ignores REJECTED readings so a rejected value can never poison the next baseline.
 */
export function resolveActiveBaseline(
  consumer: Pick<
    Consumer,
    'previousReading' | 'previousReadingDate' | 'previousConsumption' | 'currentMonthReading'
  >,
  latestValidReading?: Pick<MeterReading, 'currentReading' | 'readingDate' | 'consumption' | 'status' | 'approvalStatus'> | null
): SafeBaselineResult {
  if (latestValidReading && !isRejectedReading(latestValidReading)) {
    return {
      baselineValue: Number(latestValidReading.currentReading) || 0,
      baselineDate: latestValidReading.readingDate || consumer.previousReadingDate || '',
      baselineConsumption: Number(latestValidReading.consumption) || 0,
      source: 'history',
    };
  }

  const cmr = consumer.currentMonthReading;
  if (cmr && !isRejectedReading(cmr)) {
    return {
      baselineValue: Number(cmr.currentReading) || 0,
      baselineDate: cmr.readingDate || consumer.previousReadingDate || '',
      baselineConsumption: Number(cmr.consumption) || 0,
      source: 'currentMonth',
    };
  }

  return {
    baselineValue: Number(consumer.previousReading) || 0,
    baselineDate: consumer.previousReadingDate || '',
    baselineConsumption: Number(consumer.previousConsumption) || 0,
    source: 'consumerRecord',
  };
}

export interface RouteSummaryMetrics {
  totalConsumers: number;
  readCount: number;
  unreadCount: number;
  completionPercent: number;
  pendingSyncCount: number;
  syncedOrApprovedCount: number;
  pendingApprovalCount: number;
  approvedCount: number;
  flaggedCount: number;
}

/**
 * Computes consistent summary metrics from route-scoped consumers and readings.
 */
export function computeRouteSummaryMetrics(
  consumers: Pick<Consumer, 'isReadThisMonth'>[],
  readings: Pick<MeterReading, 'status' | 'approvalStatus' | 'isAnomaly'>[]
): RouteSummaryMetrics {
  const totalConsumers = consumers.length;
  const readCount = consumers.filter((c) => Boolean(c.isReadThisMonth)).length;
  const unreadCount = Math.max(0, totalConsumers - readCount);
  const completionPercent =
    totalConsumers > 0 ? Math.round((readCount / totalConsumers) * 100) : 0;

  let pendingSyncCount = 0;
  let syncedOrApprovedCount = 0;
  let pendingApprovalCount = 0;
  let approvedCount = 0;
  let flaggedCount = 0;

  for (const r of readings) {
    if (isPendingSyncReading(r)) pendingSyncCount += 1;
    if (isSyncedOrApprovedReading(r)) syncedOrApprovedCount += 1;

    const bucket = getReadingApprovalBucket(r);
    if (bucket === 'approved') approvedCount += 1;
    else if (bucket === 'flagged') flaggedCount += 1;
    else if (bucket === 'pending') pendingApprovalCount += 1;
  }

  return {
    totalConsumers,
    readCount,
    unreadCount,
    completionPercent,
    pendingSyncCount,
    syncedOrApprovedCount,
    pendingApprovalCount,
    approvedCount,
    flaggedCount,
  };
}

/**
 * Formats ISO timestamps or date strings into compact human-readable local time
 * (e.g., "Dec 8, 5:27 PM") instead of raw UTC ISO strings.
 */
export function formatFriendlyTimestamp(value?: string | null): string {
  if (!value) return 'Never';
  const trimmed = String(value).trim();
  if (!trimmed) return 'Never';
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return parsed.toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
