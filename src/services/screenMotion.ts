import { ActiveScreen } from '../types';

export type ScreenTransitionKind =
  | 'tab-right'
  | 'tab-left'
  | 'push'
  | 'pop'
  | 'modal-up'
  | 'modal-down'
  | 'fade';

/** Smooth iOS/Material deceleration easing curve */
export const MOTION_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
export const MOTION_EXIT_EASE: [number, number, number, number] = [0.4, 0, 1, 1];

/** Crisp spring physics for gliding active tab indicators and pills */
export const SPRING_TAB_INDICATOR = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 34,
  mass: 0.85,
};

/** Subtle spring physics for modal sheets and floating cards */
export const SPRING_MODAL = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 32,
  mass: 0.9,
};

const BOTTOM_TAB_ORDER: Partial<Record<ActiveScreen, number>> = {
  dashboard: 0,
  consumers: 1,
  batch_submission: 2,
  history: 3,
  debug: 4,
};

const SCREEN_DEPTH: Record<ActiveScreen, number> = {
  landing: 0,
  login: 1,
  dashboard: 1,
  consumers: 1,
  batch_submission: 1,
  history: 1,
  debug: 1,
  consumer_details: 2,
  system_connection: 2,
  flutter_config: 2,
  token_setup: 2,
  audit_log: 2,
  meter_readers: 2,
  architecture_security: 2,
  reading_entry: 3,
  scan_meter: 3,
};

/**
 * Resolves the spatial mobile transition direction between two screens.
 * - Bottom tab switches slide laterally along the tab rail.
 * - Drilling deeper into details/forms pushes from the right; returning pops from the left.
 * - Camera scanner rises vertically like a native capture sheet.
 */
export function resolveScreenTransition(
  fromScreen: ActiveScreen | null | undefined,
  toScreen: ActiveScreen
): ScreenTransitionKind {
  if (!fromScreen || fromScreen === toScreen) {
    return 'fade';
  }

  if (toScreen === 'scan_meter') {
    return 'modal-up';
  }

  if (fromScreen === 'scan_meter') {
    return 'modal-down';
  }

  const fromTab = BOTTOM_TAB_ORDER[fromScreen];
  const toTab = BOTTOM_TAB_ORDER[toScreen];
  if (fromTab !== undefined && toTab !== undefined && fromTab !== toTab) {
    return toTab > fromTab ? 'tab-right' : 'tab-left';
  }

  const fromDepth = SCREEN_DEPTH[fromScreen] ?? 1;
  const toDepth = SCREEN_DEPTH[toScreen] ?? 1;
  if (toDepth > fromDepth) {
    return 'push';
  }
  if (toDepth < fromDepth) {
    return 'pop';
  }

  return 'fade';
}

export interface ScreenMotionSpec {
  initial: Record<string, number>;
  animate: Record<string, number>;
  exit: Record<string, number>;
  enterDuration: number;
  exitDuration: number;
}

/**
 * Returns strictly compositor-only (`transform`, `opacity`) keyframes for a screen transition.
 */
export function getScreenMotionSpec(
  kind: ScreenTransitionKind,
  reducedMotion: boolean
): ScreenMotionSpec {
  if (reducedMotion) {
    return {
      initial: { opacity: 1 },
      animate: { opacity: 1 },
      exit: { opacity: 1 },
      enterDuration: 0,
      exitDuration: 0,
    };
  }

  switch (kind) {
    case 'tab-right':
      return {
        initial: { opacity: 0, x: 22 },
        animate: { opacity: 1, x: 0 },
        exit: { opacity: 0, x: -16 },
        enterDuration: 0.21,
        exitDuration: 0.11,
      };
    case 'tab-left':
      return {
        initial: { opacity: 0, x: -22 },
        animate: { opacity: 1, x: 0 },
        exit: { opacity: 0, x: 16 },
        enterDuration: 0.21,
        exitDuration: 0.11,
      };
    case 'push':
      return {
        initial: { opacity: 0, x: 28, scale: 0.99 },
        animate: { opacity: 1, x: 0, scale: 1 },
        exit: { opacity: 0, x: -16, scale: 0.99 },
        enterDuration: 0.22,
        exitDuration: 0.11,
      };
    case 'pop':
      return {
        initial: { opacity: 0, x: -24, scale: 0.99 },
        animate: { opacity: 1, x: 0, scale: 1 },
        exit: { opacity: 0, x: 22, scale: 0.99 },
        enterDuration: 0.22,
        exitDuration: 0.11,
      };
    case 'modal-up':
      return {
        initial: { opacity: 0, y: 26, scale: 0.985 },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: { opacity: 0, y: 18, scale: 0.99 },
        enterDuration: 0.23,
        exitDuration: 0.12,
      };
    case 'modal-down':
      return {
        initial: { opacity: 0, scale: 0.985 },
        animate: { opacity: 1, scale: 1 },
        exit: { opacity: 0, y: 24, scale: 0.985 },
        enterDuration: 0.2,
        exitDuration: 0.12,
      };
    case 'fade':
    default:
      return {
        initial: { opacity: 0, y: 6 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -4 },
        enterDuration: 0.19,
        exitDuration: 0.1,
      };
  }
}
