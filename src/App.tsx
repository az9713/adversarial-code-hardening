import { useEffect } from "react";
import { useAppStore } from "./store.js";
import { connectWS } from "./ws.js";
import StartForm from "./components/StartForm.js";
import AgentPanel from "./components/AgentPanel.js";
import StatusBar from "./components/StatusBar.js";
import RefereePanel from "./components/RefereePanel.js";
import PermissionDialog from "./components/PermissionDialog.js";
import ContextWarning from "./components/ContextWarning.js";
import ErrorBanner from "./components/ErrorBanner.js";

export default function App() {
  const session = useAppStore((s) => s.session);
  const connectionStatus = useAppStore((s) => s.connectionStatus);

  useEffect(() => {
    connectWS();
  }, []);

  // No active session — show start form
  if (!session || session.phase === "IDLE") {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen p-8">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold text-white mb-2">Adversarial Code Hardening</h1>
          <p className="text-neutral-400 text-sm">
            Two AI agents in a loop: one builds, one attacks. You referee.
          </p>
          <div className="mt-2 flex items-center justify-center gap-2 text-xs">
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                connectionStatus === "connected"
                  ? "bg-green-500"
                  : connectionStatus === "connecting"
                  ? "bg-yellow-500 animate-pulse"
                  : "bg-red-500"
              }`}
            />
            <span className="text-neutral-500">{connectionStatus}</span>
          </div>
        </div>
        <StartForm />
      </div>
    );
  }

  // Active session — split panel layout
  return (
    <div className="flex flex-col h-screen">
      {/* Context warnings */}
      <ContextWarning />

      {/* Error banner */}
      <ErrorBanner />

      {/* Permission dialog (overlay) */}
      <PermissionDialog />

      {/* Split panels */}
      <div className="flex flex-1 min-h-0">
        <AgentPanel role="builder" />
        <div className="w-px bg-neutral-800" />
        <AgentPanel role="attacker" />
      </div>

      {/* Status bar */}
      <StatusBar />

      {/* Referee controls */}
      <RefereePanel />
    </div>
  );
}
