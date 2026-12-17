import { Component, type ErrorInfo, type ReactNode } from "react";
import { WebPanelSimulator } from "./components/WebPanelSimulator";
import { LoginGate } from "./components/LoginGate";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#090d16] text-white flex flex-col items-center justify-center p-6 text-center font-sans">
          <div className="max-w-md w-full bg-slate-900 border border-rose-800/80 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-rose-950/60 border border-rose-700/60 flex items-center justify-center mx-auto text-rose-400 text-2xl font-bold">
              ⚠️
            </div>
            <h2 className="text-xl font-extrabold text-white">Произошла ошибка интерфейса</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Компонент панели вызвал непредвиденное исключение:
            </p>
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-left font-mono text-[11px] text-rose-300 break-words overflow-auto max-h-36">
              {this.state.error?.message || "Неизвестная ошибка рендеринга"}
            </div>
            <div className="flex gap-3 pt-2">
              <button
                onClick={this.handleReset}
                className="flex-1 py-2.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs transition cursor-pointer"
              >
                🔄 Перезагрузить страницу
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <LoginGate>
        <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col font-sans selection:bg-purple-600 selection:text-white overflow-x-hidden">
          {/* Main Content Area - Web Panel Simulator */}
          <main className="flex-1 w-full min-w-0">
            <WebPanelSimulator />
          </main>

          {/* Minimal Footer */}
          <footer className="border-t border-slate-900 py-4 bg-[#080b13] text-center text-xs text-slate-500">
            <p>Twitch Channel Points Miner v3 (TCPM v3) Web Control Panel & Telegram Bot</p>
          </footer>
        </div>
      </LoginGate>
    </ErrorBoundary>
  );
}
