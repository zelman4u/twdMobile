import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  RefreshCw,
  LogOut,
  Smartphone,
} from 'lucide-react';
import { StaffUser, SyncState, ActiveScreen } from '../types';
import { OfficialLogo } from './OfficialLogo';
import { useDeviceInstallStatus } from '../services/installService';

interface WDTHeaderProps {
  user: StaffUser | null;
  syncState: SyncState;
  onSyncTrigger: () => void;
  onLogout: () => void;
  onNavigate: (screen: ActiveScreen) => void;
  currentScreen: ActiveScreen;
  isMobileChassis: boolean;
  onToggleChassis: () => void;
  onOpenApkModal: () => void;
  wsStatus?: 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'RECONNECTING';
}

export const WDTHeader: React.FC<WDTHeaderProps> = ({
  user,
  syncState,
  onSyncTrigger,
  onLogout,
  onNavigate,
  onOpenApkModal,
  wsStatus = 'CONNECTED',
}) => {
  const { isInstalled } = useDeviceInstallStatus();
  const shouldReduceMotion = useReducedMotion();
  const routeLabel =
    user?.assignedRoutes && user.assignedRoutes.length > 0
      ? user.assignedRoutes.join(', ')
      : user?.zone || 'All Routes';

  const isOffline = !syncState.isOnline || syncState.isSimulatedOffline;
  const isSyncing = !isOffline && syncState.syncInProgress;

  const signalBarsActive = isOffline
    ? 0
    : isSyncing
    ? 4
    : wsStatus === 'CONNECTED'
    ? 4
    : wsStatus === 'CONNECTING' || wsStatus === 'RECONNECTING'
    ? 3
    : 2;

  const signalLabel = isOffline ? 'Offline' : isSyncing ? 'Syncing' : 'Live';
  const signalTooltip = isOffline
    ? 'Offline — Readings queued locally until network returns'
    : isSyncing
    ? 'Syncing with Central Server...'
    : `Online (${syncState.lastSyncMessage || 'Connected'})`;

  return (
    <header className="w-full h-[calc(3.75rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] flex items-center justify-between gap-2 px-3 sm:px-5 bg-[#050811]/90 backdrop-blur-xl border-b border-white/[0.08] text-slate-100 select-none relative z-40 shrink-0 overscroll-none [overscroll-behavior:none] touch-none">
      {/* Brand Identity & Reader Scope */}
      <button
        type="button"
        onClick={() => onNavigate('dashboard')}
        className="flex items-center gap-2.5 cursor-pointer group min-w-0 flex-1 text-left py-1 overflow-hidden min-h-[44px]"
        title="Tagoloan Water District Field Terminal"
      >
        <OfficialLogo size="sm" className="shrink-0" />
        <div className="min-w-0 flex-1 overflow-hidden">
          <h1 className="text-[14px] sm:text-[15px] font-semibold tracking-tight text-white truncate whitespace-nowrap leading-tight">
            Tagoloan Water District
          </h1>

          <p className="text-[11.5px] text-slate-400 truncate whitespace-nowrap leading-tight font-medium mt-0.5">
            <span className="text-slate-300">{user?.name || 'Field Staff'}</span>
            <span className="hidden sm:inline text-slate-600 mx-1.5">·</span>
            <span className="hidden sm:inline text-sky-300/90 font-mono">{routeLabel}</span>
          </p>
        </div>
      </button>

      {/* Right-Hand Controls (>= 44px touch targets) */}
      <div className="flex items-center gap-1 shrink-0">
        {/* Clean Unboxed Signal Telemetry */}
        <motion.div
          role="status"
          aria-live="polite"
          data-sync-status={isOffline ? 'offline' : isSyncing ? 'syncing' : 'online'}
          title={signalTooltip}
          aria-label={`Network status: ${signalLabel}`}
          animate={
            isSyncing && !shouldReduceMotion
              ? { opacity: [0.7, 1, 0.7] }
              : { opacity: 1 }
          }
          transition={
            isSyncing && !shouldReduceMotion
              ? { duration: 1.1, repeat: Infinity, ease: 'easeInOut' }
              : { duration: 0.15 }
          }
          className={`h-10 px-1.5 sm:px-2 flex items-center gap-1.5 text-[11px] font-medium shrink-0 ${
            isOffline
              ? 'text-slate-400'
              : isSyncing
              ? 'text-sky-300'
              : 'text-emerald-300'
          }`}
        >
          <span className="flex items-end gap-[2px] h-3" aria-hidden="true">
            {[1, 2, 3, 4].map((bar) => {
              const heightClass =
                bar === 1
                  ? 'h-1.5'
                  : bar === 2
                  ? 'h-2'
                  : bar === 3
                  ? 'h-2.5'
                  : 'h-3';

              const barColorClass = isOffline
                ? 'bg-slate-600'
                : isSyncing
                ? 'bg-sky-400'
                : bar <= signalBarsActive
                ? 'bg-emerald-400'
                : 'bg-white/15';

              return (
                <motion.span
                  key={bar}
                  animate={
                    isSyncing && !shouldReduceMotion
                      ? { scaleY: [0.65, 1, 0.65], opacity: [0.6, 1, 0.6] }
                      : { scaleY: 1, opacity: 1 }
                  }
                  transition={
                    isSyncing && !shouldReduceMotion
                      ? {
                          duration: 0.9,
                          repeat: Infinity,
                          delay: bar * 0.1,
                          ease: 'easeInOut',
                        }
                      : { duration: 0.15 }
                  }
                  className={`w-[2px] origin-bottom rounded-full transition-colors ${heightClass} ${barColorClass}`}
                />
              );
            })}
          </span>
          <span className="leading-none whitespace-nowrap hidden sm:inline">
            {signalLabel}
          </span>
        </motion.div>

        <motion.button
          type="button"
          onClick={onSyncTrigger}
          disabled={syncState.syncInProgress}
          whileTap={shouldReduceMotion ? undefined : { scale: 0.92 }}
          className="w-11 h-11 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 hover:text-white transition disabled:opacity-45 cursor-pointer flex items-center justify-center shrink-0"
          title="Synchronize with Central Server"
          aria-label="Synchronize with Central Server"
        >
          <RefreshCw className={`w-4 h-4 ${syncState.syncInProgress ? 'animate-spin text-sky-400' : ''}`} />
        </motion.button>

        {!isInstalled && (
          <motion.button
            type="button"
            onClick={onOpenApkModal}
            whileTap={shouldReduceMotion ? undefined : { scale: 0.92 }}
            className="w-11 h-11 rounded-full bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-400/25 text-emerald-300 hover:text-emerald-200 transition cursor-pointer flex items-center justify-center shrink-0"
            title="Install App on Phone"
            aria-label="Install App on Phone"
          >
            <Smartphone className="w-4 h-4 shrink-0" />
          </motion.button>
        )}

        {user && (
          <motion.button
            type="button"
            onClick={onLogout}
            whileTap={shouldReduceMotion ? undefined : { scale: 0.92 }}
            className="w-11 h-11 rounded-full bg-white/[0.05] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-400/30 text-slate-300 hover:text-rose-300 transition cursor-pointer flex items-center justify-center shrink-0"
            title="Sign Out"
            aria-label="Sign Out"
          >
            <LogOut className="w-4 h-4" />
          </motion.button>
        )}
      </div>
    </header>
  );
};

export default WDTHeader;
