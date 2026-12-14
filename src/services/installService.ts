/**
 * Install Detection, Progress Notification & Device Form Service
 * Detects installed PWA standalone mode, in-app WebViews that block downloads,
 * and sends mobile install completion notifications.
 */

import { useState, useEffect } from 'react';

const INSTALL_STORAGE_KEY = 'twd_app_installed_v1';
const INSTALL_EVENT_NAME = 'twd:app-install-status-changed';
export const INSTALL_NOTIFICATION_EVENT = 'twd:app-install-notification';

export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const hasCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return /android|iphone|ipad|ipod|mobile|phone|tablet|harmonyos|silk/i.test(ua) || hasCoarsePointer;
}

export function isIOSDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  return /iphone|ipad|ipod/i.test(ua);
}

/**
 * Detects restricted in-app WebViews (Messenger, Facebook, Instagram, Viber, TikTok, etc.)
 * where native PWA/WebAPK installation is blocked by the host app.
 */
export function isInAppBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  return /FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\/|MicroMessenger|BytedanceWebview|musical_ly|Viber|WhatsApp|Snapchat|; wv\)/i.test(
    ua
  );
}

/**
 * Checks native browser and environment signals to determine
 * if the application is currently running as an installed standalone mobile app.
 */
export function isAppInstalledOnDevice(): boolean {
  if (typeof window === 'undefined') return false;

  try {
    if ((window as any).__twdAppInstalled === true) {
      return true;
    }

    // 1. Standalone display mode (Android WebAPK, Chrome PWA, Samsung Internet, Edge)
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) {
      return true;
    }

    // 2. Fullscreen or minimal-ui PWA launch modes
    if (
      window.matchMedia &&
      (window.matchMedia('(display-mode: fullscreen)').matches ||
        window.matchMedia('(display-mode: minimal-ui)').matches)
    ) {
      return true;
    }

    // 3. iOS Safari standalone home screen flag
    if ((window.navigator as any).standalone === true) {
      return true;
    }

    // 4. Android TWA / WebAPK package referrer
    if (document.referrer && document.referrer.startsWith('android-app://')) {
      return true;
    }

    // 5. URL parameters injected by native WebAPK or launcher shortcut
    const searchParams = new URLSearchParams(window.location.search);
    if (
      searchParams.get('source') === 'pwa' ||
      searchParams.get('installed') === 'true' ||
      searchParams.get('mode') === 'standalone'
    ) {
      return true;
    }
  } catch (err) {
    console.warn('Could not determine install status:', err);
  }

  return false;
}

/**
 * Explicitly marks the application as installed/downloaded on this device.
 */
export function markAppAsInstalled(): void {
  if (typeof window === 'undefined') return;
  try {
    (window as any).__twdAppInstalled = true;
    localStorage.setItem(INSTALL_STORAGE_KEY, 'true');
    window.dispatchEvent(new CustomEvent(INSTALL_EVENT_NAME, { detail: { isInstalled: true } }));
  } catch (err) {
    console.warn('Error saving install flag:', err);
  }
}

/**
 * Resets the installation state for testing or if the user removed the app.
 */
export function resetAppInstallStatus(): void {
  if (typeof window === 'undefined') return;
  try {
    (window as any).__twdAppInstalled = false;
    localStorage.removeItem(INSTALL_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(INSTALL_EVENT_NAME, { detail: { isInstalled: false } }));
  } catch (err) {
    console.warn('Error resetting install flag:', err);
  }
}

/**
 * Verifies whether the PWA Service Worker is registered and active.
 */
export async function verifyServiceWorkerReady(timeoutMs = 3500): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }

  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing && (existing.active || existing.installing || existing.waiting)) {
      return true;
    }

    const regPromise = navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });

    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
    const reg = await Promise.race([regPromise, timeoutPromise]);
    return Boolean(reg);
  } catch {
    return false;
  }
}

/**
 * Triggers a clear mobile notification (OS Notification if granted + haptic feedback + in-app event)
 * so the field reader immediately knows the app finished downloading and installing.
 */
export async function notifyMobileAppDownloaded(): Promise<void> {
  if (typeof window === 'undefined') return;

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([80, 50, 120]);
    }
  } catch {}

  window.dispatchEvent(
    new CustomEvent(INSTALL_NOTIFICATION_EVENT, {
      detail: {
        title: 'Tagoloan Water District App Installed',
        message: 'Download complete. Open WDT Reader from your phone home screen anytime, even offline.',
      },
    })
  );

  try {
    if ('Notification' in window) {
      let permission = Notification.permission;
      if (permission === 'default') {
        permission = await Notification.requestPermission().catch(() => 'denied' as NotificationPermission);
      }
      if (permission === 'granted') {
        const reg =
          ('serviceWorker' in navigator && (await navigator.serviceWorker.getRegistration('/'))) ||
          ('serviceWorker' in navigator && (await navigator.serviceWorker.ready.catch(() => null)));

        const title = 'Tagoloan Water District Installed';
        const options: NotificationOptions = {
          body: 'Mobile app downloaded and ready on your home screen for offline meter reading.',
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: 'twd-app-installed',
        };

        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, options);
        } else {
          new Notification(title, options);
        }
      }
    }
  } catch {
    // Non-fatal fallback: in-app toast event already fired above
  }
}

/**
 * React hook to listen for installation status changes and native browser events.
 */
export function useDeviceInstallStatus(): {
  isInstalled: boolean;
  markAsInstalled: () => void;
  resetInstallStatus: () => void;
} {
  const [isInstalled, setIsInstalled] = useState<boolean>(() => isAppInstalledOnDevice());

  useEffect(() => {
    setIsInstalled(isAppInstalledOnDevice());

    const handleAppInstalled = () => {
      markAppAsInstalled();
      setIsInstalled(true);
    };

    const mediaQuery = window.matchMedia ? window.matchMedia('(display-mode: standalone)') : null;
    const handleMediaChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        markAppAsInstalled();
        setIsInstalled(true);
      }
    };

    const handleCustomInstallEvent = (e: any) => {
      setIsInstalled(e.detail?.isInstalled ?? isAppInstalledOnDevice());
    };

    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('twd:native-app-installed', handleAppInstalled);
    window.addEventListener(INSTALL_EVENT_NAME as any, handleCustomInstallEvent);

    if (mediaQuery && mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleMediaChange);
    } else if (mediaQuery && (mediaQuery as any).addListener) {
      (mediaQuery as any).addListener(handleMediaChange);
    }

    return () => {
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('twd:native-app-installed', handleAppInstalled);
      window.removeEventListener(INSTALL_EVENT_NAME as any, handleCustomInstallEvent);
      if (mediaQuery && mediaQuery.removeEventListener) {
        mediaQuery.removeEventListener('change', handleMediaChange);
      } else if (mediaQuery && (mediaQuery as any).removeListener) {
        (mediaQuery as any).removeListener(handleMediaChange);
      }
    };
  }, []);

  return {
    isInstalled,
    markAsInstalled: markAppAsInstalled,
    resetInstallStatus: resetAppInstallStatus,
  };
}
