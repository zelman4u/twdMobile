import React, { useState, useEffect } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  UserCheck,
  RefreshCw,
  Sparkles,
  Radio,
  FileCheck2,
  Building2,
  Gauge,
  Phone,
  Clock,
  MapPin,
  Camera,
  Ban,
  Check,
} from 'lucide-react';
import { universalApiFetch } from '../services/apiConfig';
import { WebSocketService } from '../services/websocketService';
import { formatOdometerReading } from '../constants/routes';
import { SwipeableAlertBanner, SwipeableModalCard, AnimatePresence } from './SwipeDismiss';

export interface AdminMeterStatusModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRefreshData?: () => void;
  currentReaderRoutes?: string[];
  initialTab?: 'readings_approval' | 'meter_readers' | 'meters' | 'consumers' | 'issue_ids';
}

export const AdminMeterStatusModal: React.FC<AdminMeterStatusModalProps> = ({
  isOpen,
  onClose,
  onRefreshData,
  initialTab = 'readings_approval',
}) => {
  const [activeTab, setActiveTab] = useState<'readings_approval' | 'meter_readers' | 'meters' | 'consumers' | 'issue_ids'>(initialTab);
  const [meters, setMeters] = useState<any[]>([]);
  const [consumers, setConsumers] = useState<any[]>([]);
  const [pendingConsumers, setPendingConsumers] = useState<any[]>([]);
  const [readings, setReadings] = useState<any[]>([]);
  const [readers, setReaders] = useState<any[]>([]);
  const [readingsFilter, setReadingsFilter] = useState<'pending' | 'approved' | 'all'>('pending');
  const [readersFilter, setReadersFilter] = useState<'all' | 'active' | 'terminated'>('all');
  const [loading, setLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  const [terminatingReader, setTerminatingReader] = useState<any | null>(null);
  const [terminationReason, setTerminationReason] = useState('Account terminated by administrator');

  const [rejectingReading, setRejectingReading] = useState<any | null>(null);
  const [rejectionReason, setRejectionReason] = useState('Unclear photo or index verification required');

  const loadData = async () => {
    setLoading(true);
    try {
      const [metersRes, consumersRes, pendingRes, readingsRes, readersRes] = await Promise.all([
        universalApiFetch('/api/meters').catch(() => null),
        universalApiFetch('/api/consumers?includeInactive=true').catch(() => null),
        universalApiFetch('/api/consumers/pending').catch(() => null),
        universalApiFetch('/api/readings').catch(() => null),
        universalApiFetch('/api/readers').catch(() => null),
      ]);

      if (metersRes && metersRes.ok) {
        const data = await metersRes.json();
        setMeters(data.meters || data.data || []);
      }

      if (consumersRes && consumersRes.ok) {
        const data = await consumersRes.json();
        setConsumers(data.consumers || data.data || []);
      }

      if (pendingRes && pendingRes.ok) {
        const data = await pendingRes.json();
        setPendingConsumers(data.pendingConsumers || data.consumers || []);
      }

      if (readingsRes && readingsRes.ok) {
        const data = await readingsRes.json();
        setReadings(data.readings || data.data || []);
      }

      if (readersRes && readersRes.ok) {
        const data = await readersRes.json();
        setReaders(data.readers || data.staff || []);
      }
    } catch {
      // Ignore network errors
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadData();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const unsub = WebSocketService.subscribe((msg) => {
      if (
        msg.type === 'READER_REGISTERED_ACTIVE' ||
        msg.type === 'READING_SUBMITTED_FOR_APPROVAL' ||
        msg.type === 'READING_APPROVED_BILL_ISSUED' ||
        msg.type === 'METER_STATUS_UPDATED' ||
        msg.type === 'CONSUMER_STATUS_CHANGED' ||
        msg.type === 'READER_ACCOUNT_TERMINATED'
      ) {
        loadData();
      }
    });

    return () => unsub();
  }, [isOpen]);

  const handleApproveReading = async (readingId: string) => {
    setIsUpdating(true);
    setActionMessage(null);
    try {
      const res = await universalApiFetch(`/api/readings/${encodeURIComponent(readingId)}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approvedBy: 'Admin Billing Supervisor' }),
      });

      if (res.ok) {
        setActionMessage(`Reading ${readingId} approved and baseline updated.`);
        await loadData();
        if (onRefreshData) onRefreshData();
      } else {
        const err = await res.json().catch(() => ({}));
        setActionMessage(`Approval failed: ${err.message || 'Server error'}`);
      }
    } catch (err: any) {
      setActionMessage(`Approval error: ${err.message}`);
    } finally {
      setIsUpdating(false);
      setTimeout(() => setActionMessage(null), 4000);
    }
  };

  const handleConfirmRejectReading = async () => {
    if (!rejectingReading) return;
    setIsUpdating(true);
    setActionMessage(null);
    try {
      const res = await universalApiFetch(`/api/readings/${encodeURIComponent(rejectingReading.id)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: rejectionReason,
          rejectedBy: 'Admin Billing Supervisor',
        }),
      });

      if (res.ok) {
        setActionMessage(`Reading for account ${rejectingReading.accountNumber} flagged for re-inspection.`);
        setRejectingReading(null);
        await loadData();
        if (onRefreshData) onRefreshData();
      } else {
        const err = await res.json().catch(() => ({}));
        setActionMessage(`Flagging failed: ${err.message || 'Server error'}`);
      }
    } catch (err: any) {
      setActionMessage(`Error: ${err.message}`);
    } finally {
      setIsUpdating(false);
      setTimeout(() => setActionMessage(null), 4000);
    }
  };

  const handleConfirmTerminateReader = async () => {
    if (!terminatingReader) return;
    setIsUpdating(true);
    setActionMessage(null);
    try {
      const res = await universalApiFetch(`/api/readers/${encodeURIComponent(terminatingReader.id)}/terminate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: terminationReason,
          terminatedBy: 'Admin Operations Supervisor',
        }),
      });

      if (res.ok) {
        setActionMessage(`Reader ${terminatingReader.name} (${terminatingReader.employeeId}) terminated.`);
        setTerminatingReader(null);
        await loadData();
        if (onRefreshData) onRefreshData();
      } else {
        const err = await res.json().catch(() => ({}));
        setActionMessage(`Termination failed: ${err.message || 'Server error'}`);
      }
    } catch (err: any) {
      setActionMessage(`Error: ${err.message}`);
    } finally {
      setIsUpdating(false);
      setTimeout(() => setActionMessage(null), 5000);
    }
  };

  const handleReactivateReader = async (readerId: string, name: string) => {
    setIsUpdating(true);
    setActionMessage(null);
    try {
      const res = await universalApiFetch(`/api/readers/${encodeURIComponent(readerId)}/reactivate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activatedBy: 'Admin Operations Supervisor' }),
      });

      if (res.ok) {
        setActionMessage(`Reader ${name} reactivated.`);
        await loadData();
        if (onRefreshData) onRefreshData();
      } else {
        const err = await res.json().catch(() => ({}));
        setActionMessage(`Reactivation failed: ${err.message || 'Server error'}`);
      }
    } catch (err: any) {
      setActionMessage(`Error: ${err.message}`);
    } finally {
      setIsUpdating(false);
      setTimeout(() => setActionMessage(null), 4000);
    }
  };

  const handleUpdateMeterStatus = async (
    meterNumber: string,
    newStatus: 'active' | 'inactive' | 'damaged' | 'maintenance',
    remarks?: string
  ) => {
    setIsUpdating(true);
    setActionMessage(null);
    try {
      const res = await universalApiFetch(`/api/meters/${encodeURIComponent(meterNumber)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: newStatus,
          remarks: remarks || `Status changed to ${newStatus.toUpperCase()} by Admin`,
          updatedBy: 'Admin Billing Supervisor',
        }),
      });

      if (res.ok) {
        setActionMessage(`Meter ${meterNumber} updated to ${newStatus}.`);
        await loadData();
        if (onRefreshData) onRefreshData();
      } else {
        const err = await res.json().catch(() => ({}));
        setActionMessage(`Failed to update meter: ${err.message || 'Server error'}`);
      }
    } catch (err: any) {
      setActionMessage(`Update error: ${err.message}`);
    } finally {
      setIsUpdating(false);
      setTimeout(() => setActionMessage(null), 4000);
    }
  };

  const handleUpdateConsumerStatus = async (
    consumerId: string,
    newStatus: 'Active' | 'Inactive' | 'Disconnected',
    reason?: string
  ) => {
    setIsUpdating(true);
    setActionMessage(null);
    try {
      const res = await universalApiFetch(`/api/consumers/${encodeURIComponent(consumerId)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: newStatus,
          statusReason: reason || `Account changed to ${newStatus} by Admin`,
          updatedBy: 'Admin Billing Supervisor',
        }),
      });

      if (res.ok) {
        setActionMessage(`Account ${consumerId} updated to ${newStatus}.`);
        await loadData();
        if (onRefreshData) onRefreshData();
      } else {
        const err = await res.json().catch(() => ({}));
        setActionMessage(`Failed to update account: ${err.message || 'Server error'}`);
      }
    } catch (err: any) {
      setActionMessage(`Update error: ${err.message}`);
    } finally {
      setIsUpdating(false);
      setTimeout(() => setActionMessage(null), 4000);
    }
  };

  const handleIssueIds = async (pendingId: string) => {
    setIsUpdating(true);
    setActionMessage(null);
    try {
      const res = await universalApiFetch(`/api/consumers/${encodeURIComponent(pendingId)}/issue-ids`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ issuedBy: 'Admin Billing Supervisor' }),
      });

      if (res.ok) {
        const data = await res.json();
        setActionMessage(`IDs issued for ${data.consumer?.name}: Acc #${data.consumer?.accountNumber}, Tag #${data.consumer?.meterNumber}.`);
        await loadData();
        if (onRefreshData) onRefreshData();
      } else {
        const err = await res.json().catch(() => ({}));
        setActionMessage(`Failed to issue IDs: ${err.message || 'Server error'}`);
      }
    } catch (err: any) {
      setActionMessage(`Issuance error: ${err.message}`);
    } finally {
      setIsUpdating(false);
      setTimeout(() => setActionMessage(null), 5000);
    }
  };

  const pendingReadingsCount = readings.filter((r) => (r.approvalStatus || 'pending_approval') === 'pending_approval').length;
  const activeReadersCount = readers.filter((r) => r.status === 'active').length;
  const terminatedReadersCount = readers.filter((r) => r.status === 'terminated').length;

  return (
    <AnimatePresence>
      {isOpen && (
        <SwipeableModalCard
          key="admin-hub-modal"
          onDismiss={onClose}
          backdropClassName="fixed inset-0 z-50 bg-[#050811]/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          cardClassName="bg-[#0b1120] border border-white/10 w-full max-w-4xl rounded-3xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-sky-400/10 border border-sky-400/20 flex items-center justify-center text-sky-400 shrink-0">
                <Gauge className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm sm:text-base text-white truncate">
                  Admin Operations Hub
                </h3>
                <p className="text-xs text-slate-400 truncate">
                  Approvals, readers, meters, consumers &amp; ID issuance
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={loadData}
                disabled={loading}
                className="w-10 h-10 rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 flex items-center justify-center transition cursor-pointer"
                aria-label="Refresh records"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-sky-400' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-10 h-10 rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
                aria-label="Close hub"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Feedback Toast */}
          <AnimatePresence>
            {actionMessage && (
              <SwipeableAlertBanner
                key="admin-action-toast"
                onDismiss={() => setActionMessage(null)}
                showCloseButton
                closeButtonClassName="text-slate-400 hover:text-white cursor-pointer shrink-0 p-1"
                className="px-4 py-2.5 bg-sky-400/10 border-b border-sky-400/20 text-xs font-medium text-sky-200 flex items-center justify-between gap-2"
              >
                <span>{actionMessage}</span>
              </SwipeableAlertBanner>
            )}
          </AnimatePresence>

          {/* Segmented Tab Strip */}
          <div className="px-4 py-2.5 border-b border-white/[0.08] overflow-x-auto no-scrollbar">
            <div className="inline-flex sm:flex items-center gap-1 p-1 bg-white/[0.05] border border-white/[0.08] rounded-2xl text-xs font-semibold min-w-full">
              <button
                type="button"
                onClick={() => setActiveTab('readings_approval')}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl transition flex items-center justify-center gap-1.5 shrink-0 flex-1 cursor-pointer ${
                  activeTab === 'readings_approval'
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>Approvals</span>
                {pendingReadingsCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px]">({pendingReadingsCount})</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('meter_readers')}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl transition flex items-center justify-center gap-1.5 shrink-0 flex-1 cursor-pointer ${
                  activeTab === 'meter_readers'
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Readers ({readers.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('meters')}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl transition flex items-center justify-center gap-1.5 shrink-0 flex-1 cursor-pointer ${
                  activeTab === 'meters'
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Gauge className="w-3.5 h-3.5" />
                <span>Meters ({meters.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('consumers')}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl transition flex items-center justify-center gap-1.5 shrink-0 flex-1 cursor-pointer ${
                  activeTab === 'consumers'
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Consumers ({consumers.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('issue_ids')}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl transition flex items-center justify-center gap-1.5 shrink-0 flex-1 cursor-pointer ${
                  activeTab === 'issue_ids'
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Issue IDs ({pendingConsumers.length})</span>
              </button>
            </div>
          </div>

          {/* Content Body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-0">
            {/* TAB 1: READING APPROVALS */}
            {activeTab === 'readings_approval' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 bg-white/[0.05] p-1 rounded-2xl border border-white/[0.08] text-xs">
                    <button
                      type="button"
                      onClick={() => setReadingsFilter('pending')}
                      className={`px-3 py-1.5 rounded-xl font-semibold transition cursor-pointer ${
                        readingsFilter === 'pending' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Pending ({pendingReadingsCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setReadingsFilter('approved')}
                      className={`px-3 py-1.5 rounded-xl font-semibold transition cursor-pointer ${
                        readingsFilter === 'approved' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Approved
                    </button>
                    <button
                      type="button"
                      onClick={() => setReadingsFilter('all')}
                      className={`px-3 py-1.5 rounded-xl font-semibold transition cursor-pointer ${
                        readingsFilter === 'all' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      All ({readings.length})
                    </button>
                  </div>

                  <span className="text-xs text-slate-400 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-sky-400" />
                    <span>Approving updates baseline and issues bill</span>
                  </span>
                </div>

                {readings.length === 0 ? (
                  <div className="bg-white/[0.03] border border-white/[0.08] rounded-3xl p-8 text-center text-slate-400 space-y-2">
                    <FileCheck2 className="w-8 h-8 mx-auto text-slate-600" />
                    <p className="font-semibold text-sm text-white">No readings in ledger</p>
                    <p className="text-xs text-slate-400">
                      Submitted field readings appear here for verification and approval.
                    </p>
                  </div>
                ) : (
                  readings
                    .filter((r) => {
                      if (readingsFilter === 'pending') return (r.approvalStatus || 'pending_approval') === 'pending_approval';
                      if (readingsFilter === 'approved') return r.approvalStatus === 'approved';
                      return true;
                    })
                    .map((r) => {
                      const isPending = (r.approvalStatus || 'pending_approval') === 'pending_approval';
                      const isApproved = r.approvalStatus === 'approved';
                      const isRejected = r.approvalStatus === 'rejected';

                      return (
                        <div
                          key={r.id}
                          className="bg-white/[0.03] border border-white/[0.08] rounded-2xl p-4 space-y-3"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-white/[0.07]">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-bold text-white">{r.consumerName}</span>
                                <span className="font-mono text-xs text-sky-300">{r.accountNumber}</span>
                                <span className="text-xs text-slate-400 font-mono">#{r.meterNumber || r.meterSerial}</span>
                              </div>
                              <div className="text-xs text-slate-400 flex items-center gap-1.5 flex-wrap">
                                <span>{r.readerName}</span>
                                <span>·</span>
                                <span className="font-mono tabular-nums">{r.readingDate} {r.readingTime || ''}</span>
                                <span>·</span>
                                <span>{r.route || r.barangay || 'Poblacion'}</span>
                              </div>
                            </div>

                            <span
                              className={`text-xs font-semibold flex items-center gap-1 shrink-0 ${
                                isPending ? 'text-amber-400' : isApproved ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {isPending && <Clock className="w-3.5 h-3.5" />}
                              {isApproved && <CheckCircle2 className="w-3.5 h-3.5" />}
                              {isRejected && <Ban className="w-3.5 h-3.5" />}
                              <span>{isPending ? 'Pending' : isApproved ? 'Approved' : 'Flagged'}</span>
                            </span>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] font-mono tabular-nums text-xs">
                            <div className="py-1.5 sm:py-0 sm:pr-3">
                              <span className="text-[11px] font-sans text-slate-400 block">Previous</span>
                              <span className="font-bold text-slate-200 text-sm">{formatOdometerReading(r.previousReading)} m³</span>
                            </div>
                            <div className="py-1.5 sm:py-0 sm:px-3">
                              <span className="text-[11px] font-sans text-slate-400 block">Present</span>
                              <span className="font-bold text-sky-300 text-sm">{formatOdometerReading(r.currentReading)} m³</span>
                            </div>
                            <div className="py-1.5 sm:py-0 sm:px-3">
                              <span className="text-[11px] font-sans text-slate-400 block">Usage</span>
                              <span className="font-bold text-emerald-400 text-sm">+{r.consumption} m³</span>
                            </div>
                            <div className="py-1.5 sm:py-0 sm:pl-3">
                              <span className="text-[11px] font-sans text-slate-400 block">Amount</span>
                              <span className="font-bold text-white text-sm">
                                ₱{r.billCalculation?.totalAmountDue ? r.billCalculation.totalAmountDue.toFixed(2) : (r.consumption * 28).toFixed(2)}
                              </span>
                            </div>
                          </div>

                          {r.photoUrl && (
                            <div className="flex items-center gap-2 text-xs text-slate-400">
                              <Camera className="w-3.5 h-3.5 text-sky-400" />
                              <span>Dial photo attached</span>
                              <img src={r.photoUrl} alt="Meter dial" className="w-8 h-8 rounded-lg border border-white/10 object-cover" />
                            </div>
                          )}

                          {r.rejectionReason && (
                            <div className="p-2.5 bg-rose-500/10 border border-rose-500/25 rounded-xl text-xs text-rose-300">
                              <strong>Flag note:</strong> {r.rejectionReason}
                            </div>
                          )}

                          {isPending && (
                            <div className="flex items-center justify-end gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => setRejectingReading(r)}
                                disabled={isUpdating}
                                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Flag</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleApproveReading(r.id)}
                                disabled={isUpdating}
                                className="min-h-[40px] px-4 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Approve &amp; Issue Bill</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                )}
              </div>
            )}

            {/* TAB 2: METER READERS */}
            {activeTab === 'meter_readers' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-400">
                    Manage active field officers or revoke mobile terminal access.
                  </p>
                  <div className="inline-flex items-center gap-1 bg-white/[0.05] p-1 rounded-2xl border border-white/[0.08] text-xs">
                    <button
                      type="button"
                      onClick={() => setReadersFilter('all')}
                      className={`px-3 py-1.5 rounded-xl font-semibold transition cursor-pointer ${
                        readersFilter === 'all' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      All ({readers.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setReadersFilter('active')}
                      className={`px-3 py-1.5 rounded-xl font-semibold transition cursor-pointer ${
                        readersFilter === 'active' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Active ({activeReadersCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setReadersFilter('terminated')}
                      className={`px-3 py-1.5 rounded-xl font-semibold transition cursor-pointer ${
                        readersFilter === 'terminated' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Revoked ({terminatedReadersCount})
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {readers
                    .filter((r) => {
                      if (readersFilter === 'active') return r.status === 'active';
                      if (readersFilter === 'terminated') return r.status === 'terminated';
                      return true;
                    })
                    .map((reader) => {
                      const isTerminated = reader.status === 'terminated';
                      return (
                        <div
                          key={reader.id || reader.username}
                          className="bg-white/[0.03] border border-white/[0.08] rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-sm text-white">{reader.name}</span>
                              <span className="font-mono text-xs text-sky-300">{reader.employeeId || reader.id}</span>
                              <span className="text-xs text-slate-400 font-mono">@{reader.username}</span>
                              <span className={`text-xs font-semibold ${isTerminated ? 'text-rose-400' : 'text-emerald-400'}`}>
                                {isTerminated ? 'Revoked' : 'Active'}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                              <span className="flex items-center gap-1">
                                <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                {Array.isArray(reader.assignedRoutes) ? reader.assignedRoutes.join(', ') : reader.zone || 'Poblacion'}
                              </span>
                              <span className="flex items-center gap-1">
                                <Phone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                {reader.contactNumber || 'No phone'}
                              </span>
                            </div>

                            {isTerminated && reader.terminationReason && (
                              <p className="text-xs text-rose-300 mt-1">Note: {reader.terminationReason}</p>
                            )}
                          </div>

                          <div className="shrink-0">
                            {isTerminated ? (
                              <button
                                type="button"
                                onClick={() => handleReactivateReader(reader.id, reader.name)}
                                disabled={isUpdating}
                                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                              >
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>Reactivate</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setTerminatingReader(reader)}
                                disabled={isUpdating}
                                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Terminate</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* TAB 3: WATER METERS */}
            {activeTab === 'meters' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-400">
                  Setting a meter to inactive, damaged, or maintenance excludes it from field scanning immediately.
                </p>

                <div className="space-y-2.5">
                  {meters.map((meter) => {
                    const status = (meter.status || 'active').toLowerCase();
                    return (
                      <div
                        key={meter.meterNumber}
                        className="bg-white/[0.03] border border-white/[0.08] rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-bold text-sky-300">{meter.meterNumber}</span>
                            <span className="text-xs font-mono text-slate-400">SN {meter.serialNumber}</span>
                            <span
                              className={`text-xs font-semibold capitalize ${
                                status === 'active'
                                  ? 'text-emerald-400'
                                  : status === 'damaged'
                                  ? 'text-rose-400'
                                  : status === 'maintenance'
                                  ? 'text-amber-400'
                                  : 'text-slate-400'
                              }`}
                            >
                              · {status}
                            </span>
                          </div>
                          <div className="text-xs text-white font-medium truncate">
                            {meter.consumerName || 'Unassigned'} ({meter.linkedAccountNumber || 'No account'})
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Brgy. {meter.barangay} · {meter.size} · {meter.brand}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {status !== 'active' && (
                            <button
                              type="button"
                              onClick={() => handleUpdateMeterStatus(meter.meterNumber, 'active', 'Re-activated by Admin')}
                              disabled={isUpdating}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 cursor-pointer"
                            >
                              Active
                            </button>
                          )}
                          {status !== 'damaged' && (
                            <button
                              type="button"
                              onClick={() => handleUpdateMeterStatus(meter.meterNumber, 'damaged', 'Dial cracked or damaged')}
                              disabled={isUpdating}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 cursor-pointer"
                            >
                              Damaged
                            </button>
                          )}
                          {status !== 'maintenance' && (
                            <button
                              type="button"
                              onClick={() => handleUpdateMeterStatus(meter.meterNumber, 'maintenance', 'Calibration / repair')}
                              disabled={isUpdating}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 cursor-pointer"
                            >
                              Maintenance
                            </button>
                          )}
                          {status !== 'inactive' && (
                            <button
                              type="button"
                              onClick={() => handleUpdateMeterStatus(meter.meterNumber, 'inactive', 'Deactivated by Admin')}
                              disabled={isUpdating}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 cursor-pointer"
                            >
                              Deactivate
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 4: CONSUMERS */}
            {activeTab === 'consumers' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-400">
                  Deactivating or disconnecting an account immediately pauses reading entry on mobile terminals.
                </p>

                <div className="space-y-2.5">
                  {consumers.slice(0, 15).map((c) => {
                    const isAct = c.status === 'Active';
                    return (
                      <div
                        key={c.id}
                        className="bg-white/[0.03] border border-white/[0.08] rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm text-white truncate">{c.name}</span>
                            <span className="font-mono text-xs text-sky-300">{c.accountNumber}</span>
                            <span className={`text-xs font-semibold ${isAct ? 'text-emerald-400' : 'text-rose-400'}`}>
                              · {c.status}
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 truncate font-mono tabular-nums">
                            #{c.meterNumber || c.meterSerial} · Brgy. {c.barangay} · Prev {formatOdometerReading(c.previousReading)} m³
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!isAct ? (
                            <button
                              type="button"
                              onClick={() => handleUpdateConsumerStatus(c.id, 'Active', 'Reconnected by Admin')}
                              disabled={isUpdating}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 cursor-pointer"
                            >
                              Activate
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleUpdateConsumerStatus(c.id, 'Inactive', 'Temporary deactivation')}
                                disabled={isUpdating}
                                className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 cursor-pointer"
                              >
                                Deactivate
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUpdateConsumerStatus(c.id, 'Disconnected', 'Disconnection order executed')}
                                disabled={isUpdating}
                                className="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 cursor-pointer"
                              >
                                Disconnect
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 5: ISSUE IDS */}
            {activeTab === 'issue_ids' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-400">
                  Pending applicants are withheld from mobile sync until an Account Number and Meter Tag are issued.
                </p>

                {pendingConsumers.length === 0 ? (
                  <div className="bg-white/[0.03] border border-white/[0.08] rounded-3xl p-8 text-center text-slate-400 space-y-2">
                    <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
                    <p className="font-semibold text-sm text-white">All applicants processed</p>
                    <p className="text-xs text-slate-400">No applicants waiting for ID issuance.</p>
                  </div>
                ) : (
                  pendingConsumers.map((p) => (
                    <div
                      key={p.id}
                      className="bg-white/[0.03] border border-white/[0.08] rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-white">{p.name}</span>
                          <span className="text-xs font-mono text-sky-300">APP #{p.applicationNo || p.id}</span>
                        </div>
                        <p className="text-xs text-slate-400">
                          {p.address} · Brgy. {p.barangay} · {p.category}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleIssueIds(p.id)}
                        disabled={isUpdating}
                        className="min-h-[40px] px-4 py-2 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition shrink-0 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Issue IDs</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Modal Footer */}
          <div className="px-4 sm:px-5 py-3 border-t border-white/[0.08] flex items-center justify-between text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <Radio className="w-3.5 h-3.5 text-emerald-400" />
              <span>Real-time sync active</span>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] text-white font-semibold transition cursor-pointer"
            >
              Close
            </button>
          </div>

          {/* SUB-MODAL: TERMINATE READER */}
          <AnimatePresence>
            {terminatingReader && (
              <SwipeableModalCard
                key="admin-terminate-reader-modal"
                onDismiss={() => setTerminatingReader(null)}
                backdropClassName="fixed inset-0 z-60 bg-[#050811]/85 backdrop-blur-md flex items-center justify-center p-4"
                cardClassName="bg-[#0b1120] border border-white/10 w-full max-w-md rounded-3xl p-5 space-y-4 text-white shadow-2xl"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                    <Ban className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-white">Terminate Reader Account?</h4>
                    <p className="text-xs text-slate-400">
                      {terminatingReader.name} ({terminatingReader.employeeId})
                    </p>
                  </div>
                </div>

                <p className="text-xs text-rose-200/90 bg-rose-500/10 p-3 rounded-2xl border border-rose-500/20 leading-relaxed">
                  Immediately locks out this reader&apos;s field terminal and blocks further reading entries.
                </p>

                <div>
                  <label className="text-xs text-slate-300 font-medium block mb-1.5">
                    Termination reason
                  </label>
                  <input
                    type="text"
                    value={terminationReason}
                    onChange={(e) => setTerminationReason(e.target.value)}
                    placeholder="Reason for termination"
                    className="w-full h-11 bg-[#050811] border border-white/[0.1] rounded-2xl px-3.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-rose-400"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setTerminatingReader(null)}
                    className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmTerminateReader}
                    disabled={isUpdating}
                    className="min-h-[44px] px-4 py-2 rounded-2xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>{isUpdating ? 'Terminating...' : 'Confirm'}</span>
                  </button>
                </div>
              </SwipeableModalCard>
            )}
          </AnimatePresence>

          {/* SUB-MODAL: FLAG READING */}
          <AnimatePresence>
            {rejectingReading && (
              <SwipeableModalCard
                key="admin-reject-reading-modal"
                onDismiss={() => setRejectingReading(null)}
                backdropClassName="fixed inset-0 z-60 bg-[#050811]/85 backdrop-blur-md flex items-center justify-center p-4"
                cardClassName="bg-[#0b1120] border border-white/10 w-full max-w-md rounded-3xl p-5 space-y-4 text-white shadow-2xl"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-white">Flag Reading for Re-Inspection</h4>
                    <p className="text-xs text-slate-400">
                      {rejectingReading.accountNumber} · {rejectingReading.consumerName}
                    </p>
                  </div>
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-medium block mb-1.5">
                    Reason for flagging
                  </label>
                  <input
                    type="text"
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    placeholder="e.g. Unclear dial photo"
                    className="w-full h-11 bg-[#050811] border border-white/[0.1] rounded-2xl px-3.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setRejectingReading(null)}
                    className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmRejectReading}
                    disabled={isUpdating}
                    className="min-h-[44px] px-4 py-2 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>{isUpdating ? 'Flagging...' : 'Confirm Flag'}</span>
                  </button>
                </div>
              </SwipeableModalCard>
            )}
          </AnimatePresence>
        </SwipeableModalCard>
      )}
    </AnimatePresence>
  );
};
