import React, { useState, useEffect, useCallback, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { MOTION_EASE, SPRING_TAB_INDICATOR } from '../services/screenMotion';
import { 
  Droplet, 
  ShieldCheck, 
  Lock, 
  User, 
  ArrowRight, 
  ArrowLeft, 
  UserPlus, 
  CheckCircle2, 
  Clock, 
  MapPin, 
  Phone, 
  Mail, 
  BadgeCheck, 
  RefreshCw,
  Smartphone,
  Download,
  AlertCircle,
  Ban,
  UserCheck,
  Eye,
  EyeOff,
  CloudOff
} from 'lucide-react';
import { StaffUser, ReaderAccount } from '../types';
import { WebSocketService } from '../services/websocketService';
import { DatabaseHelper } from '../services/databaseHelper';
import { SyncService } from '../services/syncService';
import { universalApiFetch, getApiEndpoint } from '../services/apiConfig';
import { shouldBlockLoginWithServerMessage } from '../utils/offlinePolicy';
import { OfficialLogo } from '../components/OfficialLogo';
import { LogoGlassBackdrop } from '../components/LogoGlassBackdrop';
import { APP_OFFICIAL_BADGE, APP_OFFICIAL_TITLE } from '../constants/branding';
import { useDeviceInstallStatus } from '../services/installService';
import { 
  TAGOLOAN_BARANGAYS, 
  calculateLocationOccupancies, 
  checkIsLocationOccupied, 
  areLocationsEqual,
  isReaderAccountDeactivated,
  extractReaderRoutes,
  LocationOccupancy 
} from '../constants/routes';

interface LoginScreenProps {
  onLogin: (user: StaffUser) => void;
  onBackToLanding?: () => void;
  initialMode?: 'LOGIN' | 'REGISTER';
  onOpenApkModal?: () => void;
  deferredPrompt?: any;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ 
  onLogin, 
  onBackToLanding,
  initialMode = 'LOGIN',
  onOpenApkModal,
  deferredPrompt,
}) => {
  const { isInstalled } = useDeviceInstallStatus();
  const [authMode, setAuthMode] = useState<'LOGIN' | 'REGISTER'>(initialMode === 'REGISTER' ? 'REGISTER' : 'LOGIN');

  useEffect(() => {
    if (initialMode === 'LOGIN' || initialMode === 'REGISTER') {
      setAuthMode(initialMode);
    }
  }, [initialMode]);

  // Sign In State
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return !navigator.onLine || window.localStorage?.getItem('twd_simulated_offline') === 'true';
  });

  useEffect(() => {
    const syncOffline = () => {
      setIsOffline(!navigator.onLine || window.localStorage?.getItem('twd_simulated_offline') === 'true');
    };
    const unsub = SyncService.subscribe((state) => {
      setIsOffline(!state.isOnline || state.isSimulatedOffline);
    });
    window.addEventListener('online', syncOffline);
    window.addEventListener('offline', syncOffline);
    return () => {
      unsub();
      window.removeEventListener('online', syncOffline);
      window.removeEventListener('offline', syncOffline);
    };
  }, []);

  // Registered Readers State for Real-Time Location Occupancy
  const [registeredReaders, setRegisteredReaders] = useState<ReaderAccount[]>([]);
  const [isLoadingLocations, setIsLoadingLocations] = useState(true);
  const backoffUntilRef = useRef<number>(0);
  const inFlightLoadRef = useRef<boolean>(false);
  const readersFingerprintRef = useRef<string>('');

  // Registration Form State
  const [regName, setRegName] = useState('');
  const [regEmployeeId, setRegEmployeeId] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPin, setRegPin] = useState('');
  const [showRegPin, setShowRegPin] = useState(false);
  const [regContact, setRegContact] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regSelectedRoutes, setRegSelectedRoutes] = useState<string[]>([]);
  const [isRegistering, setIsRegistering] = useState(false);

  const commitReadersIfChanged = useCallback((nextReaders: ReaderAccount[]) => {
    const fp = nextReaders
      .map(r => `${r.id}|${r.username}|${r.status}|${(r.assignedRoutes || []).slice().sort().join(',')}`)
      .sort()
      .join(';;');
    if (fp !== readersFingerprintRef.current || readersFingerprintRef.current === '') {
      readersFingerprintRef.current = fp;
      setRegisteredReaders(nextReaders);
    }
  }, []);

  // Fetch authoritative registered readers from Central Server (with offline fallback & 429 backoff)
  const loadReadersAndOccupancy = useCallback(async (force = false) => {
    if (inFlightLoadRef.current) return;
    if (!force && Date.now() < backoffUntilRef.current) return;

    inFlightLoadRef.current = true;
    try {
      const res = await universalApiFetch('/api/readers', {
        headers: { 'Accept': 'application/json' },
      });

      if (res.status === 429) {
        const retrySec = Number(res.headers.get('Retry-After')) || 30;
        backoffUntilRef.current = Date.now() + Math.max(15000, retrySec * 1000);
        if (readersFingerprintRef.current === '') {
          const local = await DatabaseHelper.getLocalReaders();
          commitReadersIfChanged(local);
        }
        return;
      }

      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && !data.isOfflineFallback) {
          const serverList: ReaderAccount[] = data.readers || data.staff || data.data || [];
          if (Array.isArray(serverList)) {
            const authoritative = await DatabaseHelper.replaceLocalReaders(serverList);
            commitReadersIfChanged(authoritative);
            return;
          }
        }
      }

      // Offline or fallback: only load local cache if we haven't populated state yet
      if (readersFingerprintRef.current === '') {
        const local = await DatabaseHelper.getLocalReaders();
        commitReadersIfChanged(local);
      }
    } catch (err) {
      if (readersFingerprintRef.current === '') {
        const local = await DatabaseHelper.getLocalReaders().catch(() => []);
        commitReadersIfChanged(local);
      }
    } finally {
      inFlightLoadRef.current = false;
      setIsLoadingLocations(false);
    }
  }, [commitReadersIfChanged]);

  useEffect(() => {
    loadReadersAndOccupancy(true);

    // Only poll every 15s while on the Registration tab and page is visible
    const interval = setInterval(() => {
      if (authMode === 'REGISTER' && (typeof document === 'undefined' || !document.hidden)) {
        loadReadersAndOccupancy(false);
      }
    }, 15000);

    // Live WebSocket Listener: immediately reload when a reader registers or is terminated
    const unsubWs = WebSocketService.subscribe((msg) => {
      if (
        msg.type === 'READER_ACCOUNT_TERMINATED' || 
        msg.type === 'READER_TERMINATED' || 
        msg.type === 'staff:terminated' ||
        msg.type === 'READER_STATUS_CHANGED' ||
        msg.type === 'READER_REGISTERED_ACTIVE' ||
        msg.type === 'READER_APPROVED_ACTIVE'
      ) {
        loadReadersAndOccupancy(true);
      }
    });

    return () => {
      clearInterval(interval);
      unsubWs();
    };
  }, [authMode, loadReadersAndOccupancy]);

  // Compute live location occupancies
  const locationOccupancies: LocationOccupancy[] = calculateLocationOccupancies(registeredReaders);
  const availableLocations = locationOccupancies.filter(l => !l.isOccupied).map(l => l.location);
  const occupiedLocations = locationOccupancies.filter(l => l.isOccupied);
  const availableLocationsKey = availableLocations.join('|');

  // Keep selected routes valid without resetting user choices on unrelated refreshes
  useEffect(() => {
    if (isLoadingLocations) return;
    if (availableLocations.length > 0) {
      setRegSelectedRoutes(prev => {
        const stillAvailable = prev.filter(r => availableLocations.some(av => areLocationsEqual(av, r)));
        if (stillAvailable.length > 0) return stillAvailable;
        return [availableLocations[0]];
      });
    } else {
      setRegSelectedRoutes(prev => (prev.length === 0 ? prev : []));
    }
  }, [availableLocationsKey, isLoadingLocations]);

  const toggleRouteSelection = (route: string) => {
    const occ = locationOccupancies.find(l => areLocationsEqual(l.location, route));
    if (occ && occ.isOccupied) {
      // Location is occupied by an active reader - cannot select!
      setError(`⚠️ Location "${route}" is already occupied by assigned reader ${occ.assignedReaderName}. Please select an available location.`);
      return;
    }

    setError(null);
    setRegSelectedRoutes((prev) => {
      if (prev.some(r => areLocationsEqual(r, route))) {
        if (prev.length === 1) return prev; // Keep at least one selected
        return prev.filter((r) => !areLocationsEqual(r, route));
      } else {
        return [...prev, route];
      }
    });
  };

  // Instant registration success or operational notification
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Handle Staff Sign In
  const handleLoginSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanUsername = username.trim();
    const cleanPin = pin.trim();

    if (!cleanUsername) {
      setError('Please enter your username');
      setLoading(false);
      return;
    }
    if (!cleanPin) {
      setError('Please enter your password');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      // 1. Try server API login
      try {
        const response = await universalApiFetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: cleanUsername, pin: cleanPin }),
        });

        const text = await response.text();
        let data: any = null;
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }

        if (response.status === 403 && (data?.status === 'terminated' || data?.status === 'rejected')) {
          setError('This account has been terminated or revoked by administration. Please contact the Tagoloan Water District office.');
          setLoading(false);
          return;
        }

        if (response.ok && data?.user) {
          if (data.user.status === 'terminated' || data.user.status === 'rejected') {
            setError('This account has been terminated or revoked by administration. Please contact the Tagoloan Water District office.');
            setLoading(false);
            return;
          }
          const resolvedRoutes = extractReaderRoutes(data.user);
          const authenticatedUser: StaffUser = {
            ...data.user,
            assignedRoutes: resolvedRoutes,
            zone: resolvedRoutes.length > 0 ? resolvedRoutes.join(', ') : (data.user.zone || ''),
          };

          // Cache verified reader credentials locally in IndexedDB so offline re-login works reliably
          DatabaseHelper.saveLocalReader({
            id: authenticatedUser.id,
            employeeId: authenticatedUser.employeeId || authenticatedUser.id,
            username: authenticatedUser.username || cleanUsername,
            name: authenticatedUser.name || cleanUsername,
            pin: cleanPin,
            contactNumber: (data.user as any).contactNumber || '',
            email: (data.user as any).email || '',
            assignedRoutes: resolvedRoutes,
            status: 'active',
            createdAt: (data.user as any).createdAt || (data.user as any).registeredAt || new Date().toISOString(),
          }).catch(() => {});

          setLoading(false);
          onLogin(authenticatedUser);
          return;
        }

        // Only halt login for genuine server rejections (401/403/400) — NEVER block on synthetic offline fallback!
        if (
          shouldBlockLoginWithServerMessage(
            response.status,
            data,
            response.headers.get('X-Offline-Fallback')
          )
        ) {
          setError(data.message);
          setLoading(false);
          return;
        }
      } catch {
        // Backend not available (Vercel static or offline). Fallback to local vault verification.
      }

      // 2. Check local database for registered readers
      try {
        const localReaders = await DatabaseHelper.getLocalReaders();
        const matched = localReaders.find(
          (r) =>
            r.username.toLowerCase() === cleanUsername.toLowerCase() ||
            r.id.toLowerCase() === cleanUsername.toLowerCase() ||
            (r.employeeId && r.employeeId.toLowerCase() === cleanUsername.toLowerCase())
        );

        if (matched) {
          if (matched.pin && matched.pin !== cleanPin) {
            setError('Incorrect password. Please try again.');
            setLoading(false);
            return;
          }

          if (matched.status === 'rejected' || matched.status === 'terminated') {
            setError('This account has been terminated or revoked by administration. Please contact the Tagoloan Water District office.');
            setLoading(false);
            return;
          }

          // Automatic access: newly registered and active readers can log right in
          const resolvedRoutes = extractReaderRoutes(matched);
          setLoading(false);
          onLogin({
            id: matched.id,
            employeeId: matched.employeeId,
            username: matched.username,
            name: matched.name,
            role: 'Meter Reader I',
            zone: resolvedRoutes.join(', '),
            assignedRoutes: resolvedRoutes,
            status: 'active',
          });
          return;
        }
      } catch (localErr) {
        console.warn('Local auth lookup error:', localErr);
      }

      // 3. Check default known readers for offline fallback
      const DEFAULT_STAFF: StaffUser[] = [
        {
          id: 'WDT-MR04',
          employeeId: 'TWD-2026-088',
          username: 'reader04',
          name: 'Juan Carlo Bautista',
          role: 'Meter Reader III',
          zone: 'Poblacion, Baluarte',
          assignedRoutes: ['Poblacion', 'Baluarte'],
          status: 'active',
        },
        {
          id: 'WDT-MR02',
          employeeId: 'TWD-2026-042',
          username: 'reader02',
          name: 'Maria Lourdes Santos',
          role: 'Meter Reader II',
          zone: 'Casinglot, Mohon',
          assignedRoutes: ['Casinglot', 'Mohon'],
          status: 'active',
        }
      ];

      const seedMatched = DEFAULT_STAFF.find(
        (s) =>
          s.username.toLowerCase() === cleanUsername.toLowerCase() ||
          s.id.toLowerCase() === cleanUsername.toLowerCase() ||
          (s.employeeId && s.employeeId.toLowerCase() === cleanUsername.toLowerCase())
      );

      if (seedMatched) {
        if (cleanPin === '1234') {
          setLoading(false);
          onLogin(seedMatched);
          return;
        } else {
          setError('Incorrect password. Please try again.');
          setLoading(false);
          return;
        }
      }

      setError('Invalid username or password. Please verify your credentials or register as a new reader.');
    } catch (err: any) {
      setError(err?.message || 'Invalid username or password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Handle New Meter Reader Registration - Instant Access + Background Admin Sync
  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regName.trim() || !regUsername.trim() || !regPin.trim()) {
      setError('Please fill in Name, Username, and Password');
      return;
    }

    if (regSelectedRoutes.length === 0) {
      setError('Please select at least one available coverage area');
      return;
    }

    // Verify none of the selected routes are occupied by an active reader
    const occupiedConflicts: Array<{ route: string; occupiedBy: string }> = [];
    for (const route of regSelectedRoutes) {
      const occ = locationOccupancies.find(l => areLocationsEqual(l.location, route));
      if (occ && occ.isOccupied) {
        occupiedConflicts.push({ route, occupiedBy: occ.assignedReaderName || 'another meter reader' });
      }
    }

    if (occupiedConflicts.length > 0) {
      const details = occupiedConflicts.map(c => `"${c.route}" (assigned to ${c.occupiedBy})`).join(', ');
      setError(`Cannot register: Location ${details} is already occupied. Please select only available locations.`);
      return;
    }

    setIsRegistering(true);
    setError(null);

    const generatedEmployeeId = regEmployeeId.trim() || `TWD-2026-${Math.floor(100 + Math.random() * 900)}`;
    const localReaderRecord: ReaderAccount = {
      id: `RDR-${Date.now().toString().slice(-4)}`,
      employeeId: generatedEmployeeId,
      name: regName.trim(),
      username: regUsername.trim(),
      pin: regPin.trim(),
      contactNumber: regContact.trim(),
      email: regEmail.trim() || `${regUsername.toLowerCase()}@tagoloanwater.gov.ph`,
      assignedRoutes: [...regSelectedRoutes],
      status: 'active', // Automatically active immediately upon creation
      deviceInfo: navigator.userAgent || 'Field Mobile Device',
      createdAt: new Date().toISOString(),
    };

    let savedReader: any = { ...localReaderRecord, pendingCentralSync: true };

    try {
      // 1. Register directly with Central Server first so conflicts are caught immediately
      let syncedWithServer = false;
      const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      try {
        const response = await universalApiFetch('/api/readers/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: localReaderRecord.id,
            name: localReaderRecord.name,
            employeeId: localReaderRecord.employeeId,
            username: localReaderRecord.username,
            pin: localReaderRecord.pin,
            contactNumber: localReaderRecord.contactNumber,
            email: localReaderRecord.email,
            assignedRoutes: localReaderRecord.assignedRoutes,
            deviceInfo: localReaderRecord.deviceInfo,
            status: 'active',
            allowOfflineQueue: isOfflineNow,
          }),
        });

        const resData = await response.json().catch(() => null);
        if (!response.ok) {
          setError(resData?.message || resData?.error || 'Registration could not be completed. Please try again.');
          setIsRegistering(false);
          loadReadersAndOccupancy(true);
          return;
        }

        if (resData?.isOfflineFallback && !isOfflineNow) {
          setError('Could not reach Tagoloan Water District Central System to sync registration. Please check connection and retry.');
          setIsRegistering(false);
          return;
        }

        if (resData && !resData.isOfflineFallback && resData.reader) {
          savedReader = {
            ...localReaderRecord,
            ...resData.reader,
            pin: localReaderRecord.pin,
            pendingCentralSync: resData.centralSynced === false,
          };
          syncedWithServer = resData.centralSynced !== false;
        }
      } catch (netErr: any) {
        if (!isOfflineNow) {
          setError(netErr?.message || 'Unable to connect to Central System for registration.');
          setIsRegistering(false);
          return;
        }
      }

      // 2. Persist locally (marked pendingCentralSync only if offline)
      await DatabaseHelper.saveLocalReader(savedReader);
      if (syncedWithServer) {
        SyncService.syncReaders().catch(() => {});
      }

      // Configure sync engine for the reader's chosen routes
      const finalRoutes = Array.isArray(savedReader.assignedRoutes) && savedReader.assignedRoutes.length > 0
        ? savedReader.assignedRoutes
        : localReaderRecord.assignedRoutes;
      SyncService.setActiveRoutes(finalRoutes);

      // 3. Immediately launch meter reader terminal for instant operational use
      setIsRegistering(false);
      onLogin({
        id: savedReader.id,
        employeeId: savedReader.employeeId,
        username: savedReader.username,
        name: savedReader.name,
        role: savedReader.role || 'Meter Reader I',
        zone: finalRoutes.join(', '),
        assignedRoutes: finalRoutes,
        status: 'active',
      });
    } catch (err: any) {
      setIsRegistering(false);
      setError(err?.message || 'Failed to complete registration. Please try again.');
    }
  };



  const shouldReduceMotion = useReducedMotion();

  return (
    <div className="relative w-full h-full min-h-0 flex-1 overflow-hidden flex flex-col bg-[#050811]">
      <LogoGlassBackdrop intensity="soft" />

      <div className="relative z-10 w-full h-full min-h-0 flex-1 overflow-y-auto overflow-x-hidden twd-scroll-area flex flex-col justify-start px-5 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1.75rem+env(safe-area-inset-bottom))] max-w-md mx-auto">
        {/* Top Return & Install Action Row */}
        <div className="flex items-center justify-between mb-4 shrink-0">
          {onBackToLanding ? (
            <button
              type="button"
              onClick={onBackToLanding}
              className="flex items-center gap-1.5 min-h-[44px] -ml-1 px-2 text-xs font-semibold text-slate-300 hover:text-white transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 text-sky-400" />
              <span>Back</span>
            </button>
          ) : (
            <div />
          )}

          {!isInstalled && onOpenApkModal && (
            <button
              type="button"
              onClick={onOpenApkModal}
              className="min-h-[44px] px-3.5 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-emerald-300 hover:text-emerald-200 transition active:scale-95 cursor-pointer flex items-center gap-1.5 text-xs font-semibold"
              title="Install App on Phone"
            >
              <Smartphone className="w-4 h-4 text-emerald-400" />
              <span>Install App</span>
            </button>
          )}
        </div>

        {/* Clean Unboxed District Identity Header */}
        <div className={`text-center flex flex-col items-center shrink-0 ${authMode === 'REGISTER' ? 'mb-4' : 'mb-6'}`}>
          <div className={authMode === 'REGISTER' ? 'mb-2.5' : 'mb-3.5'}>
            <OfficialLogo size={authMode === 'REGISTER' ? 'md' : 'xl'} />
          </div>

          <p className="text-xs font-medium text-sky-300/90 mb-1">
            {APP_OFFICIAL_BADGE}
          </p>

          <h1 className={`${authMode === 'REGISTER' ? 'text-xl sm:text-2xl' : 'text-2xl sm:text-[28px]'} font-bold tracking-tight leading-tight text-white`}>
            {APP_OFFICIAL_TITLE}
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Authorized Field Personnel Access
          </p>
          {isOffline && (
            <div
              data-testid="login-offline-notice"
              className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-amber-300"
            >
              <CloudOff className="w-3.5 h-3.5 shrink-0" />
              <span>Offline Mode — Sign in with cached credentials</span>
            </div>
          )}
        </div>

        {/* Modern Segmented Mode Switcher */}
        <div className="flex bg-white/[0.06] border border-white/[0.08] backdrop-blur-md p-1 rounded-2xl mb-5 shrink-0 relative">
          <button
            type="button"
            onClick={() => {
              setAuthMode('LOGIN');
              setShowPin(false);
              setShowRegPin(false);
              setError(null);
            }}
            className={`relative flex-1 min-h-[44px] text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
              authMode === 'LOGIN'
                ? 'text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {authMode === 'LOGIN' && (
              <motion.span
                layoutId="login-auth-tab-pill"
                transition={shouldReduceMotion ? { duration: 0 } : SPRING_TAB_INDICATOR}
                className="absolute inset-0 rounded-xl bg-sky-400 shadow-sm"
                aria-hidden="true"
              />
            )}
            <ShieldCheck className="w-4 h-4 relative z-10" />
            <span className="relative z-10">Sign In</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAuthMode('REGISTER');
              setShowPin(false);
              setShowRegPin(false);
              setError(null);
            }}
            className={`relative flex-1 min-h-[44px] text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
              authMode === 'REGISTER'
                ? 'text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {authMode === 'REGISTER' && (
              <motion.span
                layoutId="login-auth-tab-pill"
                transition={shouldReduceMotion ? { duration: 0 } : SPRING_TAB_INDICATOR}
                className="absolute inset-0 rounded-xl bg-sky-400 shadow-sm"
                aria-hidden="true"
              />
            )}
            <UserPlus className="w-4 h-4 relative z-10" />
            <span className="relative z-10">Register</span>
          </button>
        </div>

        {/* Auth Panel */}
        <div className="shrink-0 min-h-[300px]">
          <AnimatePresence mode="wait" initial={false}>
            {/* ================= MODE 1: SIGN IN ================= */}
            {authMode === 'LOGIN' && (
              <motion.div
                key="login-mode-panel"
                initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: 12 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: MOTION_EASE }}
                className="space-y-4"
              >
                {error && (
                  <div className="p-3.5 bg-rose-500/12 backdrop-blur-md border border-rose-400/30 rounded-2xl text-xs sm:text-sm text-rose-100 flex items-start gap-2.5">
                    <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleLoginSubmit} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Username or Staff ID
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400">
                        <User className="w-4 h-4" />
                      </div>
                      <input
                        type="text"
                        value={username}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                          setUsername(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="Enter your username"
                        required
                        className="w-full min-h-[50px] bg-white/[0.06] border border-white/[0.12] backdrop-blur-md rounded-2xl pl-11 pr-4 py-3 text-[16px] sm:text-sm text-white placeholder:text-slate-400 focus:outline-none focus:bg-white/[0.09] focus:border-sky-400/70 transition"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Password / PIN
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400">
                        <Lock className="w-4 h-4" />
                      </div>
                      <input
                        type={showPin ? 'text' : 'password'}
                        value={pin}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                          setPin(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="Enter your password"
                        required
                        className={`w-full min-h-[50px] bg-white/[0.06] border border-white/[0.12] backdrop-blur-md rounded-2xl pl-11 pr-12 py-3 text-[16px] sm:text-sm text-white placeholder:text-slate-400 focus:outline-none focus:bg-white/[0.09] focus:border-sky-400/70 transition ${
                          showPin ? 'tracking-normal' : 'tracking-widest'
                        }`}
                      />
                      <button
                        type="button"
                        tabIndex={-1}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setShowPin((prev) => !prev);
                        }}
                        className="absolute inset-y-0 right-0 w-12 flex items-center justify-center text-slate-400 hover:text-sky-300 transition cursor-pointer touch-manipulation focus:outline-none z-10 select-none"
                        aria-label={showPin ? 'Hide password' : 'Show password'}
                        title={showPin ? 'Hide password' : 'Show password'}
                      >
                        {showPin ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[54px] bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold py-3.5 rounded-2xl shadow-lg shadow-sky-500/20 flex items-center justify-center gap-2 text-base transition cursor-pointer disabled:opacity-50 active:scale-[0.98] mt-1"
                  >
                    {loading && <RefreshCw className="w-4 h-4 animate-spin" />}
                    <span>{loading ? 'Signing in...' : 'Sign In'}</span>
                    {!loading && <ArrowRight className="w-4 h-4" />}
                  </button>
                </form>
              </motion.div>
            )}

            {/* ================= MODE 2: NEW READER REGISTRATION ================= */}
            {authMode === 'REGISTER' && (
              <motion.div
                key="register-mode-panel"
                initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: -12 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: MOTION_EASE }}
                className="space-y-4"
              >
                <div className="flex items-start gap-2.5 text-xs text-slate-300">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    <strong className="text-white font-semibold">Instant activation:</strong> Select your unassigned barangay route to start reading immediately.
                  </p>
                </div>

                {error && (
                  <div className="p-3.5 bg-rose-500/12 backdrop-blur-md border border-rose-400/30 rounded-2xl text-xs sm:text-sm text-rose-100 flex items-start gap-2.5">
                    <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Full Name <span className="text-rose-400">*</span>
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400">
                        <User className="w-4 h-4" />
                      </div>
                      <input
                        type="text"
                        value={regName}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRegName(e.target.value)}
                        placeholder="e.g. Juan Dela Cruz"
                        required
                        className="w-full min-h-[48px] bg-white/[0.06] border border-white/[0.12] backdrop-blur-md rounded-2xl pl-11 pr-4 py-2.5 text-[16px] sm:text-sm text-white placeholder:text-slate-400 focus:outline-none focus:bg-white/[0.09] focus:border-sky-400/70 transition"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                        Username <span className="text-rose-400">*</span>
                      </label>
                      <input
                        type="text"
                        value={regUsername}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRegUsername(e.target.value)}
                        placeholder="Username"
                        required
                        className="w-full min-h-[48px] bg-white/[0.06] border border-white/[0.12] backdrop-blur-md rounded-2xl px-3.5 py-2.5 text-[16px] sm:text-sm text-white placeholder:text-slate-400 focus:outline-none focus:bg-white/[0.09] focus:border-sky-400/70 transition"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                        Password <span className="text-rose-400">*</span>
                      </label>
                      <div className="relative">
                        <input
                          type={showRegPin ? 'text' : 'password'}
                          value={regPin}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRegPin(e.target.value)}
                          placeholder="PIN"
                          required
                          className={`w-full min-h-[48px] bg-white/[0.06] border border-white/[0.12] backdrop-blur-md rounded-2xl pl-3.5 pr-11 py-2.5 text-[16px] sm:text-sm text-white placeholder:text-slate-400 transition focus:outline-none focus:bg-white/[0.09] focus:border-sky-400/70 ${
                            showRegPin ? 'tracking-normal' : 'tracking-widest'
                          }`}
                        />
                        <button
                          type="button"
                          tabIndex={-1}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setShowRegPin((prev) => !prev);
                          }}
                          className="absolute inset-y-0 right-0 w-11 flex items-center justify-center text-slate-400 hover:text-sky-300 transition cursor-pointer touch-manipulation focus:outline-none z-10 select-none"
                          aria-label={showRegPin ? 'Hide password' : 'Show password'}
                          title={showRegPin ? 'Hide password' : 'Show password'}
                        >
                          {showRegPin ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Coverage Area Selection */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-300">
                          Assigned Barangay Route
                        </label>
                        <span className="text-xs text-slate-400 block mt-0.5 tabular-nums">
                          <span className="text-emerald-400 font-medium">{availableLocations.length} available</span>
                          <span className="mx-1.5 text-slate-600">·</span>
                          <span className="text-amber-400 font-medium">{occupiedLocations.length} occupied</span>
                          <span className="mx-1.5 text-slate-600">·</span>
                          <span className="text-sky-300 font-semibold">{regSelectedRoutes.length} selected</span>
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setIsLoadingLocations(true);
                            loadReadersAndOccupancy(true);
                          }}
                          className="min-h-[36px] px-2 text-xs text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer"
                          title="Refresh live area occupancy"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLocations ? 'animate-spin text-sky-400' : ''}`} />
                          <span>Refresh</span>
                        </button>
                        {availableLocations.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (regSelectedRoutes.length === availableLocations.length) {
                                setRegSelectedRoutes([availableLocations[0]]);
                              } else {
                                setRegSelectedRoutes([...availableLocations]);
                              }
                            }}
                            className="min-h-[36px] text-xs text-sky-300 hover:text-sky-200 font-semibold cursor-pointer"
                          >
                            {regSelectedRoutes.length === availableLocations.length ? 'Single' : 'All'}
                          </button>
                        )}
                      </div>
                    </div>

                    {isLoadingLocations && registeredReaders.length === 0 ? (
                      <div className="p-4 bg-white/[0.04] border border-white/[0.08] rounded-2xl text-xs text-slate-300 flex items-center gap-2.5">
                        <RefreshCw className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
                        <span>Syncing live route assignments...</span>
                      </div>
                    ) : availableLocations.length === 0 ? (
                      <div className="p-4 bg-amber-500/10 border border-amber-400/25 rounded-2xl text-xs text-amber-200 flex items-start gap-2.5">
                        <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <span className="font-semibold block text-amber-200">All Locations Occupied</span>
                          <p className="text-xs text-amber-200/80 mt-0.5">
                            All 10 barangays in Tagoloan Water District currently have active meter readers assigned.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto twd-scroll-area p-2 bg-white/[0.04] border border-white/[0.08] rounded-2xl">
                        {locationOccupancies.map((loc) => {
                          const isOccupied = loc.isOccupied;
                          const isSelected = regSelectedRoutes.some((r) => areLocationsEqual(r, loc.location));

                          if (isOccupied) {
                            return (
                              <div
                                key={loc.location}
                                className="min-h-[48px] flex items-center justify-between px-3 py-2 rounded-xl text-xs bg-white/[0.03] text-slate-500 opacity-60 cursor-not-allowed select-none"
                                title={`Unavailable: Already assigned to ${loc.assignedReaderName}`}
                              >
                                <div className="flex flex-col min-w-0 pr-1.5">
                                  <div className="flex items-center gap-1.5">
                                    <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                    <span className="font-semibold text-slate-400 line-through truncate">{loc.location}</span>
                                  </div>
                                  <span className="text-[11px] text-amber-400/90 truncate mt-0.5">
                                    {loc.assignedReaderName}
                                  </span>
                                </div>
                                <span className="text-amber-300 text-[11px] font-medium shrink-0">
                                  Taken
                                </span>
                              </div>
                            );
                          }

                          return (
                            <button
                              key={loc.location}
                              type="button"
                              onClick={() => toggleRouteSelection(loc.location)}
                              className={`min-h-[48px] flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer text-left touch-manipulation border ${
                                isSelected
                                  ? 'bg-sky-400/20 border-sky-400/50 text-white'
                                  : 'bg-white/[0.05] border-white/[0.06] text-slate-200 hover:bg-white/[0.09]'
                              }`}
                            >
                              <div className="flex flex-col min-w-0 pr-1">
                                <span className="truncate">{loc.location}</span>
                                <span className="text-[11px] text-emerald-400 mt-0.5 font-normal">
                                  Available
                                </span>
                              </div>
                              {isSelected ? (
                                <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 ml-1" />
                              ) : (
                                <div className="w-4 h-4 rounded-full border border-white/25 shrink-0 ml-1" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={isRegistering || availableLocations.length === 0 || regSelectedRoutes.length === 0}
                    className="w-full min-h-[54px] bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold py-3.5 rounded-2xl shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2 text-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98] mt-1"
                  >
                    <span>{isRegistering ? 'Registering Account...' : 'Register & Launch Terminal'}</span>
                    <BadgeCheck className="w-4 h-4" />
                  </button>
                </form>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="mt-6 text-center text-xs text-slate-500 space-y-0.5 shrink-0">
          <p>© 2026 Tagoloan Water District</p>
          <p>Offline-Ready Field Terminal</p>
        </div>
      </div>
    </div>
  );
};
