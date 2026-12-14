import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ActiveScreen, StaffUser } from '../types';
import { OfficialLogo } from './OfficialLogo';
import { MobileLoader } from './MobileLoader';

export interface LoadingProcessInfo {
  type: 'module_transition' | 'batch_sync' | 'save_reading' | 'ocr_scan' | 'reset_database' | 'login' | 'logout';
  targetModule?: ActiveScreen;
  title: string;
  subtitle: string;
  steps?: string[];
  durationMs?: number;
  metadata?: Record<string, any>;
}

interface ModuleLoadingScreenProps {
  processInfo: LoadingProcessInfo | null;
  currentUser?: StaffUser | null;
  onFinished?: () => void;
}

export const ModuleLoadingScreen: React.FC<ModuleLoadingScreenProps> = ({
  processInfo,
  onFinished,
}) => {
  const [progress, setProgress] = useState<number>(30);
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    if (!processInfo) return;

    setProgress(30);
    const duration = Math.min(processInfo.durationMs || 200, 400);

    const progressTimer = setInterval(() => {
      setProgress((prev: number) => (prev < 90 ? prev + 30 : prev));
    }, duration / 3);

    const finishTimer = setTimeout(() => {
      setProgress(100);
      setTimeout(() => {
        if (onFinished) {
          onFinished();
        }
      }, 30);
    }, duration);

    return () => {
      clearInterval(progressTimer);
      clearTimeout(finishTimer);
    };
  }, [processInfo, onFinished]);

  return (
    <AnimatePresence>
      {processInfo && (
        <motion.div
          key="module-loading-overlay"
          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.14 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#050811]/80 backdrop-blur-md p-4 select-none"
        >
          <motion.div
            initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.95, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 4 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-xs bg-[#0b1120]/95 border border-white/10 rounded-3xl p-6 shadow-2xl space-y-4 text-center"
          >
            {/* Logo & Mobile Loader */}
            <div className="flex flex-col items-center justify-center gap-3 py-1">
              <OfficialLogo size="sm" />
              <MobileLoader />
            </div>

            {/* Titles */}
            <div className="space-y-1">
              <h2 className="text-base font-bold text-white">
                {processInfo.title || 'Loading Module...'}
              </h2>
              {processInfo.subtitle && (
                <p className="text-xs text-slate-400 font-mono truncate px-1">
                  {processInfo.subtitle}
                </p>
              )}
            </div>

            {/* Compositor-Only Progress Bar */}
            <div className="w-full bg-white/[0.08] h-1.5 rounded-full overflow-hidden">
              <motion.div
                className="h-full w-full origin-left bg-sky-400 rounded-full"
                animate={{ scaleX: progress / 100 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.15, ease: 'easeOut' }}
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
