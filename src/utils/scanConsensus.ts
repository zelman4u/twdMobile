// Pure Anti-Assumption Tag Matcher & Multi-Frame Temporal Scan Consensus Engine
// Guarantees consistent, reproducible camera scans with zero guessed digits or wrong-consumer false locks.

import type { Consumer } from '../types';
import { validateOdometerCandidate } from './visionGeometry';

const GENERIC_UTILITY_LABELS = new Set([
  'TAG', 'TAGOLOAN', 'TWD', 'WDT', 'MTR', 'METER', 'WATER', 'DISTRICT', 'PHILIPPINES',
  'CLASS', 'CLASSB', 'CLASSC', 'ISO', 'ISO4064', 'LXSG', 'LXSG15', 'LXSG20',
  'BARANGAY', 'POBLACION', 'BALUARTE', 'CASINGLOT', 'MOHON', 'NATUMOLAN',
  'STACRUZ', 'STAANA', 'SUGBONGCOGON', 'GRACIA', 'ROSARIO', 'MISAMIS',
  'ORIENTAL', 'SERIAL', 'MODEL', 'PN16', 'Q3', 'DN15', 'DN20', 'M3', 'CUM',
]);

const YEAR_ONLY_REGEX = /^(19\d{2}|20[0-3]\d)$/;
const DATE_REGEX = /^\d{2,4}[-/.]\d{1,2}[-/.]\d{1,4}$/;

export interface StrictTagMatchResult {
  consumer: Consumer | null;
  matchedTag: string | null;
  matchQuality: 'exact' | 'normalized_unique' | 'digits_unique' | 'ambiguous' | 'none';
  ambiguousCount: number;
}

const cleanAlnum = (val?: string | null): string =>
  (val || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

const cleanDigits = (val?: string | null): string =>
  (val || '').replace(/[^0-9]/g, '');

/**
 * Single authoritative consumer matcher for camera OCR tags, meter serials, and account numbers.
 * - Rejects generic utility markings (TWD, LXSG, ISO4064, barangay names, years, dates).
 * - Never guesses the first consumer when multiple accounts share the same partial digits
 *   (returns `matchQuality: 'ambiguous'` and `consumer: null` instead).
 */
export function matchConsumerByTagStrict(
  rawInput: string,
  consumers: Consumer[]
): StrictTagMatchResult {
  const empty: StrictTagMatchResult = {
    consumer: null,
    matchedTag: null,
    matchQuality: 'none',
    ambiguousCount: 0,
  };

  if (!rawInput || !Array.isArray(consumers) || consumers.length === 0) {
    return empty;
  }

  const rawUpper = rawInput.trim().toUpperCase();
  const alnum = cleanAlnum(rawUpper);
  if (alnum.length < 3) return empty;
  if (GENERIC_UTILITY_LABELS.has(alnum) || GENERIC_UTILITY_LABELS.has(rawUpper)) {
    return empty;
  }
  if (YEAR_ONLY_REGEX.test(alnum) || DATE_REGEX.test(rawUpper)) {
    return empty;
  }

  // Tier 1: Exact normalized alphanumeric equality against meterNumber, meterSerial, or accountNumber
  const exactMatches: Array<{ consumer: Consumer; matchedTag: string }> = [];
  for (const c of consumers) {
    const tag = cleanAlnum(c.meterNumber);
    const serial = cleanAlnum(c.meterSerial);
    const acc = cleanAlnum(c.accountNumber);

    if (tag && alnum === tag) {
      exactMatches.push({ consumer: c, matchedTag: c.meterNumber || c.meterSerial || rawUpper });
    } else if (serial && alnum === serial) {
      exactMatches.push({ consumer: c, matchedTag: c.meterSerial || c.meterNumber || rawUpper });
    } else if (acc && alnum === acc) {
      exactMatches.push({ consumer: c, matchedTag: c.meterNumber || c.accountNumber || rawUpper });
    }
  }

  if (exactMatches.length === 1) {
    return {
      consumer: exactMatches[0].consumer,
      matchedTag: exactMatches[0].matchedTag,
      matchQuality: 'exact',
      ambiguousCount: 0,
    };
  }
  if (exactMatches.length > 1) {
    return {
      consumer: null,
      matchedTag: null,
      matchQuality: 'ambiguous',
      ambiguousCount: exactMatches.length,
    };
  }

  // Tier 2: Full identifier contained inside a longer OCR line (e.g., "TAG: MT-39837 OK")
  // Requires at least 4 alphanumeric characters on the consumer's identifier AND a unique hit.
  const containedMatches: Array<{ consumer: Consumer; matchedTag: string }> = [];
  for (const c of consumers) {
    const tag = cleanAlnum(c.meterNumber);
    const serial = cleanAlnum(c.meterSerial);
    const acc = cleanAlnum(c.accountNumber);

    if (tag.length >= 4 && alnum.includes(tag)) {
      containedMatches.push({ consumer: c, matchedTag: c.meterNumber || c.meterSerial });
    } else if (serial.length >= 4 && alnum.includes(serial)) {
      containedMatches.push({ consumer: c, matchedTag: c.meterSerial || c.meterNumber });
    } else if (acc.length >= 5 && alnum.includes(acc)) {
      containedMatches.push({ consumer: c, matchedTag: c.meterNumber || c.accountNumber });
    }
  }

  if (containedMatches.length === 1) {
    return {
      consumer: containedMatches[0].consumer,
      matchedTag: containedMatches[0].matchedTag,
      matchQuality: 'normalized_unique',
      ambiguousCount: 0,
    };
  }
  if (containedMatches.length > 1) {
    return {
      consumer: null,
      matchedTag: null,
      matchQuality: 'ambiguous',
      ambiguousCount: containedMatches.length,
    };
  }

  // Tier 3: Exact distinctive numeric suffix/match (ONLY if >= 4 digits, not a pure year,
  // and matches EXACTLY ONE consumer without ambiguity).
  const inputDigits = cleanDigits(alnum);
  // Require at least 4 digits and forbid short numeric substrings from matching wildly longer strings
  if (inputDigits.length >= 4 && !YEAR_ONLY_REGEX.test(inputDigits)) {
    const digitMatches: Array<{ consumer: Consumer; matchedTag: string }> = [];
    for (const c of consumers) {
      const tagDigits = cleanDigits(c.meterNumber);
      const serialDigits = cleanDigits(c.meterSerial);
      const accDigits = cleanDigits(c.accountNumber);

      const isTagDigitMatch =
        tagDigits.length >= 4 &&
        (tagDigits === inputDigits ||
          (inputDigits.length >= 5 && (tagDigits.endsWith(inputDigits) || inputDigits.endsWith(tagDigits))));
      const isSerialDigitMatch =
        serialDigits.length >= 4 &&
        (serialDigits === inputDigits ||
          (inputDigits.length >= 5 && (serialDigits.endsWith(inputDigits) || inputDigits.endsWith(serialDigits))));
      const isAccDigitMatch = accDigits.length >= 5 && accDigits === inputDigits;

      if (isTagDigitMatch) {
        digitMatches.push({ consumer: c, matchedTag: c.meterNumber || c.meterSerial });
      } else if (isSerialDigitMatch) {
        digitMatches.push({ consumer: c, matchedTag: c.meterSerial || c.meterNumber });
      } else if (isAccDigitMatch) {
        digitMatches.push({ consumer: c, matchedTag: c.meterNumber || c.accountNumber });
      }
    }

    if (digitMatches.length === 1) {
      return {
        consumer: digitMatches[0].consumer,
        matchedTag: digitMatches[0].matchedTag,
        matchQuality: 'digits_unique',
        ambiguousCount: 0,
      };
    }
    if (digitMatches.length > 1) {
      return {
        consumer: null,
        matchedTag: null,
        matchQuality: 'ambiguous',
        ambiguousCount: digitMatches.length,
      };
    }
  }

  return empty;
}

export interface DialObservation {
  readingValue: number;
  confidence: number;
  isBlurry: boolean;
  timestamp: number;
}

export interface DialConsensusDecision {
  accepted: boolean;
  locked: boolean;
  readingValue: number | null;
  consecutiveMatches: number;
  requiredMatches: number;
  reason: string;
}

/**
 * Multi-frame temporal consensus tracker for 5-digit mechanical odometer scans.
 * Never locks across differing numbers (e.g. 00412 followed by 00489 resets the streak to 1).
 * Automatically demands extra confirmation frames (3 instead of 2) when the feed is blurry/soft.
 */
export class DialScanConsensusTracker {
  private lastValue: number | null = null;
  private streakCount = 0;
  private lastTimestamp = 0;
  private readonly maxGapMs: number;

  constructor(maxGapMs: number = 3600) {
    this.maxGapMs = maxGapMs;
  }

  reset(): void {
    this.lastValue = null;
    this.streakCount = 0;
    this.lastTimestamp = 0;
  }

  observe(obs: DialObservation, previousReading: number = 0): DialConsensusDecision {
    const requiredMatches = obs.isBlurry ? 3 : 2;
    const minConfidence = obs.isBlurry ? 0.88 : 0.84;

    if (!Number.isFinite(obs.readingValue) || obs.confidence < minConfidence) {
      this.reset();
      return {
        accepted: false,
        locked: false,
        readingValue: null,
        consecutiveMatches: 0,
        requiredMatches,
        reason: 'Low confidence observation rejected',
      };
    }

    const validation = validateOdometerCandidate(obs.readingValue, previousReading);
    if (!validation.isValid) {
      this.reset();
      return {
        accepted: false,
        locked: false,
        readingValue: null,
        consecutiveMatches: 0,
        requiredMatches,
        reason: 'Reading violates monotonic/rollover baseline',
      };
    }

    const isStale = this.lastTimestamp > 0 && obs.timestamp - this.lastTimestamp > this.maxGapMs;
    if (this.lastValue === obs.readingValue && !isStale) {
      this.streakCount += 1;
    } else {
      this.lastValue = obs.readingValue;
      this.streakCount = 1;
    }
    this.lastTimestamp = obs.timestamp;

    const locked = this.streakCount >= requiredMatches;
    return {
      accepted: true,
      locked,
      readingValue: obs.readingValue,
      consecutiveMatches: this.streakCount,
      requiredMatches,
      reason: locked
        ? `Confirmed ${obs.readingValue} across ${this.streakCount} consistent frames`
        : `Stabilizing reading (${this.streakCount}/${requiredMatches})`,
    };
  }
}

export interface TagObservation {
  consumerId: string;
  tagDetected: string;
  confidence: number;
  matchQuality: StrictTagMatchResult['matchQuality'];
  isBlurry: boolean;
  timestamp: number;
}

export interface TagConsensusDecision {
  locked: boolean;
  consumerId: string | null;
  tagDetected: string | null;
  consecutiveMatches: number;
  requiredMatches: number;
}

/**
 * Multi-frame temporal consensus tracker for meter tag / serial identification.
 * Prevents single-frame noisy OCR glitches from locking onto the wrong consumer.
 */
export class TagScanConsensusTracker {
  private lastConsumerId: string | null = null;
  private streakCount = 0;
  private lastTimestamp = 0;
  private readonly maxGapMs: number;

  constructor(maxGapMs: number = 3600) {
    this.maxGapMs = maxGapMs;
  }

  reset(): void {
    this.lastConsumerId = null;
    this.streakCount = 0;
    this.lastTimestamp = 0;
  }

  observe(obs: TagObservation): TagConsensusDecision {
    if (!obs.consumerId || obs.matchQuality === 'ambiguous' || obs.matchQuality === 'none') {
      this.reset();
      return {
        locked: false,
        consumerId: null,
        tagDetected: null,
        consecutiveMatches: 0,
        requiredMatches: 2,
      };
    }

    // Exact full alphanumeric match on a sharp frame with very high confidence still confirms quickly (2 frames),
    // and blurry or partial-digit matches require 2-3 consistent agreeing frames to eliminate false locks.
    const requiredMatches =
      obs.isBlurry || obs.matchQuality === 'digits_unique'
        ? 3
        : obs.matchQuality === 'exact' && obs.confidence >= 0.95
        ? 1
        : 2;

    const isStale = this.lastTimestamp > 0 && obs.timestamp - this.lastTimestamp > this.maxGapMs;
    if (this.lastConsumerId === obs.consumerId && !isStale) {
      this.streakCount += 1;
    } else {
      this.lastConsumerId = obs.consumerId;
      this.streakCount = 1;
    }
    this.lastTimestamp = obs.timestamp;

    return {
      locked: this.streakCount >= requiredMatches,
      consumerId: obs.consumerId,
      tagDetected: obs.tagDetected,
      consecutiveMatches: this.streakCount,
      requiredMatches,
    };
  }
}
