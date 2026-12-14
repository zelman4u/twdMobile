import React from 'react';
import { RefreshCw, CheckCircle2, AlertTriangle, CloudOff } from 'lucide-react';
import { SyncState } from '../types';

interface SyncStatusBadgeProps {
  syncState: SyncState;
  onSyncTrigger: () => void;
}

export const SyncStatusBadge: React.FC<SyncStatusBadgeProps> = ({
  syncState,
  onSyncTrigger,
}) => {
  return (
    <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
            syncState.syncInProgress
              ? 'bg-sky-400/10 text-sky-400 border-sky-400/25'
              : !syncState.isOnline
              ? 'bg-amber-400/10 text-amber-400 border-amber-400/25'
              : syncState.pendingCount > 0
              ? 'bg-sky-400/10 text-sky-300 border-sky-400/25'
              : 'bg-emerald-400/10 text-emerald-400 border-emerald-400/25'
          }`}
        >
          {syncState.syncInProgress ? (
            <RefreshCw className="w-4 h-4 animate-spin" />
          ) : !syncState.isOnline ? (
            <CloudOff className="w-4 h-4" />
          ) : syncState.pendingCount > 0 ? (
            <AlertTriangle className="w-4 h-4" />
          ) : (
            <CheckCircle2 className="w-4 h-4" />
          )}
        </div>

        <div className="min-w-0">
          <p className="text-sm font-semibold text-white truncate">
            {syncState.syncInProgress
              ? 'Syncing readings'
              : !syncState.isOnline
              ? 'Offline local storage'
              : syncState.pendingCount > 0
              ? `${syncState.pendingCount} reading${syncState.pendingCount === 1 ? '' : 's'} queued`
              : 'All records synced'}
          </p>
          <p className="text-xs text-slate-400 truncate mt-0.5">
            {syncState.lastSyncMessage}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onSyncTrigger}
        disabled={syncState.syncInProgress}
        className="min-h-[40px] px-3.5 py-2 bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 rounded-2xl text-xs font-bold flex items-center gap-1.5 transition shrink-0 cursor-pointer"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${syncState.syncInProgress ? 'animate-spin' : ''}`} />
        <span>{syncState.syncInProgress ? 'Syncing' : 'Sync'}</span>
      </button>
    </div>
  );
};
