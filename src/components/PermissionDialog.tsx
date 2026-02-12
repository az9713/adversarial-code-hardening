import { useAppStore } from "../store.js";
import { sendMessage } from "../ws.js";

export default function PermissionDialog() {
  const session = useAppStore((s) => s.session);

  if (!session?.pendingPermission) return null;

  const { requestId, role, toolName, toolInput } = session.pendingPermission;

  function handleAllow() {
    sendMessage({ type: "permission_response", requestId, allow: true });
    useAppStore.getState().clearPermissionRequest();
  }

  function handleDeny() {
    sendMessage({ type: "permission_response", requestId, allow: false });
    useAppStore.getState().clearPermissionRequest();
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="bg-neutral-900 border border-neutral-700 rounded-xl p-6 max-w-lg w-full mx-4 shadow-2xl">
        <h3 className="text-lg font-semibold text-amber-400 mb-2">Permission Request</h3>
        <p className="text-sm text-neutral-300 mb-4">
          <span className={role === "builder" ? "text-blue-400" : "text-red-400"}>
            {role.charAt(0).toUpperCase() + role.slice(1)}
          </span>{" "}
          wants to use: <strong className="text-white">{toolName}</strong>
        </p>

        {toolInput != null && (
          <pre className="p-3 bg-neutral-950 border border-neutral-800 rounded-lg text-xs text-neutral-400 overflow-auto max-h-48 mb-4">
            {typeof toolInput === "string" ? toolInput : JSON.stringify(toolInput, null, 2)}
          </pre>
        )}

        <div className="flex gap-3 justify-end">
          <button
            onClick={handleDeny}
            className="px-4 py-2 bg-neutral-700 text-white text-sm rounded-lg hover:bg-neutral-600 transition-colors"
          >
            Deny
          </button>
          <button
            onClick={handleAllow}
            className="px-4 py-2 bg-amber-600 text-white text-sm rounded-lg hover:bg-amber-500 transition-colors"
          >
            Allow
          </button>
        </div>
      </div>
    </div>
  );
}
