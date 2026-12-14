import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ActiveScreen } from '../types';
import { OfficialLogo } from './OfficialLogo';

export interface LoadingProcessInfo {
  type: 'module_transition' | 'batch_sync' | 'save_reading' | 'ocr_scan' | 'reset_database' | 'login' | 'logout';
  targetModule?: ActiveScreen;
  title: string;
  subtitle: string;
  steps?: string[];
  durationMs?: number;
  metadata?: Record<string, any>;
}

interface MobileLoaderProps {
  visible?: boolean;
  processInfo?: LoadingProcessInfo | null;
  onFinished?: () => void;
  inline?: boolean;
  className?: string;
}

export const MobileLoader: React.FC<MobileLoaderProps> = ({
  visible = true,
  processInfo = null,
  onFinished,
  inline = false,
  className = '',
}) => {
  const [progress, setProgress] = useState<number>(30);
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    if (!visible || !processInfo) return;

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
  }, [visible, processInfo, onFinished]);

  const loaderGraphic = (
    <div className="relative w-12 h-12 flex items-center justify-center" aria-hidden="true">
      <span className="absolute inset-0 rounded-full border-2 border-white/10" />
      <motion.span
        animate={shouldReduceMotion ? undefined : { rotate: 360 }}
        transition={{ duration: 0.95, repeat: Infinity, ease: 'linear' }}
        className="absolute inset-0 rounded-full border-2 border-transparent border-t-sky-400 border-r-sky-400/50"
      />
      <span className="w-2 h-2 rounded-full bg-sky-400" />
    </div>
  );

  if (inline) {
    if (!visible) return null;
    return (
      <div
        className={`inline-flex items-center justify-center ${className}`}
        role="status"
        aria-label="Loading"
      >
        {loaderGraphic}
      </div>
    );
  }

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="mobile-loader-overlay"
          role="dialog"
          aria-modal="true"
          aria-busy="true"
          aria-label={processInfo?.title || 'Loading'}
          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.14 }}
          className={`absolute inset-0 z-50 flex items-center justify-center bg-[#050811]/80 backdrop-blur-md p-5 select-none pointer-events-auto ${className}`}
          onClick={(e) => e.stopPropagation()}
        >
          <motion.div
            initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.95, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 4 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-xs bg-[#0b1120]/95 backdrop-blur-xl border border-white/10 rounded-3xl p-6 shadow-2xl space-y-4 text-center"
          >
            <div className="flex flex-col items-center justify-center gap-4">
              <OfficialLogo size="sm" />
              {loaderGraphic}
            </div>

            <div className="space-y-1">
              <h2 className="text-base font-semibold text-white">
                {processInfo?.title || 'Loading...'}
              </h2>
              {processInfo?.subtitle && (
                <p className="text-xs text-slate-400 font-mono truncate px-1">
                  {processInfo.subtitle}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="w-full bg-white/[0.08] h-1.5 rounded-full overflow-hidden">
                <motion.div
                  className="h-full w-full origin-left bg-sky-400 rounded-full"
                  animate={{ scaleX: progress / 100 }}
                  transition={{ duration: shouldReduceMotion ? 0 : 0.15, ease: 'easeOut' }}
                />
              </div>
              <div className="text-xs font-mono font-medium text-sky-300 tabular-nums">
                {progress}%
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default MobileLoader;
