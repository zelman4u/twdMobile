import React, { useState, useEffect } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ArrowRight,
  Smartphone,
  Users,
  FileText,
  Camera,
  Download,
  ChevronRight,
  CloudUpload,
  ShieldCheck,
  LogIn,
  UserPlus,
  Shield,
  History,
} from 'lucide-react';
import { ActiveScreen, StaffUser, SyncState } from '../types';
import { WebSocketService, WSTelemetryStats } from '../services/websocketService';
import { OfficialLogo } from '../components/OfficialLogo';
import { LogoGlassBackdrop } from '../components/LogoGlassBackdrop';
import { APP_OFFICIAL_BADGE, APP_OFFICIAL_TITLE } from '../constants/branding';
import { TAGOLOAN_BARANGAYS, extractReaderRoutes } from '../constants/routes';
import { useDeviceInstallStatus } from '../services/installService';
import { MOTION_EASE } from '../services/screenMotion';

interface LandingScreenProps {
  user: StaffUser | null;
  syncState: SyncState;
  onNavigate: (screen: ActiveScreen) => void;
  onOpenLogin: (mode?: 'LOGIN' | 'REGISTER') => void;
  onOpenApkModal: () => void;
  wsStatus?: 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'RECONNECTING';
  isMobileChassis?: boolean;
  onToggleChassis?: () => void;
}

export const LandingScreen: React.FC<LandingScreenProps> = ({
  user,
  onNavigate,
  onOpenLogin,
  onOpenApkModal,
}) => {
  const { isInstalled } = useDeviceInstallStatus();
  const [wsStats, setWsStats] = useState<WSTelemetryStats>(WebSocketService.getStats());
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    const unsub = WebSocketService.subscribeStats((stats) => {
      setWsStats(stats);
    });
    return unsub;
  }, []);

  const handleModuleClick = (screen: ActiveScreen) => {
    if (!user) {
      onNavigate('login');
    } else {
      onNavigate(screen);
    }
  };

  const modules: {
    id: ActiveScreen;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'scan_meter',
      title: 'Optical Meter Scanner',
      subtitle: 'Real-time meter detection, anti-blur OCR & framing guide',
      icon: <Camera className="w-5 h-5 text-sky-400" />,
    },
    {
      id: 'consumers',
      title: 'Consumer Directory',
      subtitle: 'Assigned barangay walking sequence & meter tags',
      icon: <Users className="w-5 h-5 text-sky-400" />,
    },
    {
      id: 'reading_entry',
      title: 'Manual Reading Entry',
      subtitle: 'Direct 5-digit odometer logging & field notes',
      icon: <FileText className="w-5 h-5 text-sky-400" />,
    },
    {
      id: 'batch_submission',
      title: 'Sync Queue',
      subtitle: 'Upload offline readings to Central Admin',
      icon: <CloudUpload className="w-5 h-5 text-sky-400" />,
    },
    {
      id: 'history',
      title: 'Reading History',
      subtitle: 'Submitted readings & supervisor approval status',
      icon: <History className="w-5 h-5 text-sky-400" />,
    },
    {
      id: 'architecture_security',
      title: 'Security & Resilience',
      subtitle: 'Access policies, offline vault & fault recovery',
      icon: <Shield className="w-5 h-5 text-sky-400" />,
    },
  ];

  return (
    <div className="relative flex-1 min-h-0 w-full flex flex-col bg-[#050811] text-slate-100 selection:bg-sky-400 selection:text-slate-950 overflow-hidden">
      <LogoGlassBackdrop intensity="soft" />

      <div className="relative z-10 flex-1 min-h-0 flex flex-col overflow-y-auto overflow-x-hidden twd-scroll-area pb-[calc(2rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))]">
        <div className="px-5 py-6 max-w-md mx-auto w-full flex-1 flex flex-col justify-between gap-8">
          {/* Clean Unboxed District Hero */}
          <motion.div
            initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.28, ease: MOTION_EASE }}
            className="flex flex-col items-center text-center pt-8 space-y-4"
          >
            <OfficialLogo size="2xl" />

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-sky-300/90">
                {APP_OFFICIAL_BADGE}
              </p>
              <h1 className="text-3xl font-bold tracking-tight leading-tight text-white">
                {APP_OFFICIAL_TITLE}
              </h1>
              <p className="text-sm text-slate-300 max-w-xs mx-auto leading-relaxed">
                Dedicated field terminal for Tagoloan Water District meter readers.
              </p>
            </div>
          </motion.div>

          {/* Authentication Actions (Signed Out) vs Quick Modules (Signed In) */}
          {!user ? (
            <motion.div
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.26, delay: shouldReduceMotion ? 0 : 0.05, ease: MOTION_EASE }}
              className="space-y-3.5"
            >
              <button
                type="button"
                onClick={() => onOpenLogin('LOGIN')}
                className="w-full min-h-[54px] px-5 py-3.5 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-base shadow-lg shadow-sky-500/20 flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
              >
                <LogIn className="w-5 h-5" />
                <span>Sign In to Terminal</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenLogin('REGISTER')}
                className="w-full min-h-[52px] px-5 py-3.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.13] border border-white/[0.12] backdrop-blur-md text-white font-semibold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
              >
                <UserPlus className="w-4 h-4 text-sky-300" />
                <span>Register New Meter Reader</span>
              </button>

              {!isInstalled && (
                <button
                  type="button"
                  onClick={onOpenApkModal}
                  className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-200 hover:text-white text-sm font-medium flex items-center justify-between transition group cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <Smartphone className="w-4 h-4 text-emerald-400" />
                    <span>Install Mobile App</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-emerald-300 font-mono">
                    <Download className="w-3.5 h-3.5 group-hover:translate-y-0.5 transition-transform" />
                    <span>WebAPK</span>
                  </div>
                </button>
              )}
            </motion.div>
          ) : (
            <motion.div
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.24, delay: shouldReduceMotion ? 0 : 0.04, ease: MOTION_EASE }}
              className="space-y-4"
            >
              {/* Signed-In Reader Card (Single Surface, Clean Hairline Metrics) */}
              <div className="rounded-3xl bg-slate-900/80 backdrop-blur-xl border border-white/10 p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-2xl bg-sky-400/15 border border-sky-400/30 text-sky-300 flex items-center justify-center font-bold text-base shrink-0">
                      {user.name.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-base font-semibold text-white truncate">{user.name}</span>
                        <span className="text-xs font-medium text-emerald-400 shrink-0">· Online</span>
                      </div>
                      <p className="text-xs text-slate-400 font-mono truncate">
                        {user.role} · {user.zone}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate('dashboard')}
                    className="min-h-[44px] px-4 bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-1.5 shrink-0 transition active:scale-95 cursor-pointer"
                  >
                    <span>Open</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 divide-x divide-white/[0.08] pt-3.5 border-t border-white/[0.08] text-center">
                  <div className="px-1.5 min-w-0">
                    <span className="text-[11px] text-slate-400 block">Coverage</span>
                    <span className="text-sm font-semibold text-white font-mono tabular-nums mt-0.5 block">
                      {extractReaderRoutes(user).length || TAGOLOAN_BARANGAYS.length}{' '}
                      {(extractReaderRoutes(user).length || TAGOLOAN_BARANGAYS.length) === 1 ? 'Area' : 'Areas'}
                    </span>
                  </div>
                  <div className="px-1.5 min-w-0">
                    <span className="text-[11px] text-slate-400 block">Vault</span>
                    <span className="text-sm font-semibold text-emerald-400 mt-0.5 block">Offline</span>
                  </div>
                  <div className="px-1.5 min-w-0">
                    <span className="text-[11px] text-slate-400 block">Latency</span>
                    <span className="text-sm font-semibold text-sky-300 font-mono tabular-nums mt-0.5 block">
                      {wsStats.latencyMs}ms
                    </span>
                  </div>
                </div>
              </div>

              {/* Clean Single-Elevation Module List */}
              <div className="rounded-3xl bg-slate-900/75 backdrop-blur-xl border border-white/[0.08] divide-y divide-white/[0.07] overflow-hidden">
                {modules.map((mod) => (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => handleModuleClick(mod.id)}
                    className="w-full min-h-[64px] px-4 py-3.5 hover:bg-white/[0.04] transition cursor-pointer flex items-center justify-between gap-3 group active:bg-white/[0.06] text-left"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-2xl bg-white/[0.05] flex items-center justify-center shrink-0">
                        {mod.icon}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-white group-hover:text-sky-300 transition truncate">
                          {mod.title}
                        </h3>
                        <p className="text-xs text-slate-400 truncate mt-0.5">
                          {mod.subtitle}
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-sky-300 group-hover:translate-x-0.5 transition shrink-0" />
                  </button>
                ))}

                {!isInstalled && (
                  <button
                    type="button"
                    onClick={onOpenApkModal}
                    className="w-full min-h-[64px] px-4 py-3.5 hover:bg-white/[0.04] transition cursor-pointer flex items-center justify-between gap-3 group text-left"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-2xl bg-emerald-500/12 flex items-center justify-center shrink-0">
                        <Smartphone className="w-5 h-5 text-emerald-400" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-white group-hover:text-emerald-300 transition truncate">
                          Install Mobile App
                        </h3>
                        <p className="text-xs text-slate-400 truncate mt-0.5">
                          Full-screen Android &amp; iOS field installation
                        </p>
                      </div>
                    </div>
                    <Download className="w-4 h-4 text-emerald-400 shrink-0" />
                  </button>
                )}
              </div>
            </motion.div>
          )}

          {/* Quiet Footer */}
          <div className="pt-2 text-center space-y-1">
            <div className="flex items-center justify-center gap-1.5 text-xs text-slate-300">
              <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
              <span>LWUA Accredited Water Utility Terminal</span>
            </div>
            <p className="text-xs text-slate-500">
              Tagoloan Water District · Misamis Oriental, Philippines
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
