import React, { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { 
  ArrowLeft, 
  Send, 
  RefreshCw, 
  CheckCircle2, 
  Clock, 
  AlertTriangle, 
  CloudOff, 
  FileText, 
  Droplet,
  ShieldCheck,
  Check,
  WifiOff
} from 'lucide-react';
import { MeterReading, SyncState, ActiveScreen } from '../types';
import { formatOdometerReading } from '../constants/routes';
import { SwipeableAlertBanner, AnimatePresence } from '../components/SwipeDismiss';
import { MOTION_EASE, SPRING_TAB_INDICATOR } from '../services/screenMotion';
import { SyncService } from '../services/syncService';

interface BatchSubmissionScreenProps {
  pendingReadings: MeterReading[];
  syncedReadings: MeterReading[];
  syncState: SyncState;
  onSyncTrigger: () => Promise<any>;
  onNavigate: (screen: ActiveScreen) => void;
}

export const BatchSubmissionScreen: React.FC<BatchSubmissionScreenProps> = ({
  pendingReadings,
  syncedReadings,
  syncState,
  onSyncTrigger,
  onNavigate,
}) => {
  const [activeTab, setActiveTab] = useState<'PENDING' | 'SYNCED'>('PENDING');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<string | null>(null);
  const shouldReduceMotion = useReducedMotion();

  const handleSubmitBatch = async () => {
    setIsSubmitting(true);
    setSubmitResult(null);
    try {
      const res = await onSyncTrigger();
      if (res && res.success) {
        setSubmitResult(`Successfully uploaded ${res.syncedReadingsCount} readings to Tagoloan Central Office.`);
      } else {
        setSubmitResult(res?.message || 'Submission completed with notices.');
      }
    } catch (err: any) {
      setSubmitResult(`Submission error: ${err.message || 'Check network connectivity'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="p-4 sm:p-5 max-w-4xl mx-auto w-full space-y-4 pb-20">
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
              Sync Queue
            </h2>
            <p className="text-xs text-slate-400 truncate">
              Upload offline field readings to Central Admin
            </p>
          </div>
        </div>
      </div>

      {/* Sync Status Card */}
      <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border ${
                pendingReadings.length > 0
                  ? 'bg-amber-500/12 text-amber-400 border-amber-500/30'
                  : 'bg-emerald-500/12 text-emerald-400 border-emerald-500/30'
              }`}
            >
              {pendingReadings.length > 0 ? (
                <Clock className="w-6 h-6" />
              ) : (
                <CheckCircle2 className="w-6 h-6" />
              )}
            </div>

            <div className="min-w-0">
              <div className="font-bold text-base text-white tabular-nums">
                {pendingReadings.length} {pendingReadings.length === 1 ? 'Reading' : 'Readings'} Queued
              </div>
              <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                {syncState.isOnline
                  ? 'Connected to Central Server and ready to upload.'
                  : 'Offline mode active — readings are saved on device and auto-upload on reconnect.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSubmitBatch}
            disabled={isSubmitting || pendingReadings.length === 0 || !syncState.isOnline}
            className="min-h-[48px] px-5 bg-sky-400 hover:bg-sky-300 disabled:bg-white/[0.08] disabled:text-slate-500 text-slate-950 font-bold text-sm rounded-2xl shadow-[0_8px_22px_-6px_rgba(56,189,248,0.4)] disabled:shadow-none flex items-center justify-center gap-2 transition active:scale-[0.98] whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
          >
            {isSubmitting ? (
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Send className="w-4 h-4 shrink-0" />
            )}
            <span>
              {isSubmitting
                ? 'Uploading...'
                : !syncState.isOnline
                ? `Queued Offline (${pendingReadings.length})`
                : `Upload Batch (${pendingReadings.length})`}
            </span>
          </button>
        </div>

        {/* Field Offline Mode Toggle */}
        <div className="pt-3.5 border-t border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <WifiOff className={`w-4 h-4 shrink-0 ${syncState.isSimulatedOffline ? 'text-amber-400' : 'text-slate-400'}`} />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">Field Offline Mode</div>
              <div className="text-[11px] text-slate-400">
                {syncState.isSimulatedOffline
                  ? 'Turn off to auto-upload queued readings'
                  : 'Save readings locally in weak-signal zones'}
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={syncState.isSimulatedOffline}
            aria-label="Toggle Field Offline Mode"
            data-testid="toggle-field-offline"
            onClick={() => SyncService.setSimulatedOffline(!syncState.isSimulatedOffline)}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
              syncState.isSimulatedOffline
                ? 'bg-amber-400 border-amber-300'
                : 'bg-white/[0.08] border-white/[0.12]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-slate-950 shadow transition-transform ${
                syncState.isSimulatedOffline ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <AnimatePresence>
          {submitResult && (
            <SwipeableAlertBanner
              key="batch-submit-result"
              onDismiss={() => setSubmitResult(null)}
              showCloseButton
              className="p-3.5 bg-sky-400/10 border border-sky-400/25 rounded-2xl text-xs text-sky-200 flex items-center justify-between gap-2"
            >
              <span>{submitResult}</span>
            </SwipeableAlertBanner>
          )}
        </AnimatePresence>
      </div>

      {/* Unified Segmented Tabs */}
      <div className="grid grid-cols-2 p-1 rounded-2xl bg-white/[0.05] border border-white/[0.08] text-xs font-semibold relative">
        <button
          type="button"
          onClick={() => setActiveTab('PENDING')}
          className={`relative min-h-[42px] px-2 rounded-xl transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
            activeTab === 'PENDING'
              ? 'text-slate-950 font-bold'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          {activeTab === 'PENDING' && (
            <motion.span
              layoutId="batch-queue-tab-pill"
              transition={shouldReduceMotion ? { duration: 0 } : SPRING_TAB_INDICATOR}
              className="absolute inset-0 rounded-xl bg-sky-400 shadow-sm"
              aria-hidden="true"
            />
          )}
          <Clock className="w-3.5 h-3.5 shrink-0 relative z-10" />
          <span className="relative z-10">Pending</span>
          <span
            className={`relative z-10 font-mono text-[11px] tabular-nums ${
              activeTab === 'PENDING' ? 'text-slate-950/75' : 'text-slate-500'
            }`}
          >
            {pendingReadings.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('SYNCED')}
          className={`relative min-h-[42px] px-2 rounded-xl transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
            activeTab === 'SYNCED'
              ? 'text-slate-950 font-bold'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          {activeTab === 'SYNCED' && (
            <motion.span
              layoutId="batch-queue-tab-pill"
              transition={shouldReduceMotion ? { duration: 0 } : SPRING_TAB_INDICATOR}
              className="absolute inset-0 rounded-xl bg-sky-400 shadow-sm"
              aria-hidden="true"
            />
          )}
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 relative z-10" />
          <span className="relative z-10">Synced</span>
          <span
            className={`relative z-10 font-mono text-[11px] tabular-nums ${
              activeTab === 'SYNCED' ? 'text-slate-950/75' : 'text-slate-500'
            }`}
          >
            {syncedReadings.length}
          </span>
        </button>
      </div>

      {/* Readings List (Unified Clean Surface) */}
      <div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeTab}
            initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, x: activeTab === 'PENDING' ? -14 : 14 }}
            animate={{ opacity: 1, x: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: activeTab === 'PENDING' ? 14 : -14 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: MOTION_EASE }}
          >
            {activeTab === 'PENDING' ? (
              pendingReadings.length === 0 ? (
                <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-8 text-center text-slate-400 space-y-2">
                  <CheckCircle2 className="w-9 h-9 mx-auto text-emerald-400" />
                  <div className="font-semibold text-sm text-white">All Readings Synchronized</div>
                  <p className="text-xs text-slate-400">
                    No pending readings waiting in local offline storage.
                  </p>
                </div>
              ) : (
                <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl divide-y divide-white/[0.07] overflow-hidden">
                  {pendingReadings.map((reading) => (
                    <div
                      key={reading.id}
                      className="p-4 sm:p-5 flex items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <h4 className="font-semibold text-[15px] text-white leading-snug truncate">
                          {reading.consumerName}
                        </h4>
                        <div className="space-y-0.5 text-xs text-slate-400 font-mono">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sky-300 font-semibold">{reading.accountNumber}</span>
                            <span aria-hidden="true" className="text-slate-600">·</span>
                            <span className="tabular-nums text-slate-300">
                              {formatOdometerReading(reading.previousReading)} →{' '}
                              <strong className="font-bold text-white">{formatOdometerReading(reading.currentReading)}</strong>
                            </span>
                          </div>
                          <div className="text-emerald-400 font-bold tabular-nums">
                            +{reading.consumption} m³
                          </div>
                        </div>
                      </div>

                      <span className="text-xs font-semibold text-amber-300 flex items-center gap-1 shrink-0 whitespace-nowrap">
                        <Clock className="w-3.5 h-3.5 text-amber-400" />
                        <span>Queued</span>
                      </span>
                    </div>
                  ))}
                </div>
              )
            ) : syncedReadings.length === 0 ? (
              <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-8 text-center text-slate-400 text-xs sm:text-sm">
                No synced readings yet in this session.
              </div>
            ) : (
              <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl divide-y divide-white/[0.07] overflow-hidden">
                {syncedReadings.map((reading) => {
                  const isApproved =
                    reading.approvalStatus === 'approved' || reading.status === 'APPROVED';
                  return (
                    <div
                      key={reading.id}
                      className="p-4 sm:p-5 flex items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <h4 className="font-semibold text-[15px] text-white leading-snug truncate">
                          {reading.consumerName}
                        </h4>
                        <div className="space-y-0.5 text-xs text-slate-400 font-mono">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sky-300 font-semibold">{reading.accountNumber}</span>
                            <span aria-hidden="true" className="text-slate-600">·</span>
                            <span className="tabular-nums font-bold text-white">
                              {formatOdometerReading(reading.currentReading)} m³
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{reading.readingDate}</span>
                            <span aria-hidden="true" className="text-slate-600">·</span>
                            <span className="text-emerald-400 font-bold tabular-nums">
                              +{reading.consumption} m³
                            </span>
                          </div>
                        </div>
                      </div>

                      {isApproved ? (
                        <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1 shrink-0 whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Approved</span>
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-sky-300 flex items-center gap-1 shrink-0 whitespace-nowrap">
                          <Clock className="w-3.5 h-3.5 text-sky-400" />
                          <span>Synced</span>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
};
