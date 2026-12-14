import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  X,
  Download,
  Smartphone,
  CheckCircle2,
  ShieldCheck,
  ArrowDownToLine,
  Layers,
  HelpCircle,
  Copy,
  RotateCcw,
  AlertTriangle,
  Loader2,
  BellRing,
  ExternalLink,
} from 'lucide-react';
import { OfficialLogo } from './OfficialLogo';
import { APP_OFFICIAL_TITLE } from '../constants/branding';
import {
  useDeviceInstallStatus,
  markAppAsInstalled,
  isInAppBrowser,
  isIOSDevice,
  verifyServiceWorkerReady,
  notifyMobileAppDownloaded,
} from '../services/installService';
import { SwipeableModalCard } from './SwipeDismiss';
import { MOTION_EASE, SPRING_TAB_INDICATOR } from '../services/screenMotion';

interface DownloadApkModalProps {
  onClose: () => void;
  deferredPrompt?: any;
}

type InstallPhase = 'IDLE' | 'PREPARING' | 'DOWNLOADING' | 'INSTALLING' | 'INSTALLED' | 'FAILED';

export const DownloadApkModal: React.FC<DownloadApkModalProps> = ({
  onClose,
  deferredPrompt,
}) => {
  const { isInstalled, resetInstallStatus } = useDeviceInstallStatus();
  const [installPhase, setInstallPhase] = useState<InstallPhase>('IDLE');
  const [downloadProgress, setDownloadProgress] = useState<number>(0);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [installError, setInstallError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'INSTALL' | 'FLUTTER_APK' | 'MANUAL'>('INSTALL');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showDirectGuide, setShowDirectGuide] = useState(false);
  const shouldReduceMotion = useReducedMotion();

  const installTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const inAppWebView = isInAppBrowser();
  const onIOS = isIOSDevice();
  const effectiveIsInstalled = isInstalled || installPhase === 'INSTALLED';
  const isBusy =
    installPhase === 'PREPARING' ||
    installPhase === 'DOWNLOADING' ||
    installPhase === 'INSTALLING';

  const clearTimers = () => {
    if (installTimeoutRef.current) {
      clearTimeout(installTimeoutRef.current);
      installTimeoutRef.current = null;
    }
    if (progressIntervalRef.current) {
      clearInterval(progressIntervalRef.current);
      progressIntervalRef.current = null;
    }
  };

  useEffect(() => {
    const handleNativeInstalled = () => {
      clearTimers();
      setDownloadProgress(100);
      setInstallPhase('INSTALLED');
      setInstallError(null);
      setStatusMessage('App downloaded and added to your phone home screen.');
      markAppAsInstalled();
    };

    window.addEventListener('appinstalled', handleNativeInstalled);
    window.addEventListener('twd:native-app-installed', handleNativeInstalled);
    return () => {
      clearTimers();
      window.removeEventListener('appinstalled', handleNativeInstalled);
      window.removeEventListener('twd:native-app-installed', handleNativeInstalled);
    };
  }, []);

  const handleCopyAppUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      setCopiedUrl(false);
    }
  };

  const handleTriggerNativeInstall = async () => {
    clearTimers();
    setInstallError(null);
    setShowDirectGuide(false);

    if (inAppWebView) {
      setInstallPhase('FAILED');
      setInstallError(
        'You opened this page inside an in-app browser (such as Messenger or Facebook), which blocks mobile app downloads. Copy the link below and open it in Google Chrome or Safari.'
      );
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setInstallPhase('FAILED');
      setInstallError(
        'No internet connection detected. Connect to Wi-Fi or mobile data to download the app package.'
      );
      return;
    }

    setInstallPhase('PREPARING');
    setDownloadProgress(15);
    setStatusMessage('Verifying offline package & service worker...');

    const swOk = await verifyServiceWorkerReady(3500);
    if (!swOk && !onIOS) {
      setInstallPhase('FAILED');
      setDownloadProgress(0);
      setInstallError(
        'Your current browser did not finish loading the offline installer. Reload the page in Chrome or use the manual browser menu steps below.'
      );
      setShowDirectGuide(true);
      return;
    }

    const activePrompt = deferredPrompt || (window as any).__twdDeferredPrompt;

    if (activePrompt && typeof activePrompt.prompt === 'function') {
      try {
        setInstallPhase('DOWNLOADING');
        setDownloadProgress(45);
        setStatusMessage('Waiting for you to tap Install on the phone prompt...');

        await activePrompt.prompt();
        const choice = activePrompt.userChoice ? await activePrompt.userChoice : { outcome: 'accepted' };

        if (choice?.outcome === 'accepted') {
          setInstallPhase('INSTALLING');
          setDownloadProgress(75);
          setStatusMessage('Downloading & installing Tagoloan Water District on your phone...');

          progressIntervalRef.current = setInterval(() => {
            setDownloadProgress((prev) => (prev < 94 ? prev + 4 : prev));
          }, 350);

          installTimeoutRef.current = setTimeout(async () => {
            clearTimers();
            setDownloadProgress(100);
            setInstallPhase('INSTALLED');
            setStatusMessage('App downloaded. Check your phone home screen or app drawer.');
            markAppAsInstalled();
            await notifyMobileAppDownloaded();
          }, 5500);
        } else {
          clearTimers();
          setInstallPhase('FAILED');
          setDownloadProgress(0);
          setInstallError('Installation was cancelled before downloading. Tap "Retry Download" whenever you are ready.');
        }
      } catch (err: any) {
        clearTimers();
        setInstallPhase('FAILED');
        setDownloadProgress(0);
        setInstallError(
          err?.message ||
            'The browser install prompt could not start. Follow the quick browser menu steps below to install.'
        );
        setShowDirectGuide(true);
      }
    } else {
      setInstallPhase('IDLE');
      setDownloadProgress(0);
      setShowDirectGuide(true);
    }
  };

  const handleDownloadFlutterApkManifest = () => {
    const flutterApkManifest = {
      app_name: 'Tagoloan Water District Meter Reader',
      framework: 'Flutter 3.29.0 (Dart 3.7.0)',
      package_name: 'ph.gov.tagoloanwaterdistrict.meterreader',
      version_name: '2.4.0',
      version_code: 240,
      min_sdk_version: 24,
      target_sdk_version: 34,
      orientation: 'portrait',
      state_management: 'Provider / Riverpod',
      local_database: 'SQFLite (Encrypted Embedded SQLite)',
      permissions: [
        'android.permission.CAMERA',
        'android.permission.ACCESS_FINE_LOCATION',
        'android.permission.ACCESS_COARSE_LOCATION',
        'android.permission.INTERNET',
        'android.permission.ACCESS_NETWORK_STATE',
        'android.permission.VIBRATE',
      ],
      twa_url: window.location.origin,
      theme_color: '#050811',
      background_color: '#050811',
    };

    const dataStr =
      'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(flutterApkManifest, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', 'wdt-flutter-meter-reader-apk.json');
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  return (
    <SwipeableModalCard
      onDismiss={onClose}
      backdropClassName="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
      cardClassName="bg-[#0b1120] border-t sm:border border-white/10 rounded-t-3xl sm:rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl flex flex-col max-h-[90dvh]"
    >
      {/* Drag Handle on Mobile */}
      <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
        <div className="w-10 h-1 rounded-full bg-white/20" />
      </div>

      {/* Modal Top Header */}
      <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <OfficialLogo size="sm" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">
              {APP_OFFICIAL_TITLE}
            </h2>
            <p className="text-xs text-slate-400 font-mono truncate">
              v2.4.0 · ph.gov.tagoloanwaterdistrict.meterreader
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-11 h-11 rounded-full bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 hover:text-white transition shrink-0 cursor-pointer flex items-center justify-center"
          aria-label="Close install dialog"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Segmented Tab Switcher */}
      <div className="px-5 pt-3 shrink-0">
        <div className="flex bg-white/[0.05] p-1 rounded-2xl text-xs font-semibold gap-1 relative">
          {(
            [
              { id: 'INSTALL' as const, label: 'Install', icon: Smartphone },
              { id: 'FLUTTER_APK' as const, label: 'Specs', icon: Layers },
              { id: 'MANUAL' as const, label: 'Guide', icon: HelpCircle },
            ]
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`relative flex-1 min-h-[40px] py-2 px-2 rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                activeTab === id ? 'text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
              }`}
            >
              {activeTab === id && (
                <motion.span
                  layoutId="apk-modal-tab-pill"
                  transition={shouldReduceMotion ? { duration: 0 } : SPRING_TAB_INDICATOR}
                  className="absolute inset-0 rounded-xl bg-sky-400 shadow-sm"
                  aria-hidden="true"
                />
              )}
              <Icon className="w-3.5 h-3.5 shrink-0 relative z-10" />
              <span className="truncate relative z-10">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Modal Body */}
      <div className="p-5 overflow-y-auto twd-scroll-area space-y-4 text-xs sm:text-sm">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeTab}
            initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.16, ease: MOTION_EASE }}
          >
            {activeTab === 'INSTALL' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center gap-3">
                    <OfficialLogo size="md" />
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-white leading-snug">
                        {APP_OFFICIAL_TITLE}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        <span className="text-emerald-400 font-medium">Official Mobile App</span>
                        <span className="mx-1.5 text-slate-600">·</span>
                        <span>Full-screen offline ready</span>
                      </p>
                    </div>
                  </div>
                  <p className="text-slate-300 leading-relaxed text-xs sm:text-sm">
                    Installs directly to your phone&apos;s home screen with optical OCR meter scanning, GPS geotagging, and automatic Central Admin sync.
                  </p>
                </div>

                {inAppWebView && (
                  <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-400/25 space-y-3 text-amber-100">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="font-semibold text-xs sm:text-sm text-amber-200">
                          Open in Chrome or Safari to Install
                        </p>
                        <p className="text-xs text-amber-100/85 leading-relaxed">
                          In-app browsers block mobile app installation. Copy this link and paste it into Chrome or Safari.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyAppUrl}
                      className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      {copiedUrl ? <CheckCircle2 className="w-4 h-4" /> : <ExternalLink className="w-4 h-4" />}
                      <span>{copiedUrl ? 'Link Copied' : 'Copy App Link'}</span>
                    </button>
                  </div>
                )}

                {isBusy && (
                  <div className="p-4 rounded-2xl bg-sky-500/10 border border-sky-400/25 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
                        <span className="font-semibold text-sky-200 text-xs sm:text-sm truncate">
                          {installPhase === 'PREPARING'
                            ? 'Preparing App Package...'
                            : installPhase === 'DOWNLOADING'
                            ? 'Confirm Install Prompt...'
                            : 'Installing App...'}
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-sky-200 text-xs tabular-nums shrink-0">
                        {downloadProgress}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-sky-400 rounded-full transition-all duration-300 ease-out"
                        style={{ width: `${downloadProgress}%` }}
                      />
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">{statusMessage}</p>
                  </div>
                )}

                {installPhase === 'FAILED' && installError && (
                  <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-400/25 flex items-start gap-2.5 text-rose-100">
                    <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-semibold text-xs sm:text-sm text-rose-200">
                        Installation Not Completed
                      </p>
                      <p className="text-xs text-rose-100/85 leading-relaxed">{installError}</p>
                    </div>
                  </div>
                )}

                {effectiveIsInstalled ? (
                  <div className="space-y-2.5">
                    <div className="w-full bg-emerald-500/12 border border-emerald-400/30 text-emerald-200 font-semibold py-4 px-4 rounded-2xl space-y-1.5 text-center">
                      <div className="flex items-center justify-center gap-2 text-sm text-white">
                        <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                        <span>App Installed on Device</span>
                      </div>
                      <p className="text-xs font-normal text-emerald-200/90 flex items-center justify-center gap-1.5">
                        <BellRing className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>Launch &quot;WDT Reader&quot; from your home screen.</span>
                      </p>
                    </div>
                    <div className="flex items-center justify-between px-1 text-xs text-slate-400">
                      <span>Ready for offline field work</span>
                      <button
                        type="button"
                        onClick={() => {
                          resetInstallStatus();
                          setInstallPhase('IDLE');
                          setDownloadProgress(0);
                          setInstallError(null);
                        }}
                        className="text-slate-300 hover:text-sky-300 underline flex items-center gap-1 cursor-pointer min-h-[36px]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Re-check</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleTriggerNativeInstall}
                      className="w-full min-h-[50px] bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 font-bold py-3.5 px-4 rounded-2xl flex items-center justify-center gap-2 text-sm transition active:scale-[0.98] cursor-pointer"
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Installing ({downloadProgress}%)...</span>
                        </>
                      ) : installPhase === 'FAILED' ? (
                        <>
                          <RotateCcw className="w-4 h-4" />
                          <span>Retry Install</span>
                        </>
                      ) : (
                        <>
                          <Download className="w-4 h-4" />
                          <span>Install on Phone</span>
                        </>
                      )}
                    </button>

                    {showDirectGuide && (
                      <div className="p-4 bg-white/[0.04] border border-white/[0.08] rounded-2xl space-y-2.5 text-xs text-slate-300">
                        <div className="font-semibold text-sky-300 flex items-center gap-1.5">
                          <Smartphone className="w-4 h-4 shrink-0" />
                          <span>Manual Browser Install</span>
                        </div>
                        <p>
                          <strong className="text-white">Android (Chrome):</strong> Tap menu (⋮), then choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                        </p>
                        <p>
                          <strong className="text-white">iPhone (Safari):</strong> Tap <strong>Share</strong>, then tap <strong>Add to Home Screen</strong>.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                <div className="pt-3 border-t border-white/[0.08] grid grid-cols-2 gap-2.5 text-xs text-slate-300">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Camera OCR Scan</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>GPS Geotagging</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Offline Vault</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Auto-Fit Display</span>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'FLUTTER_APK' && (
              <div className="space-y-4">
                <div className="divide-y divide-white/[0.07] bg-white/[0.03] rounded-2xl border border-white/[0.08] px-4 font-mono text-xs">
                  {[
                    ['Application', 'Tagoloan Water District Reader'],
                    ['Package', 'ph.gov.tagoloanwaterdistrict.meterreader'],
                    ['Version', '2.4.0 (Build 240)'],
                    ['Platform', 'Android 7.0+ / iOS 14+ (PWA + WebAPK)'],
                    ['Display', 'Standalone Full-Screen (100dvh)'],
                  ].map(([label, value]) => (
                    <div key={label} className="py-2.5 flex items-center justify-between gap-3">
                      <span className="text-slate-400 font-sans">{label}</span>
                      <span className="text-slate-100 text-right truncate">{value}</span>
                    </div>
                  ))}
                </div>

                <div className="bg-white/[0.04] px-3.5 py-2.5 rounded-2xl border border-white/[0.08] flex items-center justify-between gap-2 font-mono text-xs text-sky-300">
                  <code className="truncate">flutter build apk --release --split-per-abi</code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText('flutter build apk --release --split-per-abi');
                      setCopiedCmd(true);
                      setTimeout(() => setCopiedCmd(false), 2000);
                    }}
                    className="min-h-[36px] px-2 text-xs text-slate-300 hover:text-white flex items-center gap-1 font-sans shrink-0 cursor-pointer"
                  >
                    {copiedCmd ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedCmd ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadFlutterApkManifest}
                  className="w-full min-h-[48px] bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 text-white font-semibold py-3 rounded-2xl flex items-center justify-center gap-2 text-xs sm:text-sm transition cursor-pointer"
                >
                  <ArrowDownToLine className="w-4 h-4 text-sky-400" />
                  <span>Download Mobile Manifest JSON</span>
                </button>
              </div>
            )}

            {activeTab === 'MANUAL' && (
              <div className="space-y-4 text-slate-300">
                <div className="bg-white/[0.03] p-4 rounded-2xl border border-white/[0.08] space-y-2">
                  <h4 className="font-semibold text-white text-sm">Android (Chrome / Samsung)</h4>
                  <ol className="list-decimal list-inside space-y-1.5 leading-relaxed text-xs sm:text-sm">
                    <li>Open this URL in Google Chrome or Samsung Internet.</li>
                    <li>Tap the three-dots menu (⋮) in the top-right corner.</li>
                    <li>Select <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
                  </ol>
                </div>
                <div className="bg-white/[0.03] p-4 rounded-2xl border border-white/[0.08] space-y-2">
                  <h4 className="font-semibold text-white text-sm">iPhone / iPad (Safari)</h4>
                  <ol className="list-decimal list-inside space-y-1.5 leading-relaxed text-xs sm:text-sm">
                    <li>Open this link in Safari.</li>
                    <li>Tap the Share icon at the bottom of the screen.</li>
                    <li>Tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
                  </ol>
                </div>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Footer */}
      <div className="px-5 py-3.5 border-t border-white/[0.08] flex justify-between items-center text-xs text-slate-400 font-mono shrink-0 pb-[calc(0.875rem+env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>LWUA Cert #WDT-1002</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[40px] px-4 py-2 bg-white/[0.07] hover:bg-white/[0.12] text-white font-semibold rounded-xl text-xs transition cursor-pointer font-sans"
        >
          Close
        </button>
      </div>
    </SwipeableModalCard>
  );
};
