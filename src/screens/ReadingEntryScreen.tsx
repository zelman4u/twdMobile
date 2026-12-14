import React, { useState, useEffect, useMemo } from 'react';
import { 
  ArrowLeft, 
  Droplet, 
  Camera, 
  MapPin, 
  CheckCircle2, 
  AlertTriangle, 
  Save, 
  Calculator, 
  ShieldCheck, 
  FileText,
  Clock,
  Send,
  UserCheck,
  ChevronRight,
  Home,
  Check,
  ShieldAlert,
  PowerOff,
  Lock,
  RefreshCw
} from 'lucide-react';
import { 
  Consumer, 
  MeterReading, 
  MeterCondition, 
  StaffUser, 
  BillCalculation, 
  ActiveScreen 
} from '../types';
import { 
  isValidatedForFieldReading, 
  getConsumerDeactivationReason,
  formatOdometerReading,
  cleanOdometerInput,
  parseOdometerReading,
} from '../constants/routes';
import { CalculationService } from '../services/calculationService';
import { LocationService } from '../services/locationService';
import { LoggerService } from '../services/loggerService';
import { SyncService } from '../services/syncService';
import { WebSocketService } from '../services/websocketService';
import { DatabaseHelper } from '../services/databaseHelper';
import { resolveActiveBaseline } from '../services/moduleConsistency';
import { resolveReadingSaveFeedback } from '../utils/offlinePolicy';

interface ReadingEntryScreenProps {
  consumer: Consumer;
  user: StaffUser | null;
  allConsumers?: Consumer[];
  initialReadingValue?: number;
  initialPhotoUrl?: string;
  initialOcrConfidence?: number;
  onSaveReading: (reading: MeterReading) => Promise<void> | void;
  onReloadData?: () => Promise<void> | void;
  onNavigate: (screen: ActiveScreen) => void;
  onBack?: () => void;
  onScanWithCamera: (consumer: Consumer) => void;
  onSelectNextConsumer?: (consumer: Consumer) => void;
}

export const ReadingEntryScreen: React.FC<ReadingEntryScreenProps> = ({
  consumer,
  user,
  allConsumers = [],
  initialReadingValue,
  initialPhotoUrl,
  initialOcrConfidence,
  onSaveReading,
  onReloadData,
  onNavigate,
  onBack,
  onScanWithCamera,
  onSelectNextConsumer,
}) => {
  const [currentReading, setCurrentReading] = useState<string>(
    initialReadingValue !== undefined && initialReadingValue !== null
      ? cleanOdometerInput(String(initialReadingValue))
      : ''
  );
  const [meterCondition, setMeterCondition] = useState<MeterCondition>('NORMAL');
  const [remarks, setRemarks] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(initialPhotoUrl);
  const [gpsLocation, setGpsLocation] = useState<{ lat: number; lng: number; accuracy?: number }>({
    lat: consumer.gpsCoordinates?.lat || 8.5385,
    lng: consumer.gpsCoordinates?.lng || 124.7550,
    accuracy: 4,
  });
  const [isCapturingGPS, setIsCapturingGPS] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Authoritative Baseline (latest existing reading becomes baseline for next reading)
  const [latestBaselineRecord, setLatestBaselineRecord] = useState<MeterReading | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Post-Save Flow State
  const [savedReading, setSavedReading] = useState<MeterReading | null>(null);
  const [isSendingToAdmin, setIsSendingToAdmin] = useState(false);
  const [sendSuccess, setSendSuccess] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<string | null>(null);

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

  // Retrieve latest existing reading so it acts as the baseline for the next reading
  useEffect(() => {
    let isMounted = true;
    const acc = consumer.accountNumber;
    const meter = consumer.meterNumber || consumer.meterSerial;

    DatabaseHelper.getLatestRecordedReading(acc, meter)
      .then((latest) => {
        if (!isMounted) return;
        setLatestBaselineRecord(latest);
      })
      .catch((err) => console.warn('Baseline lookup note:', err));

    return () => {
      isMounted = false;
    };
  }, [consumer.id, consumer.accountNumber, consumer.meterNumber, consumer.meterSerial]);

  // Find next unread & field-readable consumer on route
  const nextConsumer = useMemo(() => {
    if (!allConsumers || allConsumers.length === 0) return null;
    const currentIndex = allConsumers.findIndex((c) => c.id === consumer.id);
    for (let i = currentIndex + 1; i < allConsumers.length; i++) {
      if (isValidatedForFieldReading(allConsumers[i]) && !allConsumers[i].isReadThisMonth) {
        return allConsumers[i];
      }
    }
    for (let i = 0; i < currentIndex; i++) {
      if (isValidatedForFieldReading(allConsumers[i]) && !allConsumers[i].isReadThisMonth) {
        return allConsumers[i];
      }
    }
    return null;
  }, [allConsumers, consumer.id]);

  // Reset form and post-save states whenever the consumer changes (e.g. moving to Next Consumer)
  useEffect(() => {
    const defaultVal = initialReadingValue !== undefined && initialReadingValue !== null
      ? cleanOdometerInput(String(initialReadingValue))
      : '';
    setCurrentReading(defaultVal);
    setPhotoUrl(initialPhotoUrl);
    setMeterCondition('NORMAL');
    setRemarks('');
    setValidationError(null);
    setSavedReading(null);
    setSendSuccess(false);
    setSendFeedback(null);
    if (consumer.gpsCoordinates) {
      setGpsLocation({
        lat: consumer.gpsCoordinates.lat,
        lng: consumer.gpsCoordinates.lng,
        accuracy: 4,
      });
    }
  }, [consumer.id, initialReadingValue, initialPhotoUrl]);

  // Capture GPS on mount
  useEffect(() => {
    setIsCapturingGPS(true);
    LocationService.getCurrentLocation()
      .then((loc) => {
        setGpsLocation(loc);
      })
      .finally(() => {
        setIsCapturingGPS(false);
      });
  }, [consumer.id]);

  // Listen for real-time Central Admin Reading Approvals & Flags
  useEffect(() => {
    const handleApprovalEvent = (e: any) => {
      const detail = e.detail || {};
      const readingKey = detail.readingId || detail.accountNumber || (detail.reading && (detail.reading.id || detail.reading.accountNumber));
      if (
        savedReading &&
        (savedReading.id === readingKey ||
          savedReading.accountNumber === detail.accountNumber ||
          consumer.accountNumber === detail.accountNumber)
      ) {
        setSavedReading((prev) =>
          prev
            ? {
                ...prev,
                approvalStatus: 'approved',
                status: 'APPROVED',
                approvedAt: detail.timestamp || new Date().toISOString(),
                approvedBy: detail.approvedBy || 'Admin Supervisor',
              }
            : null
        );
        setSendSuccess(true);
        setSendFeedback('✓ Reading has been officially APPROVED by Admin! Baseline updated.');
      }
    };

    const handleRejectionEvent = (e: any) => {
      const detail = e.detail || {};
      const readingKey = detail.readingId || detail.accountNumber || (detail.reading && (detail.reading.id || detail.reading.accountNumber));
      if (
        savedReading &&
        (savedReading.id === readingKey ||
          savedReading.accountNumber === detail.accountNumber ||
          consumer.accountNumber === detail.accountNumber)
      ) {
        setSavedReading((prev) =>
          prev
            ? {
                ...prev,
                approvalStatus: 'rejected',
                status: 'REJECTED',
                rejectionReason: detail.reason,
              }
            : null
        );
        setSendFeedback(`⚠️ Reading flagged for re-inspection by Admin: ${detail.reason || 'Verification needed'}`);
      }
    };

    window.addEventListener('twd:reading_approved', handleApprovalEvent);
    window.addEventListener('twd:reading_rejected', handleRejectionEvent);
    return () => {
      window.removeEventListener('twd:reading_approved', handleApprovalEvent);
      window.removeEventListener('twd:reading_rejected', handleRejectionEvent);
    };
  }, [savedReading, consumer.accountNumber]);

  const numReading = parseOdometerReading(currentReading);

  // Authoritative Previous Reading (Baseline): always ignores REJECTED readings so a rejected value never poisons the baseline
  const prevReading = useMemo(() => {
    const resolved = resolveActiveBaseline(consumer, latestBaselineRecord);
    return parseOdometerReading(resolved.baselineValue);
  }, [latestBaselineRecord, consumer]);

  // Sequential consumption calculation with 5-digit mechanical rollover support
  const consumptionResult = useMemo(() => {
    if (currentReading === '' || isNaN(Number(currentReading))) {
      return { consumption: 0, isRollover: false, isValid: true };
    }
    return CalculationService.calculateConsumption(prevReading, numReading);
  }, [prevReading, numReading, currentReading]);

  const consumption = consumptionResult.consumption;
  const isRollover = consumptionResult.isRollover;
  const isReadingInvalid = currentReading !== '' && !consumptionResult.isValid;
  const currentBillingMonth = new Date().toLocaleString('default', { month: 'long', year: 'numeric' });

  // Live Bill Calculation
  const billCalc: BillCalculation = useMemo(() => {
    return CalculationService.calculateWaterBill(
      consumer.category,
      prevReading,
      numReading
    );
  }, [consumer.category, prevReading, numReading]);

  // Anomaly Check
  const anomalyInfo = useMemo(() => {
    if (!currentReading || isNaN(Number(currentReading))) return { isAnomaly: false };
    return CalculationService.checkConsumptionAnomaly(consumption, consumer.averageConsumption);
  }, [consumption, consumer.averageConsumption, currentReading]);

  const isReadyForReading = isValidatedForFieldReading(consumer);
  const deactivationReason = getConsumerDeactivationReason(consumer);

  // Handle Save Locally & Dispatch to Admin
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (!isReadyForReading) {
      setValidationError(`Cannot submit: Account or water meter is deactivated (${deactivationReason || 'Inactive'}).`);
      return;
    }

    if (!currentReading || isNaN(Number(currentReading))) {
      setValidationError('Please enter a valid present reading value.');
      return;
    }

    if (!consumptionResult.isValid) {
      setValidationError(
        consumptionResult.error ||
        `Present reading (${numReading} cu.m.) cannot be less than baseline reading (${prevReading} cu.m.).`
      );
      return;
    }

    setIsSaving(true);
    const now = new Date();
    const readingId = `WDT-RDG-${Date.now()}-${consumer.accountNumber.replace(/-/g, '')}`;

    const newReading: MeterReading = {
      id: readingId,
      consumerId: consumer.id,
      accountNumber: consumer.accountNumber,
      consumerName: consumer.name,
      meterSerial: consumer.meterSerial || consumer.meterNumber || 'MTR-STD',
      category: consumer.category,
      barangay: consumer.barangay,
      routeCode: consumer.routeCode,
      previousReading: prevReading,
      currentReading: numReading,
      consumption,
      readingDate: now.toISOString().split('T')[0],
      readingTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      readerId: user?.id || 'RDR-001',
      readerName: user?.name || 'Field Staff',
      gpsCoordinates: gpsLocation,
      photoUrl,
      ocrConfidence: initialOcrConfidence,
      meterCondition,
      remarks,
      status: 'PENDING_SYNC',
      approvalStatus: 'pending_approval',
      billCalculation: billCalc,
      isAnomaly: anomalyInfo.isAnomaly,
      anomalyReason: anomalyInfo.reason,
    };

    // 1. Save locally to device DB (preserving prior readings in consumer history)
    await onSaveReading(newReading);
    setLatestBaselineRecord(newReading);

    await LoggerService.log(
      'READING_CONFIRMED_SENT',
      `Meter reading ${numReading} cu.m. (Baseline ${prevReading} cu.m., +${consumption} cu.m. consumed) recorded for Acc #${consumer.accountNumber}.`,
      user?.id || 'RDR-001',
      user?.name || 'Field Staff'
    );

    // 2. Transmit / Send to Admin
    try {
      const syncResult = await SyncService.submitSingleReading(newReading);
      const isApproved = Boolean(
        syncResult.reading &&
          (syncResult.reading.approvalStatus === 'approved' || syncResult.reading.status === 'APPROVED')
      );
      const outcome = resolveReadingSaveFeedback({
        success: syncResult.success,
        isOffline,
        isOfflineSaved: syncResult.isOfflineSaved,
        centralForwarded: syncResult.centralForwarded,
        isApproved,
      });

      setSendSuccess(true);
      if (isApproved && syncResult.reading) {
        newReading.approvalStatus = 'approved';
        newReading.status = 'APPROVED';
        newReading.approvedAt = syncResult.reading.approvedAt;
        newReading.approvedBy = syncResult.reading.approvedBy;
      } else {
        newReading.status = outcome.localStatus;
      }
      setSendFeedback(outcome.feedback);

      // Only notify via live WebSocket fallback when online & server gateway hasn't forwarded yet;
      // when offline, IndexedDB PENDING_SYNC is the authoritative durable queue.
      if (outcome.shouldSendLiveWsFallback) {
        const isFlagged = Boolean(newReading.isAnomaly || newReading.meterCondition !== 'NORMAL' || newReading.consumption >= 20);
        WebSocketService.send('READING_SUBMITTED_FOR_APPROVAL', {
          readingId: newReading.id,
          accountNumber: newReading.accountNumber,
          consumerName: newReading.consumerName,
          consumption: newReading.consumption,
          amount: newReading.billCalculation.totalAmountDue,
          readerName: user?.name || 'Field Staff',
          reading: {
            ...newReading,
            meterNumber: consumer.meterNumber || newReading.meterSerial,
            presentReading: newReading.currentReading,
            meterReaderName: user?.name || 'Field Staff',
            route: newReading.barangay || 'Poblacion',
            status: isFlagged ? 'flagged_abnormal' : 'pending',
          },
          timestamp: now.toISOString(),
        });
      }

      if (onReloadData) {
        await onReloadData();
      }
    } catch {
      setSendSuccess(true);
      setSendFeedback('Saved offline on device. Queued for automatic upload when connection returns.');
    }

    setIsSaving(false);
    setSavedReading({ ...newReading });
  };

  // Handle Explicit "Send to Admin Dashboard" action
  const handleSendToAdmin = async () => {
    if (!savedReading) return;
    setIsSendingToAdmin(true);
    setSendFeedback(null);

    try {
      const result = await SyncService.submitSingleReading(savedReading);
      const isApproved = Boolean(
        result.reading &&
          (result.reading.approvalStatus === 'approved' || result.reading.status === 'APPROVED')
      );
      const outcome = resolveReadingSaveFeedback({
        success: result.success,
        isOffline,
        isOfflineSaved: result.isOfflineSaved,
        centralForwarded: result.centralForwarded,
        isApproved,
      });

      setSendSuccess(true);
      if (isApproved && result.reading) {
        setSavedReading((prev) => prev ? {
          ...prev,
          approvalStatus: 'approved',
          status: 'APPROVED',
          approvedAt: result.reading.approvedAt,
          approvedBy: result.reading.approvedBy,
        } : null);
      } else {
        setSavedReading((prev) => prev ? { ...prev, status: outcome.localStatus } : null);
      }
      setSendFeedback(outcome.feedback);

      if (outcome.shouldSendLiveWsFallback) {
        const isFlagged = Boolean(savedReading.isAnomaly || savedReading.meterCondition !== 'NORMAL' || savedReading.consumption >= 20);
        WebSocketService.send('READING_SUBMITTED_FOR_APPROVAL', {
          readingId: savedReading.id,
          accountNumber: savedReading.accountNumber,
          consumerName: savedReading.consumerName,
          consumption: savedReading.consumption,
          amount: savedReading.billCalculation.totalAmountDue,
          readerName: user?.name || 'Field Staff',
          reading: {
            ...savedReading,
            meterNumber: consumer.meterNumber || savedReading.meterSerial,
            presentReading: savedReading.currentReading,
            meterReaderName: user?.name || 'Field Staff',
            route: savedReading.barangay || 'Poblacion',
            status: isFlagged ? 'flagged_abnormal' : 'pending',
          },
          timestamp: new Date().toISOString(),
        });
      }

      if (onReloadData) {
        await onReloadData();
      }
    } catch (err: any) {
      setSendFeedback(`Notice: Queued offline (${err?.message || 'Will sync when online'})`);
    } finally {
      setIsSendingToAdmin(false);
    }
  };

  // -------------------------------------------------------------
  // POST-SAVE CONFIRMATION VIEW (Digital Transmission to Central Admin)
  // -------------------------------------------------------------
  if (savedReading) {
    const isApproved = savedReading.approvalStatus === 'approved' || savedReading.status === 'APPROVED';
    const isRejected = savedReading.approvalStatus === 'rejected' || savedReading.status === 'REJECTED';

    return (
      <div className="p-4 sm:p-5 max-w-4xl mx-auto w-full space-y-4 pb-24">
        {/* Status Confirmation Card (Single Elevation, Hairline Sections) */}
        <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-5 sm:p-6 space-y-5 relative overflow-hidden">
          <div
            className={`absolute -top-12 -right-12 w-40 h-40 rounded-full blur-3xl pointer-events-none ${
              isApproved ? 'bg-emerald-500/15' : isRejected ? 'bg-rose-500/15' : 'bg-sky-500/15'
            }`}
          />

          <div className="text-center space-y-2.5 relative z-10">
            <div
              className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto border ${
                isApproved
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                  : isRejected
                  ? 'bg-rose-500/15 border-rose-500/35 text-rose-400'
                  : 'bg-sky-400/15 border-sky-400/30 text-sky-300'
              }`}
            >
              {isApproved ? (
                <CheckCircle2 className="w-7 h-7" />
              ) : isRejected ? (
                <AlertTriangle className="w-7 h-7" />
              ) : (
                <ShieldCheck className="w-7 h-7" />
              )}
            </div>

            <div className="flex items-center justify-center gap-1.5 text-xs font-semibold">
              {isApproved ? (
                <span className="text-emerald-300 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Approved by Central Admin</span>
                </span>
              ) : isRejected ? (
                <span className="text-rose-300 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                  <span>Flagged for Re-Inspection</span>
                </span>
              ) : (
                <span className="text-amber-300 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  <span>{isOffline ? 'Saved Offline · Pending Sync' : 'Transmitted · Pending Approval'}</span>
                </span>
              )}
            </div>

            <h2 className="text-xl sm:text-2xl font-bold text-white">
              {isApproved
                ? 'Reading Approved & Saved'
                : isRejected
                ? 'Reading Flagged for Review'
                : isOffline
                ? 'Reading Saved Offline'
                : 'Reading Confirmed & Sent'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 max-w-md mx-auto leading-relaxed">
              {isApproved ? (
                <>
                  Meter reading was <strong className="text-emerald-300 font-semibold">approved by Admin</strong>. Consumer baseline has been updated.
                </>
              ) : isRejected ? (
                <>
                  Admin requested re-check: <strong className="text-rose-300">{savedReading.rejectionReason || 'Inspection needed'}</strong>.
                </>
              ) : isOffline ? (
                <>
                  Saved securely to device storage and queued for automatic upload when online.
                </>
              ) : (
                <>
                  Logged and dispatched to Central Admin for review and approval.
                </>
              )}
            </p>
          </div>

          {/* Hairline Consumer & Reading Summary (No Nested Boxes) */}
          <div className="border-t border-white/[0.08] pt-4 space-y-4 text-left relative z-10">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="font-mono text-xs font-semibold text-sky-300">
                  {consumer.accountNumber}
                </span>
                <h3 className="font-semibold text-base text-white truncate mt-0.5">{consumer.name}</h3>
              </div>
              <div className="text-right shrink-0">
                <span className="text-[11px] font-medium text-slate-400 block">Route</span>
                <span className="text-xs sm:text-sm font-mono font-semibold text-slate-100">{consumer.routeCode}</span>
              </div>
            </div>

            <div className="grid grid-cols-3 divide-x divide-white/[0.07] border-t border-b border-white/[0.07] py-3.5 text-center font-mono">
              <div className="px-1.5">
                <span className="text-[11px] font-sans font-medium text-slate-400 block">Previous</span>
                <span className="text-base font-semibold text-slate-100 tabular-nums mt-0.5 block">
                  {formatOdometerReading(savedReading.previousReading)}
                </span>
              </div>
              <div className="px-1.5">
                <span className="text-[11px] font-sans font-medium text-sky-300 block">Present</span>
                <span className="text-base font-bold text-white tabular-nums mt-0.5 block">
                  {formatOdometerReading(savedReading.currentReading)}
                </span>
              </div>
              <div className="px-1.5">
                <span className="text-[11px] font-sans font-medium text-emerald-300 block">Consumed</span>
                <span className="text-base font-bold text-emerald-400 tabular-nums mt-0.5 block">
                  +{savedReading.consumption} <span className="text-[11px] font-sans font-normal text-slate-400">m³</span>
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
              <span className="text-slate-400">Transmission Status</span>
              {isApproved ? (
                <span className="font-semibold text-emerald-300 flex items-center gap-1">
                  <Check className="w-4 h-4 text-emerald-400" />
                  Approved by Admin
                </span>
              ) : isRejected ? (
                <span className="font-semibold text-rose-300 flex items-center gap-1">
                  <AlertTriangle className="w-4 h-4 text-rose-400" />
                  Flagged by Admin
                </span>
              ) : (
                <span className="font-semibold text-amber-300 flex items-center gap-1">
                  <Clock className="w-4 h-4 text-amber-400" />
                  Pending Admin Approval
                </span>
              )}
            </div>

            {isApproved && (savedReading.approvedBy || savedReading.approvedAt) && (
              <div className="flex items-center justify-between gap-2 text-xs text-emerald-200 pt-2 border-t border-white/[0.06]">
                <span className="text-emerald-300 font-medium">Verified By</span>
                <span className="font-semibold text-emerald-100">
                  {savedReading.approvedBy || 'Admin Supervisor'}
                  {savedReading.approvedAt ? ` · ${new Date(savedReading.approvedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                </span>
              </div>
            )}
          </div>

          {/* Send Status Notification */}
          {sendFeedback && (
            <div
              className={`p-3.5 rounded-2xl text-xs sm:text-sm font-medium text-left flex items-start gap-2.5 border ${
                isApproved || sendSuccess
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                  : isRejected
                  ? 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                  : 'bg-sky-400/10 border-sky-400/25 text-sky-200'
              }`}
            >
              <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              <span>{sendFeedback}</span>
            </div>
          )}

          {/* Primary Action Area */}
          <div className="space-y-2.5 pt-1 relative z-10">
            {!isApproved && !isRejected && !sendSuccess && (
              <button
                type="button"
                onClick={handleSendToAdmin}
                disabled={isSendingToAdmin}
                className="w-full min-h-[52px] px-6 bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold rounded-2xl shadow-[0_8px_24px_-4px_rgba(56,189,248,0.4)] flex items-center justify-center gap-2 text-sm sm:text-base transition active:scale-[0.98] disabled:opacity-50 cursor-pointer"
              >
                {isSendingToAdmin ? (
                  <RefreshCw className="w-5 h-5 animate-spin shrink-0" />
                ) : (
                  <Send className="w-5 h-5 shrink-0" />
                )}
                <span>{isSendingToAdmin ? 'Submitting to Admin...' : 'Send to Admin Dashboard'}</span>
              </button>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {nextConsumer ? (
                <button
                  type="button"
                  onClick={() => {
                    if (onSelectNextConsumer) {
                      onSelectNextConsumer(nextConsumer);
                    }
                    setSavedReading(null);
                    setCurrentReading('');
                    setSendSuccess(false);
                    setSendFeedback(null);
                  }}
                  className="min-h-[48px] px-4 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-sm font-bold flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
                >
                  <span>Next: {nextConsumer.name.split(' ')[0]}</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('consumers')}
                  className="min-h-[48px] px-4 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-sm font-bold flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
                >
                  <span>Consumers List</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => onNavigate('dashboard')}
                className="min-h-[48px] px-4 rounded-2xl bg-white/[0.07] hover:bg-white/[0.11] border border-white/[0.08] text-slate-200 text-sm font-semibold flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
              >
                <Home className="w-4 h-4 text-slate-400" />
                <span>Dashboard</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------
  // REGULAR READING ENTRY FORM
  // -------------------------------------------------------------
  return (
    <div className="p-4 sm:p-5 max-w-4xl mx-auto w-full space-y-4 pb-20">
      {/* Top Header */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => (onBack ? onBack() : onNavigate('consumers'))}
          className="min-h-[44px] inline-flex items-center gap-2 pr-3 text-sm font-semibold text-sky-300 hover:text-sky-200 transition active:scale-95 cursor-pointer"
        >
          <span className="w-9 h-9 rounded-full bg-white/[0.06] border border-white/[0.08] flex items-center justify-center">
            <ArrowLeft className="w-4 h-4" />
          </span>
          <span>Back</span>
        </button>

        <span className="text-xs text-slate-400 font-mono">
          Route <strong className="text-white">{consumer.routeCode}</strong>
        </span>
      </div>

      {/* Consumer Profile Card (Single Elevation, Hairline 3-Col Strip) */}
      <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-5 space-y-3.5">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs sm:text-sm font-semibold text-sky-300">
              {consumer.accountNumber}
            </span>
            <span className="text-xs font-medium text-slate-300">
              {consumer.category}
            </span>
          </div>

          <h2 className="text-lg sm:text-xl font-bold text-white truncate">{consumer.name}</h2>
          <div className="text-xs sm:text-sm text-slate-300 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span className="truncate">{consumer.address}</span>
          </div>
        </div>

        <div className="grid grid-cols-3 divide-x divide-white/[0.07] border-t border-white/[0.07] pt-3.5 text-center font-mono">
          <div className="px-1.5 min-w-0">
            <span className="text-[11px] text-slate-400 block font-sans font-medium">Meter Tag</span>
            <strong className="text-sky-300 text-xs sm:text-sm truncate block mt-0.5">
              {consumer.meterNumber || consumer.meterSerial}
            </strong>
          </div>
          <div className="px-1.5 min-w-0">
            <span className="text-[11px] text-slate-400 block font-sans font-medium">Baseline</span>
            <strong className="text-slate-100 font-semibold text-xs sm:text-sm block mt-0.5 tabular-nums">
              {formatOdometerReading(prevReading)} m³
            </strong>
          </div>
          <div className="px-1.5 min-w-0">
            <span className="text-[11px] text-slate-400 block font-sans font-medium">Prev Usage</span>
            <strong className="text-emerald-400 font-semibold text-xs sm:text-sm block mt-0.5 tabular-nums">
              {latestBaselineRecord?.consumption ?? consumer.previousConsumption ?? consumer.averageConsumption} m³
            </strong>
          </div>
        </div>

        {/* Deactivation Alert Banner */}
        {!isReadyForReading && (
          <div className="pt-3.5 border-t border-rose-500/20 flex items-start gap-2.5 text-xs text-rose-200">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <span className="font-semibold text-rose-300 block">
                Deactivated by Admin — Reading Disabled
              </span>
              <p className="text-rose-200/85 leading-relaxed">
                {deactivationReason || 'This water meter or account is deactivated in Central Admin.'}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Baseline Rollover Info Notice when consumer already has a prior reading */}
      {latestBaselineRecord && (
        <div className="bg-sky-400/[0.08] border border-sky-400/20 rounded-2xl p-3.5 text-xs text-sky-200 flex items-start gap-2.5">
          <Clock className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <span className="font-semibold text-sky-200 block">
              Active Baseline: {formatOdometerReading(latestBaselineRecord.currentReading)} m³
            </span>
            <p className="text-slate-300 leading-relaxed">
              Previous reading from {latestBaselineRecord.readingDate} is used as the baseline. Consumption computes automatically.
            </p>
          </div>
        </div>
      )}

      {validationError && (
        <div className="p-3.5 bg-rose-500/15 border border-rose-500/35 rounded-2xl text-xs sm:text-sm text-rose-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{validationError}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-4">
        {/* Meter Reading Input Section */}
        <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <label className="text-sm font-semibold text-white flex items-center gap-2">
              <Droplet className="w-4 h-4 text-sky-400" />
              <span>Present Reading (m³)</span>
            </label>

            <button
              type="button"
              onClick={() => onScanWithCamera(consumer)}
              className="min-h-[40px] px-3.5 bg-white/[0.08] hover:bg-white/[0.12] border border-white/[0.1] text-sky-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0 active:scale-95"
            >
              <Camera className="w-3.5 h-3.5 text-sky-400" />
              <span>Scan Camera</span>
            </button>
          </div>

          {/* Captured Dial Photo Preview (carried from Camera Scan) */}
          {photoUrl && (
            <div className="relative w-full max-h-48 rounded-2xl overflow-hidden border border-white/[0.1] bg-[#050811] flex items-center justify-center">
              <img
                src={photoUrl}
                alt="Captured Dial"
                className="max-h-44 object-contain p-1"
              />
              <div className="absolute top-2.5 left-2.5 bg-[#050811]/85 backdrop-blur-md border border-white/[0.12] px-2.5 py-1 rounded-full text-[11px] text-sky-300 font-mono flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-sky-400" />
                <span>Captured Photo</span>
              </div>
            </div>
          )}

          {/* 5-Wheel Mechanical Odometer Roller HUD (00000 to 99999) */}
          <div className="text-center space-y-2.5 pt-1">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-medium text-slate-300">5-Digit Odometer</span>
              <span className="font-mono">00000–99999</span>
            </div>

            <div className="flex items-center justify-center gap-2 sm:gap-3 py-1">
              {formatOdometerReading(currentReading).split('').map((digit, idx) => {
                const labels = ['10k', '1k', '100', '10', '1'];
                return (
                  <div key={idx} className="flex flex-col items-center gap-1.5">
                    <span className="text-[11px] font-mono font-medium text-slate-400">
                      {labels[idx]}
                    </span>
                    <div className="w-12 sm:w-14 h-16 sm:h-18 bg-[#050811] border border-white/[0.16] rounded-2xl flex items-center justify-center font-mono font-bold text-3xl sm:text-4xl text-white shadow-inner select-none relative overflow-hidden">
                      <div className="absolute inset-x-0 top-0 h-2.5 bg-gradient-to-b from-black/80 to-transparent pointer-events-none" />
                      <div className="absolute inset-x-0 bottom-0 h-2.5 bg-gradient-to-t from-black/80 to-transparent pointer-events-none" />
                      <span className={currentReading !== '' ? 'text-white font-bold' : 'text-slate-600'}>
                        {digit}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Large Digit Input Field */}
          <div className="space-y-2">
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={5}
              value={currentReading}
              onChange={(e) => setCurrentReading(cleanOdometerInput(e.target.value))}
              placeholder={formatOdometerReading(prevReading)}
              required
              className={`w-full min-h-[58px] bg-[#050811] border-2 rounded-2xl py-3 px-4 text-3xl font-bold text-center tracking-[0.2em] font-mono focus:outline-none transition ${
                isReadingInvalid
                  ? 'border-rose-500/80 text-rose-300 focus:border-rose-400'
                  : 'border-white/[0.14] text-white placeholder-slate-600 focus:border-sky-400'
              }`}
            />
            <div className="text-center text-xs text-slate-400 flex flex-wrap items-center justify-center gap-1.5">
              <span>Whole numbers only</span>
              <span aria-hidden="true">·</span>
              <span>
                Min <strong className="text-slate-200 font-mono tabular-nums">{formatOdometerReading(prevReading)} m³</strong>
              </span>
            </div>
          </div>

          {/* Validation Rule Alert */}
          {isReadingInvalid && (
            <div className="p-3.5 bg-rose-500/15 border border-rose-500/35 rounded-2xl text-xs sm:text-sm text-rose-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <strong className="text-rose-300 font-semibold block">
                  Below Previous Reading
                </strong>
                <p className="text-xs text-rose-200/90 leading-relaxed">
                  Present reading (<strong className="text-white font-mono">{formatOdometerReading(numReading)} m³</strong>) cannot be less than baseline (<strong className="text-white font-mono">{formatOdometerReading(prevReading)} m³</strong>).
                </p>
              </div>
            </div>
          )}

          {/* Hairline Consumption Breakdown (No Nested Box) */}
          <div className="border-t border-white/[0.08] pt-3.5 space-y-2.5 text-xs sm:text-sm">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Previous Reading</span>
              <span className="font-mono font-semibold text-slate-100 tabular-nums">
                {formatOdometerReading(prevReading)} m³
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-400">Present Reading</span>
              <span
                className={`font-mono font-bold tabular-nums ${
                  isReadingInvalid ? 'text-rose-400' : 'text-white'
                }`}
              >
                {currentReading !== '' ? `${formatOdometerReading(numReading)} m³` : '—'}
              </span>
            </div>

            <div className="flex items-center justify-between pt-2.5 border-t border-white/[0.07]">
              <span className="font-semibold text-emerald-300">Consumption</span>
              {isReadingInvalid ? (
                <span className="text-xs font-mono font-semibold text-rose-400">
                  Invalid
                </span>
              ) : (
                <span className="font-mono font-bold text-emerald-400 text-base sm:text-lg flex items-center gap-2 tabular-nums">
                  <span>{currentReading !== '' ? `+${consumption} m³` : '0 m³'}</span>
                  {isRollover && (
                    <span className="text-[11px] font-sans font-semibold text-sky-300">
                      · Rollover
                    </span>
                  )}
                </span>
              )}
            </div>

            {isRollover && (
              <div className="text-xs text-sky-300 flex items-center justify-between pt-1">
                <span>5-Digit Mechanical Rollover</span>
                <span className="font-mono">+100,000 m³</span>
              </div>
            )}
          </div>

          {/* Abnormal Consumption Warning */}
          {anomalyInfo.isAnomaly && !isReadingInvalid && (
            <div className="p-3.5 bg-amber-500/12 border border-amber-500/30 rounded-2xl text-xs text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <strong className="font-semibold">Consumption Notice:</strong> {anomalyInfo.reason}
              </div>
            </div>
          )}
        </div>

        {/* Meter Condition Flags */}
        <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-5 space-y-3">
          <label className="text-sm font-semibold text-white block">
            Meter Condition &amp; Remarks
          </label>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {[
              { id: 'NORMAL', label: 'Normal / Clear' },
              { id: 'GLASS_FOGGED', label: 'Fogged / Moisture' },
              { id: 'STUCK_DIAL', label: 'Stuck Dial' },
              { id: 'LEAK_SUSPECTED', label: 'Leak Spinning' },
              { id: 'DAMAGED', label: 'Damaged Casing' },
              { id: 'NO_ACCESS', label: 'No Access' },
            ].map((cond) => (
              <button
                key={cond.id}
                type="button"
                onClick={() => setMeterCondition(cond.id as MeterCondition)}
                className={`min-h-[44px] px-3 py-2 rounded-2xl text-xs font-semibold text-left border transition cursor-pointer active:scale-[0.98] ${
                  meterCondition === cond.id
                    ? 'bg-sky-400/15 border-sky-400/50 text-sky-200'
                    : 'bg-white/[0.03] border-white/[0.08] text-slate-300 hover:bg-white/[0.07]'
                }`}
              >
                {cond.label}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Optional reader notes (e.g., gate locked)..."
            className="w-full min-h-[48px] bg-[#050811] border border-white/[0.12] rounded-2xl px-4 py-2.5 text-[16px] sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-400 transition"
          />
        </div>

        {/* Quiet GPS Verification Strip */}
        <div className="bg-white/[0.03] border border-white/[0.07] rounded-2xl px-4 py-3 flex items-center justify-between gap-2 text-xs text-slate-400 font-mono">
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate tabular-nums">
              {gpsLocation.lat.toFixed(4)}, {gpsLocation.lng.toFixed(4)} (±{gpsLocation.accuracy}m)
            </span>
          </div>
          <span className="text-emerald-400 font-sans font-semibold flex items-center gap-1 shrink-0">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>GPS Tagged</span>
          </span>
        </div>

        {/* Action Confirm & Send Button */}
        {!isReadyForReading ? (
          <div className="w-full min-h-[54px] font-semibold rounded-2xl bg-rose-500/15 border border-rose-500/35 text-rose-200 flex items-center justify-center gap-2 text-sm cursor-not-allowed">
            <Lock className="w-4 h-4 text-rose-400" />
            <span>Reading Prohibited (Deactivated)</span>
          </div>
        ) : (
          <button
            type="submit"
            disabled={isSaving || isReadingInvalid || !currentReading}
            className={`w-full min-h-[54px] font-bold rounded-2xl flex items-center justify-center gap-2 text-base transition active:scale-[0.98] ${
              isReadingInvalid
                ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40 cursor-not-allowed'
                : !currentReading
                ? 'bg-white/[0.08] text-slate-400 cursor-not-allowed'
                : 'bg-sky-400 hover:bg-sky-300 text-slate-950 shadow-[0_10px_28px_-6px_rgba(56,189,248,0.45)] cursor-pointer'
            }`}
          >
            {isReadingInvalid ? (
              <>
                <AlertTriangle className="w-4 h-4 text-rose-400" />
                <span>Present Reading Below Baseline</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>
                  {isSaving
                    ? 'Saving Reading...'
                    : isOffline
                    ? 'Save to Offline Queue'
                    : 'Confirm & Send Reading'}
                </span>
              </>
            )}
          </button>
        )}
      </form>
    </div>
  );
};
