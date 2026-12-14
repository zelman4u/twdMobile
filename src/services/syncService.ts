import { Consumer, MeterReading, SyncState } from '../types';
import { DatabaseHelper } from './databaseHelper';
import { LoggerService } from './loggerService';
import { universalApiFetch, getApiEndpoint } from './apiConfig';
import { WebSocketService } from './websocketService';
import { resolveEffectiveOnlineState } from '../utils/offlinePolicy';
import { isConsumerInAssignedAreas, isValidatedForFieldReading, isConsumerAccountIssued, parseReadingTimestamp, extractReaderRoutes } from '../constants/routes';

export class SyncService {
  private static timerId: any = null;
  private static activeRoutes: string[] = [];
  private static activeReaderId: string = '';
  private static activeReaderUsername: string = '';
  private static syncState: SyncState = {
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    isSimulatedOffline: false,
    lastSyncTime: null,
    syncInProgress: false,
    pendingCount: 0,
    autoSyncInterval: 30, // 30 seconds default
    autoSyncEnabled: true,
    lastSyncMessage: 'Ready',
    failedCount: 0,
  };

  private static listeners: Array<(state: SyncState) => void> = [];

  static init() {
    if (typeof window !== 'undefined') {
      const storedSimulated = window.localStorage?.getItem('twd_simulated_offline') === 'true';
      const isNavOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
      this.syncState.isSimulatedOffline = storedSimulated;
      this.syncState.isOnline = storedSimulated ? false : isNavOnline;
      this.syncState.lastSyncMessage = !this.syncState.isOnline ? 'Field Offline Mode active' : 'Connected to Central Server';

      window.addEventListener('online', () => {
        const isStillSimulated = window.localStorage?.getItem('twd_simulated_offline') === 'true';
        const effectiveOnline = resolveEffectiveOnlineState(true, isStillSimulated);
        this.updateState({
          isOnline: effectiveOnline,
          lastSyncMessage: effectiveOnline
            ? 'Back online — syncing queued readings...'
            : 'Field Offline Mode active',
        });
        if (effectiveOnline) {
          this.syncNow(false);
        }
      });
      window.addEventListener('offline', () => {
        this.updateState({ isOnline: false, lastSyncMessage: 'Offline mode active. Readings queued locally on device.' });
      });
    }

    this.startAutoSyncTimer();
    this.refreshPendingCount();
  }

  static setActiveRoutes(routes: string[]) {
    this.activeRoutes = Array.isArray(routes)
      ? routes.map((r) => String(r || '').trim()).filter(Boolean)
      : [];
    this.refreshPendingCount();
  }

  static setActiveReader(reader: { id?: string; username?: string; assignedRoutes?: string[]; zone?: string } | null) {
    if (reader) {
      this.activeReaderId = reader.id || '';
      this.activeReaderUsername = reader.username || '';
      const resolvedRoutes = extractReaderRoutes(reader);
      this.activeRoutes = resolvedRoutes;
    } else {
      this.activeReaderId = '';
      this.activeReaderUsername = '';
      this.activeRoutes = [];
    }
    this.refreshPendingCount();
  }

  static getActiveRoutes(): string[] {
    return [...this.activeRoutes];
  }

  static subscribe(listener: (state: SyncState) => void): () => void {
    this.listeners.push(listener);
    listener({ ...this.syncState });
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private static notify() {
    const copy = { ...this.syncState };
    this.listeners.forEach((l) => l(copy));
  }

  private static updateState(partial: Partial<SyncState>) {
    this.syncState = { ...this.syncState, ...partial };
    this.notify();
  }

  static getState(): SyncState {
    return { ...this.syncState };
  }

  static getSyncState(): SyncState {
    return this.getState();
  }

  static performSync(): Promise<any> {
    return this.syncNow(false);
  }

  /**
   * Synchronizes local and remote meter reader accounts
   */
  static async syncReaders(): Promise<any[]> {
    try {
      const localReaders = await DatabaseHelper.getLocalReaders();
      const pendingLocals = localReaders.filter((r: any) => Boolean(r?.pendingCentralSync));

      // Push pending offline registrations if any, otherwise query authoritative list cleanly via GET
      const res = pendingLocals.length > 0
        ? await universalApiFetch('/api/readers/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ readers: pendingLocals }),
          })
        : await universalApiFetch('/api/readers', {
            headers: { 'Accept': 'application/json' },
          });

      if (res.ok) {
        const text = await res.text();
        if (text) {
          const data = JSON.parse(text);
          if (!data?.isOfflineFallback) {
            const serverReaders = data?.readers || data?.staff || data?.data;
            if (Array.isArray(serverReaders)) {
              return await DatabaseHelper.replaceLocalReaders(serverReaders);
            }
          }
        }
      }
    } catch {
      // Fall back to local readers
    }
    return DatabaseHelper.getLocalReaders();
  }

  /**
   * Submits a single meter reading directly to the Central Admin Dashboard for approval
   * If offline or in simulated offline mode, saves directly to local IndexedDB/SQLite queue without blocking.
   */
  static async submitSingleReading(reading: MeterReading): Promise<{
    success: boolean;
    centralForwarded?: boolean;
    isOfflineSaved?: boolean;
    message: string;
    reading?: any;
  }> {
    const nowIso = new Date().toISOString();
    const readingPayload: MeterReading & Record<string, any> = {
      ...reading,
      accountNumber: reading.accountNumber,
      meterNumber: reading.meterNumber || reading.meterSerial,
      meterSerial: reading.meterSerial || reading.meterNumber,
      presentReading: reading.currentReading,
      currentReading: reading.currentReading,
      previousReading: reading.previousReading,
      consumption: reading.consumption,
      readerId: reading.readerId,
      readerName: reading.readerName,
      meterReaderName: reading.readerName,
      route: reading.barangay || reading.routeCode || 'Poblacion',
      barangay: reading.barangay,
      readingDate: reading.readingDate,
      submittedAt: nowIso,
      billingPeriod: new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      coordinates: reading.gpsCoordinates
        ? { latitude: reading.gpsCoordinates.lat, longitude: reading.gpsCoordinates.lng, lat: reading.gpsCoordinates.lat, lng: reading.gpsCoordinates.lng }
        : undefined,
      photoUrl: reading.photoUrl,
      remarks: reading.remarks,
      notes: reading.remarks || 'Submitted via Tagoloan Mobile Field Terminal',
      meterCondition: reading.meterCondition || 'NORMAL',
      status: 'PENDING_SYNC',
      approvalStatus: 'pending_approval',
    };

    const isOffline = !this.syncState.isOnline || 
      (typeof navigator !== 'undefined' && !navigator.onLine) || 
      this.syncState.isSimulatedOffline;

    // 1. Direct Offline Save: If field reader is offline, queue directly into local database
    if (isOffline) {
      await DatabaseHelper.saveReading(readingPayload);
      await this.refreshPendingCount();
      await LoggerService.log(
        'READING_SAVED_OFFLINE',
        `Meter reading for Account #${reading.accountNumber} saved in offline queue (Pending Sync with Admin).`
      );
      return {
        success: true,
        centralForwarded: false,
        isOfflineSaved: true,
        message: 'Saved offline on device. Queued for automatic upload when connection returns.',
        reading: readingPayload,
      };
    }

    // 2. Online Transmission
    try {
      const res = await universalApiFetch('/api/readings/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          ...readingPayload,
          readings: [readingPayload],
        }),
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        // If API returned synthetic offline fallback
        if (data?.isOfflineFallback) {
          await DatabaseHelper.saveReading(readingPayload);
          await this.refreshPendingCount();
          return {
            success: true,
            centralForwarded: false,
            isOfflineSaved: true,
            message: 'Saved offline on device. Queued for automatic upload when connection returns.',
            reading: readingPayload,
          };
        }

        const centralConfirmed = data?.centralForwarded === true;
        await DatabaseHelper.saveReading({
          ...reading,
          status: centralConfirmed ? 'SYNCED' : 'PENDING_SYNC',
          approvalStatus: 'pending_approval',
          syncTimestamp: centralConfirmed ? nowIso : undefined,
        });
        await this.refreshPendingCount();
        await LoggerService.log(
          centralConfirmed ? 'READING_DISPATCHED_ADMIN' : 'READING_QUEUED_CENTRAL_RETRY',
          centralConfirmed
            ? `Dispatched reading for Account #${reading.accountNumber} to Central Admin Dashboard for supervisor approval.`
            : `Saved reading for Account #${reading.accountNumber} on mobile gateway; queued for Central Admin retry.`
        );
        return {
          success: true,
          centralForwarded: centralConfirmed,
          isOfflineSaved: false,
          message: centralConfirmed
            ? 'Reading submitted to Central Admin Dashboard. Status: Pending Approval.'
            : 'Saved on mobile gateway. Retrying delivery to Central Admin Approval queue automatically.',
          reading: data.reading || readingPayload,
        };
      } else {
        // Server returned non-ok, safely queue locally
        await DatabaseHelper.saveReading(readingPayload);
        await this.refreshPendingCount();
        return {
          success: true,
          centralForwarded: false,
          isOfflineSaved: true,
          message: 'Server unreachable: Saved to local offline queue.',
          reading: readingPayload,
        };
      }
    } catch {
      // Safe fallback: queue reading locally in IndexedDB
      await DatabaseHelper.saveReading(readingPayload);
      await this.refreshPendingCount();
      return {
        success: true,
        centralForwarded: false,
        isOfflineSaved: true,
        message: 'Saved offline on device. Queued for automatic upload when connection returns.',
        reading: readingPayload,
      };
    }
  }

  static startAutoSync() {
    this.toggleAutoSync(true);
  }

  static stopAutoSync() {
    this.toggleAutoSync(false);
  }

  static setSimulatedOffline(offline: boolean) {
    const navOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    const effectiveOnline = resolveEffectiveOnlineState(navOnline, offline);

    this.syncState.isSimulatedOffline = offline;
    this.syncState.isOnline = effectiveOnline;
    this.syncState.lastSyncMessage = offline
      ? 'Field Offline Mode active. Readings queued locally.'
      : effectiveOnline
      ? 'Back online — syncing queued readings...'
      : 'Device offline. Waiting for network connection.';

    if (typeof window !== 'undefined') {
      window.localStorage?.setItem('twd_simulated_offline', offline ? 'true' : 'false');
    }

    WebSocketService.setOfflineMode(offline || !effectiveOnline);
    this.notify();

    LoggerService.log(
      'CONNECTIVITY_MODE_CHANGED',
      `Field reader switched connection mode to: ${offline ? 'SIMULATED OFFLINE' : 'ONLINE'}`
    );

    if (!offline && effectiveOnline) {
      this.syncNow(false);
    }
  }

  static setAutoSyncInterval(seconds: number) {
    this.syncState.autoSyncInterval = seconds;
    this.startAutoSyncTimer();
    this.notify();
    LoggerService.log('SYNC_INTERVAL_CHANGED', `Background sync frequency updated to ${seconds}s`);
  }

  static toggleAutoSync(enabled: boolean) {
    this.syncState.autoSyncEnabled = enabled;
    if (enabled) {
      this.startAutoSyncTimer();
    } else if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.notify();
  }

  private static startAutoSyncTimer() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (!this.syncState.autoSyncEnabled) return;

    this.timerId = setInterval(() => {
      if (this.syncState.isOnline && !this.syncState.syncInProgress) {
        this.syncNow(true);
      }
    }, this.syncState.autoSyncInterval * 1000);
  }

  private static async getScopedPendingCount(): Promise<number> {
    if (this.activeRoutes.length > 0) {
      const scopedReadings = await DatabaseHelper.getReadingsForReader(this.activeRoutes);
      return scopedReadings.filter((r) => r.status === 'PENDING_SYNC').length;
    }
    const pending = await DatabaseHelper.getPendingReadings();
    return pending.length;
  }

  static async refreshPendingCount(): Promise<number> {
    try {
      const count = await this.getScopedPendingCount();
      this.updateState({ pendingCount: count });
      return count;
    } catch {
      return 0;
    }
  }

  /**
   * Main sync method - Pushes pending field readings and pulls latest consumers
   */
  static async syncNow(isBackground: boolean = false): Promise<{
    success: boolean;
    syncedReadingsCount: number;
    pulledConsumersCount: number;
    message: string;
  }> {
    if (this.syncState.syncInProgress) {
      return {
        success: false,
        syncedReadingsCount: 0,
        pulledConsumersCount: 0,
        message: 'Sync already in progress',
      };
    }

    if (!this.syncState.isOnline) {
      if (!isBackground) {
        this.updateState({
          lastSyncMessage: 'Offline: Data queued locally in device SQLite/IndexedDB.',
        });
      }
      return {
        success: false,
        syncedReadingsCount: 0,
        pulledConsumersCount: 0,
        message: 'Device is offline. Queued locally.',
      };
    }

    const pendingAtStart = await DatabaseHelper.getPendingReadings().catch(() => []);
    const shouldShowSyncPulse = !isBackground || pendingAtStart.length > 0;

    if (shouldShowSyncPulse) {
      this.updateState({
        syncInProgress: true,
        lastSyncMessage: pendingAtStart.length > 0
          ? `Uploading ${pendingAtStart.length} reading${pendingAtStart.length === 1 ? '' : 's'}...`
          : 'Connecting to central office...',
      });
    }

    let uploadedCount = 0;
    let pulledCount = 0;

    const safeParseJson = async (res: Response): Promise<any> => {
      try {
        const contentType = res.headers?.get('content-type') || '';
        if (!contentType.includes('application/json') && !contentType.includes('text/json')) {
          return null;
        }
        const text = await res.text();
        if (!text) return null;
        const trimmed = text.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          return JSON.parse(trimmed);
        }
        return null;
      } catch {
        return null;
      }
    };

    try {
      // 1. Get pending readings from local storage
      const pendingReadings = pendingAtStart.length > 0 ? pendingAtStart : await DatabaseHelper.getPendingReadings();
      const batchId = `BATCH-WDT-${Date.now()}`;

      if (pendingReadings.length > 0) {
        if (!this.syncState.syncInProgress) {
          this.updateState({
            syncInProgress: true,
            lastSyncMessage: `Uploading ${pendingReadings.length} readings...`,
          });
        }
        try {
          const uploadRes = await universalApiFetch('/api/readings/batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({
              readings: pendingReadings,
              batchId,
              readerId: this.activeReaderId || 'WDT-FIELD',
            }),
          });

          if (uploadRes.ok) {
            const resData = await safeParseJson(uploadRes);
            if (
              resData &&
              !resData.isOfflineFallback &&
              resData.centralForwarded !== false &&
              (resData.success || resData.processedCount || resData.count || (resData.syncedIds && resData.syncedIds.length > 0))
            ) {
              const syncedIds = (resData.syncedIds && Array.isArray(resData.syncedIds) && resData.syncedIds.length > 0)
                ? resData.syncedIds
                : pendingReadings.map((r) => r.id);
              const syncTimestamp = new Date().toISOString();
              await DatabaseHelper.updateReadingsStatus(syncedIds, 'SYNCED', batchId, syncTimestamp);
              uploadedCount = pendingReadings.length;
              await LoggerService.log(
                'BATCH_SYNC_SUCCESS',
                `Successfully uploaded batch ${batchId} containing ${uploadedCount} meter readings to WDT server`
              );
            }
          }
        } catch (uploadErr) {
          // Readings safely queued locally
        }
      }

      // 2. Pull latest consumers (strictly for active meter reader's assigned coverage areas)
      if (this.activeRoutes.length > 0) {
        if (shouldShowSyncPulse) {
          this.updateState({ lastSyncMessage: 'Downloading assigned consumer records...' });
        }
        try {
          const params = new URLSearchParams();
          params.append('zones', this.activeRoutes.join(','));
          if (this.activeReaderId) {
            params.append('readerId', this.activeReaderId);
          }
          if (this.activeReaderUsername) {
            params.append('username', this.activeReaderUsername);
          }
          // Pull complete operational statuses (active + deactivated) for assigned route so local offline cache reflects admin deactivations
          params.append('includeInactive', 'true');

          const consumerQuery = `?${params.toString()}`;
          const consumerRes = await universalApiFetch(`/api/consumers${consumerQuery}`, {
            headers: { 
              'Accept': 'application/json',
              ...(this.activeReaderId ? { 'x-reader-id': this.activeReaderId } : {}),
              'x-assigned-routes': this.activeRoutes.join(','),
            },
          });
          if (consumerRes.ok) {
            const consumerData = await safeParseJson(consumerRes);
            const rawConsumers = consumerData?.consumers || consumerData?.data;
            if (rawConsumers && Array.isArray(rawConsumers)) {
              // Strictly enforce Admin ID Issuance Gate AND assigned-area isolation on the client too
              const issuedConsumers = rawConsumers.filter(
                (c: Consumer) =>
                  isConsumerAccountIssued(c) &&
                  isConsumerInAssignedAreas(c, this.activeRoutes)
              );

              // Merge with local reading flags so consumers never lose track of present readings
              const localReadings = await DatabaseHelper.getAllReadings();
              const currentMonthPrefix = new Date().toISOString().slice(0, 7);
              const sortedLocal = [...localReadings].sort((a, b) => {
                const timeA = parseReadingTimestamp(a);
                const timeB = parseReadingTimestamp(b);
                if (timeB !== timeA) return timeB - timeA;
                return (a.id || '').localeCompare(b.id || '');
              });

              const enrichedConsumers: Consumer[] = issuedConsumers.map((c: Consumer) => {
                const currentCycleReading = sortedLocal.find((r) => {
                  if (r.approvalStatus === 'rejected' || r.status === 'REJECTED') return false;
                  if (String(r.id || '').startsWith('READ-HIST-')) return false;

                  const matchesAccount =
                    r.consumerId === c.id ||
                    (Boolean(r.accountNumber) &&
                      Boolean(c.accountNumber) &&
                      r.accountNumber.trim().toLowerCase() === c.accountNumber.trim().toLowerCase());
                  if (!matchesAccount) return false;

                  const isPending =
                    r.approvalStatus === 'pending_approval' ||
                    r.status === 'PENDING_SYNC';
                  if (isPending) return true;

                  const isApproved = r.status === 'APPROVED' || r.approvalStatus === 'approved';
                  if (!isApproved) return false;

                  if (c.currentMonthReading?.id && r.id === c.currentMonthReading.id) {
                    return true;
                  }
                  if (c.isReadThisMonth) {
                    return true;
                  }
                  if (String(r.readingDate || '').startsWith(currentMonthPrefix)) {
                    return true;
                  }
                  return false;
                });

                const mergedPrev = currentCycleReading?.previousReading !== undefined
                  ? Math.max(Number(c.previousReading || 0), Number(currentCycleReading.previousReading))
                  : Number(c.previousReading || 0);

                return {
                  ...c,
                  previousReading: mergedPrev,
                  isReadThisMonth: !!currentCycleReading,
                  currentMonthReading: currentCycleReading,
                };
              });

              await DatabaseHelper.saveConsumers(enrichedConsumers);
              const routeConsumers = enrichedConsumers.filter(isValidatedForFieldReading);
              pulledCount = routeConsumers.length;
            }
          }
        } catch (pullErr) {
          // Consumer records remain intact in local SQLite / IndexedDB
        }
      }

      // 3. Authoritative Meter Reader Account Synchronization
      try {
        await this.syncReaders();
      } catch (readerSyncErr) {
        // Local reader accounts remain safe
      }

      // 4. Synchronize Admin Reading Approvals from Central Server (scoped to active reader's assigned routes)
      if (this.activeRoutes.length > 0) {
        try {
          const readingParams = new URLSearchParams();
          readingParams.append('zones', this.activeRoutes.join(','));
          const readingsRes = await universalApiFetch(`/api/readings?${readingParams.toString()}`, {
            headers: {
              'Accept': 'application/json',
              'x-assigned-routes': this.activeRoutes.join(','),
            },
          });
          if (readingsRes.ok) {
            const readingsData = await safeParseJson(readingsRes);
            const sReadings: any[] = readingsData?.readings || readingsData?.data || [];
            if (Array.isArray(sReadings) && sReadings.length > 0) {
              const routeConsumers = await DatabaseHelper.getAllConsumersForRoute(this.activeRoutes);
              const routeAccSet = new Set(
                routeConsumers.map((c) => (c.accountNumber || '').trim().toLowerCase()).filter(Boolean)
              );

              const scopedServerReadings = sReadings.filter((sr) => {
                const srArea = sr.barangay || sr.route || '';
                const accKey = (sr.accountNumber || '').trim().toLowerCase();
                return srArea
                  ? isConsumerInAssignedAreas({ barangay: srArea, routeCode: sr.routeCode }, this.activeRoutes)
                  : accKey
                  ? routeAccSet.has(accKey)
                  : false;
              });

              if (scopedServerReadings.length > 0) {
                await DatabaseHelper.reconcileCentralReadings(scopedServerReadings);
              }
            }
          }
        } catch {
          // Reading approvals sync safe
        }
      }

      const pendingAfterCount = await this.getScopedPendingCount();

      const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

      const syncSummary = uploadedCount > 0 || pulledCount > 0
        ? `Synced ${timeStr} (${uploadedCount} uploaded, ${pulledCount} active consumers)`
        : `Local database verified at ${timeStr} (Offline-ready)`;

      if (shouldShowSyncPulse || uploadedCount > 0 || pendingAfterCount !== this.syncState.pendingCount) {
        this.updateState({
          syncInProgress: false,
          lastSyncTime: new Date().toISOString(),
          pendingCount: pendingAfterCount,
          lastSyncMessage: syncSummary,
          failedCount: 0,
        });
      }

      return {
        success: true,
        syncedReadingsCount: uploadedCount,
        pulledConsumersCount: pulledCount,
        message: syncSummary,
      };
    } catch (error: any) {
      const pendingAfterCount = await this.getScopedPendingCount().catch(() => 0);
      const cleanMsg = 'Local database synchronized (Offline queue ready)';

      if (shouldShowSyncPulse || pendingAfterCount !== this.syncState.pendingCount) {
        this.updateState({
          syncInProgress: false,
          lastSyncMessage: cleanMsg,
          pendingCount: pendingAfterCount,
          failedCount: this.syncState.failedCount + 1,
        });
      }

      return {
        success: false,
        syncedReadingsCount: 0,
        pulledConsumersCount: 0,
        message: cleanMsg,
      };
    }
  }
}
