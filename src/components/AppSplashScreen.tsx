import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { OfficialLogo } from './OfficialLogo';
import { MobileLoader } from './MobileLoader';
import { APP_OFFICIAL_TITLE } from '../constants/branding';
import { MOTION_EASE } from '../services/screenMotion';

interface AppSplashScreenProps {
  onFinish: () => void;
  minDurationMs?: number;
}

export const AppSplashScreen: React.FC<AppSplashScreenProps> = ({
  onFinish,
  minDurationMs = 1000,
}) => {
  const [progress, setProgress] = useState(14);
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1' || params.get('skipSplash') === '1') {
        onFinish();
        return;
      }
    }

    const totalMs = Math.max(500, Math.min(minDurationMs, 2000));
    const steps = [
      { progress: 36, delay: Math.round(totalMs * 0.2) },
      { progress: 72, delay: Math.round(totalMs * 0.55) },
      { progress: 94, delay: Math.round(totalMs * 0.82) },
      { progress: 100, delay: Math.round(totalMs * 0.94) },
    ];

    const timeouts: ReturnType<typeof setTimeout>[] = [];

    steps.forEach((step) => {
      const t = setTimeout(() => {
        setProgress(step.progress);
      }, step.delay);
      timeouts.push(t);
    });

    const endTimer = setTimeout(() => {
      onFinish();
    }, totalMs);
    timeouts.push(endTimer);

    return () => {
      timeouts.forEach((t) => clearTimeout(t));
    };
  }, [onFinish, minDurationMs]);

  return (
    <motion.div
      initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 1.02 }}
      transition={{ duration: shouldReduceMotion ? 0 : 0.24, ease: MOTION_EASE }}
      className="fixed inset-0 z-[100] w-full h-[100dvh] bg-[#050811] flex flex-col items-center justify-center px-6 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] overflow-hidden"
    >
      {/* Subtle obsidian radial halo */}
      <div className="absolute w-80 h-80 bg-sky-500/12 rounded-full blur-3xl pointer-events-none" />

      <motion.div
        initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: shouldReduceMotion ? 0 : 0.3, ease: MOTION_EASE }}
        className="relative z-10 flex flex-col items-center justify-center text-center space-y-6 max-w-xs px-4"
      >
        <OfficialLogo size="2xl" />

        <div className="space-y-1.5">
          <h1 className="text-2xl font-bold tracking-tight leading-tight text-white">
            {APP_OFFICIAL_TITLE}
          </h1>
          <p className="text-xs text-slate-400">
            Field Meter Reading Terminal
          </p>
        </div>

        <MobileLoader visible inline />

        <div className="w-52 space-y-3">
          <div className="h-1.5 w-full bg-white/[0.08] rounded-full overflow-hidden">
            <motion.div
              className="h-full w-full origin-left bg-sky-400 rounded-full"
              initial={{ scaleX: 0.14 }}
              animate={{ scaleX: progress / 100 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.22, ease: MOTION_EASE }}
            />
          </div>
          <button
            type="button"
            onClick={onFinish}
            className="min-h-[44px] px-4 text-xs font-medium text-slate-400 hover:text-white transition cursor-pointer"
          >
            Tap to continue
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
