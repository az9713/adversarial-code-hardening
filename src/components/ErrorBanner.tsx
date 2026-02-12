import { useAppStore } from "../store.js";
import { sendMessage } from "../ws.js";

export default function ErrorBanner() {
  const session = useAppStore((s) => s.session);

  if (!session?.errorMessage) return null;
  if (session.phase !== "WAITING_FOR_REFEREE" || session.waitReason !== "error") return null;

  return (
    <div className="px-4 py-2 bg-red-900/50 border-b border-red-700 text-red-300 text-xs flex items-center gap-3">
      <span className="flex-1">{session.errorMessage}</span>
      <button
        onClick={() => sendMessage({ type: "retry_round" })}
        className="px-3 py-1 bg-red-700 text-white rounded hover:bg-red-600 transition-colors text-xs"
      >
        Retry
      </button>
      <button
        onClick={() => sendMessage({ type: "stop_session" })}
        className="px-3 py-1 bg-neutral-700 text-white rounded hover:bg-neutral-600 transition-colors text-xs"
      >
        Stop
      </button>
    </div>
  );
}
