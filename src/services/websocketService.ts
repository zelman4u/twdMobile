// Real-Time WebSocket & Telemetry Client Engine for Tagoloan Water District Field System
// Features exponential backoff reconnection, offline message buffering, and telemetry diagnostics

import { getApiBaseUrl } from './apiConfig';
import { wsRateLimiter } from './rateLimiter';
import { shouldPauseWebSocket } from '../utils/offlinePolicy';

export type WSConnectionStatus = 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'RECONNECTING';

export interface WSEventPacket {
  type: string;
  timestamp: string;
  payload: any;
}

export type WSEventCallback = (data: WSEventPacket) => void;

export interface WSTelemetryStats {
  status: WSConnectionStatus;
  latencyMs: number;
  messagesSent: number;
  messagesReceived: number;
  lastEventTime: string | null;
  lastEventType: string | null;
  activePeers: number;
  serverNode: string;
  reconnectAttempts: number;
  nextReconnectDelayMs: number | null;
  bufferedMessagesCount: number;
  connectionUrl: string;
  isReconnecting: boolean;
  rateLimitThrottledCount: number;
  clientRateTokens: number;
}

class WebSocketServiceClass {
  private socket: WebSocket | null = null;
  private listeners: Set<WSEventCallback> = new Set();
  private statusListeners: Set<(status: WSConnectionStatus) => void> = new Set();
  private statsListeners: Set<(stats: WSTelemetryStats) => void> = new Set();

  private status: WSConnectionStatus = 'DISCONNECTED';
  private reconnectAttempts = 0;
  private reconnectTimeoutId: any = null;
  private heartbeatIntervalId: any = null;
  private sessionRefreshTimeoutId: any = null;
  private isExplicitlyClosed = false;
  private isRefreshingSession = false;
  private pingTimestamp = 0;
  private lastPongReceivedTime = 0;
  private outboundQueue: WSEventPacket[] = [];
  private connectionLogs: string[] = [];
  private currentWsUrl = '';

  // Telemetry stats
  private stats: WSTelemetryStats = {
    status: 'DISCONNECTED',
    latencyMs: 0,
    messagesSent: 0,
    messagesReceived: 0,
    lastEventTime: null,
    lastEventType: null,
    activePeers: 1,
    serverNode: 'Tagoloan District Central Cloud',
    reconnectAttempts: 0,
    nextReconnectDelayMs: null,
    bufferedMessagesCount: 0,
    connectionUrl: '',
    isReconnecting: false,
    rateLimitThrottledCount: 0,
    clientRateTokens: wsRateLimiter.getStats().currentTokens,
  };

  private recentEvents: WSEventPacket[] = [];

  constructor() {
    this.setupWindowListeners();
  }

  private setupWindowListeners() {
    if (typeof window === 'undefined') return;

    // Auto-reconnect on network online event (unless Field Offline Mode is enabled)
    window.addEventListener('online', () => {
      if (this.isExplicitlyClosed || this.isOfflinePaused()) return;
      const isAlreadyActiveOrConnecting =
        this.socket &&
        (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING);
      if (isAlreadyActiveOrConnecting) {
        return;
      }
      this.log('Network status changed: ONLINE. Re-establishing WebSocket link...');
      this.reconnectAttempts = 0;
      this.connect();
    });

    // Cleanly pause WebSocket when browser goes offline so it does not spam failed reconnect attempts
    window.addEventListener('offline', () => {
      this.pauseForOffline('Network status changed: OFFLINE. Pausing WebSocket until connection returns.');
    });

    // Auto-reconnect when tab becomes active / visible again
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          if (!this.isExplicitlyClosed && !this.isOfflinePaused() && this.status !== 'CONNECTED' && this.status !== 'CONNECTING') {
            this.log('Tab became visible. Checking connection status...');
            this.forceReconnect();
          }
        }
      });
    }
  }

  private isOfflinePaused(): boolean {
    if (typeof window === 'undefined') return false;
    const isSimulatedOffline = window.localStorage?.getItem('twd_simulated_offline') === 'true';
    const navOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    return shouldPauseWebSocket(navOnline, isSimulatedOffline);
  }

  private pauseForOffline(reason?: string) {
    if (this.reconnectTimeoutId) {
      clearTimeout(this.reconnectTimeoutId);
      this.reconnectTimeoutId = null;
    }
    this.stopHeartbeat();
    this.stopSessionRefresh();
    this.reconnectAttempts = 0;
    if (this.socket) {
      try {
        this.socket.onclose = null;
        this.socket.onerror = null;
        this.socket.close(1000, 'Offline mode active');
      } catch {
        // ignore
      }
      this.socket = null;
    }
    this.setStatus('DISCONNECTED');
    this.updateStats({
      nextReconnectDelayMs: null,
      isReconnecting: false,
      serverNode: 'Offline Mode (Local Storage Active)',
    });
    if (reason) {
      this.log(reason, 'info');
    }
  }

  public setOfflineMode(offline: boolean) {
    if (offline) {
      this.pauseForOffline('Field Offline Mode enabled. WebSocket paused cleanly.');
    } else if (!this.isExplicitlyClosed && !this.isOfflinePaused()) {
      this.log('Field Offline Mode disabled. Resuming WebSocket connection...');
      this.reconnectAttempts = 0;
      this.connect();
    }
  }

  private log(message: string, level: 'info' | 'warn' | 'error' = 'info') {
    const timestamp = new Date().toLocaleTimeString();
    const formatted = `[${timestamp}] ${message}`;
    this.connectionLogs.unshift(formatted);
    if (this.connectionLogs.length > 50) {
      this.connectionLogs.pop();
    }

    if (level === 'error') {
      console.error(`[TWD-WS] ${formatted}`);
    } else if (level === 'warn') {
      console.warn(`[TWD-WS] ${formatted}`);
    } else {
      console.log(`[TWD-WS] ${formatted}`);
    }
  }

  /**
   * Resolves the WebSocket target URL dynamically based on environment and custom API configuration
   */
  private resolveWsUrl(): string {
    if (typeof window === 'undefined') return '';

    try {
      const customBase = getApiBaseUrl();
      if (customBase && (customBase.startsWith('http://') || customBase.startsWith('https://'))) {
        const parsed = new URL(customBase);
        const protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
        return `${protocol}//${parsed.host}/ws`;
      }
    } catch {
      // Fallback to location
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }

  public init() {
    this.isExplicitlyClosed = false;

    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.reconnectAttempts = 0;
    this.connect();
  }

  public forceReconnect() {
    this.isExplicitlyClosed = false;
    this.reconnectAttempts = 0;
    if (this.reconnectTimeoutId) {
      clearTimeout(this.reconnectTimeoutId);
      this.reconnectTimeoutId = null;
    }
    this.stopHeartbeat();
    this.stopSessionRefresh();
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore
      }
      this.socket = null;
    }
    this.log('Manual reconnect requested. Initiating connection immediately...');
    this.connect();
  }

  private connect() {
    if (this.isExplicitlyClosed) {
      return;
    }

    if (this.isOfflinePaused()) {
      this.pauseForOffline();
      return;
    }

    if (this.reconnectTimeoutId) {
      clearTimeout(this.reconnectTimeoutId);
      this.reconnectTimeoutId = null;
    }

    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const wsUrl = this.resolveWsUrl();
    this.currentWsUrl = wsUrl;

    if (!wsUrl) {
      this.log('Unable to resolve WebSocket URL (window undefined).', 'warn');
      return;
    }

    try {
      this.setStatus('CONNECTING');
      this.log(`Attempting connection to ${wsUrl} (attempt #${this.reconnectAttempts + 1})...`);

      this.socket = new WebSocket(wsUrl);

      this.socket.onopen = () => {
        this.log(`Connection established with Central Node: ${wsUrl}`);
        this.reconnectAttempts = 0;
        this.lastPongReceivedTime = Date.now();
        this.setStatus('CONNECTED');
        this.updateStats({
          serverNode: 'Tagoloan Central Gateway (Live WebSocket)',
          nextReconnectDelayMs: null,
          connectionUrl: wsUrl,
          isReconnecting: false,
        });

        // Ping immediately to measure round-trip latency
        this.ping();
        this.startHeartbeat();
        this.scheduleSessionRefresh();

        // Flush queued outbound messages
        this.flushOutboundQueue();
      };

      this.socket.onmessage = (event) => {
        try {
          const parsed: WSEventPacket = JSON.parse(event.data);
          this.lastPongReceivedTime = Date.now();

          if (parsed.type === 'PONG' && this.pingTimestamp > 0) {
            const latency = Math.max(1, Math.round(Date.now() - this.pingTimestamp));
            this.updateStats({ latencyMs: latency });
          }

          if (parsed.type === 'CONNECTION_ESTABLISHED' && parsed.payload) {
            this.updateStats({
              activePeers: parsed.payload.activePeers || 1,
              serverNode: parsed.payload.server || this.stats.serverNode,
            });
            this.log(`Handshake confirmed: ${parsed.payload.server || 'Tagoloan Billing Node'}`);
          }

          if (parsed.type === 'SERVER_HEARTBEAT' && parsed.payload) {
            this.updateStats({
              activePeers: parsed.payload.activeClientsCount || this.stats.activePeers,
            });
          }

          this.stats.messagesReceived++;
          this.stats.lastEventTime = new Date().toLocaleTimeString();
          this.stats.lastEventType = parsed.type;
          this.updateStats({});

          this.recentEvents = [parsed, ...this.recentEvents.slice(0, 49)];

          this.listeners.forEach((callback) => {
            try {
              const res: any = callback(parsed);
              if (res && typeof res.catch === 'function') {
                res.catch((err: any) => {
                  console.warn('[TWD-WS] Async error in event listener handled:', err);
                });
              }
            } catch (err) {
              console.error('[TWD-WS] Error in event listener:', err);
            }
          });
        } catch (err) {
          console.warn('[TWD-WS] Failed to parse message payload:', err);
        }
      };

      this.socket.onclose = (event) => {
        this.stopHeartbeat();
        this.stopSessionRefresh();

        if (this.isRefreshingSession) {
          this.isRefreshingSession = false;
          if (!this.isExplicitlyClosed) {
            this.connect();
          }
          return;
        }

        const reasonStr = event.reason ? ` - ${event.reason}` : '';
        const isFirstTransientDrop = event.code === 1006 && this.reconnectAttempts === 0;
        this.log(
          `Socket closed (code: ${event.code}${reasonStr}, clean: ${event.wasClean}).`,
          event.wasClean || isFirstTransientDrop ? 'info' : 'warn'
        );

        if (!this.isExplicitlyClosed) {
          this.scheduleReconnect();
        } else {
          this.setStatus('DISCONNECTED');
        }
      };

      this.socket.onerror = () => {
        if (this.reconnectAttempts >= 1) {
          this.log(`Socket error encountered on ${wsUrl}. Will retry via backoff strategy.`, 'warn');
        }
        // onclose will be called by browser after onerror, where scheduleReconnect is triggered
      };
    } catch (err: any) {
      this.log(`Failed to instantiate WebSocket: ${err?.message || err}`, 'error');
      if (!this.isExplicitlyClosed) {
        this.scheduleReconnect();
      }
    }
  }

  /**
   * Calculates exponential backoff delay with random jitter
   */
  private calculateReconnectDelay(): number {
    // 1st attempt: 2000ms
    // 2nd: ~3200ms
    // 3rd: ~5120ms
    // 4th: ~8192ms
    // Max cap: 45000ms (45s)
    const base = Math.min(2000 * Math.pow(1.6, Math.min(this.reconnectAttempts, 8)), 45000);
    const jitter = Math.floor(Math.random() * 1000);
    return Math.round(base + jitter);
  }

  private scheduleReconnect() {
    if (this.reconnectTimeoutId) {
      clearTimeout(this.reconnectTimeoutId);
      this.reconnectTimeoutId = null;
    }

    if (this.isOfflinePaused()) {
      this.pauseForOffline();
      return;
    }

    this.reconnectAttempts++;
    const delay = this.calculateReconnectDelay();

    this.setStatus('RECONNECTING');
    this.updateStats({
      reconnectAttempts: this.reconnectAttempts,
      nextReconnectDelayMs: delay,
      isReconnecting: true,
      serverNode: 'Tagoloan District Central Gateway (Reconnecting...)',
    });

    this.log(`Scheduling reconnect attempt #${this.reconnectAttempts} in ${Math.round(delay / 100) / 10}s...`);

    this.reconnectTimeoutId = setTimeout(() => {
      this.reconnectTimeoutId = null;
      if (!this.isExplicitlyClosed) {
        this.connect();
      }
    }, delay);
  }

  public ping() {
    this.pingTimestamp = Date.now();
    this.send('PING', {
      clientTime: Date.now(),
      platform: 'Tagoloan Field Mobile Web Terminal',
      reconnectAttempts: this.reconnectAttempts,
    });
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatIntervalId = setInterval(() => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        // If no message or pong has been received in 35 seconds, consider socket dead
        if (this.lastPongReceivedTime > 0 && Date.now() - this.lastPongReceivedTime > 35000) {
          this.log('Heartbeat timeout: no server ping/pong received in 35s. Forcing reconnect...', 'warn');
          this.forceReconnect();
          return;
        }
        this.ping();
      }
    }, 15000);
  }

  private stopHeartbeat() {
    if (this.heartbeatIntervalId) {
      clearInterval(this.heartbeatIntervalId);
      this.heartbeatIntervalId = null;
    }
  }

  private scheduleSessionRefresh() {
    this.stopSessionRefresh();
    // Refresh cleanly at 45 minutes before Cloud Run's 60-minute proxy timeout triggers code 1006
    this.sessionRefreshTimeoutId = setTimeout(() => {
      if (this.isExplicitlyClosed || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
        return;
      }
      this.isRefreshingSession = true;
      this.reconnectAttempts = 0;
      this.log('Refreshing Central Node WebSocket session before gateway timeout...');
      try {
        this.socket.close(1000, 'Scheduled gateway session refresh');
      } catch {
        this.isRefreshingSession = false;
        this.connect();
      }
    }, 45 * 60 * 1000);
  }

  private stopSessionRefresh() {
    if (this.sessionRefreshTimeoutId) {
      clearTimeout(this.sessionRefreshTimeoutId);
      this.sessionRefreshTimeoutId = null;
    }
  }

  private flushOutboundQueue() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || this.outboundQueue.length === 0) {
      return;
    }

    this.log(`Flushing ${this.outboundQueue.length} queued messages to server...`);
    const queueToFlush = [...this.outboundQueue];
    this.outboundQueue = [];
    this.updateStats({ bufferedMessagesCount: 0 });

    for (const packet of queueToFlush) {
      try {
        this.socket.send(JSON.stringify(packet));
        this.stats.messagesSent++;
      } catch (e) {
        this.log(`Failed to transmit queued message: ${packet.type}`, 'warn');
      }
    }
  }

  public send(type: string, payload: any): boolean {
    const packet: WSEventPacket = {
      type,
      timestamp: new Date().toISOString(),
      payload,
    };

    // Client-side Rate Limiting Check to prevent UI freeze and socket flooding
    const isPriorityEvent = type === 'FIELD_READING_RECORDED' || 
                            type === 'LIVE_READING_UPDATE' || 
                            type === 'BATCH_SYNC_PROCESSED' || 
                            type === 'FIELD_STAFF_ACTIVITY';

    const tokenAllowed = wsRateLimiter.tryConsume(1);
    const rlStats = wsRateLimiter.getStats();
    this.stats.rateLimitThrottledCount = rlStats.totalThrottled;
    this.stats.clientRateTokens = rlStats.currentTokens;

    if (!tokenAllowed) {
      if (isPriorityEvent) {
        // High priority data must never be lost: enqueue and schedule smoothed transmission
        this.log(`Rate limit throttled outgoing ${type}. Enqueuing to prevent UI thread/socket buffer freeze.`, 'warn');
        this.enqueueMessage(packet);
        setTimeout(() => this.flushOutboundQueue(), 250);
        return false;
      } else {
        // Drop non-critical telemetry spam (rapid hover/clicks) to preserve connection health
        this.log(`Rate limit dropped non-critical event ${type} (${rlStats.totalThrottled} dropped).`, 'warn');
        return false;
      }
    }

    // Track in recent events
    this.recentEvents = [packet, ...this.recentEvents.slice(0, 49)];
    this.stats.lastEventTime = new Date().toLocaleTimeString();
    this.stats.lastEventType = type;

    // Notify local event subscribers so UI updates immediately
    this.listeners.forEach((callback) => {
      try {
        callback(packet);
      } catch {
        // ignore
      }
    });

    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      try {
        this.socket.send(JSON.stringify(packet));
        this.stats.messagesSent++;
        this.updateStats({});
        return true;
      } catch (err) {
        this.log(`Socket send failure for ${type}. Enqueuing packet...`, 'warn');
        this.enqueueMessage(packet);
        return false;
      }
    } else {
      // Buffer packet for later delivery when reconnected
      if (type !== 'PING') {
        this.enqueueMessage(packet);
      }
      return false;
    }
  }

  private enqueueMessage(packet: WSEventPacket) {
    if (this.outboundQueue.length >= 50) {
      this.outboundQueue.shift(); // Drop oldest to avoid unbounded memory growth
    }
    this.outboundQueue.push(packet);
    this.updateStats({ bufferedMessagesCount: this.outboundQueue.length });
  }

  // Convenient typed dispatchers
  public notifyModuleNavigation(
    fromModule: string,
    toModule: string,
    user?: { id: string; name: string } | null,
    metadata?: any
  ) {
    return this.send('MODULE_NAVIGATION', {
      fromModule,
      toModule,
      readerId: user?.id || 'WDT-MR-FIELD',
      readerName: user?.name || 'Field Meter Reader',
      timestamp: new Date().toISOString(),
      metadata: metadata || {},
    });
  }

  public notifyProcessEvent(
    processName: string,
    status: 'STARTING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED',
    details?: any
  ) {
    return this.send('PROCESS_EVENT', {
      processName,
      status,
      timestamp: new Date().toISOString(),
      details: details || {},
    });
  }

  public notifyFieldReading(accountNumber: string, readingValue: number, readerName: string, route: string) {
    return this.send('FIELD_READING_RECORDED', {
      accountNumber,
      readingValue,
      readerName,
      route,
      timestamp: new Date().toISOString(),
    });
  }

  public subscribe(callback: WSEventCallback): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  public subscribeStatus(callback: (status: WSConnectionStatus) => void): () => void {
    this.statusListeners.add(callback);
    callback(this.status);
    return () => {
      this.statusListeners.delete(callback);
    };
  }

  public subscribeStats(callback: (stats: WSTelemetryStats) => void): () => void {
    this.statsListeners.add(callback);
    callback(this.stats);
    return () => {
      this.statsListeners.delete(callback);
    };
  }

  private setStatus(newStatus: WSConnectionStatus) {
    this.status = newStatus;
    this.updateStats({ status: newStatus });
    this.statusListeners.forEach((listener) => {
      try {
        const res: any = listener(newStatus);
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch (e) {
        console.error('[TWD-WS] Error in status listener:', e);
      }
    });
  }

  private updateStats(partial: Partial<WSTelemetryStats>) {
    this.stats = { ...this.stats, ...partial, status: this.status };
    this.statsListeners.forEach((listener) => {
      try {
        const res: any = listener(this.stats);
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch (e) {
        console.error('[TWD-WS] Error in stats listener:', e);
      }
    });
  }

  public getStats(): WSTelemetryStats {
    return { ...this.stats };
  }

  public getStatus(): WSConnectionStatus {
    return this.status;
  }

  public getRecentEvents(): WSEventPacket[] {
    return [...this.recentEvents];
  }

  public getConnectionLogs(): string[] {
    return [...this.connectionLogs];
  }

  public clearConnectionLogs() {
    this.connectionLogs = [];
  }

  public disconnect() {
    this.isExplicitlyClosed = true;
    this.isRefreshingSession = false;
    this.stopHeartbeat();
    this.stopSessionRefresh();
    if (this.reconnectTimeoutId) {
      clearTimeout(this.reconnectTimeoutId);
      this.reconnectTimeoutId = null;
    }
    if (this.socket) {
      try {
        this.socket.close(1000, 'User / Application requested disconnect');
      } catch {
        // ignore
      }
      this.socket = null;
    }
    this.setStatus('DISCONNECTED');
    this.log('WebSocket explicitly disconnected.');
  }
}

export const WebSocketService = new WebSocketServiceClass();
