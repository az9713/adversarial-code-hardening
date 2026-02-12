import { useAppStore } from "../store.js";

export default function ContextWarning() {
  const session = useAppStore((s) => s.session);
  if (!session) return null;

  const warnings: { role: string; percent: number }[] = [];

  if (session.builder.contextUsedPercent >= 80) {
    warnings.push({ role: "Builder", percent: session.builder.contextUsedPercent });
  }
  if (session.attacker.contextUsedPercent >= 80) {
    warnings.push({ role: "Attacker", percent: session.attacker.contextUsedPercent });
  }

  if (warnings.length === 0) return null;

  return (
    <div className="px-4 py-2 bg-amber-900/50 border-b border-amber-700 text-amber-300 text-xs">
      {warnings.map((w) => (
        <span key={w.role} className="mr-4">
          {w.role} is at {w.percent}% context —{" "}
          {w.percent >= 95 ? "consider restarting this agent" : "approaching limit"}
        </span>
      ))}
    </div>
  );
}
