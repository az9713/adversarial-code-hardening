import { useEffect, useRef } from "react";
import { useAppStore } from "../store.js";
import type { AgentRole, AgentMessage } from "../../server/types.js";
import CodeBlock from "./CodeBlock.js";
import CopyCodeButton from "./CopyCodeButton.js";

interface Props {
  role: AgentRole;
}

export default function AgentPanel({ role }: Props) {
  const session = useAppStore((s) => s.session);
  const streaming = useAppStore((s) => role === "builder" ? s.builderStreaming : s.attackerStreaming);
  const activity = useAppStore((s) => role === "builder" ? s.builderActivity : s.attackerActivity);
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);

  const isBuilder = role === "builder";
  const agent = session ? (isBuilder ? session.builder : session.attacker) : null;
  const isActive = session?.phase === (isBuilder ? "BUILDER_ACTIVE" : "ATTACKER_ACTIVE");
  const color = isBuilder ? "text-blue-400" : "text-red-400";
  const borderColor = isActive ? (isBuilder ? "border-blue-500" : "border-red-500") : "border-neutral-800";

  // Auto-scroll
  useEffect(() => {
    if (autoScrollRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [streaming, agent?.messages.length]);

  function handleScroll() {
    if (!scrollRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
    autoScrollRef.current = scrollHeight - scrollTop - clientHeight < 50;
  }

  return (
    <div className={`flex-1 flex flex-col border-t-2 ${borderColor} transition-colors`}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 bg-neutral-900 border-b border-neutral-800">
        <div className="flex items-center gap-2">
          {isActive && <span className={`inline-block w-2 h-2 rounded-full pulse-dot ${isBuilder ? "bg-blue-500" : "bg-red-500"}`} />}
          <span className={`font-semibold text-sm uppercase tracking-wider ${color}`}>
            {isBuilder ? "Builder" : "Attacker"}
          </span>
          {agent && (
            <span className="text-xs text-neutral-500">
              ({agent.messages.length} messages)
            </span>
          )}
        </div>
        {/* Activity indicator */}
        {isActive && (activity.activity || activity.elapsedSeconds > 0) && (
          <span className="text-xs text-neutral-500 flex items-center gap-1.5">
            <span className={`inline-block w-1 h-1 rounded-full animate-pulse ${isBuilder ? "bg-blue-400" : "bg-red-400"}`} />
            {activity.activity || "Working"}
            {activity.detail && <span className="text-neutral-400">: {activity.detail}</span>}
            {(activity.toolCalls > 0 || activity.elapsedSeconds > 0) && (
              <span className="text-neutral-600">
                ({[
                  activity.elapsedSeconds > 0 && `${Math.floor(activity.elapsedSeconds / 60)}:${String(activity.elapsedSeconds % 60).padStart(2, "0")}`,
                  activity.toolCalls > 0 && `${activity.toolCalls} tools`,
                ].filter(Boolean).join(", ")})
              </span>
            )}
          </span>
        )}
        <CopyCodeButton role={role} />
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto p-4 space-y-4"
      >
        {agent?.messages.map((msg, i) => (
          <MessageBubble key={i} message={msg} />
        ))}

        {/* Streaming text */}
        {streaming && (
          <div className="text-sm text-neutral-300 whitespace-pre-wrap">
            <RenderContent text={streaming} />
            <span className="streaming-cursor" />
          </div>
        )}

        {/* Empty state */}
        {!agent?.messages.length && !streaming && (
          <div className="flex items-center justify-center h-full text-neutral-600 text-sm">
            {isBuilder ? "Waiting for session to start..." : "Waiting for builder output..."}
          </div>
        )}
      </div>
    </div>
  );
}

function MessageBubble({ message }: { message: AgentMessage }) {
  return (
    <div className="text-sm">
      <div className="flex items-center gap-2 mb-1">
        <span className="text-xs text-neutral-500">Round {message.round}</span>
        <span className="text-xs text-neutral-600">
          {new Date(message.timestamp).toLocaleTimeString()}
        </span>
      </div>
      <div className="text-neutral-300 whitespace-pre-wrap">
        <RenderContent text={message.text} />
      </div>
    </div>
  );
}

function RenderContent({ text }: { text: string }) {
  // Split text into code blocks and prose
  const parts: { type: "text" | "code"; content: string; lang?: string }[] = [];
  const codeBlockRe = /```(\w*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = codeBlockRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: "text", content: text.slice(lastIndex, match.index) });
    }
    parts.push({ type: "code", content: match[2], lang: match[1] || undefined });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    parts.push({ type: "text", content: text.slice(lastIndex) });
  }

  return (
    <>
      {parts.map((part, i) =>
        part.type === "code" ? (
          <CodeBlock key={i} code={part.content} language={part.lang} />
        ) : (
          <span key={i}>{part.content}</span>
        )
      )}
    </>
  );
}
