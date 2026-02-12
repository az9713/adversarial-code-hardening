import { useState } from "react";
import { useAppStore } from "../store.js";
import type { AgentRole } from "../../server/types.js";

interface Props {
  role: AgentRole;
}

export default function CopyCodeButton({ role }: Props) {
  const session = useAppStore((s) => s.session);
  const [copied, setCopied] = useState(false);
  const [showMenu, setShowMenu] = useState(false);

  if (!session) return null;

  const agent = role === "builder" ? session.builder : session.attacker;
  const hasCode = agent.messages.some((m) => m.codeBlocks.length > 0);

  if (!hasCode) return null;

  async function copyLatest() {
    const lastWithCode = [...agent.messages].reverse().find((m) => m.codeBlocks.length > 0);
    if (!lastWithCode) return;
    const text = lastWithCode.codeBlocks.join("\n\n");
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setShowMenu(false);
    setTimeout(() => setCopied(false), 2000);
  }

  async function copyAll() {
    const allCode = agent.messages
      .filter((m) => m.codeBlocks.length > 0)
      .map((m) => `// === Round ${m.round} ===\n${m.codeBlocks.join("\n\n")}`)
      .join("\n\n");
    await navigator.clipboard.writeText(allCode);
    setCopied(true);
    setShowMenu(false);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="relative">
      <button
        onClick={() => setShowMenu(!showMenu)}
        className="text-xs text-neutral-400 hover:text-white transition-colors px-2 py-1 rounded hover:bg-neutral-800"
      >
        {copied ? "Copied!" : "Copy Code"}
      </button>
      {showMenu && (
        <div className="absolute right-0 top-full mt-1 bg-neutral-800 border border-neutral-700 rounded-lg shadow-lg z-10 py-1 min-w-[160px]">
          <button
            onClick={copyLatest}
            className="w-full text-left px-3 py-2 text-xs text-neutral-300 hover:bg-neutral-700 hover:text-white"
          >
            Copy Latest Code
          </button>
          <button
            onClick={copyAll}
            className="w-full text-left px-3 py-2 text-xs text-neutral-300 hover:bg-neutral-700 hover:text-white"
          >
            Copy All Rounds
          </button>
        </div>
      )}
    </div>
  );
}
