import React, { Component, ErrorInfo, ReactNode } from 'react';
import {
  ShieldAlert,
  RotateCcw,
  RefreshCw,
  Home,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  LifeBuoy,
} from 'lucide-react';
import { LoggerService } from '../services/loggerService';

interface AppErrorBoundaryProps {
  children: ReactNode;
  onReset?: () => void;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  incidentId: string;
  timestamp: string;
  copied: boolean;
  isDetailsOpen: boolean;
  rebooting: boolean;
  crashCount: number;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      incidentId: '',
      timestamp: '',
      copied: false,
      isDetailsOpen: false,
      rebooting: false,
      crashCount: 0,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    const incidentId = `INC-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    return {
      hasError: true,
      error,
      incidentId,
      timestamp: new Date().toLocaleTimeString(),
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.setState((prev) => ({
      errorInfo,
      crashCount: prev.crashCount + 1,
    }));

    console.error('[CRASH_SHIELD] Uncaught UI exception caught by AppErrorBoundary:', error, errorInfo);
    LoggerService.log(
      'APP_CRASH_INTERCEPTED',
      `Application crash intercepted [${this.state.incidentId}]: ${error.message}`,
      'SYSTEM_SHIELD',
      'Production Error Boundary'
    ).catch(() => {});
  }

  handleHotReboot = () => {
    this.setState({ rebooting: true });
    setTimeout(() => {
      this.setState({
        hasError: false,
        error: null,
        errorInfo: null,
        rebooting: false,
      });
      if (this.props.onReset) {
        this.props.onReset();
      }
    }, 400);
  };

  handleSafeModeLanding = () => {
    this.setState({ rebooting: true });
    try {
      if (typeof window !== 'undefined') {
        window.location.hash = 'landing';
      }
    } catch {
      // ignore
    }
    setTimeout(() => {
      this.setState({
        hasError: false,
        error: null,
        errorInfo: null,
        rebooting: false,
      });
      if (this.props.onReset) {
        this.props.onReset();
      }
    }, 400);
  };

  handleHardReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  handleCopyIncidentReport = () => {
    const report = {
      incidentId: this.state.incidentId,
      timestamp: this.state.timestamp,
      error: this.state.error?.message,
      stack: this.state.error?.stack,
      componentStack: this.state.errorInfo?.componentStack,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      href: typeof window !== 'undefined' ? window.location.href : '',
    };

    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(JSON.stringify(report, null, 2)).then(() => {
        this.setState({ copied: true });
        setTimeout(() => this.setState({ copied: false }), 2500);
      });
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-[#050811] text-slate-100 flex flex-col justify-center items-center p-4 selection:bg-sky-400/30 font-sans">
          <div className="w-full max-w-md bg-[#0b1120] border border-white/10 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-center shrink-0 text-rose-400">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span className="font-semibold text-rose-400">Recovery Mode</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">#{this.state.incidentId.slice(0, 10)}</span>
                </div>
                <h2 className="text-lg font-bold text-white mt-0.5 leading-snug">
                  Session safely recovered
                </h2>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  An unexpected issue was caught. Your saved readings and offline database remain intact.
                </p>
              </div>
            </div>

            <div className="bg-[#050811] border border-white/[0.08] rounded-2xl p-3.5 font-mono text-xs text-rose-300 break-words">
              <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1 font-sans">
                <span>Error summary</span>
                <span className="font-mono tabular-nums">{this.state.timestamp}</span>
              </div>
              <p className="line-clamp-3">
                {this.state.error?.message || 'Unknown runtime render exception'}
              </p>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={this.handleHotReboot}
                disabled={this.state.rebooting}
                className="w-full min-h-[48px] py-3 px-4 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition cursor-pointer"
              >
                <RotateCcw className={`w-4 h-4 ${this.state.rebooting ? 'animate-spin' : ''}`} />
                <span>{this.state.rebooting ? 'Restarting session...' : 'Restart session'}</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={this.handleSafeModeLanding}
                  disabled={this.state.rebooting}
                  className="min-h-[44px] py-2.5 px-3 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
                >
                  <Home className="w-3.5 h-3.5 text-sky-400" />
                  <span>Home screen</span>
                </button>

                <button
                  type="button"
                  onClick={this.handleHardReload}
                  className="min-h-[44px] py-2.5 px-3 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
                  <span>Reload app</span>
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between text-xs text-slate-400">
              <button
                type="button"
                onClick={this.handleCopyIncidentReport}
                className="flex items-center gap-1.5 hover:text-white transition text-xs cursor-pointer py-1"
              >
                {this.state.copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-400 font-medium">Copied log</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                    <span>Copy report</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => this.setState({ isDetailsOpen: !this.state.isDetailsOpen })}
                className="flex items-center gap-1 hover:text-white transition text-xs cursor-pointer py-1"
              >
                <span>Technical details</span>
                {this.state.isDetailsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {this.state.isDetailsOpen && (
              <div className="p-3 bg-[#050811] rounded-2xl border border-white/[0.08] text-[11px] font-mono text-slate-400 max-h-40 overflow-y-auto whitespace-pre-wrap select-text">
                <div className="text-slate-500 mb-1">// Incident: {this.state.incidentId}</div>
                <div>{this.state.error?.stack || 'No stack trace captured.'}</div>
                {this.state.errorInfo?.componentStack && (
                  <div className="mt-2 text-slate-500 border-t border-white/[0.08] pt-1">
                    {this.state.errorInfo.componentStack}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

interface ScreenErrorBoundaryProps {
  screenName: string;
  children: ReactNode;
  onRecoverToDashboard?: () => void;
}

interface ScreenErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorTime: string;
}

export class ScreenErrorBoundary extends Component<ScreenErrorBoundaryProps, ScreenErrorBoundaryState> {
  constructor(props: ScreenErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorTime: '',
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ScreenErrorBoundaryState> {
    return {
      hasError: true,
      error,
      errorTime: new Date().toLocaleTimeString(),
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(`[SCREEN_SHIELD] Exception caught in screen "${this.props.screenName}":`, error, errorInfo);
    LoggerService.log(
      'SCREEN_CRASH_ISOLATED',
      `Screen "${this.props.screenName}" encountered error: ${error.message}. Navigation isolated safely.`,
      'SCREEN_SHIELD',
      this.props.screenName
    ).catch(() => {});
  }

  handleReset = () => {
    this.setState({
      hasError: false,
      error: null,
      errorTime: '',
    });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-4 sm:p-6 w-full flex items-center justify-center min-h-[360px]">
          <div className="max-w-md w-full bg-slate-900/75 border border-white/[0.08] rounded-3xl p-5 text-slate-100 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-400 shrink-0">
                <LifeBuoy className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-xs font-medium text-amber-400 block">
                  Screen recovery
                </span>
                <h3 className="text-sm font-bold text-white truncate">
                  {this.props.screenName} paused safely
                </h3>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              This screen hit a temporary issue. Other tabs and your saved local readings remain unaffected.
            </p>

            <div className="bg-[#050811] border border-white/[0.08] rounded-2xl p-3 text-xs font-mono text-amber-300 break-words">
              {this.state.error?.message || 'Unexpected module state'}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={this.handleReset}
                className="flex-1 min-h-[44px] py-2.5 px-3 rounded-2xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry {this.props.screenName}</span>
              </button>

              {this.props.onRecoverToDashboard && (
                <button
                  type="button"
                  onClick={this.props.onRecoverToDashboard}
                  className="min-h-[44px] py-2.5 px-4 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
                >
                  <Home className="w-3.5 h-3.5 text-sky-400" />
                  <span>Home</span>
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
