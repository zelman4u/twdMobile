import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  UserCheck,
  UserX,
  CheckCircle2,
  XCircle,
  AlertCircle,
  RefreshCw,
  Search,
  Plus,
  Smartphone,
  ArrowLeft,
  Check,
  Phone,
  Mail,
  LogIn,
  Lock,
  Eye,
  EyeOff,
  AlertTriangle,
  Ban,
  X,
} from 'lucide-react';
import { ReaderAccount, ActiveScreen, StaffUser } from '../types';
import { DatabaseHelper } from '../services/databaseHelper';
import { WebSocketService } from '../services/websocketService';
import { universalApiFetch } from '../services/apiConfig';
import { LoggerService } from '../services/loggerService';
import {
  TAGOLOAN_BARANGAYS,
  calculateLocationOccupancies,
  areLocationsEqual,
  extractReaderRoutes,
} from '../constants/routes';
import { SwipeableAlertBanner, SwipeableModalCard, AnimatePresence } from '../components/SwipeDismiss';

interface MeterReadersScreenProps {
  currentUser: StaffUser | null;
  onNavigate: (screen: ActiveScreen) => void;
  onSwitchUser?: (user: StaffUser) => void;
}

const AVAILABLE_ROUTES = TAGOLOAN_BARANGAYS;

export const MeterReadersScreen: React.FC<MeterReadersScreenProps> = ({
  currentUser,
  onNavigate,
  onSwitchUser,
}) => {
  const [readers, setReaders] = useState<ReaderAccount[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'active' | 'terminated'>('ALL');
  const [actionSuccessMessage, setActionSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPin, setNewPin] = useState('1234');
  const [showNewPin, setShowNewPin] = useState(false);
  const [newEmployeeId, setNewEmployeeId] = useState('');
  const [newContact, setNewContact] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRoutes, setNewRoutes] = useState<string[]>(['Poblacion']);

  const [selectedReaderForEdit, setSelectedReaderForEdit] = useState<ReaderAccount | null>(null);
  const [editRoutes, setEditRoutes] = useState<string[]>([]);
  const [isSubmittingRoutes, setIsSubmittingRoutes] = useState<boolean>(false);

  const [readerToTerminate, setReaderToTerminate] = useState<ReaderAccount | null>(null);
  const [terminationReason, setTerminationReason] = useState<string>('Account terminated by administrator');
  const [isTerminating, setIsTerminating] = useState<boolean>(false);

  const [readerToReactivate, setReaderToReactivate] = useState<ReaderAccount | null>(null);
  const [isReactivating, setIsReactivating] = useState<boolean>(false);

  const backoffUntilRef = React.useRef<number>(0);

  const loadAndSyncReaders = useCallback(async (showLoading = false, force = false) => {
    if (!force && Date.now() < backoffUntilRef.current) return;
    if (showLoading) setLoading(true);
    setIsSyncing(true);

    try {
      const res = await universalApiFetch('/api/readers', {
        headers: { Accept: 'application/json' },
      });

      if (res.status === 429) {
        const retrySec = Number(res.headers.get('Retry-After')) || 30;
        backoffUntilRef.current = Date.now() + Math.max(15000, retrySec * 1000);
        const local = await DatabaseHelper.getLocalReaders();
        setReaders(local);
        return;
      }

      if (res.ok) {
        const text = await res.text();
        if (text) {
          const data = JSON.parse(text);
          if (!data?.isOfflineFallback) {
            const serverList: ReaderAccount[] = data.readers || data.staff || data.data || [];
            if (Array.isArray(serverList)) {
              const authoritative = await DatabaseHelper.replaceLocalReaders(serverList);
              authoritative.sort((a, b) => {
                if (a.status === 'active' && b.status !== 'active') return -1;
                if (b.status === 'active' && a.status !== 'active') return 1;
                return (a.name || '').localeCompare(b.name || '');
              });
              setReaders(authoritative);
              return;
            }
          }
        }
      }

      const local = await DatabaseHelper.getLocalReaders();
      setReaders(local);
    } catch (err: any) {
      console.warn('Error loading readers:', err);
      const local = await DatabaseHelper.getLocalReaders().catch(() => []);
      setReaders(local);
    } finally {
      setIsSyncing(false);
      if (showLoading) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAndSyncReaders(true, true);

    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        loadAndSyncReaders(false, false);
      }
    }, 15000);

    const unsub = WebSocketService.subscribe((msg) => {
      if (
        msg.type === 'READER_REGISTERED_ACTIVE' ||
        msg.type === 'READER_ACCOUNT_TERMINATED' ||
        msg.type === 'READER_STATUS_CHANGED'
      ) {
        loadAndSyncReaders(false, true);
        if (msg.type === 'READER_REGISTERED_ACTIVE') {
          setActionSuccessMessage(`New meter reader registered and active: ${msg.payload?.reader?.name || 'Field Reader'}`);
          setTimeout(() => setActionSuccessMessage(null), 5000);
        } else if (msg.type === 'READER_ACCOUNT_TERMINATED') {
          setActionSuccessMessage(`Meter reader account ${msg.payload?.name || ''} has been terminated.`);
          setTimeout(() => setActionSuccessMessage(null), 4000);
        }
      }
    });

    return () => {
      clearInterval(interval);
      unsub();
    };
  }, [loadAndSyncReaders]);

  const confirmTerminateReader = async () => {
    if (!readerToTerminate) return;
    setIsTerminating(true);
    setErrorMessage(null);

    const target = readerToTerminate;
    const reasonText = terminationReason.trim() || 'Account revoked by administrator';

    try {
      try {
        await universalApiFetch(`/api/readers/${encodeURIComponent(target.id)}/terminate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reason: reasonText,
            terminatedBy: currentUser?.name || 'Administrator',
          }),
        });
      } catch {
        await universalApiFetch(`/api/readers/${encodeURIComponent(target.id)}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: 'terminated',
            reason: reasonText,
            approvedBy: currentUser?.name || 'Administrator',
          }),
        }).catch(() => {});
      }

      await DatabaseHelper.updateLocalReaderStatus(
        target.id,
        'terminated',
        [],
        currentUser?.name || 'Administrator'
      );

      await LoggerService.log(
        'READER_TERMINATED',
        `Administrator terminated meter reader account for ${target.name} (${target.employeeId}). Assigned routes (${(target.assignedRoutes || []).join(', ')}) automatically released and made available. Reason: ${reasonText}`
      );

      const freedRoutesText =
        target.assignedRoutes && target.assignedRoutes.length > 0
          ? ` Routes [${target.assignedRoutes.join(', ')}] released.`
          : '';
      setActionSuccessMessage(`Meter reader '${target.name}' terminated.${freedRoutesText}`);
      setReaderToTerminate(null);
      setTerminationReason('Account terminated by administrator');
      await loadAndSyncReaders(false);

      setTimeout(() => setActionSuccessMessage(null), 4500);
    } catch (err: any) {
      setErrorMessage(`Failed to terminate reader: ${err?.message || 'Error updating status'}`);
    } finally {
      setIsTerminating(false);
    }
  };

  const handleReactivateReader = (reader: ReaderAccount) => {
    setReaderToReactivate(reader);
  };

  const confirmReactivateReader = async () => {
    if (!readerToReactivate) return;
    const reader = readerToReactivate;
    setIsReactivating(true);

    try {
      await universalApiFetch(`/api/readers/${encodeURIComponent(reader.id)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'active',
          approvedBy: currentUser?.name || 'Administrator',
        }),
      });

      await DatabaseHelper.updateLocalReaderStatus(
        reader.id,
        'active',
        reader.assignedRoutes,
        currentUser?.name || 'Administrator'
      );

      await LoggerService.log(
        'READER_REINSTATED',
        `Administrator reactivated meter reader ${reader.name} (${reader.employeeId})`
      );

      setReaderToReactivate(null);
      setActionSuccessMessage(`Reader '${reader.name}' reinstated for mobile terminal access.`);
      await loadAndSyncReaders(false);
      setTimeout(() => setActionSuccessMessage(null), 3500);
    } catch (err: any) {
      setErrorMessage(`Error updating status: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsReactivating(false);
    }
  };

  const handleUpdateRoutesSubmit = async (reader: ReaderAccount, assignedRoutes: string[]) => {
    setIsSubmittingRoutes(true);
    setErrorMessage(null);

    const otherOccupancies = calculateLocationOccupancies(readers, reader.id);
    const occupiedConflicts = assignedRoutes.filter((rt) => {
      const occ = otherOccupancies.find((o) => areLocationsEqual(o.location, rt));
      return occ && occ.isOccupied;
    });

    if (occupiedConflicts.length > 0) {
      const conflictMsg = occupiedConflicts
        .map((rt) => {
          const occ = otherOccupancies.find((o) => areLocationsEqual(o.location, rt));
          return `"${rt}" (assigned to ${occ?.assignedReaderName})`;
        })
        .join(', ');
      setErrorMessage(`Cannot assign routes: ${conflictMsg}. Select available locations.`);
      setIsSubmittingRoutes(false);
      return;
    }

    try {
      await universalApiFetch(`/api/readers/${encodeURIComponent(reader.id)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignedRoutes,
          approvedBy: currentUser?.name || 'Administrator',
        }),
      });

      await DatabaseHelper.updateLocalReaderStatus(
        reader.id,
        reader.status,
        assignedRoutes,
        currentUser?.name || 'Administrator'
      );

      await LoggerService.log(
        'READER_ROUTES_UPDATED',
        `Administrator updated route coverage for ${reader.name} (${reader.employeeId}): ${assignedRoutes.join(', ')}`
      );

      setActionSuccessMessage(`Route coverage updated for '${reader.name}'.`);
      setSelectedReaderForEdit(null);
      await loadAndSyncReaders(false);
      setTimeout(() => setActionSuccessMessage(null), 3500);
    } catch (err: any) {
      setErrorMessage(`Failed to update routes: ${err?.message || 'Network error'}`);
    } finally {
      setIsSubmittingRoutes(false);
    }
  };

  const handleCreateReaderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newUsername.trim()) {
      setErrorMessage('Name and Username are required');
      return;
    }

    const createdReader: ReaderAccount = {
      id: `RDR-${Date.now().toString().slice(-4)}`,
      employeeId: newEmployeeId.trim() || `TWD-2026-${Math.floor(100 + Math.random() * 900)}`,
      name: newName.trim(),
      username: newUsername.trim(),
      pin: newPin.trim() || '1234',
      contactNumber: newContact.trim(),
      email: newEmail.trim() || `${newUsername.toLowerCase()}@tagoloanwater.gov.ph`,
      assignedRoutes: newRoutes.length > 0 ? newRoutes : ['Poblacion'],
      status: 'active',
      deviceInfo: 'Admin Portal Enrolment',
      createdAt: new Date().toISOString(),
      approvedAt: new Date().toISOString(),
      approvedBy: currentUser?.name || 'Administrator',
    };

    try {
      await universalApiFetch('/api/readers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(createdReader),
      });

      await DatabaseHelper.saveLocalReader(createdReader);
      await LoggerService.log(
        'READER_CREATED_ADMIN',
        `Administrator enrolled meter reader ${createdReader.name} (${createdReader.employeeId})`
      );

      setIsAddModalOpen(false);
      setNewName('');
      setNewUsername('');
      setNewEmployeeId('');
      setNewContact('');
      setNewEmail('');
      setNewRoutes(['Poblacion']);
      setActionSuccessMessage(`Reader '${createdReader.name}' enrolled and active for field operations.`);
      await loadAndSyncReaders(false);
      setTimeout(() => setActionSuccessMessage(null), 4000);
    } catch (err: any) {
      setErrorMessage(`Failed to create reader: ${err?.message || 'Error saving reader'}`);
    }
  };

  const filteredReaders = readers.filter((r) => {
    const isTerminated = r.status === 'terminated' || r.status === 'rejected';
    const matchesStatus =
      filterStatus === 'ALL' ||
      (filterStatus === 'active' && r.status === 'active') ||
      (filterStatus === 'terminated' && isTerminated);

    const q = searchTerm.toLowerCase();
    const matchesSearch =
      !searchTerm ||
      r.name.toLowerCase().includes(q) ||
      r.username.toLowerCase().includes(q) ||
      (r.employeeId && r.employeeId.toLowerCase().includes(q)) ||
      (r.assignedRoutes && r.assignedRoutes.some((rt) => rt.toLowerCase().includes(q)));
    return matchesStatus && matchesSearch;
  });

  const activeCount = readers.filter((r) => r.status === 'active').length;
  const terminatedCount = readers.filter((r) => r.status === 'terminated' || r.status === 'rejected').length;

  return (
    <div className="flex-1 px-4 pt-3 pb-24 flex flex-col gap-4 max-w-5xl mx-auto w-full text-slate-100">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
            aria-label="Back to dashboard"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-white tracking-tight truncate">
              Meter Readers
            </h1>
            <p className="text-xs text-slate-400 truncate">
              {activeCount} active · {AVAILABLE_ROUTES.length} barangays
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => loadAndSyncReaders(true, true)}
            disabled={isSyncing}
            className="w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 flex items-center justify-center transition cursor-pointer"
            aria-label="Sync directory"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin text-sky-400' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            className="min-h-[44px] px-4 py-2 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Enrol</span>
          </button>
        </div>
      </div>

      {/* Swipeable Alerts */}
      <AnimatePresence>
        {actionSuccessMessage && (
          <SwipeableAlertBanner
            key="readers-success-alert"
            onDismiss={() => setActionSuccessMessage(null)}
            showCloseButton
            closeButtonClassName="text-emerald-400 hover:text-white cursor-pointer p-1 shrink-0"
            className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs font-medium flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{actionSuccessMessage}</span>
            </div>
          </SwipeableAlertBanner>
        )}

        {errorMessage && (
          <SwipeableAlertBanner
            key="readers-error-alert"
            onDismiss={() => setErrorMessage(null)}
            showCloseButton
            closeButtonClassName="text-rose-400 hover:text-white cursor-pointer p-1 shrink-0"
            className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs font-medium flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          </SwipeableAlertBanner>
        )}
      </AnimatePresence>

      {/* Unified Overview Metrics Strip */}
      <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl grid grid-cols-4 divide-x divide-white/[0.08] text-center">
        <div className="p-3">
          <span className="text-[11px] text-slate-400 block">Total</span>
          <span className="text-lg font-bold text-white font-mono tabular-nums mt-0.5 block">{readers.length}</span>
        </div>
        <div className="p-3">
          <span className="text-[11px] text-slate-400 block">Active</span>
          <span className="text-lg font-bold text-emerald-400 font-mono tabular-nums mt-0.5 block">{activeCount}</span>
        </div>
        <div className="p-3">
          <span className="text-[11px] text-slate-400 block">Revoked</span>
          <span className="text-lg font-bold text-rose-400 font-mono tabular-nums mt-0.5 block">{terminatedCount}</span>
        </div>
        <div className="p-3">
          <span className="text-[11px] text-slate-400 block">Zones</span>
          <span className="text-lg font-bold text-sky-400 font-mono tabular-nums mt-0.5 block">{AVAILABLE_ROUTES.length}</span>
        </div>
      </div>

      {/* Search & Unified Segmented Filter */}
      <div className="space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            inputMode="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search name, username, ID, or route..."
            className="w-full h-11 pl-10 pr-10 rounded-2xl bg-slate-900/75 border border-white/[0.08] text-[16px] sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
            >
              <XCircle className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 bg-white/[0.05] border border-white/[0.08] rounded-2xl">
          <button
            type="button"
            onClick={() => setFilterStatus('ALL')}
            className={`min-h-[38px] px-2 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
              filterStatus === 'ALL'
                ? 'bg-sky-400 text-slate-950 font-bold shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            All ({readers.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterStatus('active')}
            className={`min-h-[38px] px-2 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
              filterStatus === 'active'
                ? 'bg-sky-400 text-slate-950 font-bold shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Active ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterStatus('terminated')}
            className={`min-h-[38px] px-2 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
              filterStatus === 'terminated'
                ? 'bg-sky-400 text-slate-950 font-bold shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Revoked ({terminatedCount})
          </button>
        </div>
      </div>

      {/* Readers Directory */}
      {loading ? (
        <div className="p-12 text-center bg-slate-900/75 border border-white/[0.08] rounded-3xl">
          <RefreshCw className="w-7 h-7 text-sky-400 animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-white">Loading readers directory...</p>
          <p className="text-xs text-slate-400 mt-1">Connecting to district database</p>
        </div>
      ) : filteredReaders.length === 0 ? (
        <div className="p-12 text-center bg-slate-900/75 border border-white/[0.08] rounded-3xl">
          <Users className="w-10 h-10 text-slate-600 mx-auto mb-3" />
          <p className="text-sm font-semibold text-white">No meter readers found</p>
          <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
            {searchTerm
              ? `No readers match "${searchTerm}".`
              : filterStatus === 'terminated'
              ? 'No revoked accounts on record.'
              : 'No meter readers registered yet.'}
          </p>
          {filterStatus !== 'ALL' && (
            <button
              type="button"
              onClick={() => setFilterStatus('ALL')}
              className="mt-4 min-h-[40px] px-4 py-2 rounded-2xl bg-white/[0.06] text-sky-300 text-xs font-semibold hover:bg-white/[0.1] cursor-pointer"
            >
              Show all readers
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredReaders.map((reader) => {
            const isTerminated = reader.status === 'terminated' || reader.status === 'rejected';
            const isActive = !isTerminated;
            const routesList = extractReaderRoutes(reader);

            return (
              <div
                key={reader.id || reader.username}
                className={`bg-slate-900/75 border rounded-3xl p-4 flex flex-col justify-between gap-3.5 transition ${
                  isTerminated ? 'border-rose-500/25 opacity-85' : 'border-white/[0.08]'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-white truncate">{reader.name}</h3>
                      <p className="text-xs font-mono text-slate-400 mt-0.5 truncate">
                        @{reader.username} · {reader.employeeId || 'No ID'}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-semibold shrink-0 flex items-center gap-1 ${
                        isActive ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {isActive ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                      <span>{isActive ? 'Active' : 'Revoked'}</span>
                    </span>
                  </div>

                  <div className="space-y-1 text-xs text-slate-400">
                    {reader.contactNumber && (
                      <div className="flex items-center gap-2 font-mono">
                        <Phone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span>{reader.contactNumber}</span>
                      </div>
                    )}
                    {reader.email && (
                      <div className="flex items-center gap-2 truncate">
                        <Mail className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span className="truncate">{reader.email}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-2 truncate">
                      <Smartphone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="truncate">{reader.deviceInfo || 'Android Field Terminal'}</span>
                    </div>
                  </div>

                  <div className="text-xs">
                    <span className="text-slate-500">Assigned routes: </span>
                    <span className="text-sky-300 font-medium">
                      {routesList.length > 0 ? routesList.join(', ') : 'Unassigned'}
                    </span>
                  </div>
                </div>

                <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between gap-2">
                  {isActive ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setReaderToTerminate(reader)}
                        className="min-h-[40px] px-3.5 py-2 rounded-2xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span>Terminate</span>
                      </button>

                      {onSwitchUser && (
                        <button
                          type="button"
                          onClick={() => {
                            onSwitchUser({
                              id: reader.id,
                              employeeId: reader.employeeId,
                              username: reader.username,
                              name: reader.name,
                              role: 'Meter Reader I',
                              zone: routesList.join(', '),
                              assignedRoutes: routesList,
                              status: 'active',
                            });
                            onNavigate('dashboard');
                          }}
                          className="min-h-[40px] px-3.5 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-sky-300 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                        >
                          <LogIn className="w-3.5 h-3.5" />
                          <span>Open Terminal</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="text-xs text-rose-400 flex items-center gap-1.5">
                        <Ban className="w-3.5 h-3.5 shrink-0" />
                        <span>Access revoked</span>
                      </span>

                      <button
                        type="button"
                        onClick={() => handleReactivateReader(reader)}
                        className="min-h-[40px] px-3.5 py-2 rounded-2xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition cursor-pointer"
                      >
                        Reinstate
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL: TERMINATE METER READER */}
      <AnimatePresence>
        {readerToTerminate && (
          <SwipeableModalCard
            key="readers-terminate-modal"
            onDismiss={() => setReaderToTerminate(null)}
            backdropClassName="fixed inset-0 z-50 bg-[#050811]/80 backdrop-blur-md flex items-center justify-center p-4"
            cardClassName="bg-[#0b1120] border border-white/10 rounded-3xl p-5 max-w-md w-full shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Terminate Account</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Immediately revokes field terminal access
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReaderToTerminate(null)}
                className="w-9 h-9 rounded-full bg-white/[0.06] text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-white/[0.07] bg-[#050811] px-3.5 rounded-2xl border border-white/[0.08] text-xs">
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-slate-400">Reader</span>
                <span className="text-white font-semibold">{readerToTerminate.name}</span>
              </div>
              <div className="py-2.5 flex justify-between gap-2 font-mono">
                <span className="text-slate-400 font-sans">Employee ID</span>
                <span className="text-sky-300">{readerToTerminate.employeeId}</span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-slate-400">Routes released</span>
                <span className="text-slate-200 text-right">{readerToTerminate.assignedRoutes?.join(', ') || 'None'}</span>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-300 block">
                Termination reason
              </label>
              <select
                value={terminationReason}
                onChange={(e) => setTerminationReason(e.target.value)}
                className="w-full h-11 px-3.5 rounded-2xl bg-[#050811] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-rose-400"
              >
                <option value="Account terminated by administrator">Account terminated by administrator</option>
                <option value="Field employment terminated / resigned">Field employment terminated / resigned</option>
                <option value="Device lost or security compromised">Device lost or security compromised</option>
                <option value="Disciplinary policy violation">Disciplinary policy violation</option>
                <option value="Route transfer / Roster restructuring">Route transfer / Roster restructuring</option>
              </select>
              <input
                type="text"
                value={terminationReason}
                onChange={(e) => setTerminationReason(e.target.value)}
                placeholder="Specify custom reason..."
                className="w-full h-11 px-3.5 rounded-2xl bg-[#050811] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-rose-400"
              />
            </div>

            <div className="pt-2 border-t border-white/[0.08] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReaderToTerminate(null)}
                disabled={isTerminating}
                className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmTerminateReader}
                disabled={isTerminating}
                className="min-h-[44px] px-4 py-2 rounded-2xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <UserX className="w-4 h-4" />
                <span>{isTerminating ? 'Terminating...' : 'Confirm Termination'}</span>
              </button>
            </div>
          </SwipeableModalCard>
        )}
      </AnimatePresence>

      {/* MODAL: REINSTATE METER READER */}
      <AnimatePresence>
        {readerToReactivate && (
          <SwipeableModalCard
            key="readers-reactivate-modal"
            onDismiss={() => setReaderToReactivate(null)}
            backdropClassName="fixed inset-0 z-50 bg-[#050811]/80 backdrop-blur-md flex items-center justify-center p-4"
            cardClassName="bg-[#0b1120] border border-white/10 rounded-3xl p-5 max-w-md w-full shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Reinstate Reader</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Restore mobile login for {readerToReactivate.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReaderToReactivate(null)}
                className="w-9 h-9 rounded-full bg-white/[0.06] text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-white/[0.07] bg-[#050811] px-3.5 rounded-2xl border border-white/[0.08] text-xs">
              <div className="py-2.5 flex justify-between">
                <span className="text-slate-400">Reader</span>
                <span className="text-white font-semibold">{readerToReactivate.name}</span>
              </div>
              <div className="py-2.5 flex justify-between font-mono">
                <span className="text-slate-400 font-sans">Employee ID</span>
                <span className="text-sky-300">{readerToReactivate.employeeId}</span>
              </div>
            </div>

            <div className="pt-2 border-t border-white/[0.08] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReaderToReactivate(null)}
                disabled={isReactivating}
                className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmReactivateReader}
                disabled={isReactivating}
                className="min-h-[44px] px-4 py-2 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <UserCheck className="w-4 h-4" />
                <span>{isReactivating ? 'Reinstating...' : 'Confirm'}</span>
              </button>
            </div>
          </SwipeableModalCard>
        )}
      </AnimatePresence>

      {/* MODAL: ROUTE ASSIGNMENT */}
      <AnimatePresence>
        {selectedReaderForEdit && (
          <SwipeableModalCard
            key="readers-routes-modal"
            onDismiss={() => setSelectedReaderForEdit(null)}
            backdropClassName="fixed inset-0 z-50 bg-[#050811]/80 backdrop-blur-md flex items-center justify-center p-4"
            cardClassName="bg-[#0b1120] border border-white/10 rounded-3xl p-5 max-w-md w-full shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-white">Assign Routes</h3>
                <p className="text-xs text-slate-400">
                  {selectedReaderForEdit.name} ({selectedReaderForEdit.employeeId})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReaderForEdit(null)}
                className="w-9 h-9 rounded-full bg-white/[0.06] text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-300">Select barangays</span>
                <span className="text-xs text-slate-400 font-mono tabular-nums">{editRoutes.length} selected</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto p-1.5 bg-[#050811] rounded-2xl border border-white/[0.08]">
                {calculateLocationOccupancies(readers, selectedReaderForEdit.id).map((loc) => {
                  const route = loc.location;
                  const isSelected = editRoutes.some((r) => areLocationsEqual(r, route));
                  if (loc.isOccupied) {
                    return (
                      <div
                        key={route}
                        className="p-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] text-slate-500 opacity-65 flex items-center justify-between cursor-not-allowed select-none"
                      >
                        <div className="min-w-0 pr-1">
                          <div className="flex items-center gap-1.5">
                            <Lock className="w-3 h-3 text-amber-400 shrink-0" />
                            <span className="text-xs line-through truncate text-slate-400">{route}</span>
                          </div>
                          <span className="text-[10px] text-amber-400/80 truncate block">
                            {loc.assignedReaderName}
                          </span>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <button
                      key={route}
                      type="button"
                      onClick={() => {
                        if (isSelected) {
                          setEditRoutes(editRoutes.filter((r) => !areLocationsEqual(r, route)));
                        } else {
                          setEditRoutes([...editRoutes, route]);
                        }
                      }}
                      className={`p-2.5 rounded-xl border text-xs font-medium flex items-center justify-between transition cursor-pointer text-left ${
                        isSelected
                          ? 'bg-sky-400/15 border-sky-400 text-sky-300 font-semibold'
                          : 'bg-slate-900/60 border-white/[0.07] text-slate-300 hover:border-white/20'
                      }`}
                    >
                      <span className="truncate">{route}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0 ml-1" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-white/[0.08] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedReaderForEdit(null)}
                className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleUpdateRoutesSubmit(selectedReaderForEdit, editRoutes)}
                disabled={editRoutes.length === 0 || isSubmittingRoutes}
                className="min-h-[44px] px-4 py-2 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {isSubmittingRoutes ? 'Saving...' : 'Save Routes'}
              </button>
            </div>
          </SwipeableModalCard>
        )}
      </AnimatePresence>

      {/* MODAL: ENROL NEW METER READER */}
      <AnimatePresence>
        {isAddModalOpen && (
          <SwipeableModalCard
            key="readers-enrol-modal"
            onDismiss={() => setIsAddModalOpen(false)}
            backdropClassName="fixed inset-0 z-50 bg-[#050811]/80 backdrop-blur-md flex items-center justify-center p-4"
            cardClassName="bg-[#0b1120] border border-white/10 rounded-3xl p-5 max-w-md w-full shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-white">Enrol Meter Reader</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Activates a field terminal account immediately
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="w-9 h-9 rounded-full bg-white/[0.06] text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateReaderSubmit} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Juan Dela Cruz"
                  className="w-full h-11 px-3.5 rounded-2xl bg-[#050811] border border-white/[0.1] text-sm sm:text-xs text-white focus:outline-none focus:border-sky-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">Username *</label>
                  <input
                    type="text"
                    required
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="jdelacruz"
                    className="w-full h-11 px-3.5 rounded-2xl bg-[#050811] border border-white/[0.1] text-sm sm:text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">PIN *</label>
                  <div className="relative">
                    <input
                      type={showNewPin ? 'text' : 'password'}
                      required
                      maxLength={6}
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value)}
                      placeholder="1234"
                      className={`w-full h-11 pl-3.5 pr-10 rounded-2xl bg-[#050811] border border-white/[0.1] text-sm sm:text-xs text-white focus:outline-none focus:border-sky-400 font-mono ${
                        showNewPin ? 'tracking-normal' : 'tracking-widest'
                      }`}
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setShowNewPin((prev) => !prev);
                      }}
                      className="absolute inset-y-0 right-0 w-10 flex items-center justify-center text-slate-400 hover:text-sky-400 transition cursor-pointer"
                      aria-label={showNewPin ? 'Hide PIN' : 'Show PIN'}
                    >
                      {showNewPin ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">Employee ID</label>
                  <input
                    type="text"
                    value={newEmployeeId}
                    onChange={(e) => setNewEmployeeId(e.target.value)}
                    placeholder="TWD-2026-004"
                    className="w-full h-11 px-3.5 rounded-2xl bg-[#050811] border border-white/[0.1] text-sm sm:text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">Contact No.</label>
                  <input
                    type="text"
                    value={newContact}
                    onChange={(e) => setNewContact(e.target.value)}
                    placeholder="0917-123-4567"
                    className="w-full h-11 px-3.5 rounded-2xl bg-[#050811] border border-white/[0.1] text-sm sm:text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-300">Coverage Routes</label>
                  <span className="text-xs text-slate-400 font-mono tabular-nums">{newRoutes.length} selected</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto p-1.5 bg-[#050811] rounded-2xl border border-white/[0.08]">
                  {calculateLocationOccupancies(readers).map((loc) => {
                    const route = loc.location;
                    const isChecked = newRoutes.some((r) => areLocationsEqual(r, route));
                    if (loc.isOccupied) {
                      return (
                        <div
                          key={route}
                          className="p-2 rounded-xl text-xs bg-white/[0.02] border border-white/[0.06] text-slate-500 opacity-65 flex items-center justify-between cursor-not-allowed select-none"
                        >
                          <div className="min-w-0 pr-1">
                            <div className="flex items-center gap-1.5">
                              <Lock className="w-3 h-3 text-amber-400 shrink-0" />
                              <span className="line-through text-slate-400 truncate">{route}</span>
                            </div>
                            <span className="text-[10px] text-amber-400/80 truncate block">
                              {loc.assignedReaderName}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <button
                        key={route}
                        type="button"
                        onClick={() => {
                          if (isChecked) {
                            setNewRoutes(newRoutes.filter((r) => !areLocationsEqual(r, route)));
                          } else {
                            setNewRoutes([...newRoutes, route]);
                          }
                        }}
                        className={`p-2 rounded-xl text-xs flex items-center justify-between border transition text-left cursor-pointer ${
                          isChecked
                            ? 'bg-sky-400/15 border-sky-400 text-sky-300 font-semibold'
                            : 'bg-slate-900/60 border-white/[0.07] text-slate-300 hover:border-white/20'
                        }`}
                      >
                        <span className="truncate">{route}</span>
                        {isChecked && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0 ml-1" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-white/[0.08] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  Enrol Reader
                </button>
              </div>
            </form>
          </SwipeableModalCard>
        )}
      </AnimatePresence>
    </div>
  );
};
