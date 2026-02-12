import { useState } from "react";
import { useAppStore } from "../store.js";
import { sendMessage } from "../ws.js";

type Target = "builder" | "attacker" | "next_turn";

export default function RefereePanel() {
  const session = useAppStore((s) => s.session);
  const [input, setInput] = useState("");
  const [target, setTarget] = useState<Target>("next_turn");

  if (!session) return null;

  const phase = session.phase;
  const isRunning = phase === "BUILDER_ACTIVE" || phase === "ATTACKER_ACTIVE";
  const isCountdown = phase === "BUILDER_COUNTDOWN" || phase === "ATTACKER_COUNTDOWN";
  const isWaiting = phase === "WAITING_FOR_REFEREE";
  const isComplete = phase === "COMPLETE";
  const waitReason = session.waitReason;

  function handleSend() {
    if (!input.trim()) return;

    // If waiting for a question, send directly to the asking agent
    if (isWaiting && (waitReason === "builder_question" || waitReason === "attacker_question")) {
      const agentTarget = waitReason === "builder_question" ? "builder" : "attacker";
      sendMessage({ type: "referee_message", content: input.trim(), target: agentTarget });
    } else {
      sendMessage({ type: "referee_message", content: input.trim(), target });
    }
    setInput("");
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <div className="px-4 py-3 bg-neutral-950 border-t border-neutral-800">
      <div className="flex items-center gap-2">
        {/* Target selector */}
        {!isWaiting && (
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value as Target)}
            className="px-2 py-1.5 bg-neutral-800 text-neutral-300 border border-neutral-700 rounded text-xs focus:outline-none focus:border-amber-500"
          >
            <option value="next_turn">Queue for next turn</option>
            <option value="builder">Send to Builder</option>
            <option value="attacker">Send to Attacker</option>
          </select>
        )}

        {/* Input */}
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            isWaiting && (waitReason === "builder_question" || waitReason === "attacker_question")
              ? `Reply to ${waitReason === "builder_question" ? "builder" : "attacker"}...`
              : "Message to queue or send..."
          }
          className="flex-1 px-3 py-1.5 bg-neutral-800 text-white border border-neutral-700 rounded text-sm placeholder-neutral-500 focus:outline-none focus:border-amber-500"
        />

        {/* Send button */}
        <button
          onClick={handleSend}
          disabled={!input.trim()}
          className="px-3 py-1.5 bg-amber-600 text-white text-xs font-medium rounded hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {isWaiting && (waitReason === "builder_question" || waitReason === "attacker_question")
            ? "Reply"
            : "Queue"}
        </button>

        {/* Action buttons */}
        {isCountdown && (
          <button
            onClick={() => sendMessage({ type: "pause" })}
            className="px-3 py-1.5 bg-amber-700 text-white text-xs font-medium rounded hover:bg-amber-600 transition-colors"
          >
            Pause
          </button>
        )}

        {isWaiting && waitReason === "paused" && (
          <button
            onClick={() => sendMessage({ type: "resume" })}
            className="px-3 py-1.5 bg-green-700 text-white text-xs font-medium rounded hover:bg-green-600 transition-colors"
          >
            Resume
          </button>
        )}

        {isWaiting && waitReason === "convergence" && (
          <>
            <button
              onClick={() => sendMessage({ type: "continue_after_convergence" })}
              className="px-3 py-1.5 bg-blue-700 text-white text-xs font-medium rounded hover:bg-blue-600 transition-colors"
            >
              Continue
            </button>
            <button
              onClick={() => sendMessage({ type: "stop_session" })}
              className="px-3 py-1.5 bg-green-700 text-white text-xs font-medium rounded hover:bg-green-600 transition-colors"
            >
              Done
            </button>
          </>
        )}

        {isWaiting && (waitReason === "timeout" || waitReason === "error") && (
          <button
            onClick={() => sendMessage({ type: "retry_round" })}
            className="px-3 py-1.5 bg-blue-700 text-white text-xs font-medium rounded hover:bg-blue-600 transition-colors"
          >
            Retry
          </button>
        )}

        {(isRunning || isCountdown || isWaiting) && !isComplete && (
          <button
            onClick={() => sendMessage({ type: "stop_session" })}
            className="px-3 py-1.5 bg-red-700 text-white text-xs font-medium rounded hover:bg-red-600 transition-colors"
          >
            Stop
          </button>
        )}
      </div>
    </div>
  );
}
