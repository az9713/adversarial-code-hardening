import { useState } from "react";
import { sendMessage } from "../ws.js";
import { useAppStore } from "../store.js";

const EXAMPLES = [
  "Write a login function with password hashing",
  "Build a JWT token validator",
  "Create a file upload handler",
  "Implement a URL shortener",
  "Write a SQL query builder",
];

export default function StartForm() {
  const [prompt, setPrompt] = useState("");
  const connectionStatus = useAppStore((s) => s.connectionStatus);
  const disabled = connectionStatus !== "connected" || !prompt.trim();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (disabled) return;
    sendMessage({ type: "start_session", prompt: prompt.trim() });
  }

  return (
    <form onSubmit={handleSubmit} className="w-full max-w-2xl">
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Describe the code you want the builder to write..."
        className="w-full h-32 p-4 bg-neutral-900 border border-neutral-700 rounded-lg text-white placeholder-neutral-500 resize-none focus:outline-none focus:border-blue-500 text-sm"
        autoFocus
      />

      <div className="mt-3 flex flex-wrap gap-2">
        {EXAMPLES.map((ex) => (
          <button
            key={ex}
            type="button"
            onClick={() => setPrompt(ex)}
            className="px-3 py-1.5 text-xs bg-neutral-800 text-neutral-400 rounded-full hover:bg-neutral-700 hover:text-white transition-colors"
          >
            {ex}
          </button>
        ))}
      </div>

      <button
        type="submit"
        disabled={disabled}
        className="mt-4 w-full py-3 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        Start Hardening
      </button>
    </form>
  );
}
