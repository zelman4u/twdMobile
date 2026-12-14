import React, { useState } from 'react';
import {
  ArrowLeft,
  ShieldCheck,
  Download,
  Search,
  Clock,
  User,
  X,
} from 'lucide-react';
import { AuditLog, ActiveScreen } from '../types';
import { formatFriendlyTimestamp } from '../services/moduleConsistency';

interface AuditLogScreenProps {
  logs: AuditLog[];
  onNavigate: (screen: ActiveScreen) => void;
}

export const AuditLogScreen: React.FC<AuditLogScreenProps> = ({ logs, onNavigate }) => {
  const [searchTerm, setSearchTerm] = useState('');

  const filteredLogs = logs.filter(
    (l) =>
      (l.action || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (l.details || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (l.userName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (l.userId || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const handleExportLogs = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(logs, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `wdt_audit_logs_${Date.now()}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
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
              Audit Trail
            </h2>
            <p className="text-xs text-slate-400 truncate">
              Field entries, sync operations, and reader logs
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleExportLogs}
          className="min-h-[42px] px-3.5 bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.09] text-slate-200 rounded-2xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0 active:scale-95"
        >
          <Download className="w-3.5 h-3.5 text-sky-400" />
          <span>Export</span>
        </button>
      </div>

      {/* Search Input */}
      <div className="relative">
        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
          <Search className="w-4 h-4" />
        </div>
        <input
          type="search"
          inputMode="search"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search action, reader, or details..."
          className="w-full h-11 bg-white/[0.06] border border-white/[0.1] focus:border-sky-400 rounded-2xl pl-10 pr-10 text-[16px] sm:text-sm text-white placeholder-slate-500 focus:outline-none transition font-sans"
        />
        {searchTerm && (
          <button
            type="button"
            onClick={() => setSearchTerm('')}
            aria-label="Clear search"
            className="absolute inset-y-0 right-0 w-10 flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Audit Log Timeline Entries */}
      {filteredLogs.length === 0 ? (
        <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-8 text-center text-slate-400 text-xs sm:text-sm space-y-2">
          <ShieldCheck className="w-7 h-7 mx-auto text-slate-500" />
          <p className="font-semibold text-white">No matching audit records</p>
        </div>
      ) : (
        <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl divide-y divide-white/[0.07] overflow-hidden">
          {filteredLogs.map((log) => (
            <div key={log.id} className="p-4 sm:p-5 space-y-2 font-sans">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-mono font-semibold text-xs text-sky-300">
                  {log.action}
                </span>
                <span className="text-xs text-slate-400 font-mono flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  {formatFriendlyTimestamp(log.timestamp)}
                </span>
              </div>

              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">{log.details}</p>

              <div className="flex items-center justify-between gap-2 text-xs text-slate-400 font-mono pt-1">
                <span className="flex items-center gap-1.5 text-slate-300 truncate">
                  <User className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="truncate">{log.userName} ({log.userId})</span>
                </span>
                <span className="shrink-0 text-slate-500">{log.id}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
