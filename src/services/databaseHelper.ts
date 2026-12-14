import { Consumer, MeterReading, AuditLog, AppConfig, StaffUser, ReaderAccount, ReaderStatus, ConnectionStatus, WaterMeterStatus } from '../types';
import { universalApiFetch, getApiEndpoint } from './apiConfig';
import { INITIAL_CONSUMERS as FULL_SEED_CONSUMERS, INITIAL_READERS } from '../data/seedData';
import { SEED_HISTORICAL_READINGS } from '../data/seedReadings';
import { isConsumerInAssignedAreas, isValidatedForFieldReading, parseReadingTimestamp, extractReaderRoutes } from '../constants/routes';
import { matchConsumerByTagStrict } from '../utils/scanConsensus';

const DB_NAME = 'WDT_MeterReader_DB_v2';
const DB_VERSION = 2;

export class DatabaseHelper {
  private static dbPromise: Promise<IDBDatabase> | null = null;

  private static getDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;

        // Consumers Store
        let consumerStore: IDBObjectStore;
        if (!db.objectStoreNames.contains('consumers')) {
          consumerStore = db.createObjectStore('consumers', { keyPath: 'id' });
          consumerStore.createIndex('accountNumber', 'accountNumber', { unique: false });
          consumerStore.createIndex('meterSerial', 'meterSerial', { unique: false });
          consumerStore.createIndex('barangay', 'barangay', { unique: false });
          consumerStore.createIndex('routeCode', 'routeCode', { unique: false });
        } else {
          consumerStore = (event.target as IDBOpenDBRequest).transaction!.objectStore('consumers');
          if (consumerStore.indexNames.contains('accountNumber')) {
            consumerStore.deleteIndex('accountNumber');
          }
          consumerStore.createIndex('accountNumber', 'accountNumber', { unique: false });
        }

        // Meter Readings Store
        if (!db.objectStoreNames.contains('readings')) {
          const readingStore = db.createObjectStore('readings', { keyPath: 'id' });
          readingStore.createIndex('consumerId', 'consumerId', { unique: false });
          readingStore.createIndex('accountNumber', 'accountNumber', { unique: false });
          readingStore.createIndex('status', 'status', { unique: false });
          readingStore.createIndex('readingDate', 'readingDate', { unique: false });
        }

        // Audit Logs Store
        if (!db.objectStoreNames.contains('audit_logs')) {
          const logStore = db.createObjectStore('audit_logs', { keyPath: 'id' });
          logStore.createIndex('timestamp', 'timestamp', { unique: false });
        }

        // Config & Key-Value Store
        if (!db.objectStoreNames.contains('keyval')) {
          db.createObjectStore('keyval', { keyPath: 'key' });
        }
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onerror = () => {
        console.error('IndexedDB open error:', request.error);
        reject(request.error || new Error('Failed to open IndexedDB database'));
      };
    });

    return this.dbPromise;
  }

  // Consumers Operations
  static async saveConsumers(consumers: Consumer[]): Promise<void> {
    if (!consumers || consumers.length === 0) return;
    const db = await this.getDB();

    return new Promise((resolve) => {
      try {
        const tx = db.transaction('consumers', 'readwrite');
        const store = tx.objectStore('consumers');

        // Deduplicate incoming batch by account number and id
        const deduplicatedMap = new Map<string, Consumer>();
        for (const c of consumers) {
          if (!c) continue;
          const acc = (c.accountNumber || '').trim();
          const key = acc ? `acc:${acc.toLowerCase()}` : `id:${c.id || Math.random()}`;
          const existing = deduplicatedMap.get(key);
          if (existing) {
            deduplicatedMap.set(key, { ...existing, ...c });
          } else {
            deduplicatedMap.set(key, c);
          }
        }
        const uniqueConsumers = Array.from(deduplicatedMap.values());

        // Read existing records to match existing IDs if account number already exists
        const getAllReq = store.getAll();
        getAllReq.onsuccess = () => {
          const existingList: Consumer[] = getAllReq.result || [];
          const accToExistingId = new Map<string, string>();
          existingList.forEach((ec) => {
            if (ec.accountNumber && ec.accountNumber.trim()) {
              accToExistingId.set(ec.accountNumber.trim().toLowerCase(), ec.id);
            }
          });

          uniqueConsumers.forEach((consumer, idx) => {
            const acc = (consumer.accountNumber || '').trim();
            const meter = (consumer.meterNumber || consumer.meterSerial || '').trim();
            const existingId = acc ? accToExistingId.get(acc.toLowerCase()) : undefined;
            const id = existingId || consumer.id || (acc ? `WDT-ACC-${acc.replace(/[^a-zA-Z0-9]/g, '')}` : `WDT-APP-${Date.now()}-${idx}`);

            const normalized: Consumer = {
              ...consumer,
              id,
              accountNumber: acc,
              meterSerial: meter,
              meterNumber: meter,
              category: consumer.category || (consumer as any).consumerType || 'Residential',
              consumerType: (consumer as any).consumerType || consumer.category || 'Residential',
              routeCode: consumer.routeCode || (consumer as any).sitioZone || consumer.barangay || 'Poblacion',
              previousReading: Number(consumer.previousReading || 0),
              previousReadingDate: consumer.previousReadingDate || (consumer as any).lastReadingDate || '2026-10-25',
              previousConsumption: consumer.previousConsumption !== undefined 
                ? Number(consumer.previousConsumption) 
                : (consumer.previousReading > 0 ? Math.min(25, Number(consumer.previousReading)) : 15),
              averageConsumption: Number(consumer.averageConsumption || 18),
              rateCode: consumer.rateCode || 'RES-01',
              status: consumer.status || 'Active',
              lastSyncDate: new Date().toISOString(),
            };

            try {
              store.put(normalized);
            } catch (putErr) {
              console.warn('Could not put consumer:', normalized.id, putErr);
            }
          });
        };

        getAllReq.onerror = () => {
          // Direct fallback if getAll fails
          uniqueConsumers.forEach((consumer, idx) => {
            const acc = (consumer.accountNumber || '').trim();
            const meter = (consumer.meterNumber || consumer.meterSerial || '').trim();
            const id = consumer.id || (acc ? `WDT-ACC-${acc.replace(/[^a-zA-Z0-9]/g, '')}` : `WDT-APP-${Date.now()}-${idx}`);
            const normalized: Consumer = {
              ...consumer,
              id,
              accountNumber: acc,
              meterSerial: meter,
              meterNumber: meter,
              category: consumer.category || 'Residential',
              previousReading: Number(consumer.previousReading || 0),
              lastSyncDate: new Date().toISOString(),
            };
            store.put(normalized);
          });
        };

        tx.oncomplete = () => resolve();
        tx.onerror = (e) => {
          console.warn('saveConsumers transaction completed with notice:', tx.error, e);
          resolve();
        };
        tx.onabort = () => {
          console.warn('saveConsumers transaction aborted gracefully:', tx.error);
          resolve();
        };
      } catch (err) {
        console.warn('saveConsumers caught exception:', err);
        resolve();
      }
    });
  }

  static async getAllConsumers(): Promise<Consumer[]> {
    const db = await this.getDB();
    const [rawConsumers, allReadings] = await Promise.all([
      new Promise<Consumer[]>((resolve, reject) => {
        const tx = db.transaction('consumers', 'readonly');
        const store = tx.objectStore('consumers');
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error || new Error('Failed to load consumers'));
      }),
      new Promise<MeterReading[]>((resolve, reject) => {
        const tx = db.transaction('readings', 'readonly');
        const store = tx.objectStore('readings');
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error || new Error('Failed to load readings'));
      }),
    ]);

    // Sort readings newest first using robust epoch timestamp parsing
    const sortedReadings = [...allReadings].sort((a, b) => {
      const timeA = parseReadingTimestamp(a);
      const timeB = parseReadingTimestamp(b);
      if (timeB !== timeA) return timeB - timeA;
      return (a.accountNumber || a.id || '').localeCompare(b.accountNumber || b.id || '');
    });

    // Deduplicate consumers by accountNumber to guarantee no duplicate name display in mobile
    const seenAccounts = new Set<string>();
    const uniqueConsumers: Consumer[] = [];
    rawConsumers.forEach((c) => {
      const accKey = (c.accountNumber || '').trim().toLowerCase() || (c.id || '').trim().toLowerCase();
      if (!seenAccounts.has(accKey)) {
        seenAccounts.add(accKey);
        uniqueConsumers.push(c);
      }
    });

    return uniqueConsumers.map((consumer) => {
      const accountReadings = sortedReadings.filter((r) => {
        const matchesId = Boolean(r.consumerId && consumer.id && r.consumerId === consumer.id);
        const matchesAcc = Boolean(
          r.accountNumber &&
            consumer.accountNumber &&
            r.accountNumber.trim().toLowerCase() === consumer.accountNumber.trim().toLowerCase()
        );
        return matchesId || matchesAcc;
      });

      const nonRejectedReadings = accountReadings.filter(
        (r) => r.approvalStatus !== 'rejected' && r.status !== 'REJECTED'
      );
      const nonSeedReadings = nonRejectedReadings.filter(
        (r) => !String(r.id || '').startsWith('READ-HIST-')
      );
      const latestRealReading = nonSeedReadings[0];
      const currentMonthPrefix = new Date().toISOString().slice(0, 7);

      // Determine whether this consumer has a reading for the active cycle:
      // 1. Any pending reading (pending_approval / PENDING_SYNC)
      // 2. Reading explicitly referenced by consumer.currentMonthReading (non-historical)
      // 3. Consumer marked isReadThisMonth with a non-historical approved reading
      // 4. Non-historical approved reading from the current billing month (YYYY-MM)
      // Never treat READ-HIST-* past-cycle seed rows as active current-month readings.
      const currentReading = nonSeedReadings.find((r) => {
        const isPending =
          r.approvalStatus === 'pending_approval' ||
          r.status === 'PENDING_SYNC';
        if (isPending) return true;

        const isApproved = r.status === 'APPROVED' || r.approvalStatus === 'approved';
        if (!isApproved) return false;

        if (consumer.currentMonthReading?.id && r.id === consumer.currentMonthReading.id) {
          return true;
        }

        if (consumer.isReadThisMonth) {
          return true;
        }

        if (String(r.readingDate || '').startsWith(currentMonthPrefix)) {
          return true;
        }

        return false;
      });

      if (currentReading) {
        const effectiveBaseline =
          currentReading.previousReading !== undefined
            ? currentReading.previousReading
            : Number(consumer.previousReading || 0);
        return {
          ...consumer,
          previousReading: Math.max(Number(consumer.previousReading || 0), effectiveBaseline),
          isReadThisMonth: true,
          currentMonthReading: currentReading,
        };
      }

      if (latestRealReading && latestRealReading.currentReading > Number(consumer.previousReading || 0)) {
        return {
          ...consumer,
          previousReading: latestRealReading.currentReading,
        };
      }

      return consumer;
    });
  }

  /**
   * Returns only active, officially validated consumers available for field meter readings.
   * Consumers that have been deactivated or whose water meter status is not active (e.g. damaged, maintenance)
   * are strictly excluded.
   */
  static async getConsumersForReader(routes?: string[] | string | null): Promise<Consumer[]> {
    const normalizedRoutes = Array.isArray(routes)
      ? routes.map((r) => String(r || '').trim()).filter(Boolean)
      : typeof routes === 'string'
      ? routes.split(/[,;|/]+/).map((r) => r.trim()).filter(Boolean)
      : [];

    if (normalizedRoutes.length === 0) {
      return [];
    }

    const all = await this.getAllConsumers();
    return all.filter((c) => isValidatedForFieldReading(c) && isConsumerInAssignedAreas(c, normalizedRoutes));
  }

  /**
   * Returns all consumer records on the assigned route (both active and deactivated/excluded).
   * Useful for viewing status breakdowns or understanding why certain meters are locked.
   */
  static async getAllConsumersForRoute(routes?: string[] | string | null): Promise<Consumer[]> {
    const normalizedRoutes = Array.isArray(routes)
      ? routes.map((r) => String(r || '').trim()).filter(Boolean)
      : typeof routes === 'string'
      ? routes.split(/[,;|/]+/).map((r) => r.trim()).filter(Boolean)
      : [];

    if (normalizedRoutes.length === 0) return [];

    const all = await this.getAllConsumers();
    return all.filter((c) => isConsumerInAssignedAreas(c, normalizedRoutes));
  }

  /**
   * Returns deactivated or disabled consumers on the assigned route.
   */
  static async getDeactivatedConsumersForReader(routes?: string[] | string | null): Promise<Consumer[]> {
    const normalizedRoutes = Array.isArray(routes)
      ? routes.map((r) => String(r || '').trim()).filter(Boolean)
      : typeof routes === 'string'
      ? routes.split(/[,;|/]+/).map((r) => r.trim()).filter(Boolean)
      : [];

    if (normalizedRoutes.length === 0) return [];

    const all = await this.getAllConsumers();
    return all.filter((c) => !isValidatedForFieldReading(c) && isConsumerInAssignedAreas(c, normalizedRoutes));
  }

  /**
   * Updates an individual consumer's account and/or meter status in local IndexedDB.
   */
  static async updateConsumerStatus(
    identifier: string, 
    status: ConnectionStatus, 
    meterStatus?: WaterMeterStatus,
    remarks?: string
  ): Promise<Consumer | null> {
    const db = await this.getDB();
    const cleanId = (identifier || '').toLowerCase().trim();

    return new Promise((resolve, reject) => {
      const tx = db.transaction('consumers', 'readwrite');
      const store = tx.objectStore('consumers');
      const req = store.getAll();

      req.onsuccess = () => {
        const all: Consumer[] = req.result || [];
        const consumer = all.find(
          c => (c.id && c.id.toLowerCase() === cleanId) || 
               (c.accountNumber && c.accountNumber.toLowerCase() === cleanId)
        );

        if (consumer) {
          const updated: Consumer = {
            ...consumer,
            status,
            meterStatus: meterStatus || consumer.meterStatus,
            meterStatusRemarks: remarks !== undefined ? remarks : consumer.meterStatusRemarks,
            lastSyncDate: new Date().toISOString(),
          };
          store.put(updated);
          resolve(updated);
        } else {
          resolve(null);
        }
      };

      req.onerror = () => reject(req.error || new Error('Failed to update consumer status'));
    });
  }

  /**
   * Updates a water meter's operational status across all matching consumer records in local IndexedDB.
   */
  static async updateMeterStatus(
    meterNumber: string, 
    status: WaterMeterStatus, 
    remarks?: string
  ): Promise<Consumer | null> {
    const db = await this.getDB();
    const cleanTag = (meterNumber || '').toUpperCase().trim();

    return new Promise((resolve, reject) => {
      const tx = db.transaction('consumers', 'readwrite');
      const store = tx.objectStore('consumers');
      const req = store.getAll();

      req.onsuccess = () => {
        const all: Consumer[] = req.result || [];
        let matchedConsumer: Consumer | null = null;

        all.forEach((consumer) => {
          const cTag = (consumer.meterNumber || '').toUpperCase().trim();
          const cSerial = (consumer.meterSerial || '').toUpperCase().trim();

          if (cTag === cleanTag || cSerial === cleanTag) {
            const updated: Consumer = {
              ...consumer,
              meterStatus: status,
              meterStatusRemarks: remarks !== undefined ? remarks : consumer.meterStatusRemarks,
              lastSyncDate: new Date().toISOString(),
            };
            store.put(updated);
            matchedConsumer = updated;
          }
        });

        resolve(matchedConsumer);
      };

      req.onerror = () => reject(req.error || new Error('Failed to update meter status'));
    });
  }

  static async getConsumerById(id: string, routes?: string[] | string | null): Promise<Consumer | null> {
    const all = await this.getAllConsumers();
    const consumer = all.find((c) => c.id === id);
    if (consumer && routes && !isConsumerInAssignedAreas(consumer, routes)) {
      return null;
    }
    return consumer || null;
  }

  static async getConsumerByAccountNumber(accNo: string, routes?: string[] | string | null): Promise<Consumer | null> {
    const all = await this.getAllConsumers();
    const consumer = all.find((c) => c.accountNumber === accNo);
    if (consumer && routes && !isConsumerInAssignedAreas(consumer, routes)) {
      return null;
    }
    return consumer || null;
  }

  static async getConsumerByMeterSerial(serial: string, routes?: string[] | string | null): Promise<Consumer | null> {
    const all = await this.getAllConsumers();
    const consumer = all.find((c) => c.meterSerial === serial || c.meterNumber === serial);
    if (consumer && routes && !isConsumerInAssignedAreas(consumer, routes)) {
      return null;
    }
    return consumer || null;
  }

  static async getConsumerByTagOrMeterNumber(tag: string, routes?: string[] | string | null): Promise<Consumer | null> {
    if (!tag) return null;
    const all = routes ? await this.getAllConsumersForRoute(routes) : await this.getAllConsumers();
    const strictResult = matchConsumerByTagStrict(tag, all);
    return strictResult.consumer;
  }

  // Readings Operations
  static async saveReading(reading: MeterReading): Promise<MeterReading> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['readings', 'consumers'], 'readwrite');
      const readingStore = tx.objectStore('readings');
      const consumerStore = tx.objectStore('consumers');

      const getAllReq = readingStore.getAll();
      getAllReq.onsuccess = () => {
        const all: MeterReading[] = getAllReq.result || [];
        const cleanAcc = (reading.accountNumber || '').trim().toLowerCase();
        const cleanMeter = (reading.meterSerial || reading.meterNumber || '').trim().toLowerCase();

        // Check only for an exact ID match or an identical pending value (idempotent retry),
        // NEVER overwrite an older distinct reading (e.g. 10 cu.m.) when a newer reading (e.g. 20 cu.m.) arrives!
        const existingSameReading = all.find((r) => {
          if (r.id === reading.id) return true;
          const isPending =
            r.approvalStatus === 'pending_approval' ||
            r.status === 'PENDING_SYNC';
          if (!isPending) return false;
          const rAcc = (r.accountNumber || '').trim().toLowerCase();
          const rMeter = (r.meterSerial || r.meterNumber || '').trim().toLowerCase();
          const sameConsumer = (cleanAcc && rAcc === cleanAcc) || (cleanMeter && rMeter === cleanMeter);
          return sameConsumer && Number(r.currentReading) === Number(reading.currentReading);
        });

        // If consumer already has prior readings (approved or pending) with a different value,
        // ensure the latest non-rejected reading is treated as the baseline if caller didn't pass a higher baseline.
        const priorAccountReadings = all
          .filter((r) => {
            if (existingSameReading && r.id === existingSameReading.id) return false;
            if (r.id === reading.id) return false;
            if (r.approvalStatus === 'rejected' || r.status === 'REJECTED') return false;
            const rAcc = (r.accountNumber || '').trim().toLowerCase();
            const rMeter = (r.meterSerial || r.meterNumber || '').trim().toLowerCase();
            return (cleanAcc && rAcc === cleanAcc) || (cleanMeter && rMeter === cleanMeter);
          })
          .sort((a, b) => parseReadingTimestamp(b) - parseReadingTimestamp(a));

        const latestPrior = priorAccountReadings[0];
        let baselinePrev = Number(reading.previousReading || 0);
        let computedConsumption = Number(reading.consumption ?? 0);

        if (!existingSameReading && latestPrior && Number(latestPrior.currentReading) > baselinePrev) {
          const priorVal = Number(latestPrior.currentReading);
          if (Number(reading.currentReading) >= priorVal) {
            baselinePrev = priorVal;
            computedConsumption = Number(reading.currentReading) - priorVal;
          } else if (priorVal >= 90000 && Number(reading.currentReading) < 10000) {
            baselinePrev = priorVal;
            computedConsumption = (100000 - priorVal) + Number(reading.currentReading);
          }
        }

        const targetReading: MeterReading = existingSameReading
          ? { ...existingSameReading, ...reading, id: existingSameReading.id }
          : {
              ...reading,
              previousReading: baselinePrev,
              consumption: computedConsumption,
            };

        readingStore.put(targetReading);

        // Update consumer's status for this month with the new baseline -> present reading pair
        const consumerReq = consumerStore.get(targetReading.consumerId);
        consumerReq.onsuccess = () => {
          if (consumerReq.result) {
            const updatedConsumer: Consumer = {
              ...consumerReq.result,
              previousReading: targetReading.previousReading,
              isReadThisMonth: true,
              currentMonthReading: targetReading,
              lastSyncDate: new Date().toISOString(),
            };
            consumerStore.put(updatedConsumer);
          } else {
            // If not found by ID, search by accountNumber index
            try {
              const accIndex = consumerStore.index('accountNumber');
              const accReq = accIndex.get(targetReading.accountNumber);
              accReq.onsuccess = () => {
                if (accReq.result) {
                  const updatedConsumer: Consumer = {
                    ...accReq.result,
                    previousReading: targetReading.previousReading,
                    isReadThisMonth: true,
                    currentMonthReading: targetReading,
                    lastSyncDate: new Date().toISOString(),
                  };
                  consumerStore.put(updatedConsumer);
                }
              };
            } catch (e) {
              console.debug('Account lookup note:', e);
            }
          }
        };

        tx.oncomplete = () => resolve(targetReading);
      };

      getAllReq.onerror = () => {
        readingStore.put(reading);
        tx.oncomplete = () => resolve(reading);
      };

      tx.onerror = () => reject(tx.error || new Error('Transaction error while saving reading'));
    });
  }

  /**
   * Batch stores meter readings (e.g. historical seed readings or synchronized readings) into IndexedDB.
   */
  static async saveReadingsBatch(readings: MeterReading[]): Promise<void> {
    if (!readings || readings.length === 0) return;
    const db = await this.getDB();
    return new Promise((resolve) => {
      try {
        const tx = db.transaction('readings', 'readwrite');
        const store = tx.objectStore('readings');
        readings.forEach((r) => {
          try {
            store.put(r);
          } catch {}
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  /**
   * Retrieves the latest APPROVED reading for a specific water meter identified by Account Number & Meter Number.
   * Its present reading will serve as the previous reading baseline for the next submission cycle.
   */
  static async getLatestApprovedReading(accountNumber: string, meterNumber?: string): Promise<MeterReading | null> {
    const db = await this.getDB();
    const cleanAcc = (accountNumber || '').trim().toLowerCase();
    const cleanMeter = (meterNumber || '').trim().toLowerCase();

    return new Promise((resolve, reject) => {
      const tx = db.transaction('readings', 'readonly');
      const store = tx.objectStore('readings');
      const request = store.getAll();

      request.onsuccess = () => {
        const all: MeterReading[] = request.result || [];
        const approved = all.filter((r) => {
          const isApp = r.approvalStatus === 'approved' || r.status === 'APPROVED';
          if (!isApp) return false;
          const rAcc = (r.accountNumber || '').trim().toLowerCase();
          const rMeter = (r.meterSerial || r.meterNumber || '').trim().toLowerCase();

          return (cleanAcc && rAcc === cleanAcc) || (cleanMeter && (rMeter === cleanMeter || rMeter.includes(cleanMeter) || cleanMeter.includes(rMeter)));
        });

        if (approved.length === 0) {
          resolve(null);
          return;
        }

        // Sort by approvedAt or readingDate descending using robust timestamp parser
        approved.sort((a, b) => {
          const timeA = parseReadingTimestamp(a);
          const timeB = parseReadingTimestamp(b);
          if (timeB !== timeA) return timeB - timeA;
          return (a.id || '').localeCompare(b.id || '');
        });

        resolve(approved[0]);
      };

      request.onerror = () => reject(request.error || new Error('Failed to retrieve approved reading'));
    });
  }

  /**
   * Retrieves the latest non-rejected reading recorded for a consumer/meter (approved OR pending).
   * Used so any existing reading (e.g. 10 cu.m.) immediately acts as the baseline for the next reading (e.g. 20 cu.m.).
   */
  static async getLatestRecordedReading(accountNumber: string, meterNumber?: string): Promise<MeterReading | null> {
    const db = await this.getDB();
    const cleanAcc = (accountNumber || '').trim().toLowerCase();
    const cleanMeter = (meterNumber || '').trim().toLowerCase();

    return new Promise((resolve, reject) => {
      const tx = db.transaction('readings', 'readonly');
      const store = tx.objectStore('readings');
      const request = store.getAll();

      request.onsuccess = () => {
        const all: MeterReading[] = request.result || [];
        const validReadings = all.filter((r) => {
          if (r.approvalStatus === 'rejected' || r.status === 'REJECTED') return false;
          const rAcc = (r.accountNumber || '').trim().toLowerCase();
          const rMeter = (r.meterSerial || r.meterNumber || '').trim().toLowerCase();

          return (
            (cleanAcc && rAcc === cleanAcc) ||
            (cleanMeter && (rMeter === cleanMeter || rMeter.includes(cleanMeter) || cleanMeter.includes(rMeter)))
          );
        });

        if (validReadings.length === 0) {
          resolve(null);
          return;
        }

        validReadings.sort((a, b) => {
          const timeB = parseReadingTimestamp(b);
          const timeA = parseReadingTimestamp(a);
          if (timeB !== timeA) return timeB - timeA;
          if (Number(b.currentReading) !== Number(a.currentReading)) {
            return Number(b.currentReading) - Number(a.currentReading);
          }
          return (b.id || '').localeCompare(a.id || '');
        });

        resolve(validReadings[0]);
      };

      request.onerror = () => reject(request.error || new Error('Failed to retrieve latest reading'));
    });
  }

  /**
   * Retrieves any existing pending reading awaiting admin approval for a specific water meter.
   */
  static async getPendingReadingForMeter(accountNumber: string, meterNumber?: string): Promise<MeterReading | null> {
    const db = await this.getDB();
    const cleanAcc = (accountNumber || '').trim().toLowerCase();
    const cleanMeter = (meterNumber || '').trim().toLowerCase();

    return new Promise((resolve, reject) => {
      const tx = db.transaction('readings', 'readonly');
      const store = tx.objectStore('readings');
      const request = store.getAll();

      request.onsuccess = () => {
        const all: MeterReading[] = request.result || [];
        const pending = all.filter((r) => {
          const isPending = r.approvalStatus === 'pending_approval' || (r.status as string) === 'PENDING_APPROVAL' || r.status === 'PENDING_SYNC';
          if (!isPending) return false;
          const rAcc = (r.accountNumber || '').trim().toLowerCase();
          const rMeter = (r.meterSerial || r.meterNumber || '').trim().toLowerCase();

          return (cleanAcc && rAcc === cleanAcc) || (cleanMeter && (rMeter === cleanMeter || rMeter.includes(cleanMeter) || cleanMeter.includes(rMeter)));
        });

        if (pending.length === 0) {
          resolve(null);
          return;
        }

        pending.sort((a, b) => {
          const timeA = parseReadingTimestamp(a);
          const timeB = parseReadingTimestamp(b);
          if (timeB !== timeA) return timeB - timeA;
          return (a.id || '').localeCompare(b.id || '');
        });

        resolve(pending[0]);
      };

      request.onerror = () => reject(request.error || new Error('Failed to retrieve pending reading'));
    });
  }

  static async getAllReadings(): Promise<MeterReading[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('readings', 'readonly');
      const store = tx.objectStore('readings');
      const request = store.getAll();
      request.onsuccess = () => {
        const rawList: MeterReading[] = request.result || [];

        // Sort in strict chronological order: newest first using parseReadingTimestamp
        const sorted = [...rawList].sort((a, b) => {
          const timeA = parseReadingTimestamp(a);
          const timeB = parseReadingTimestamp(b);
          if (timeB !== timeA) return timeB - timeA;
          return (a.accountNumber || a.id || '').localeCompare(b.accountNumber || b.id || '');
        });

        // Return complete historical reading ledger (sorted newest first) so consumers' past cycles are fully available
        resolve(sorted);
      };
      request.onerror = () => reject(request.error || new Error('Failed to fetch readings'));
    });
  }

  /**
   * Returns only readings that belong to the meter reader's assigned barangays/routes.
   */
  static async getReadingsForReader(routes?: string[] | string | null): Promise<MeterReading[]> {
    const normalizedRoutes = Array.isArray(routes)
      ? routes.map((r) => String(r || '').trim()).filter(Boolean)
      : typeof routes === 'string'
      ? routes.split(/[,;|/]+/).map((r) => r.trim()).filter(Boolean)
      : [];

    if (normalizedRoutes.length === 0) {
      return [];
    }

    const [allReadings, routeConsumers] = await Promise.all([
      this.getAllReadings(),
      this.getAllConsumersForRoute(normalizedRoutes),
    ]);

    const routeAccounts = new Set<string>();
    const routeConsumerIds = new Set<string>();
    const routeMeters = new Set<string>();

    for (const c of routeConsumers) {
      if (c.accountNumber) routeAccounts.add(c.accountNumber.trim().toLowerCase());
      if (c.id) routeConsumerIds.add(c.id.trim().toLowerCase());
      if (c.meterNumber) routeMeters.add(c.meterNumber.trim().toLowerCase());
      if (c.meterSerial) routeMeters.add(c.meterSerial.trim().toLowerCase());
    }

    return allReadings.filter((r) => {
      const hasAreaTag = Boolean(r.barangay || (r as any).route || r.routeCode);
      if (hasAreaTag) {
        return isConsumerInAssignedAreas(
          { barangay: r.barangay || (r as any).route, routeCode: r.routeCode },
          normalizedRoutes
        );
      }

      const acc = (r.accountNumber || '').trim().toLowerCase();
      const cid = (r.consumerId || '').trim().toLowerCase();
      const meter = (r.meterSerial || r.meterNumber || '').trim().toLowerCase();
      return (
        (acc && routeAccounts.has(acc)) ||
        (cid && routeConsumerIds.has(cid)) ||
        (meter && routeMeters.has(meter))
      );
    });
  }

  /**
   * Checks whether a consumer has a reading currently awaiting Admin approval.
   * If true, mobile cannot read or send another reading until admin approves this reading.
   */
  static async hasPendingApprovalReading(accountNumber: string, meterNumber?: string): Promise<{ hasPending: boolean; reading: MeterReading | null }> {
    const pending = await this.getPendingReadingForMeter(accountNumber, meterNumber);
    if (!pending) return { hasPending: false, reading: null };
    const isApproved = pending.approvalStatus === 'approved' || pending.status === 'APPROVED';
    return { hasPending: !isApproved, reading: isApproved ? null : pending };
  }

  static async getPendingReadings(): Promise<MeterReading[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('readings', 'readonly');
      const store = tx.objectStore('readings');
      const index = store.index('status');
      const request = index.getAll('PENDING_SYNC');
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error('Failed to fetch pending sync readings'));
    });
  }

  static async updateReadingsStatus(
    ids: string[],
    status: 'SYNCED' | 'FAILED',
    batchId: string,
    syncTimestamp: string
  ): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('readings', 'readwrite');
      const store = tx.objectStore('readings');

      ids.forEach((id) => {
        const req = store.get(id);
        req.onsuccess = () => {
          if (req.result) {
            const updated: MeterReading = {
              ...req.result,
              status,
              batchId,
              syncTimestamp,
            };
            store.put(updated);
          }
        };
      });

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /**
   * Updates a meter reading's approval status (approved / rejected) in local IndexedDB.
   * When approved by Admin:
   * 1. The reading's status changes from 'pending_approval' to 'approved' and status to 'APPROVED'.
   * 2. The reading's approved data (approvedAt, approvedBy, billNumber) is persisted.
   * 3. The linked consumer's baseline is saved: previousReading advances to the approved currentReading,
   *    isReadThisMonth is set to true, and currentMonthReading is updated.
   */
  static async updateReadingApprovalStatus(
    readingIdOrAccountNumber: string,
    approvalStatus: 'approved' | 'rejected',
    details?: {
      accountNumber?: string;
      approvedBy?: string;
      approvedAt?: string;
      rejectionReason?: string;
      currentReading?: number;
      previousReading?: number;
      consumption?: number;
      readingDate?: string;
      readingTime?: string;
      readerId?: string;
      readerName?: string;
      meterNumber?: string;
      barangay?: string;
      routeCode?: string;
      remarks?: string;
    }
  ): Promise<{ reading: MeterReading | null; consumer: Consumer | null }> {
    const db = await this.getDB();
    const cleanKey = (readingIdOrAccountNumber || '').trim().toLowerCase();
    const cleanAccount = (details?.accountNumber || '').trim().toLowerCase();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(['readings', 'consumers'], 'readwrite');
      const readingStore = tx.objectStore('readings');
      const consumerStore = tx.objectStore('consumers');

      const readingReq = readingStore.getAll();
      let matchedReading: MeterReading | null = null;
      let matchedConsumer: Consumer | null = null;

      readingReq.onsuccess = () => {
        const allReadings: MeterReading[] = readingReq.result || [];

        // Match ONLY the target reading — NEVER overwrite past cycle history rows!
        const exactIdMatch = cleanKey
          ? allReadings.find((r) => r.id && r.id.toLowerCase() === cleanKey)
          : undefined;

        const accountCandidates = allReadings
          .filter(
            (r) =>
              (cleanKey && (
                (r.accountNumber && r.accountNumber.toLowerCase() === cleanKey) ||
                (r.consumerId && r.consumerId.toLowerCase() === cleanKey)
              )) ||
              (cleanAccount && r.accountNumber && r.accountNumber.toLowerCase() === cleanAccount)
          )
          .sort((a, b) => parseReadingTimestamp(b) - parseReadingTimestamp(a));

        const targetReading =
          exactIdMatch ||
          accountCandidates.find(
            (r) =>
              r.approvalStatus === 'pending_approval' ||
              r.status === 'PENDING_SYNC' ||
              (r.status as string) === 'PENDING_APPROVAL'
          ) ||
          (details?.currentReading !== undefined
            ? accountCandidates.find((r) => Number(r.currentReading) === Number(details.currentReading))
            : accountCandidates[0]);

        const nowIso = new Date().toISOString();
        const adminName = details?.approvedBy || 'Admin Supervisor';
        const resolvedApprovedAt = details?.approvedAt || targetReading?.approvedAt || nowIso;

        if (targetReading) {
          const isHistoricalSeed = String(targetReading.id || '').startsWith('READ-HIST-');
          const resolvedPrev =
            details?.previousReading !== undefined
              ? Number(details.previousReading)
              : Number(targetReading.previousReading ?? 0);
          const resolvedCurr =
            details?.currentReading !== undefined
              ? Number(details.currentReading)
              : Number(targetReading.currentReading ?? 0);
          const resolvedCons =
            details?.consumption !== undefined
              ? Number(details.consumption)
              : resolvedCurr >= resolvedPrev
              ? resolvedCurr - resolvedPrev
              : (100000 - resolvedPrev) + resolvedCurr <= 50000
              ? (100000 - resolvedPrev) + resolvedCurr
              : 0;

          const hasCorruptedReaderName =
            !targetReading.readerName ||
            targetReading.readerName === 'Field Reader' ||
            targetReading.readerName === 'Admin Supervisor' ||
            targetReading.readerName === 'Admin Billing Supervisor' ||
            targetReading.readerId === 'ADMIN_APPROVED';
          const resolvedReaderName =
            details?.readerName && hasCorruptedReaderName
              ? details.readerName
              : targetReading.readerName || details?.readerName || 'Field Reader';

          const updatedReading: MeterReading = {
            ...targetReading,
            approvalStatus,
            status: approvalStatus === 'approved' ? 'APPROVED' : 'REJECTED',
            approvedAt:
              approvalStatus === 'approved'
                ? targetReading.approvedAt || details?.approvedAt || nowIso
                : targetReading.approvedAt,
            approvedBy: approvalStatus === 'approved' ? adminName : targetReading.approvedBy,
            remarks: details?.rejectionReason || details?.remarks || targetReading.remarks,
            currentReading: resolvedCurr,
            previousReading: resolvedPrev,
            consumption: resolvedCons,
            readingDate: targetReading.readingDate || details?.readingDate || resolvedApprovedAt.split('T')[0],
            readerId:
              hasCorruptedReaderName && details?.readerId
                ? details.readerId
                : targetReading.readerId || details?.readerId || 'FIELD_READER',
            readerName: resolvedReaderName,
          };

          readingStore.put(updatedReading);
          matchedReading = updatedReading;

          const newestAccountReading = accountCandidates.find(
            (r) => r.approvalStatus !== 'rejected' && r.status !== 'REJECTED'
          );
          const isLatestForAccount =
            !newestAccountReading ||
            newestAccountReading.id === updatedReading.id ||
            parseReadingTimestamp(updatedReading) >= parseReadingTimestamp(newestAccountReading);

          // Find linked consumer to save approved data & advance baseline
          const consumerReq = consumerStore.getAll();
          consumerReq.onsuccess = () => {
            const allConsumers: Consumer[] = consumerReq.result || [];
            matchedConsumer = allConsumers.find(
              (c) =>
                (matchedReading && (c.id === matchedReading.consumerId || c.accountNumber === matchedReading.accountNumber)) ||
                (cleanAccount && c.accountNumber && c.accountNumber.toLowerCase() === cleanAccount) ||
                (cleanKey && ((c.id && c.id.toLowerCase() === cleanKey) || (c.accountNumber && c.accountNumber.toLowerCase() === cleanKey)))
            ) || null;

            if (matchedConsumer && matchedReading && isLatestForAccount) {
              const updatedConsumer: Consumer = {
                ...matchedConsumer,
                previousReading:
                  approvalStatus === 'approved'
                    ? matchedReading.currentReading
                    : matchedConsumer.previousReading,
                previousConsumption:
                  approvalStatus === 'approved'
                    ? matchedReading.consumption
                    : matchedConsumer.previousConsumption,
                previousReadingDate:
                  approvalStatus === 'approved'
                    ? matchedReading.readingDate || resolvedApprovedAt.split('T')[0]
                    : matchedConsumer.previousReadingDate,
                isReadThisMonth: isHistoricalSeed
                  ? Boolean(matchedConsumer.isReadThisMonth)
                  : approvalStatus === 'approved',
                currentMonthReading: isHistoricalSeed
                  ? matchedConsumer.currentMonthReading
                  : matchedReading,
                lastSyncDate: nowIso,
              };

              consumerStore.put(updatedConsumer);
              matchedConsumer = updatedConsumer;
            }
          };
        } else {
          // Reading was not found in local IndexedDB — import with actual metadata and chained prior baseline
          const consumerReq = consumerStore.getAll();
          consumerReq.onsuccess = () => {
            const allConsumers: Consumer[] = consumerReq.result || [];
            matchedConsumer = allConsumers.find(
              (c) =>
                (cleanAccount && c.accountNumber && c.accountNumber.toLowerCase() === cleanAccount) ||
                (cleanKey && ((c.id && c.id.toLowerCase() === cleanKey) || (c.accountNumber && c.accountNumber.toLowerCase() === cleanKey)))
            ) || null;

            if (matchedConsumer && approvalStatus === 'approved' && details?.currentReading !== undefined) {
              const curr = Number(details.currentReading);
              const priorNonRejected = accountCandidates.find(
                (r) => r.approvalStatus !== 'rejected' && r.status !== 'REJECTED'
              );
              const priorVal = Number(priorNonRejected?.currentReading ?? 0);
              const consumerBase = Number(matchedConsumer.previousReading ?? 0);

              let prev =
                details.previousReading !== undefined
                  ? Number(details.previousReading)
                  : consumerBase;
              if (prev === 0 && priorVal > 0 && priorVal <= curr) {
                prev = priorVal;
              } else if (prev === 0 && consumerBase > 0 && consumerBase <= curr) {
                prev = consumerBase;
              }

              const cons =
                details.consumption !== undefined && prev === Number(details.previousReading ?? prev)
                  ? Number(details.consumption)
                  : curr >= prev
                  ? curr - prev
                  : (100000 - prev) + curr <= 50000
                  ? (100000 - prev) + curr
                  : 0;

              const syntheticId =
                readingIdOrAccountNumber && cleanKey !== cleanAccount
                  ? readingIdOrAccountNumber
                  : `RDG-APP-${matchedConsumer.accountNumber.replace(/[^a-zA-Z0-9]/g, '')}-${curr}`;

              const rDate = details.readingDate || resolvedApprovedAt.split('T')[0];
              const isHistoricalSeed = String(syntheticId).startsWith('READ-HIST-');

              const importedReading: MeterReading = {
                id: syntheticId,
                consumerId: matchedConsumer.id,
                accountNumber: matchedConsumer.accountNumber,
                consumerName: matchedConsumer.name,
                meterSerial: details.meterNumber || matchedConsumer.meterSerial || matchedConsumer.meterNumber,
                meterNumber: details.meterNumber || matchedConsumer.meterNumber || matchedConsumer.meterSerial,
                category: matchedConsumer.category,
                barangay: details.barangay || matchedConsumer.barangay,
                routeCode: details.routeCode || matchedConsumer.routeCode,
                previousReading: prev,
                currentReading: curr,
                consumption: cons,
                readingDate: rDate,
                readingTime:
                  details.readingTime ||
                  new Date(resolvedApprovedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                readerId: details.readerId || 'FIELD_READER',
                readerName: details.readerName || 'Field Reader',
                gpsCoordinates: matchedConsumer.gpsCoordinates || { lat: 8.5398, lng: 124.7523 },
                meterCondition: 'NORMAL',
                remarks: details.remarks,
                approvalStatus: 'approved',
                status: 'APPROVED',
                approvedAt: details.approvedAt || (isHistoricalSeed ? `${rDate}T14:00:00Z` : nowIso),
                approvedBy: adminName,
                billCalculation: {
                  consumption: cons,
                  minimumCharge: 0,
                  commodityCharge: 0,
                  breakdown: [],
                  subTotal: 0,
                  environmentalFee: 0,
                  franchiseTax: 0,
                  maintenanceFee: 10,
                  seniorDiscount: 0,
                  totalAmountDue: 0,
                  penaltyAfterDue: 0,
                  grossAmountAfterDue: 0,
                  billingPeriod: rDate.slice(0, 7),
                  dueDate: '',
                  disconnectionDate: '',
                },
              };

              readingStore.put(importedReading);
              matchedReading = importedReading;

              const isLatestForAccount =
                !priorNonRejected ||
                parseReadingTimestamp(importedReading) >= parseReadingTimestamp(priorNonRejected);

              if (isLatestForAccount) {
                const updatedConsumer: Consumer = {
                  ...matchedConsumer,
                  previousReading: curr,
                  previousConsumption: cons,
                  previousReadingDate: rDate,
                  isReadThisMonth: isHistoricalSeed ? Boolean(matchedConsumer.isReadThisMonth) : true,
                  currentMonthReading: isHistoricalSeed ? matchedConsumer.currentMonthReading : importedReading,
                  lastSyncDate: nowIso,
                };

                consumerStore.put(updatedConsumer);
                matchedConsumer = updatedConsumer;
              }
            }
          };
        }
      };

      tx.oncomplete = () => resolve({ reading: matchedReading, consumer: matchedConsumer });
      tx.onerror = () => reject(tx.error || new Error('Transaction error while updating reading approval status'));
    });
  }

  /**
   * Reconciles readings pulled from Central Server into local IndexedDB cleanly:
   * - Imports missing Central readings with their real readingDate, readerName, and historical timestamps (never stamping today's date onto old readings).
   * - Transitions matching local pending readings when Central approves/rejects them.
   * - Preserves chronological order and never downgrades a consumer's baseline to an older 00000 historical cycle.
   */
  static async reconcileCentralReadings(serverReadings: any[]): Promise<void> {
    if (!Array.isArray(serverReadings) || serverReadings.length === 0) return;
    const db = await this.getDB();

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(['readings', 'consumers'], 'readwrite');
        const readingStore = tx.objectStore('readings');
        const consumerStore = tx.objectStore('consumers');

        const rReq = readingStore.getAll();
        const cReq = consumerStore.getAll();
        let allReadings: MeterReading[] | null = null;
        let allConsumers: Consumer[] | null = null;

        const processIfReady = () => {
          if (!allReadings || !allConsumers) return;

          const byId = new Map<string, MeterReading>();
          for (const lr of allReadings) {
            if (lr.id) byId.set(lr.id.toLowerCase(), lr);
          }

          const consumerByAcc = new Map<string, Consumer>();
          for (const c of allConsumers) {
            if (c.accountNumber) consumerByAcc.set(c.accountNumber.trim().toLowerCase(), c);
          }

          const currentMonthPrefix = new Date().toISOString().slice(0, 7);
          const touchedConsumers = new Set<string>();

          for (const sr of serverReadings) {
            if (!sr) continue;
            const srAcc = String(sr.accountNumber || sr.consumerAccountNumber || '').trim();
            const accKey = srAcc.toLowerCase();
            if (!accKey) continue;

            const srId = String(sr.id || '').trim();
            const srCurr = Number(sr.currentReading ?? sr.presentReading ?? sr.readingValue ?? 0);
            const srPrev = Number(sr.previousReading ?? 0);
            const srCons =
              sr.consumption !== undefined
                ? Number(sr.consumption)
                : srCurr >= srPrev
                ? srCurr - srPrev
                : (100000 - srPrev) + srCurr <= 50000
                ? (100000 - srPrev) + srCurr
                : 0;
            const srDate = String(sr.readingDate || '').trim() || (sr.submittedAt ? String(sr.submittedAt).split('T')[0] : new Date().toISOString().split('T')[0]);

            const rawAp = String(sr.approvalStatus || '').trim().toLowerCase();
            const rawSt = String(sr.status || '').trim().toLowerCase();
            const isApproved = rawAp === 'approved' || rawSt === 'approved' || rawSt === 'verified';
            const isRejected = rawAp === 'rejected' || rawSt === 'rejected';
            const resolvedApproval: 'pending_approval' | 'approved' | 'rejected' = isApproved
              ? 'approved'
              : isRejected
              ? 'rejected'
              : 'pending_approval';
            const resolvedStatus: MeterReading['status'] = isApproved
              ? 'APPROVED'
              : isRejected
              ? 'REJECTED'
              : 'SYNCED';

            // 1. Find existing local match (by ID, or same account + readingValue + date, or pending matching value)
            let localMatch = srId ? byId.get(srId.toLowerCase()) : undefined;
            if (!localMatch) {
              localMatch = allReadings.find((lr) => {
                if ((lr.accountNumber || '').trim().toLowerCase() !== accKey) return false;
                if (Number(lr.currentReading) !== srCurr) return false;
                const lrPending = lr.approvalStatus === 'pending_approval' || lr.status === 'PENDING_SYNC';
                return lrPending || lr.readingDate === srDate;
              });
            }

            const linkedConsumer = consumerByAcc.get(accKey);

            const srTime =
              String(sr.readingTime || sr.time || '').trim() ||
              (sr.submittedAt
                ? new Date(sr.submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : sr.createdAt
                ? new Date(sr.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : '09:30 AM');
            const srReaderName = String(sr.readerName || sr.meterReaderName || '').trim();
            const srReaderId = String(sr.readerId || '').trim();

            if (localMatch) {
              const isHist = srId.startsWith('READ-HIST-');
              const wasPending = localMatch.approvalStatus === 'pending_approval' || localMatch.status === 'PENDING_SYNC';
              const statusChanged =
                (isApproved && localMatch.approvalStatus !== 'approved') ||
                (isRejected && localMatch.approvalStatus !== 'rejected');
              const valuesChanged =
                Number(localMatch.previousReading) !== srPrev ||
                Number(localMatch.currentReading) !== srCurr ||
                Number(localMatch.consumption) !== srCons ||
                (srDate && localMatch.readingDate !== srDate);
              const nextName = linkedConsumer?.name || sr.consumerName || localMatch.consumerName;

              const isCorruptedLocalReader =
                !localMatch.readerName ||
                localMatch.readerName === 'Field Reader' ||
                localMatch.readerName === 'Admin Supervisor' ||
                localMatch.readerName === 'Admin Billing Supervisor' ||
                localMatch.readerId === 'ADMIN_APPROVED';
              const nextReaderName =
                srReaderName && srReaderName !== 'Field Reader'
                  ? srReaderName
                  : isCorruptedLocalReader
                  ? 'Field Reader'
                  : localMatch.readerName;
              const nextReaderId =
                srReaderId && srReaderId !== 'ADMIN_APPROVED'
                  ? srReaderId
                  : localMatch.readerId === 'ADMIN_APPROVED'
                  ? 'FIELD_READER'
                  : localMatch.readerId;
              const nextApprovedBy = isApproved
                ? (sr.approvedBy || localMatch.approvedBy || 'Admin Supervisor')
                : localMatch.approvedBy;
              const replaceSyntheticId =
                Boolean(srId) &&
                localMatch.id !== srId &&
                String(localMatch.id || '').startsWith('RDG-APP-');
              const metadataChanged =
                localMatch.consumerName !== nextName ||
                localMatch.readerName !== nextReaderName ||
                localMatch.approvedBy !== nextApprovedBy ||
                replaceSyntheticId;

              // Do not overwrite locally queued non-synced value or churn identical already-synced records
              if (wasPending && resolvedApproval === 'pending_approval') continue;
              if (!statusChanged && !valuesChanged && !metadataChanged) {
                continue;
              }

              if (replaceSyntheticId) {
                readingStore.delete(localMatch.id);
                byId.delete(localMatch.id.toLowerCase());
              }

              const updated: MeterReading = {
                ...localMatch,
                id: replaceSyntheticId ? srId : localMatch.id,
                consumerName: nextName,
                previousReading: srPrev,
                currentReading: srCurr,
                consumption: srCons,
                readingDate: srDate || localMatch.readingDate,
                readingTime: (isCorruptedLocalReader || !localMatch.readingTime) && srTime ? srTime : localMatch.readingTime,
                readerId: nextReaderId,
                readerName: nextReaderName,
                approvalStatus: resolvedApproval,
                status: resolvedStatus,
                approvedBy: nextApprovedBy,
                approvedAt: isApproved
                  ? (sr.approvedAt || localMatch.approvedAt || (srDate ? `${srDate}T14:00:00Z` : undefined))
                  : localMatch.approvedAt,
                remarks: sr.rejectionReason || sr.remarks || sr.notes || localMatch.remarks,
                billCalculation: localMatch.billCalculation
                  ? { ...localMatch.billCalculation, consumption: srCons }
                  : localMatch.billCalculation,
              };
              readingStore.put(updated);
              if (updated.id) byId.set(updated.id.toLowerCase(), updated);
              const idxInAll = allReadings.findIndex((r) => r.id === localMatch!.id || r.id === updated.id);
              if (idxInAll >= 0) allReadings[idxInAll] = updated;
              if (!isHist || valuesChanged || metadataChanged) {
                touchedConsumers.add(accKey);
              }
            } else if (srId) {
              // Import missing reading from Central with its authentic metadata & timestamp
              const isHist = srId.startsWith('READ-HIST-');
              const imported: MeterReading = {
                id: srId,
                consumerId: sr.consumerId || linkedConsumer?.id || `WDT-ACC-${srAcc.replace(/[^a-zA-Z0-9]/g, '')}`,
                accountNumber: srAcc,
                consumerName: linkedConsumer?.name || sr.consumerName || 'Account Holder',
                meterSerial: sr.meterSerial || sr.meterNumber || linkedConsumer?.meterSerial || 'TAG-N/A',
                meterNumber: sr.meterNumber || sr.meterSerial || linkedConsumer?.meterNumber || 'TAG-N/A',
                category: sr.category || linkedConsumer?.category || 'Residential',
                barangay: sr.barangay || sr.route || linkedConsumer?.barangay || 'Poblacion',
                routeCode: sr.routeCode || linkedConsumer?.routeCode || 'RT-POB-01',
                previousReading: srPrev,
                currentReading: srCurr,
                consumption: srCons,
                readingDate: srDate,
                readingTime: srTime,
                readerId: srReaderId || 'RDR-001',
                readerName: srReaderName || 'Field Reader',
                gpsCoordinates: linkedConsumer?.gpsCoordinates || { lat: 8.5398, lng: 124.7523 },
                photoUrl: sr.photoUrl || undefined,
                meterCondition: sr.meterCondition || 'NORMAL',
                remarks: sr.remarks || sr.notes,
                status: resolvedStatus,
                approvalStatus: resolvedApproval,
                approvedBy: isApproved ? (sr.approvedBy || 'Admin Billing Supervisor') : undefined,
                approvedAt: isApproved
                  ? (sr.approvedAt || `${srDate}T14:00:00Z`)
                  : undefined,
                billCalculation: sr.billCalculation || {
                  consumption: srCons,
                  minimumCharge: 0,
                  commodityCharge: 0,
                  breakdown: [],
                  subTotal: 0,
                  environmentalFee: 0,
                  franchiseTax: 0,
                  maintenanceFee: 10,
                  seniorDiscount: 0,
                  totalAmountDue: 0,
                  penaltyAfterDue: 0,
                  grossAmountAfterDue: 0,
                  billingPeriod: srDate.slice(0, 7),
                  dueDate: '',
                  disconnectionDate: '',
                },
              };
              readingStore.put(imported);
              byId.set(srId.toLowerCase(), imported);
              allReadings.push(imported);
              if (!isHist) {
                touchedConsumers.add(accKey);
              }
            }
          }

          // Re-sync consumer baselines only for accounts with non-historical or corrected updates
          for (const accKey of touchedConsumers) {
            const consumer = consumerByAcc.get(accKey);
            if (!consumer) continue;

            const accReadings = allReadings
              .filter((r) => (r.accountNumber || '').trim().toLowerCase() === accKey && r.approvalStatus !== 'rejected' && r.status !== 'REJECTED')
              .sort((a, b) => parseReadingTimestamp(b) - parseReadingTimestamp(a));

            const nonSeedAccReadings = accReadings.filter(
              (r) => !String(r.id || '').startsWith('READ-HIST-')
            );

            const latestNonSeedApproved = nonSeedAccReadings.find(
              (r) => r.approvalStatus === 'approved' || r.status === 'APPROVED'
            );

            const currentCycleReading = nonSeedAccReadings.find((r) => {
              return (
                r.approvalStatus === 'pending_approval' ||
                r.status === 'PENDING_SYNC' ||
                String(r.readingDate || '').startsWith(currentMonthPrefix) ||
                consumer.currentMonthReading?.id === r.id
              );
            });

            const prevFromSeedWasHist = String(consumer.currentMonthReading?.id || '').startsWith('READ-HIST-');
            const updatedConsumer: Consumer = {
              ...consumer,
              previousReading: latestNonSeedApproved
                ? Math.max(Number(consumer.previousReading || 0), Number(latestNonSeedApproved.currentReading || 0))
                : Number(consumer.previousReading || 0),
              isReadThisMonth: currentCycleReading
                ? true
                : prevFromSeedWasHist
                ? false
                : Boolean(consumer.isReadThisMonth),
              currentMonthReading: currentCycleReading
                ? currentCycleReading
                : prevFromSeedWasHist
                ? undefined
                : consumer.currentMonthReading,
            };
            consumerStore.put(updatedConsumer);
          }
        };

        rReq.onsuccess = () => {
          allReadings = rReq.result || [];
          processIfReady();
        };
        cReq.onsuccess = () => {
          allConsumers = cReq.result || [];
          processIfReady();
        };

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  // Audit Logs
  static async addAuditLog(log: AuditLog): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('audit_logs', 'readwrite');
      const store = tx.objectStore('audit_logs');
      store.put(log);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to add audit log'));
    });
  }

  static async getAllAuditLogs(): Promise<AuditLog[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('audit_logs', 'readonly');
      const store = tx.objectStore('audit_logs');
      const request = store.getAll();
      request.onsuccess = () => {
        const logs = request.result || [];
        logs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        resolve(logs);
      };
      request.onerror = () => reject(request.error || new Error('Failed to get audit logs'));
    });
  }

  // Key-Value Session / Config Storage
  static async setItem(key: string, value: any): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('keyval', 'readwrite');
      const store = tx.objectStore('keyval');
      store.put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to save session item'));
    });
  }

  static async getItem<T>(key: string, defaultValue: T): Promise<T> {
    try {
      const db = await this.getDB();
      return new Promise((resolve) => {
        const tx = db.transaction('keyval', 'readonly');
        const store = tx.objectStore('keyval');
        const req = store.get(key);
        req.onsuccess = () => {
          if (req.result && req.result.value !== undefined) {
            resolve(req.result.value as T);
          } else {
            resolve(defaultValue);
          }
        };
        req.onerror = () => resolve(defaultValue);
      });
    } catch {
      return defaultValue;
    }
  }

  private static LEGACY_SEED_IDS = new Set((INITIAL_READERS as any[]).map(r => String(r.id || '').toLowerCase()));

  // Local Registered Readers (only real synced or pending offline registrations; never force-injects fake all-occupied seed readers)
  static async getLocalReaders(): Promise<ReaderAccount[]> {
    try {
      const fromDB = await this.getItem<ReaderAccount[]>('twd_registered_readers', []);
      let fromLS: ReaderAccount[] = [];
      if (typeof window !== 'undefined') {
        const raw = localStorage.getItem('twd_registered_readers');
        if (raw) {
          try { fromLS = JSON.parse(raw); } catch { /* ignore */ }
        }
      }

      const map = new Map<string, ReaderAccount>();
      [...(fromDB || []), ...(fromLS || [])].forEach((r) => {
        if (!r) return;
        const rId = String(r.id || '').toLowerCase();
        // Drop legacy fake seed readers unless explicitly flagged as synced from live server or pending local
        if (this.LEGACY_SEED_IDS.has(rId) && !(r as any).mobileSynced && !(r as any).pendingCentralSync) {
          return;
        }
        const key = (r.username || r.id || '').toLowerCase();
        if (key) map.set(key, r);
      });
      return Array.from(map.values());
    } catch {
      return [];
    }
  }

  // Authoritatively replace cached reader list from Central Server (preserving only unsynced pending offline registrations)
  static async replaceLocalReaders(serverReaders: ReaderAccount[]): Promise<ReaderAccount[]> {
    try {
      const existing = await this.getLocalReaders();
      const existingByKey = new Map<string, ReaderAccount>();
      for (const ex of existing) {
        const key = (ex.username || ex.id || '').toLowerCase();
        if (key) existingByKey.set(key, ex);
      }
      const pendingOffline = existing.filter((r: any) => Boolean(r?.pendingCentralSync));

      const map = new Map<string, ReaderAccount>();
      for (const sr of serverReaders || []) {
        if (!sr) continue;
        const key = (sr.username || sr.id || '').toLowerCase();
        if (key) {
          const normalizedRoutes = extractReaderRoutes(sr);
          const cachedPin = existingByKey.get(key)?.pin;
          map.set(key, {
            ...sr,
            pin: sr.pin || cachedPin,
            assignedRoutes: normalizedRoutes,
            zone: normalizedRoutes.join(', '),
            mobileSynced: true,
          } as any);
        }
      }
      for (const pr of pendingOffline) {
        const key = (pr.username || pr.id || '').toLowerCase();
        if (key && !map.has(key)) {
          map.set(key, pr);
        }
      }

      const nextList = Array.from(map.values());
      await this.setItem('twd_registered_readers', nextList);
      if (typeof window !== 'undefined') {
        localStorage.setItem('twd_registered_readers', JSON.stringify(nextList));
      }
      return nextList;
    } catch (err) {
      console.warn('Error replacing local readers:', err);
      return serverReaders || [];
    }
  }

  static async saveLocalReader(reader: ReaderAccount): Promise<void> {
    try {
      const existing = await this.getLocalReaders();
      const updated = existing.filter(
        r => ((r.username && reader.username) ? r.username.toLowerCase() !== reader.username.toLowerCase() : true) && 
             ((r.id && reader.id) ? r.id.toLowerCase() !== reader.id.toLowerCase() : true)
      );
      updated.push(reader);

      await this.setItem('twd_registered_readers', updated);
      if (typeof window !== 'undefined') {
        localStorage.setItem('twd_registered_readers', JSON.stringify(updated));
        localStorage.setItem('twd_reader_id', reader.id);
        localStorage.setItem('twd_reader_status', reader.status);
      }
    } catch (err) {
      console.warn('Error saving local reader:', err);
    }
  }

  static async updateLocalReaderStatus(
    identifier: string, 
    status: ReaderStatus, 
    assignedRoutes?: string[],
    approvedBy?: string
  ): Promise<ReaderAccount | null> {
    try {
      const readers = await this.getLocalReaders();
      let updatedReader: ReaderAccount | null = null;
      const cleanId = (identifier || '').toLowerCase();
      const updated = readers.map((r) => {
        if (
          (r.id && r.id.toLowerCase() === cleanId) ||
          (r.username && r.username.toLowerCase() === cleanId) ||
          (r.employeeId && r.employeeId.toLowerCase() === cleanId)
        ) {
          const isDeactivating = status === 'terminated' || status === 'rejected';
          const updatedRoutes = isDeactivating
            ? (assignedRoutes !== undefined ? assignedRoutes : [])
            : (assignedRoutes && assignedRoutes.length > 0 ? assignedRoutes : r.assignedRoutes);

          const mod = {
            ...r,
            status,
            assignedRoutes: updatedRoutes,
            previousAssignedRoutes: isDeactivating && r.assignedRoutes && r.assignedRoutes.length > 0
              ? r.assignedRoutes
              : (r as any).previousAssignedRoutes,
            approvedAt: status === 'active' ? new Date().toISOString() : r.approvedAt,
            approvedBy: approvedBy || 'Admin Supervisor',
          };
          updatedReader = mod;
          return mod;
        }
        return r;
      });

      await this.setItem('twd_registered_readers', updated);
      if (typeof window !== 'undefined') {
        localStorage.setItem('twd_registered_readers', JSON.stringify(updated));
        if (updatedReader) {
          localStorage.setItem('twd_reader_status', status);
        }
      }
      return updatedReader;
    } catch {
      return null;
    }
  }

  // Initial Seed Consumers for Tagoloan Water District (WDT), Misamis Oriental (All Barangays)
  private static DEFAULT_SEED_CONSUMERS: Consumer[] = [...(FULL_SEED_CONSUMERS as unknown as Consumer[])];

  // One-time IndexedDB cleanup for legacy fake seed readings (00080->00095 / 00063->00080 / 00044->00063)
  // and bogus RDG-APP-*-0 duplicates without touching genuine field reader submissions.
  static async cleanLegacyFakeSeedDataOnce(): Promise<void> {
    const MIGRATION_KEY = 'migration_v4_clean_fake_seed_and_admin_artifacts';
    const alreadyDone = await this.getItem<boolean>(MIGRATION_KEY, false);
    if (alreadyDone) return;

    const db = await this.getDB();
    const zeroBaselineAccs = new Set<string>(
      this.DEFAULT_SEED_CONSUMERS
        .filter((c) => Number(c.previousReading || 0) === 0 && Boolean(c.accountNumber))
        .map((c) => c.accountNumber.trim().toLowerCase())
    );

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(['readings', 'consumers', 'keyval'], 'readwrite');
        const readingStore = tx.objectStore('readings');
        const consumerStore = tx.objectStore('consumers');
        const keyvalStore = tx.objectStore('keyval');

        const rReq = readingStore.getAll();
        const cReq = consumerStore.getAll();
        let allReadings: MeterReading[] | null = null;
        let allConsumers: Consumer[] | null = null;

        const runCleanup = () => {
          if (!allReadings || !allConsumers) return;
          const removedIds = new Set<string>();
          const remainingReadings: MeterReading[] = [];
          const currentMonthPrefix = new Date().toISOString().slice(0, 7);

          for (const r of allReadings) {
            const rId = String(r.id || '');
            const accKey = (r.accountNumber || '').trim().toLowerCase();
            const prev = Number(r.previousReading ?? 0);
            const curr = Number(r.currentReading ?? 0);
            const cons = Number(r.consumption ?? 0);
            const isKnownFakeSeedPair =
              (prev === 80 && curr === 95) ||
              (prev === 63 && curr === 80) ||
              (prev === 44 && curr === 63) ||
              (prev === 25 && curr === 44);
            const hasSeedOrAdminBillingStamp =
              r.approvedBy === 'Admin Billing Supervisor' ||
              r.readerName === 'Admin Billing Supervisor' ||
              r.readerName === 'Senior Field Reader' ||
              r.readerName === 'Field Inspector' ||
              r.readerId === 'ADMIN_APPROVED';

            const isFakeSeedHistPair =
              rId.startsWith('READ-HIST-') &&
              ((isKnownFakeSeedPair && (zeroBaselineAccs.has(accKey) || hasSeedOrAdminBillingStamp)) ||
                (zeroBaselineAccs.has(accKey) && (r.readerName === 'Senior Field Reader' || r.readerName === 'Field Inspector')));

            const isBogusZeroApp =
              rId.startsWith('RDG-APP-') &&
              ((prev === 0 && curr === 0 && cons === 0) ||
                (isKnownFakeSeedPair && hasSeedOrAdminBillingStamp));

            if (isFakeSeedHistPair || isBogusZeroApp) {
              readingStore.delete(r.id);
              removedIds.add(rId);
            } else {
              remainingReadings.push(r);
            }
          }

          for (const c of allConsumers) {
            const accKey = (c.accountNumber || '').trim().toLowerCase();
            const isZeroSeed = zeroBaselineAccs.has(accKey);
            const currReadingId = String(c.currentMonthReading?.id || '');
            const hadBadCurrReading =
              Boolean(currReadingId) &&
              (removedIds.has(currReadingId) || currReadingId.startsWith('READ-HIST-'));

            const accRealReadings = remainingReadings
              .filter(
                (r) =>
                  ((r.accountNumber || '').trim().toLowerCase() === accKey || (c.id && r.consumerId === c.id)) &&
                  r.approvalStatus !== 'rejected' &&
                  r.status !== 'REJECTED' &&
                  !String(r.id || '').startsWith('READ-HIST-')
              )
              .sort((a, b) => parseReadingTimestamp(b) - parseReadingTimestamp(a));

            const latestRealApproved = accRealReadings.find(
              (r) => r.approvalStatus === 'approved' || r.status === 'APPROVED'
            );

            const realCurrentCycle = accRealReadings.find(
              (r) =>
                r.approvalStatus === 'pending_approval' ||
                r.status === 'PENDING_SYNC' ||
                String(r.readingDate || '').startsWith(currentMonthPrefix) ||
                (currReadingId && !removedIds.has(currReadingId) && r.id === currReadingId)
            );

            const hasFakeSeedBaseline =
              isZeroSeed &&
              !latestRealApproved &&
              Number(c.previousReading || 0) > 0 &&
              (Number(c.previousReading) === 95 || Number(c.previousReading) === 80 || Number(c.previousReading) === 63);

            if (hadBadCurrReading || hasFakeSeedBaseline || (c.isReadThisMonth && !realCurrentCycle)) {
              const nextPrev = latestRealApproved
                ? Math.max(isZeroSeed ? 0 : Number(c.previousReading || 0), Number(latestRealApproved.currentReading || 0))
                : isZeroSeed
                ? 0
                : Number(c.previousReading || 0);

              consumerStore.put({
                ...c,
                previousReading: nextPrev,
                isReadThisMonth: Boolean(realCurrentCycle),
                currentMonthReading: realCurrentCycle,
              });
            }
          }

          keyvalStore.put({ key: MIGRATION_KEY, value: true });
        };

        rReq.onsuccess = () => {
          allReadings = rReq.result || [];
          runCleanup();
        };
        cReq.onsuccess = () => {
          allConsumers = cReq.result || [];
          runCleanup();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  // Initialize Database Helper and synchronize real consumers strictly for active reader routes
  static async init(
    routes?: string[] | string | null,
    reader?: { id?: string; username?: string } | null
  ): Promise<void> {
    try {
      await this.cleanLegacyFakeSeedDataOnce();

      const existing = await this.getAllConsumers();
      const needsFullSync = !existing || existing.length < 30;

      if (needsFullSync) {
        await this.saveConsumers(this.DEFAULT_SEED_CONSUMERS);
      } else {
        const missing = this.DEFAULT_SEED_CONSUMERS.filter(
          (sc) => !existing.some((ec) => ec.id === sc.id || ec.accountNumber === sc.accountNumber)
        );
        if (missing.length > 0) {
          await this.saveConsumers(missing);
        }
      }

      const existingReadings = await this.getAllReadings();
      if (!existingReadings || existingReadings.length === 0) {
        await this.saveReadingsBatch(SEED_HISTORICAL_READINGS);
      }

      const normalizedRoutes = Array.isArray(routes)
        ? routes.map((r) => String(r || '').trim()).filter(Boolean)
        : typeof routes === 'string'
        ? routes.split(/[,;|/]+/).map((r) => r.trim()).filter(Boolean)
        : [];

      // Only pull consumer updates from the server when a logged-in reader's assigned routes are known
      if (normalizedRoutes.length > 0) {
        try {
          const params = new URLSearchParams();
          params.append('zones', normalizedRoutes.join(','));
          params.append('includeInactive', 'true');
          if (reader?.id) params.append('readerId', reader.id);
          if (reader?.username) params.append('username', reader.username);

          const res = await universalApiFetch(`/api/consumers?${params.toString()}`, {
            headers: {
              'Accept': 'application/json',
              ...(reader?.id ? { 'x-reader-id': reader.id } : {}),
              'x-assigned-routes': normalizedRoutes.join(','),
            },
          });
          if (res.ok) {
            const data = await res.json();
            const serverConsumers = data?.consumers || data?.data;
            if (Array.isArray(serverConsumers) && serverConsumers.length > 0) {
              const scoped = serverConsumers.filter((c) => isConsumerInAssignedAreas(c, normalizedRoutes));
              if (scoped.length > 0) {
                await this.saveConsumers(scoped);
              }
            }
          }
        } catch {
          // Offline fallback is already loaded
        }
      }
    } catch (err) {
      console.warn('DatabaseHelper init error:', err);
    }
  }

  // Database Reset & Clear
  static async clearAllData(): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['consumers', 'readings', 'audit_logs', 'keyval'], 'readwrite');
      tx.objectStore('consumers').clear();
      tx.objectStore('readings').clear();
      tx.objectStore('audit_logs').clear();
      tx.objectStore('keyval').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to clear database'));
    });
  }
}
