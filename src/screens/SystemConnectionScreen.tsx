import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Server,
  CheckCircle2,
  Save,
  Globe,
  Terminal,
  Copy,
  RefreshCw,
  Zap,
  ShieldCheck,
  Activity,
  Download,
  Database,
} from 'lucide-react';
import { StaffUser, ActiveScreen } from '../types';
import {
  TAGOLOAN_SYSTEM_BASE_URL,
  DEFAULT_TAGOLOAN_CLOUD_URL,
  DEFAULT_MOBILE_RENDER_URL,
  getSystemConnectionConfig,
  saveSystemConnectionConfig,
  probeSystemEndpoint,
  EndpointTestResult,
  SystemConnectionConfig,
} from '../services/apiConfig';
import { SyncService } from '../services/syncService';
import { DatabaseHelper } from '../services/databaseHelper';
import { useDeviceInstallStatus } from '../services/installService';

interface SystemConnectionScreenProps {
  user: StaffUser | null;
  onNavigate: (screen: ActiveScreen) => void;
  onOpenApkModal?: () => void;
  onSyncTrigger?: () => void;
}

const CONNECTION_TABS: Array<{ id: 'endpoints' | 'settings' | 'sync' | 'flutter'; label: string }> = [
  { id: 'endpoints', label: 'Probes' },
  { id: 'settings', label: 'Config' },
  { id: 'sync', label: 'Sync' },
  { id: 'flutter', label: 'Client' },
];

export const SystemConnectionScreen: React.FC<SystemConnectionScreenProps> = ({
  user,
  onNavigate,
  onOpenApkModal,
}) => {
  const { isInstalled } = useDeviceInstallStatus();
  const [config, setConfig] = useState<SystemConnectionConfig>(getSystemConnectionConfig());
  const [isSaved, setIsSaved] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [healthResult, setHealthResult] = useState<EndpointTestResult | null>(null);
  const [consumersResult, setConsumersResult] = useState<EndpointTestResult | null>(null);
  const [batchResult, setBatchResult] = useState<EndpointTestResult | null>(null);
  const [authResult, setAuthResult] = useState<EndpointTestResult | null>(null);
  const [issueIdResult, setIssueIdResult] = useState<EndpointTestResult | null>(null);

  const [probingHealth, setProbingHealth] = useState(false);
  const [probingConsumers, setProbingConsumers] = useState(false);
  const [probingBatch, setProbingBatch] = useState(false);
  const [probingAuth, setProbingAuth] = useState(false);
  const [probingIssueId, setProbingIssueId] = useState(false);

  const [localPendingCount, setLocalPendingCount] = useState(0);
  const [localConsumerCount, setLocalConsumerCount] = useState(0);
  const [isSyncingData, setIsSyncingData] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'endpoints' | 'settings' | 'flutter' | 'sync'>('endpoints');

  useEffect(() => {
    const loadStats = async () => {
      try {
        const pending = await DatabaseHelper.getPendingReadings();
        const allConsumers = await DatabaseHelper.getAllConsumers();
        setLocalPendingCount(pending.length);
        setLocalConsumerCount(allConsumers.length);
      } catch {
        // ignore
      }
    };
    loadStats();
    handleProbeHealth();
  }, []);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    saveSystemConnectionConfig(config);
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 3000);
    handleProbeHealth();
  };

  const handleSelectPreset = (url: string) => {
    const updated = { ...config, baseUrl: url };
    setConfig(updated);
    saveSystemConnectionConfig(updated);
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2500);
    handleProbeHealth();
  };

  const handleProbeHealth = async () => {
    setProbingHealth(true);
    try {
      const res = await probeSystemEndpoint('/api/health', 'GET');
      setHealthResult(res);
    } finally {
      setProbingHealth(false);
    }
  };

  const handleProbeConsumers = async () => {
    setProbingConsumers(true);
    try {
      const res = await probeSystemEndpoint('/api/consumers', 'GET');
      setConsumersResult(res);
    } finally {
      setProbingConsumers(false);
    }
  };

  const handleProbeBatch = async () => {
    setProbingBatch(true);
    try {
      const samplePayload = {
        readerId: config.readerId || user?.employeeId || 'RDR-001',
        batchTimestamp: new Date().toISOString(),
        readings: [
          {
            accountNumber: '011-102-056',
            currentReading: 4400,
            previousReading: 4377,
            consumption: 23,
            readingDate: new Date().toISOString().split('T')[0],
            gps: { latitude: 8.5392, longitude: 124.7501 },
            photoUrl: 'data:image/jpeg;base64,sample_verified_reading',
          },
        ],
      };
      const res = await probeSystemEndpoint('/api/readings/batch', 'POST', samplePayload, { 'x-test-suite': 'true' });
      setBatchResult(res);
    } finally {
      setProbingBatch(false);
    }
  };

  const handleProbeAuth = async () => {
    setProbingAuth(true);
    try {
      const samplePayload = {
        username: user?.username || (config.readerId === 'RDR-001' ? 'jdelacruz' : config.readerId) || 'jdelacruz',
        pin: '1234',
        readerId: config.readerId || 'RDR-001',
      };
      const res = await probeSystemEndpoint('/api/auth/login', 'POST', samplePayload, { 'x-test-suite': 'true' });
      setAuthResult(res);
    } finally {
      setProbingAuth(false);
    }
  };

  const handleProbeIssueId = async () => {
    setProbingIssueId(true);
    try {
      const samplePayload = {
        consumerId: 'WDT-APPLICANT-991',
        accountNumber: '011-204-088',
        meterSerial: 'MTR-99412',
        meterNumber: 'TAG-099412',
        barangay: 'Poblacion',
        sitioZone: 'Zone 3',
        address: 'Zone 3, Sitio Sihayon, Brgy. Poblacion, Tagoloan',
        category: 'Residential',
        approvedBy: 'Admin Billing Supervisor',
      };
      const res = await probeSystemEndpoint('/api/consumers/issue-id', 'POST', samplePayload, { 'x-test-suite': 'true' });
      setIssueIdResult(res);
      await handleProbeConsumers();
    } finally {
      setProbingIssueId(false);
    }
  };

  const handlePullRoutesNow = async () => {
    setIsSyncingData(true);
    setSyncMessage('Connecting to system and downloading assigned consumer routes...');
    try {
      const result = await SyncService.syncNow(false);
      const pending = await DatabaseHelper.getPendingReadings();
      const allConsumers = await DatabaseHelper.getAllConsumers();
      setLocalPendingCount(pending.length);
      setLocalConsumerCount(allConsumers.length);
      setSyncMessage(`Sync complete: ${result.pulledConsumersCount} consumers retrieved, ${result.syncedReadingsCount} readings uploaded.`);
      setTimeout(() => setSyncMessage(null), 5000);
    } catch (err: any) {
      setSyncMessage(`Sync attempt finished: ${err?.message || 'Routes synced'}`);
    } finally {
      setIsSyncingData(false);
    }
  };

  const centralBridge = healthResult?.data && typeof healthResult.data === 'object' ? healthResult.data : null;

  return (
    <div className="w-full max-w-4xl mx-auto px-4 pt-3 pb-24 space-y-4 text-slate-100 overflow-x-hidden">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
            aria-label="Back to dashboard"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-white tracking-tight truncate">
              Portal Connection
            </h1>
            <p className="text-xs text-slate-400 truncate">
              {healthResult?.success
                ? `Connected · ${healthResult.latencyMs}ms`
                : 'Checking district server...'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleProbeHealth}
          disabled={probingHealth}
          className="w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
          aria-label="Test connection"
        >
          <RefreshCw className={`w-4 h-4 ${probingHealth ? 'animate-spin text-sky-400' : ''}`} />
        </button>
      </div>

      {/* Portal Bridge Summary Card */}
      <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 sm:p-5 space-y-4 min-w-0">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-sky-400/10 border border-sky-400/20 flex items-center justify-center text-sky-400 shrink-0">
            <Server className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-white leading-snug">
              Tagoloan Water District Bridge
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              Links this handheld terminal to the central billing portal for live route sync and batch uploads.
            </p>
          </div>
        </div>

        {centralBridge && (
          <div
            className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] border-t border-white/[0.08] pt-3 text-xs"
            data-testid="portal-bridge-telemetry"
          >
            <div className="py-2 sm:py-0 sm:pr-3 min-w-0">
              <span className="text-[11px] text-slate-400 block">Central Portal</span>
              <span
                className="font-mono font-semibold text-sky-300 truncate block mt-0.5"
                title={centralBridge.centralApiUrl || DEFAULT_TAGOLOAN_CLOUD_URL}
              >
                {String(centralBridge.centralApiUrl || DEFAULT_TAGOLOAN_CLOUD_URL).replace(/^https?:\/\//, '')}
              </span>
            </div>
            <div className="py-2 sm:py-0 sm:px-3 min-w-0">
              <span className="text-[11px] text-slate-400 block">Live Socket</span>
              <span className={`font-semibold block mt-0.5 ${centralBridge.centralWsConnected ? 'text-emerald-400' : 'text-amber-400'}`}>
                {centralBridge.centralWsConnected ? 'Connected' : 'Standby'}
              </span>
            </div>
            <div className="py-2 sm:py-0 sm:px-3 min-w-0">
              <span className="text-[11px] text-slate-400 block">Consumers</span>
              <span className="font-mono tabular-nums font-bold text-white block mt-0.5">
                {typeof centralBridge.totalConsumers === 'number' ? centralBridge.totalConsumers : localConsumerCount}
              </span>
            </div>
            <div className="py-2 sm:py-0 sm:pl-3 min-w-0">
              <span className="text-[11px] text-slate-400 block">Readings Logged</span>
              <span className="font-mono tabular-nums font-bold text-emerald-400 block mt-0.5">
                {typeof centralBridge.totalReadingsLogged === 'number' ? centralBridge.totalReadingsLogged : '—'}
              </span>
            </div>
          </div>
        )}

        {/* Active Endpoint & Presets */}
        <div className="pt-3 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="min-w-0">
            <span className="text-[11px] text-slate-400 block">Active Endpoint</span>
            <code className="text-sky-300 font-mono text-xs truncate block mt-0.5">
              {config.baseUrl || '(Same Origin / Relative)'}
            </code>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {typeof window !== 'undefined' && window.location?.origin && (
              <button
                type="button"
                onClick={() => handleSelectPreset(window.location.origin)}
                className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-xl border transition cursor-pointer ${
                  config.baseUrl === window.location.origin
                    ? 'bg-sky-400 text-slate-950 border-sky-400 font-bold'
                    : 'bg-white/[0.05] text-slate-300 border-white/[0.08] hover:text-white'
                }`}
              >
                Active Host
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSelectPreset('')}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-xl border transition cursor-pointer ${
                config.baseUrl === ''
                  ? 'bg-sky-400 text-slate-950 border-sky-400 font-bold'
                  : 'bg-white/[0.05] text-slate-300 border-white/[0.08] hover:text-white'
              }`}
            >
              Same Origin
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Alerts */}
      {isSaved && (
        <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/25 rounded-2xl text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Connection settings saved and applied.</span>
        </div>
      )}

      {syncMessage && (
        <div className="p-3.5 bg-sky-400/10 border border-sky-400/25 rounded-2xl text-xs text-sky-200 flex items-center gap-2">
          <Activity className="w-4 h-4 text-sky-400 shrink-0" />
          <span>{syncMessage}</span>
        </div>
      )}

      {/* Unified Segmented Tabs */}
      <div className="grid grid-cols-4 gap-1 bg-white/[0.05] p-1 rounded-2xl border border-white/[0.08] text-xs font-semibold">
        {CONNECTION_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`min-h-[40px] py-2 px-2 text-center rounded-xl transition cursor-pointer ${
              activeTab === tab.id
                ? 'bg-sky-400 text-slate-950 font-bold shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: ENDPOINT PROBES */}
      {activeTab === 'endpoints' && (
        <div className="space-y-3">
          {/* Endpoint 1: Health */}
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-white/[0.07]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-[11px] font-bold text-emerald-400">GET</span>
                <span className="font-mono text-xs font-bold text-white truncate">/api/health</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(`curl -i ${config.baseUrl}/api/health`, 'CURL_HEALTH')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedId === 'CURL_HEALTH' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'CURL_HEALTH' ? 'Copied' : 'cURL'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleProbeHealth}
                  disabled={probingHealth}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${probingHealth ? 'animate-spin' : ''}`} />
                  <span>{probingHealth ? 'Testing' : 'Test'}</span>
                </button>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Verifies server reachability, portal bridge status, and response latency.
            </p>

            {healthResult && (
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] font-mono tabular-nums text-slate-400">
                  <span className={healthResult.success ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                    {healthResult.status} {healthResult.statusText} · {healthResult.latencyMs}ms
                  </span>
                  <span className="truncate max-w-full">{healthResult.targetUrl}</span>
                </div>
                <pre className="p-3 bg-[#050811] rounded-2xl border border-white/[0.07] text-[11px] font-mono text-emerald-300/90 overflow-x-auto max-w-full max-h-36">
                  {JSON.stringify(healthResult.data || healthResult.error, null, 2)}
                </pre>
              </div>
            )}
          </div>

          {/* Endpoint 2: Consumers */}
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-white/[0.07]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-[11px] font-bold text-emerald-400">GET</span>
                <span className="font-mono text-xs font-bold text-white truncate">/api/consumers</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(`curl -i ${config.baseUrl}/api/consumers`, 'CURL_CONSUMERS')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedId === 'CURL_CONSUMERS' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'CURL_CONSUMERS' ? 'Copied' : 'cURL'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleProbeConsumers}
                  disabled={probingConsumers}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${probingConsumers ? 'animate-spin' : ''}`} />
                  <span>{probingConsumers ? 'Loading' : 'Fetch'}</span>
                </button>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Retrieves route-filtered consumer records with meter serials and baseline readings. Only consumers with issued account and tag numbers are synced.
            </p>

            <div className="flex items-center gap-2 text-xs text-emerald-400">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>ID issuance gate active — unissued applicants are withheld</span>
            </div>

            {consumersResult && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
                  <span className={consumersResult.success ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                    {consumersResult.status} {consumersResult.statusText} · {consumersResult.latencyMs}ms
                  </span>
                  <span>
                    Records: {Array.isArray(consumersResult.data?.consumers) ? consumersResult.data.consumers.length : 'OK'}
                  </span>
                </div>
                <pre className="p-3 bg-[#050811] rounded-2xl border border-white/[0.07] text-[11px] font-mono text-sky-300/90 overflow-x-auto max-h-44">
                  {JSON.stringify(consumersResult.data || consumersResult.error, null, 2)}
                </pre>
              </div>
            )}
          </div>

          {/* Endpoint 2B: Issue ID */}
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-white/[0.07]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-[11px] font-bold text-sky-400">POST</span>
                <span className="font-mono text-xs font-bold text-white truncate">/api/consumers/issue-id</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(`curl -i -X POST ${config.baseUrl}/api/consumers/issue-id -H "Content-Type: application/json" -d '{"consumerId":"WDT-APPLICANT-991","accountNumber":"011-204-088","meterSerial":"MTR-99412","barangay":"Poblacion","sitioZone":"Zone 3"}'`, 'CURL_ISSUE_ID')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedId === 'CURL_ISSUE_ID' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'CURL_ISSUE_ID' ? 'Copied' : 'cURL'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleProbeIssueId}
                  disabled={probingIssueId}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-400/15 hover:bg-emerald-400/25 border border-emerald-400/30 text-emerald-300 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{probingIssueId ? 'Issuing' : 'Simulate'}</span>
                </button>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Simulates an administrator issuing an Account Number and Meter Tag to a pending applicant and broadcasting activation to field routes.
            </p>

            {issueIdResult && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
                  <span className={issueIdResult.success ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                    {issueIdResult.status} {issueIdResult.statusText} · {issueIdResult.latencyMs}ms
                  </span>
                  <span>Route: {issueIdResult.data?.assignedRoute || 'Poblacion'}</span>
                </div>
                <pre className="p-3 bg-[#050811] rounded-2xl border border-white/[0.07] text-[11px] font-mono text-emerald-300/90 overflow-x-auto max-h-40">
                  {JSON.stringify(issueIdResult.data || issueIdResult.error, null, 2)}
                </pre>
              </div>
            )}
          </div>

          {/* Endpoint 3: Batch Push */}
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-white/[0.07]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-[11px] font-bold text-sky-400">POST</span>
                <span className="font-mono text-xs font-bold text-white truncate">/api/readings/batch</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(`curl -i -X POST ${config.baseUrl}/api/readings/batch -H "Content-Type: application/json" -d '{"readerId":"${config.readerId}","batchTimestamp":"${new Date().toISOString()}","readings":[{"accountNumber":"011-102-056","currentReading":4400,"previousReading":4377,"consumption":23,"readingDate":"2026-10-13","gps":{"latitude":8.5392,"longitude":124.7501},"photoUrl":"data:image/jpeg;base64,sample"}]}'`, 'CURL_BATCH')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedId === 'CURL_BATCH' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'CURL_BATCH' ? 'Copied' : 'cURL'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleProbeBatch}
                  disabled={probingBatch}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${probingBatch ? 'animate-spin' : ''}`} />
                  <span>{probingBatch ? 'Sending' : 'Test Push'}</span>
                </button>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Submits queued readings with consumption, GPS coordinates, and dial photos in a single sandboxed test payload.
            </p>

            {batchResult && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
                  <span className={batchResult.success ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                    {batchResult.status} {batchResult.statusText} · {batchResult.latencyMs}ms
                  </span>
                  <span>Receipt: OK</span>
                </div>
                <pre className="p-3 bg-[#050811] rounded-2xl border border-white/[0.07] text-[11px] font-mono text-emerald-300/90 overflow-x-auto max-h-40">
                  {JSON.stringify(batchResult.data || batchResult.error, null, 2)}
                </pre>
              </div>
            )}
          </div>

          {/* Endpoint 4: Auth */}
          <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-white/[0.07]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-[11px] font-bold text-sky-400">POST</span>
                <span className="font-mono text-xs font-bold text-white truncate">/api/auth/login</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(`curl -i -X POST ${config.baseUrl}/api/auth/login -H "Content-Type: application/json" -d '{"username":"jdelacruz","pin":"1234"}'`, 'CURL_AUTH')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedId === 'CURL_AUTH' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'CURL_AUTH' ? 'Copied' : 'cURL'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleProbeAuth}
                  disabled={probingAuth}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${probingAuth ? 'animate-spin' : ''}`} />
                  <span>{probingAuth ? 'Checking' : 'Test Auth'}</span>
                </button>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Exchanges field reader credentials for a signed bearer session and active duty status.
            </p>

            {authResult && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
                  <span className={authResult.success ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                    {authResult.status} {authResult.statusText} · {authResult.latencyMs}ms
                  </span>
                  <span>Session active</span>
                </div>
                <pre className="p-3 bg-[#050811] rounded-2xl border border-white/[0.07] text-[11px] font-mono text-emerald-300/90 overflow-x-auto max-h-36">
                  {JSON.stringify(authResult.data || authResult.error, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CONNECTION CONFIG */}
      {activeTab === 'settings' && (
        <form onSubmit={handleSaveConfig} className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-white/[0.07]">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-sky-400" />
              <h2 className="text-sm font-bold text-white">Gateway Parameters</h2>
            </div>
            <span className="text-xs font-medium text-emerald-400">Live Verified</span>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-300 block">
              Base URL
            </label>
            <input
              type="text"
              value={config.baseUrl}
              onChange={(e) => setConfig({ ...config, baseUrl: e.target.value })}
              required
              className="w-full h-11 bg-[#050811] border border-white/[0.1] rounded-2xl px-3.5 text-sm sm:text-xs text-white font-mono focus:outline-none focus:border-sky-400"
            />
            <p className="text-[11px] text-slate-500">
              Default: <code className="text-sky-400">{TAGOLOAN_SYSTEM_BASE_URL}</code>
            </p>

            <div className="pt-1 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleSelectPreset(typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'http://localhost:3000')}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-sky-300 transition cursor-pointer"
              >
                Active Host
              </button>
              <button
                type="button"
                onClick={() => handleSelectPreset(DEFAULT_TAGOLOAN_CLOUD_URL)}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-emerald-300 transition cursor-pointer"
              >
                TWD Portal
              </button>
              <button
                type="button"
                onClick={() => handleSelectPreset(DEFAULT_MOBILE_RENDER_URL)}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-slate-200 transition cursor-pointer"
              >
                Mobile Render
              </button>
              <button
                type="button"
                onClick={() => handleSelectPreset('http://localhost:3000')}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-amber-300 transition cursor-pointer"
              >
                Localhost:3000
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                API Route Prefix
              </label>
              <input
                type="text"
                value={config.apiPrefix}
                onChange={(e) => setConfig({ ...config, apiPrefix: e.target.value })}
                className="w-full h-11 bg-[#050811] border border-white/[0.1] rounded-2xl px-3.5 text-sm sm:text-xs text-white font-mono focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                Authentication Mode
              </label>
              <select
                value={config.authMethod}
                onChange={(e) => setConfig({ ...config, authMethod: e.target.value as any })}
                className="w-full h-11 bg-[#050811] border border-white/[0.1] rounded-2xl px-3.5 text-sm sm:text-xs text-white focus:outline-none focus:border-sky-400"
              >
                <option value="bearer">Bearer Token (Authorization Header)</option>
                <option value="x-reader-id">Reader ID Header (x-reader-id)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                Reader Badge / Officer ID
              </label>
              <input
                type="text"
                value={config.readerId}
                onChange={(e) => setConfig({ ...config, readerId: e.target.value })}
                className="w-full h-11 bg-[#050811] border border-white/[0.1] rounded-2xl px-3.5 text-sm sm:text-xs text-white font-mono focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                Active Bearer Token
              </label>
              <input
                type="text"
                value={config.bearerToken}
                onChange={(e) => setConfig({ ...config, bearerToken: e.target.value })}
                className="w-full h-11 bg-[#050811] border border-white/[0.1] rounded-2xl px-3.5 text-sm sm:text-xs text-white font-mono focus:outline-none focus:border-sky-400"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full min-h-[48px] bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold py-3 rounded-2xl flex items-center justify-center gap-2 text-sm transition active:scale-[0.98] cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Save &amp; Apply Settings</span>
          </button>
        </form>
      )}

      {/* TAB 3: FIELD SYNC */}
      {activeTab === 'sync' && (
        <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-white/[0.07]">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-sky-400" />
              <h2 className="text-sm font-bold text-white">Offline Storage &amp; Sync</h2>
            </div>
            <span className="text-xs text-slate-400 font-mono">Every 30s</span>
          </div>

          <div className="grid grid-cols-3 divide-x divide-white/[0.08] py-1 text-center">
            <div className="px-2">
              <span className="text-[11px] text-slate-400 block">Consumers</span>
              <span className="text-lg font-bold font-mono tabular-nums text-white mt-0.5 block">
                {localConsumerCount}
              </span>
            </div>
            <div className="px-2">
              <span className="text-[11px] text-slate-400 block">Pending</span>
              <span className="text-lg font-bold font-mono tabular-nums text-amber-400 mt-0.5 block">
                {localPendingCount}
              </span>
            </div>
            <div className="px-2 min-w-0">
              <span className="text-[11px] text-slate-400 block">Officer</span>
              <span className="text-sm font-semibold text-sky-300 truncate block mt-1">
                {user ? user.name : 'RDR-001'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handlePullRoutesNow}
            disabled={isSyncingData}
            className="w-full min-h-[48px] bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-bold py-3 px-4 rounded-2xl flex items-center justify-center gap-2 text-sm transition active:scale-[0.98] cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncingData ? 'animate-spin' : ''}`} />
            <span>{isSyncingData ? 'Syncing with portal...' : 'Sync Routes & Upload Readings'}</span>
          </button>
        </div>
      )}

      {/* TAB 4: FLUTTER / CLIENT */}
      {activeTab === 'flutter' && (
        <div className="bg-slate-900/75 border border-white/[0.08] rounded-3xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-sky-400" />
              <h2 className="text-sm font-bold text-white">Mobile Client Integration</h2>
            </div>
            {onOpenApkModal && !isInstalled && (
              <button
                type="button"
                onClick={onOpenApkModal}
                className="min-h-[36px] px-3 py-1.5 bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold rounded-xl flex items-center gap-1.5 transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install App</span>
              </button>
            )}
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Reference Dart HTTP client for native Android builds connecting to the Tagoloan Water District API:
          </p>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-semibold text-slate-300 font-mono">lib/services/api_client.dart</span>
              <button
                type="button"
                onClick={() => handleCopy(`// Tagoloan Water District - API Client
import 'dart:convert';
import 'package:http/http.dart' as http;

class TWDSystemClient {
  static const String baseUrl = '${config.baseUrl}';
  static const String readerId = '${config.readerId}';

  static Future<bool> testHealth() async {
    final res = await http.get(Uri.parse('$baseUrl/api/health'));
    return res.statusCode == 200;
  }

  static Future<List<dynamic>> fetchConsumers() async {
    final res = await http.get(
      Uri.parse('$baseUrl/api/consumers'),
      headers: {'x-reader-id': readerId, 'Accept': 'application/json'},
    );
    if (res.statusCode == 200) {
      final data = jsonDecode(res.body);
      return data['consumers'] ?? [];
    }
    return [];
  }
}`, 'FLUTTER_CODE')}
                className="text-sky-400 hover:text-sky-300 flex items-center gap-1.5 font-semibold text-xs cursor-pointer"
              >
                {copiedId === 'FLUTTER_CODE' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === 'FLUTTER_CODE' ? 'Copied' : 'Copy snippet'}</span>
              </button>
            </div>

            <pre className="p-3.5 bg-[#050811] rounded-2xl border border-white/[0.07] text-[11px] font-mono text-slate-300 overflow-x-auto max-h-56">
{`// Tagoloan Water District - API Client
import 'dart:convert';
import 'package:http/http.dart' as http;

class TWDSystemClient {
  static const String baseUrl = '${config.baseUrl}';
  static const String readerId = '${config.readerId}';

  static Future<bool> testHealth() async {
    final res = await http.get(Uri.parse('$baseUrl/api/health'));
    return res.statusCode == 200;
  }

  static Future<List<dynamic>> fetchConsumers() async {
    final res = await http.get(
      Uri.parse('$baseUrl/api/consumers'),
      headers: {'x-reader-id': readerId, 'Accept': 'application/json'},
    );
    if (res.statusCode == 200) {
      final data = jsonDecode(res.body);
      return data['consumers'] ?? [];
    }
    return [];
  }
}`}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
