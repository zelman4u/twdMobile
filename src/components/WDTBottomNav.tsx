import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Home,
  Users,
  History,
  Bell,
  CloudUpload
} from 'lucide-react';
import { ActiveScreen } from '../types';
import { MOTION_EASE, SPRING_TAB_INDICATOR } from '../services/screenMotion';

interface WDTBottomNavProps {
  activeScreen: ActiveScreen;
  onNavigate: (screen: ActiveScreen) => void;
  pendingCount?: number;
}

export const WDTBottomNav: React.FC<WDTBottomNavProps> = ({
  activeScreen,
  onNavigate,
  pendingCount = 0,
}) => {
  const shouldReduceMotion = useReducedMotion();

  const getMappedActiveTab = (screen: ActiveScreen): ActiveScreen => {
    if (screen === 'system_connection') return 'dashboard';
    if (screen === 'consumer_details' || screen === 'reading_entry') return 'consumers';
    if (
      screen === 'audit_log' ||
      screen === 'meter_readers' ||
      screen === 'flutter_config' ||
      screen === 'token_setup' ||
      screen === 'architecture_security'
    ) {
      return 'debug';
    }
    return screen;
  };

  const currentTab = getMappedActiveTab(activeScreen);

  const NAV_ITEMS: { id: ActiveScreen; label: string; icon: React.ReactNode }[] = [
    {
      id: 'dashboard',
      label: 'Home',
      icon: <Home className="w-[21px] h-[21px]" />,
    },
    {
      id: 'consumers',
      label: 'Consumers',
      icon: <Users className="w-[21px] h-[21px]" />,
    },
    {
      id: 'batch_submission',
      label: 'Sync',
      icon: (
        <div className="relative flex items-center justify-center">
          <CloudUpload className="w-[21px] h-[21px]" />
          <AnimatePresence>
            {pendingCount > 0 && (
              <motion.span
                key="pending-count-badge"
                initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: MOTION_EASE }}
                className="absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-amber-400 text-slate-950 text-[10px] font-bold flex items-center justify-center shadow-sm tabular-nums"
              >
                {pendingCount > 99 ? '99+' : pendingCount}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      ),
    },
    {
      id: 'history',
      label: 'Readings',
      icon: <History className="w-[21px] h-[21px]" />,
    },
    {
      id: 'debug',
      label: 'Updates',
      icon: <Bell className="w-[21px] h-[21px]" />,
    },
  ];

  return (
    <nav
      aria-label="Primary navigation"
      className="w-full bg-[#050811]/92 backdrop-blur-xl border-t border-white/[0.08] grid grid-cols-5 px-1.5 sm:px-3 shrink-0 select-none relative z-40 overscroll-none [overscroll-behavior:none] touch-none pb-[env(safe-area-inset-bottom)]"
    >
      {NAV_ITEMS.map((item) => {
        const isActive = currentTab === item.id;

        return (
          <motion.button
            key={item.id}
            type="button"
            onClick={() => onNavigate(item.id)}
            aria-current={isActive ? 'page' : undefined}
            whileTap={shouldReduceMotion ? undefined : { scale: 0.94 }}
            className={`min-h-[58px] flex flex-col items-center justify-center gap-1 transition-colors duration-150 py-1.5 px-1 relative touch-manipulation cursor-pointer ${
              isActive
                ? 'text-sky-300'
                : 'text-slate-400 hover:text-slate-200 active:text-white'
            }`}
          >
            {isActive && (
              <motion.span
                layoutId="wdt-bottom-nav-indicator"
                transition={shouldReduceMotion ? { duration: 0 } : SPRING_TAB_INDICATOR}
                className="absolute top-0 inset-x-4 h-[2.5px] bg-sky-400 rounded-b-full"
                aria-hidden="true"
              />
            )}

            <motion.span
              animate={
                shouldReduceMotion
                  ? undefined
                  : { scale: isActive ? 1.06 : 1, y: isActive ? -1 : 0 }
              }
              transition={{ duration: 0.16, ease: MOTION_EASE }}
              className={`relative z-10 shrink-0 px-3 py-1 rounded-full transition-colors ${
                isActive ? 'bg-sky-400/12' : 'bg-transparent'
              }`}
            >
              {item.icon}
            </motion.span>
            <span
              className={`relative z-10 text-[11px] leading-none whitespace-nowrap ${
                isActive ? 'font-semibold text-sky-200' : 'font-medium text-slate-400'
              }`}
            >
              {item.label}
            </span>
          </motion.button>
        );
      })}
    </nav>
  );
};
