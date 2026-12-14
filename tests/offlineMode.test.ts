import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isOfflineFallbackPayload,
  shouldBlockLoginWithServerMessage,
  resolveEffectiveOnlineState,
  shouldPauseWebSocket,
  resolveReadingSaveFeedback,
} from '../src/utils/offlinePolicy.ts';

describe('Offline mode policy & resilience logic', () => {
  it('identifies synthetic offline fallback payloads via body flag or header', () => {
    assert.equal(isOfflineFallbackPayload({ isOfflineFallback: true, message: 'Operating in local offline database mode' }), true);
    assert.equal(isOfflineFallbackPayload({ success: true }, 'true'), true);
    assert.equal(isOfflineFallbackPayload({ success: false, message: 'Invalid credentials' }, null), false);
    assert.equal(isOfflineFallbackPayload(null, null), false);
  });

  it('never blocks offline login when universalApiFetch returns synthetic 200 offline fallback', () => {
    const syntheticOfflineBody = {
      success: true,
      isOfflineFallback: true,
      message: 'Operating in local offline database mode',
    };
    assert.equal(shouldBlockLoginWithServerMessage(200, syntheticOfflineBody, 'true'), false);
    assert.equal(shouldBlockLoginWithServerMessage(200, syntheticOfflineBody, null), false);
  });

  it('blocks login when server returns a genuine 401/403 authentication rejection', () => {
    assert.equal(
      shouldBlockLoginWithServerMessage(401, { success: false, message: 'Invalid username or PIN' }),
      true
    );
    assert.equal(
      shouldBlockLoginWithServerMessage(403, { success: false, message: 'Account terminated' }),
      true
    );
    assert.equal(
      shouldBlockLoginWithServerMessage(503, { success: false, message: 'Server unavailable' }),
      false
    );
  });

  it('computes effective online state and WebSocket pause policy accurately', () => {
    assert.equal(resolveEffectiveOnlineState(true, false), true);
    assert.equal(resolveEffectiveOnlineState(true, true), false);
    assert.equal(resolveEffectiveOnlineState(false, false), false);
    assert.equal(resolveEffectiveOnlineState(false, true), false);

    assert.equal(shouldPauseWebSocket(true, false), false);
    assert.equal(shouldPauseWebSocket(true, true), true);
    assert.equal(shouldPauseWebSocket(false, false), true);
  });

  it('returns clear offline feedback and suppresses duplicate WebSocket fallback when saving offline', () => {
    const offlineOutcome = resolveReadingSaveFeedback({
      success: true,
      isOffline: true,
      isOfflineSaved: true,
      centralForwarded: false,
      isApproved: false,
    });
    assert.equal(offlineOutcome.localStatus, 'PENDING_SYNC');
    assert.equal(offlineOutcome.shouldSendLiveWsFallback, false);
    assert.match(offlineOutcome.feedback, /offline/i);
    assert.match(offlineOutcome.feedback, /automatic upload/i);
  });

  it('distinguishes central-confirmed online saves from gateway-retry saves', () => {
    const syncedOutcome = resolveReadingSaveFeedback({
      success: true,
      isOffline: false,
      isOfflineSaved: false,
      centralForwarded: true,
      isApproved: false,
    });
    assert.equal(syncedOutcome.localStatus, 'SYNCED');
    assert.equal(syncedOutcome.shouldSendLiveWsFallback, false);

    const gatewayRetryOutcome = resolveReadingSaveFeedback({
      success: true,
      isOffline: false,
      isOfflineSaved: false,
      centralForwarded: false,
      isApproved: false,
    });
    assert.equal(gatewayRetryOutcome.localStatus, 'PENDING_SYNC');
    assert.equal(gatewayRetryOutcome.shouldSendLiveWsFallback, true);
  });
});
