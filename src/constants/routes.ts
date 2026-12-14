// Tagoloan Water District (WDT) Official Service Locations & Occupancy Helpers
import { ReaderAccount, StaffUser } from '../types';

export const TAGOLOAN_BARANGAYS = [
  'Poblacion',
  'Baluarte',
  'Casinglot',
  'Mohon',
  'Natumolan',
  'Sta. Cruz',
  'Sta. Ana',
  'Sugbongcogon',
  'Gracia',
  'Rosario',
] as const;

export type TagoloanBarangay = typeof TAGOLOAN_BARANGAYS[number];

export interface LocationOccupancy {
  location: string;
  isOccupied: boolean;
  assignedReaderName?: string;
  assignedReaderId?: string;
  assignedReaderEmployeeId?: string;
  assignedReaderRole?: string;
  status?: string;
}

/**
 * Normalizes location string for robust case-insensitive and space-insensitive matching.
 * e.g. "Sta. Cruz", "Sta Cruz", "sta cruz", "STACRUZ" -> "stacruz"
 */
export function normalizeLocationName(name: string): string {
  if (!name) return '';
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Compares two location names ignoring spaces, punctuation, and casing.
 */
export function areLocationsEqual(a: string, b: string): boolean {
  return normalizeLocationName(a) === normalizeLocationName(b);
}

/**
 * Extracts and normalizes all assigned barangay/route names from any reader payload shape
 * (handles assignedRoutes[], comma-separated strings, targetRoute, zone, assignedZones, etc.).
 */
export function extractReaderRoutes(reader: any): string[] {
  if (!reader) return [];
  const rawSources = [
    reader.assignedRoutes,
    reader.routes,
    reader.assignedZones,
    reader.assignedBarangays,
    reader.coverageAreas,
    reader.assignedAreas,
    reader.targetRoute,
    reader.zone,
    reader.area,
    reader.barangay,
  ];

  const collected: string[] = [];
  const seen = new Set<string>();

  const pushToken = (val: string) => {
    const cleaned = val.trim();
    if (!cleaned) return;
    // Split comma, semicolon, pipe, or slash separated lists (e.g. "Casinglot, Rosario")
    const parts = cleaned.split(/[,;|/]+/);
    for (const part of parts) {
      let item = part
        .trim()
        .replace(/^zone\s*[\dA-Za-z-]+\s*[:\-–]\s*/i, '')
        .replace(/^brgy\.?\s*/i, '')
        .trim();
      if (!item) continue;
      // Map to official canonical Tagoloan barangay name when matched
      const canonical = TAGOLOAN_BARANGAYS.find(b => normalizeLocationName(b) === normalizeLocationName(item));
      if (canonical) {
        item = canonical;
      }
      const key = normalizeLocationName(item);
      if (key && !seen.has(key)) {
        seen.add(key);
        collected.push(item);
      }
    }
  };

  for (const src of rawSources) {
    if (!src) continue;
    if (Array.isArray(src)) {
      for (const entry of src) {
        if (typeof entry === 'string') {
          pushToken(entry);
        } else if (entry && typeof entry === 'object') {
          pushToken(String(entry.name || entry.location || entry.barangay || ''));
        }
      }
    } else if (typeof src === 'string') {
      pushToken(src);
    }
    // Continue checking fallbacks only if nothing has been collected yet
    if (collected.length > 0) {
      break;
    }
  }

  return collected;
}

/**
 * Checks if a meter reader account is deactivated, terminated, deleted, or inactive.
 * When mobile detects any deactivated account, its assigned routes are automatically freed.
 */
export function isReaderAccountDeactivated(r: any): boolean {
  if (!r) return true;
  const status = String(r.status || '').trim().toLowerCase();
  const empStatus = String(r.employmentStatus || '').trim().toLowerCase();
  const isTerminatedFlag = Boolean(r.isTerminated || r.isDeactivated || r.isDeleted || r.deleted);

  if (isTerminatedFlag) return true;

  const DEACTIVATED_STATUSES = new Set([
    'terminated',
    'inactive',
    'deactivated',
    'rejected',
    'suspended',
    'revoked',
    'disabled',
    'locked',
    'deleted',
    'removed',
    'archived',
    'pending',
    'unconfirmed',
  ]);

  if (DEACTIVATED_STATUSES.has(status) || DEACTIVATED_STATUSES.has(empStatus)) {
    return true;
  }

  // Must have status === 'active' or employmentStatus === 'active'
  if (status !== 'active' && empStatus !== 'active') {
    return true;
  }

  return false;
}

/**
 * Calculates the occupancy of all Tagoloan barangays based on current active meter readers.
 * If `excludeReaderId` is provided (e.g. when an existing reader or admin is editing their own routes),
 * that reader's current assignments will not count as occupied by someone else.
 * 
 * AUTOMATIC AVAILABILITY RULE:
 * When an account is detected as deactivated, terminated, or inactive, its assigned area routes
 * automatically become unassigned, available, and open for other meter readers to register or claim.
 */
export function calculateLocationOccupancies(
  readers: Array<ReaderAccount | StaffUser>,
  excludeReaderId?: string
): LocationOccupancy[] {
  // Filter for active readers only. Any deactivated, terminated, or revoked accounts automatically release routes!
  const activeReaders = (readers || []).filter((r) => {
    if (!r) return false;
    const rId = (r.id || '').toLowerCase();
    const rEmpId = (r.employeeId || '').toLowerCase();
    const rUname = (r.username || '').toLowerCase();
    const targetEx = (excludeReaderId || '').toLowerCase();

    if (targetEx && (rId === targetEx || rEmpId === targetEx || rUname === targetEx)) {
      return false; // exclude self
    }

    // If mobile detects a deactivated or terminated account, its area route is automatically released and available!
    if (isReaderAccountDeactivated(r)) {
      return false;
    }

    return true;
  });

  return TAGOLOAN_BARANGAYS.map((barangay) => {
    const normBarangay = normalizeLocationName(barangay);

    // Find if any active reader is assigned to this location
    const occupyingReader = activeReaders.find((reader) => {
      const routes = extractReaderRoutes(reader);
      return routes.some((rt) => normalizeLocationName(rt) === normBarangay);
    });

    if (occupyingReader) {
      return {
        location: barangay,
        isOccupied: true,
        assignedReaderName: occupyingReader.name,
        assignedReaderId: occupyingReader.id,
        assignedReaderEmployeeId: occupyingReader.employeeId,
        assignedReaderRole: (occupyingReader as any).role || 'Meter Reader',
        status: occupyingReader.status,
      };
    }

    return {
      location: barangay,
      isOccupied: false,
    };
  });
}

/**
 * Checks if a specific location is currently occupied by an active reader.
 */
export function checkIsLocationOccupied(
  location: string,
  readers: Array<ReaderAccount | StaffUser>,
  excludeReaderId?: string
): { isOccupied: boolean; assignedReaderName?: string } {
  const occupancies = calculateLocationOccupancies(readers, excludeReaderId);
  const matched = occupancies.find((o) => areLocationsEqual(o.location, location));
  if (matched && matched.isOccupied) {
    return {
      isOccupied: true,
      assignedReaderName: matched.assignedReaderName,
    };
  }
  return { isOccupied: false };
}

/**
 * Normalizes text for barangay / route code matching by handling aliases like 'santa' vs 'sta.'
 */
function cleanRouteString(s: string): string {
  if (!s) return '';
  return s
    .toLowerCase()
    .replace(/santa\s+/g, 'sta. ')
    .replace(/santa/g, 'sta')
    .replace(/brgy\.?\s*/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Canonical route & area isolation validator:
 * Verifies if a given consumer belongs to the meter reader's assigned areas/routes.
 * Supports single or multiple assigned areas, route codes, and barangay aliases.
 */
const BRGY_CANONICAL: Record<string, { brgy: string; id: string; prefix: string }> = {
  poblacion: { brgy: 'poblacion', id: 'brg01', prefix: 'rtpob' },
  natumolan: { brgy: 'natumolan', id: 'brg02', prefix: 'rtnat' },
  baluarte: { brgy: 'baluarte', id: 'brg03', prefix: 'rtbal' },
  staana: { brgy: 'staana', id: 'brg04', prefix: 'rtsna' },
  stacruz: { brgy: 'stacruz', id: 'brg05', prefix: 'rtscz' },
  mohon: { brgy: 'mohon', id: 'brg06', prefix: 'rtmoh' },
  gracia: { brgy: 'gracia', id: 'brg07', prefix: 'rtgra' },
  casinglot: { brgy: 'casinglot', id: 'brg08', prefix: 'rtcas' },
  sugbongcogon: { brgy: 'sugbongcogon', id: 'brg09', prefix: 'rtsug' },
  rosario: { brgy: 'rosario', id: 'brg10', prefix: 'rtros' },
};

export function isConsumerInAssignedAreas(
  consumer: any,
  assignedRoutes?: string[] | string | null
): boolean {
  if (!consumer) return false;
  if (!assignedRoutes) return false;

  const list = Array.isArray(assignedRoutes) ? assignedRoutes : assignedRoutes.split(/[,;|/]+/);
  const allowed = list.map((r) => r.trim()).filter(Boolean);

  if (allowed.length === 0) return false;

  // If explicit admin 'all' is requested
  if (allowed.some((r) => r.toLowerCase() === 'all' || r.toLowerCase() === 'all tagoloan districts' || r === '*')) {
    return true;
  }

  const cBrgy = cleanRouteString(consumer.barangay || '');
  const cBrgyId = cleanRouteString(consumer.barangayId || '');
  const cRoute = cleanRouteString(consumer.routeCode || '');
  const cSitio = cleanRouteString(consumer.sitioZone || '');
  const cAddr = cleanRouteString(consumer.address || '');

  // If the consumer record explicitly specifies a barangay name (not just a generic "Zone 1" / "Purok 2" label),
  // it is authoritative and must NOT be overridden by a stale legacy barangayId (e.g. BRG-01) or routeCode (e.g. RT-POB-01).
  const isGenericBrgyLabel = /^(zone|purok|sitio)\d*[a-z]?$/.test(cBrgy);
  const hasExplicitBarangay = Boolean(cBrgy) && !isGenericBrgyLabel;
  const consumerCanonicalKey = hasExplicitBarangay
    ? Object.entries(BRGY_CANONICAL).find(
        ([, meta]) => cBrgy === meta.brgy || cBrgy.includes(meta.brgy)
      )?.[0]
    : undefined;

  return allowed.some((rawTarget) => {
    if (!rawTarget) return false;
    const target = cleanRouteString(rawTarget.replace(/^zone\s*[\dA-Za-z-]+\s*[:\-–]\s*/i, ''));
    if (!target) return false;

    if (target === 'all' || target === '*') return true;

    // 1. Direct barangay equality or inclusion
    if (cBrgy && (cBrgy === target || (target.length >= 4 && cBrgy.includes(target)))) {
      return true;
    }

    // 2. Canonical mapping for Tagoloan official barangays
    let targetCanonicalKey: string | undefined;
    for (const [key, meta] of Object.entries(BRGY_CANONICAL)) {
      if (
        target === key ||
        (target.length >= 4 && !target.startsWith('zone') && !target.startsWith('purok') && key.includes(target))
      ) {
        targetCanonicalKey = key;
        if (cBrgy === meta.brgy || (hasExplicitBarangay && cBrgy.includes(meta.brgy))) {
          return true;
        }
        // Only fall back to barangayId / routeCode prefix when consumer lacks an explicit barangay name
        if (!hasExplicitBarangay) {
          if (cBrgyId === meta.id) return true;
          if (cRoute.startsWith(meta.prefix)) return true;
        }
      }
    }

    // Never allow fallback fields (barangayId/routeCode/sitio) to match a different canonical barangay
    if (consumerCanonicalKey && targetCanonicalKey && consumerCanonicalKey !== targetCanonicalKey) {
      return false;
    }

    // 3. Specific route code or sitio matches (avoid generic "Zone 1" matching across different barangays)
    const isGenericZoneToken = /^(zone|purok|sitio)\d*[a-z]?$/.test(target);
    if (!hasExplicitBarangay) {
      if (!isGenericZoneToken || !cBrgy) {
        if (cRoute && cRoute === target) return true;
        if (cSitio && (cSitio === target || (target.length >= 5 && cSitio.includes(target)))) return true;
      }
      if (cBrgyId && cBrgyId === target) return true;
    } else if (!targetCanonicalKey && !consumerCanonicalKey) {
      // Non-canonical custom area name fallback when consumer barangay isn't a canonical barangay mismatch
      if (!isGenericZoneToken && cRoute && cRoute === target) return true;
    }

    // 4. Fallback if consumer has no barangay specified
    if (!cBrgy && cAddr && target.length >= 5 && cAddr.includes(target)) {
      return true;
    }

    return false;
  });
}

/**
 * Consumer Route Sync & Admin ID Issuance Validation:
 * Consumers are strictly verified to ensure both Account Number and Meter Tag Number are present.
 * Any account starting with PENDING or unassigned is not issued.
 */
export function isConsumerAccountIssued(c: any): boolean {
  if (!c) return false;
  const acct = (c.accountNumber || '').toString().trim().toUpperCase();
  const meter = (c.meterNumber || c.meterSerial || '').toString().trim().toUpperCase();

  const hasValidAccount = Boolean(
    acct !== '' && 
    !acct.startsWith('PENDING') && 
    acct !== 'UNISSUED' &&
    acct !== 'UNASSIGNED' &&
    acct !== 'PENDING ADMIN ISSUANCE'
  );

  const hasValidMeter = Boolean(
    meter !== '' && 
    !meter.startsWith('PENDING') && 
    meter !== 'UNISSUED' &&
    meter !== 'UNASSIGNED'
  );

  return hasValidAccount && hasValidMeter;
}

export function isConsumerDisconnected(c: any): boolean {
  if (!c) return false;
  if (c.isBlocked === true || c.blocked === true || c.isDeactivated === true) return true;
  const status = String(c.status || '').trim().toLowerCase();
  const meterStatus = String(c.meterStatus || c.waterMeterStatus || '').trim().toLowerCase();
  return (
    status === 'disconnected' ||
    status === 'disconnection notice' ||
    status === 'disconnection_notice' ||
    status === 'for disconnection' ||
    status === 'for_disconnection' ||
    status === 'inactive' ||
    status === 'deactivated' ||
    status === 'blocked' ||
    status === 'suspended' ||
    status === 'locked' ||
    status === 'archived' ||
    status === 'for inspection' ||
    status === 'for_inspection' ||
    meterStatus === 'disconnected' ||
    meterStatus === 'inactive' ||
    meterStatus === 'deactivated' ||
    meterStatus === 'blocked'
  );
}

export function isConsumerUnverified(c: any): boolean {
  if (!c) return true;
  if (!isConsumerAccountIssued(c)) return true;
  if (c.verified === false || c.isVerified === false) return true;
  const status = String(c.status || '').trim().toLowerCase();
  return (
    status === 'pending' ||
    status === 'pending_approval' ||
    status === 'pending_installation' ||
    status === 'installation_not_scheduled'
  );
}

export function isValidatedForFieldReading(c: any): boolean {
  if (!c) return false;

  // 1. Must satisfy Admin ID Issuance & Verification Gate
  if (isConsumerUnverified(c)) {
    return false;
  }

  // 2. Check Consumer Account Status: blocked, disconnected, archived, or inactive accounts are NOT available for field reading
  if (isConsumerDisconnected(c)) {
    return false;
  }

  // 3. Physical meter operational status: if marked damaged, maintenance, faulty, unassigned, or blocked, reader cannot read
  const meterStatus = (c.meterStatus || c.waterMeterStatus || '').toString().trim().toLowerCase();
  if (
    meterStatus === 'damaged' ||
    meterStatus === 'maintenance' ||
    meterStatus === 'under_maintenance' ||
    meterStatus === 'under maintenance' ||
    meterStatus === 'faulty' ||
    meterStatus === 'unassigned' ||
    meterStatus === 'blocked'
  ) {
    return false;
  }

  return true;
}

/**
 * Returns a human-friendly explanation of why a consumer is not available for field reading.
 */
export function getConsumerDeactivationReason(c: any): string | null {
  if (!c) return 'Consumer record not found';

  if (!isConsumerAccountIssued(c)) {
    return 'Awaiting Admin ID Issuance: Account Number and Tag Number not yet issued.';
  }

  const meterStatus = (c.meterStatus || c.waterMeterStatus || '').toString().trim().toLowerCase();
  if (meterStatus === 'damaged' || meterStatus === 'faulty') {
    return 'Water Meter marked as DAMAGED by Central Admin in Water Meters module.';
  }
  if (meterStatus === 'maintenance' || meterStatus === 'under_maintenance' || meterStatus === 'under maintenance') {
    return 'Water Meter marked UNDER MAINTENANCE by Central Admin in Water Meters module.';
  }
  if (meterStatus === 'inactive' || meterStatus === 'deactivated') {
    return 'Water Meter deactivated (INACTIVE) by Central Admin in Water Meters module.';
  }
  if (meterStatus === 'unassigned') {
    return 'Water Meter is UNASSIGNED in Water Meters hardware inventory.';
  }
  if (meterStatus === 'blocked') {
    return 'Water Meter BLOCKED by Central Admin.';
  }

  const status = (c.status || '').toString().trim().toLowerCase();
  if (c.isBlocked === true || c.blocked === true || status === 'blocked' || status === 'locked') {
    return 'Consumer Account BLOCKED by Central Admin.';
  }
  if (status === 'suspended') {
    return 'Consumer Account SUSPENDED by Central Admin.';
  }
  if (status === 'inactive' || status === 'deactivated' || c.isDeactivated === true) {
    return 'Consumer Account marked INACTIVE / DEACTIVATED by Central Admin.';
  }
  if (status === 'disconnected') {
    return 'Water Service DISCONNECTED by Central Admin (Delinquency / Request).';
  }
  if (
    status === 'disconnection notice' ||
    status === 'disconnection_notice' ||
    status === 'for disconnection' ||
    status === 'for_disconnection'
  ) {
    return 'DISCONNECTION NOTICE issued by Central Admin. Pending settlement.';
  }
  if (status === 'archived') {
    return 'Consumer Account ARCHIVED by Central Admin.';
  }
  if (status === 'for inspection' || status === 'for_inspection') {
    return 'Account marked FOR INSPECTION by Central Admin.';
  }
  if (status === 'pending_approval' || status === 'pending' || status === 'pending_installation') {
    return 'Pending administrative approval / installation verification.';
  }
  if (c.verified === false || c.isVerified === false) {
    return 'Consumer account pending verification by Central Admin.';
  }

  return null;
}

/**
 * Formats a water meter reading into a strictly 5-digit whole-number odometer string from 00000 to 99999.
 * Water meter readings are whole numbers only and never contain decimal points or commas.
 */
export function formatOdometerReading(value: number | string | undefined | null): string {
  if (value === undefined || value === null || value === '') return '00000';
  const clean = String(value).replace(/\D/g, '');
  if (!clean) return '00000';
  const num = Math.min(99999, Math.max(0, parseInt(clean, 10) || 0));
  return String(num).padStart(5, '0');
}

/**
 * Cleans user input to strictly allow 5-digit whole numbers (00000 to 99999).
 * Strips decimal points (.), commas (,), negative signs (-), and all non-numeric characters.
 */
export function cleanOdometerInput(input: string): string {
  if (!input) return '';
  return input.replace(/\D/g, '').slice(0, 5);
}

/**
 * Parses an odometer reading into an integer between 0 and 99999.
 */
export function parseOdometerReading(input: number | string | undefined | null): number {
  if (typeof input === 'number') {
    if (isNaN(input)) return 0;
    return Math.min(99999, Math.max(0, Math.floor(input)));
  }
  const clean = cleanOdometerInput(String(input || ''));
  if (!clean) return 0;
  return Math.min(99999, Math.max(0, parseInt(clean, 10)));
}

/**
 * Safely parses any reading record into a deterministic epoch timestamp in milliseconds.
 * Handles ISO strings (approvedAt, createdAt), 12-hour AM/PM times (e.g. "09:30 AM", "10:00 PM"),
 * and YYYY-MM-DD date strings without ever returning NaN.
 */
export function parseReadingTimestamp(reading: any): number {
  if (!reading) return 0;

  const parseIso = (val: any): number => {
    if (!val) return 0;
    const t = new Date(val).getTime();
    return !isNaN(t) && t > 0 ? t : 0;
  };

  // 1. Prioritize actual readingDate (+ readingTime) so historical cycles approved later
  // never sort out of order above newer reading cycles.
  const rawDateStr = reading.readingDate || reading.date;
  if (rawDateStr && typeof rawDateStr === 'string') {
    const parts = rawDateStr.trim().split('-');
    if (parts.length === 3) {
      const yr = parseInt(parts[0], 10);
      const mo = parseInt(parts[1], 10) - 1;
      const da = parseInt(parts[2], 10);

      if (!isNaN(yr) && !isNaN(mo) && !isNaN(da)) {
        const timeStr = reading.readingTime || reading.time;
        if (timeStr && typeof timeStr === 'string') {
          const timeMatch = timeStr.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
          if (timeMatch) {
            let hours = parseInt(timeMatch[1], 10);
            const minutes = parseInt(timeMatch[2], 10);
            const seconds = timeMatch[3] ? parseInt(timeMatch[3], 10) : 0;
            const meridiem = timeMatch[4] ? timeMatch[4].toUpperCase() : null;
            if (meridiem === 'PM' && hours < 12) hours += 12;
            if (meridiem === 'AM' && hours === 12) hours = 0;
            const exact = new Date(yr, mo, da, hours, minutes, seconds).getTime();
            if (!isNaN(exact) && exact > 0) return exact;
          }
        }

        // If readingTime wasn't provided, use submittedAt/createdAt/approvedAt only when it falls on the same readingDate
        const sameDayPrefix = rawDateStr.trim().slice(0, 10);
        for (const isoCandidate of [reading.submittedAt, reading.createdAt, reading.approvedAt, reading.receivedAt]) {
          if (typeof isoCandidate === 'string' && isoCandidate.startsWith(sameDayPrefix)) {
            const isoMs = parseIso(isoCandidate);
            if (isoMs > 0) return isoMs;
          }
        }

        const dayNoon = new Date(yr, mo, da, 12, 0, 0).getTime();
        if (!isNaN(dayNoon) && dayNoon > 0) return dayNoon;
      }
    }
  }

  // 2. Fallback to ISO timestamps if readingDate is absent or unparseable
  for (const isoCandidate of [reading.submittedAt, reading.createdAt, reading.approvedAt, reading.receivedAt]) {
    const t = parseIso(isoCandidate);
    if (t > 0) return t;
  }

  const fallback = rawDateStr ? new Date(rawDateStr).getTime() : 0;
  return isNaN(fallback) ? 0 : fallback;
}


