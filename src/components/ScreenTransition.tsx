import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  getScreenMotionSpec,
  MOTION_EASE,
  MOTION_EXIT_EASE,
  ScreenTransitionKind,
} from '../services/screenMotion';

interface ScreenTransitionProps {
  screenKey: string;
  transitionKind?: ScreenTransitionKind;
  lockHeight?: boolean;
  children: React.ReactNode;
}

export const ScreenTransition: React.FC<ScreenTransitionProps> = ({
  screenKey,
  transitionKind = 'fade',
  lockHeight = false,
  children,
}) => {
  const shouldReduceMotion = Boolean(useReducedMotion());
  const spec = getScreenMotionSpec(transitionKind, shouldReduceMotion);

  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.div
        key={screenKey}
        initial={spec.initial}
        animate={{
          ...spec.animate,
          transition: {
            duration: spec.enterDuration,
            ease: MOTION_EASE,
          },
        }}
        exit={{
          ...spec.exit,
          transition: {
            duration: spec.exitDuration,
            ease: MOTION_EXIT_EASE,
          },
        }}
        className={
          lockHeight
            ? 'w-full flex-1 h-full min-h-0 flex flex-col overflow-hidden will-change-transform'
            : 'w-full flex-1 flex flex-col will-change-transform'
        }
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
};
