import { useAppStore, type AgentActivity } from "../store.js";

const PHASE_CONFIG: Record<string, { color: string; label: string }> = {
  IDLE: { color: "bg-neutral-500", label: "Idle" },
  SPAWNING: { color: "bg-yellow-500 animate-pulse", label: "Spawning agents..." },
  BUILDER_ACTIVE: { color: "bg-blue-500", label: "Builder working" },
  BUILDER_COUNTDOWN: { color: "bg-sky-400", label: "Sending to Attacker in" },
  ATTACKER_ACTIVE: { color: "bg-red-500", label: "Attacker working" },
  ATTACKER_COUNTDOWN: { color: "bg-orange-400", label: "Sending to Builder in" },
  EXTRACTING: { color: "bg-purple-500", label: "Extracting code..." },
  WAITING_FOR_REFEREE: { color: "bg-amber-500 animate-pulse", label: "Action needed" },
  COMPLETE: { color: "bg-green-500", label: "Complete" },
  ERROR: { color: "bg-red-600", label: "Error" },
};

const WAIT_LABELS: Record<string, string> = {
  builder_question: "Builder is asking you a question",
  attacker_question: "Attacker is asking you a question",
  convergence: "Attacker found no more issues",
  timeout: "Turn timed out",
  error: "An error occurred",
  permission: "Permission request pending",
  paused: "Paused by referee",
};

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s`;
}

function ActivityDetail({ activity, isActive }: { activity: AgentActivity; isActive: boolean }) {
  if (!isActive) return null;

  const parts: string[] = [];
  if (activity.elapsedSeconds > 0) parts.push(formatElapsed(activity.elapsedSeconds));
  if (activity.toolCalls > 0) parts.push(`${activity.toolCalls} tool calls`);

  return (
    <span className="text-neutral-500">
      {activity.activity && (
        <>
          &mdash; {activity.activity}
          {activity.detail && <span className="text-neutral-400">: {activity.detail}</span>}
        </>
      )}
      {parts.length > 0 && (
        <span className="text-neutral-600 ml-1">
          ({parts.join(", ")})
        </span>
      )}
    </span>
  );
}

export default function StatusBar() {
  const session = useAppStore((s) => s.session);
  const countdown = useAppStore((s) => s.countdownSeconds);
  const reportPath = useAppStore((s) => s.reportPath);
  const builderActivity = useAppStore((s) => s.builderActivity);
  const attackerActivity = useAppStore((s) => s.attackerActivity);

  if (!session) return null;

  const phase = session.phase;
  const config = PHASE_CONFIG[phase] ?? { color: "bg-neutral-500", label: phase };

  let statusText = config.label;
  if (phase === "WAITING_FOR_REFEREE" && session.waitReason) {
    statusText = WAIT_LABELS[session.waitReason] ?? config.label;
  }
  if ((phase === "BUILDER_COUNTDOWN" || phase === "ATTACKER_COUNTDOWN") && countdown > 0) {
    statusText = `${config.label} ${countdown}s...`;
  }

  return (
    <div className="flex items-center gap-3 px-4 py-2 bg-neutral-900 border-t border-neutral-800 text-xs">
      {/* Phase indicator */}
      <span className={`inline-block w-2 h-2 rounded-full ${config.color}`} />
      <span className="text-neutral-300 font-medium">{statusText}</span>

      {/* Current activity detail */}
      <ActivityDetail activity={builderActivity} isActive={phase === "BUILDER_ACTIVE"} />
      <ActivityDetail activity={attackerActivity} isActive={phase === "ATTACKER_ACTIVE"} />

      <div className="flex-1" />

      {/* Round */}
      {session.round > 0 && (
        <span className="text-neutral-500">Round {session.round}</span>
      )}

      {/* Cost */}
      {session.totalCostUsd > 0 && (
        <span className="text-neutral-500">
          ${session.totalCostUsd.toFixed(4)}
        </span>
      )}

      {/* Context usage */}
      {session.builder.contextUsedPercent > 0 && (
        <span className={`${session.builder.contextUsedPercent >= 80 ? "text-amber-400" : "text-neutral-500"}`}>
          B: {session.builder.contextUsedPercent}%
        </span>
      )}
      {session.attacker.contextUsedPercent > 0 && (
        <span className={`${session.attacker.contextUsedPercent >= 80 ? "text-amber-400" : "text-neutral-500"}`}>
          A: {session.attacker.contextUsedPercent}%
        </span>
      )}

      {/* Queued messages */}
      {session.queuedRefereeMessages.length > 0 && (
        <span className="px-2 py-0.5 bg-amber-600 text-white rounded-full text-xs">
          {session.queuedRefereeMessages.length} queued
        </span>
      )}

      {/* Export report */}
      {session.phase === "COMPLETE" && (
        <>
          <button
            onClick={() => window.open("/api/session/export", "_blank")}
            className="px-2 py-0.5 bg-green-700 hover:bg-green-600 text-white rounded text-xs transition-colors cursor-pointer"
          >
            Export Report
          </button>
          {reportPath && (
            <span className="text-neutral-600 text-xs truncate max-w-48" title={reportPath}>
              Saved: {reportPath.split(/[/\\]/).pop()}
            </span>
          )}
        </>
      )}
    </div>
  );
}
