import { useAppStore } from "./store.js";
import type { SpectatorMessage, RefereeMessage } from "../server/types.js";

let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

export function connectWS() {
  const store = useAppStore.getState();
  if (ws && ws.readyState === WebSocket.OPEN) return;

  store.setConnectionStatus("connecting");

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${protocol}//${window.location.host}/ws/browser`;

  ws = new WebSocket(url);

  ws.onopen = () => {
    console.log("[ws] Connected");
    useAppStore.getState().setConnectionStatus("connected");
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  ws.onclose = () => {
    console.log("[ws] Disconnected");
    useAppStore.getState().setConnectionStatus("disconnected");
    ws = null;
    // Auto-reconnect after 2s
    reconnectTimer = setTimeout(connectWS, 2000);
  };

  ws.onerror = (err) => {
    console.error("[ws] Error:", err);
  };

  ws.onmessage = (event) => {
    try {
      const msg: SpectatorMessage = JSON.parse(event.data);
      handleMessage(msg);
    } catch (err) {
      console.warn("[ws] Failed to parse message:", err);
    }
  };
}

function handleMessage(msg: SpectatorMessage) {
  const store = useAppStore.getState();

  switch (msg.type) {
    case "session_state":
      store.setSession(msg.session);
      updateTabTitle(msg.session.phase, msg.session.waitReason);
      break;

    case "stream_delta":
      store.appendStreamDelta(msg.role, msg.text);
      break;

    case "agent_message":
      store.addAgentMessage(msg.message);
      break;

    case "phase_change":
      store.setPhase(msg.phase, msg.waitReason, msg.round);
      updateTabTitle(msg.phase, msg.waitReason);
      break;

    case "countdown":
      store.setCountdown(msg.seconds);
      break;

    case "cost_update":
      store.updateCost(msg.builderCost, msg.attackerCost, msg.totalCost);
      break;

    case "permission_request":
      store.setPermissionRequest(msg.role, msg.toolName, msg.toolInput, msg.requestId);
      updateTabTitle("WAITING_FOR_REFEREE", "permission");
      break;

    case "context_warning":
      store.setContextWarning(msg.role, msg.percent);
      break;

    case "error":
      store.setError(msg.message, msg.canRetry);
      updateTabTitle("ERROR", null);
      break;

    case "round_complete":
      // Already handled via agent_message + session_state
      break;

    case "report_saved":
      store.setReportPath(msg.path);
      break;

    case "agent_activity":
      store.setAgentActivity(msg.role, msg.activity, msg.detail, msg.toolCalls, msg.elapsedSeconds);
      break;
  }
}

function updateTabTitle(phase: string, waitReason: string | null) {
  if (phase === "WAITING_FOR_REFEREE" || phase === "ERROR") {
    document.title = "(!) Action needed — Adversarial Code Hardening";
  } else {
    document.title = "Adversarial Code Hardening";
  }
}

export function sendMessage(msg: RefereeMessage) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    console.warn("[ws] Not connected, cannot send");
    return;
  }
  ws.send(JSON.stringify(msg));
}

export function disconnectWS() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (ws) {
    ws.close();
    ws = null;
  }
}
