import type { ServerWebSocket } from "bun";
import type {
  SocketData,
  CLISocketData,
  BrowserSocketData,
  CLIMessage,
  CLIOutgoingMessage,
  RefereeMessage,
  SpectatorMessage,
  AgentRole,
} from "./types.js";

type MessageHandler = (role: AgentRole, msg: CLIMessage) => void;
type RefereeHandler = (msg: RefereeMessage) => void;
type LogCallback = (role: AgentRole, dir: "in" | "out", line: string) => void;

export class WSBridge {
  // CLI sockets keyed by "sessionId:role"
  private cliSockets = new Map<string, ServerWebSocket<SocketData>>();
  // All connected browser sockets
  private browserSockets = new Set<ServerWebSocket<SocketData>>();
  // Pending messages queued before CLI connects
  private pendingMessages = new Map<string, string[]>();

  private onCLIMessage: MessageHandler | null = null;
  private onRefereeMessage: RefereeHandler | null = null;
  private logCallback: LogCallback | null = null;

  setHandlers(handlers: {
    onCLIMessage: MessageHandler;
    onRefereeMessage: RefereeHandler;
  }) {
    this.onCLIMessage = handlers.onCLIMessage;
    this.onRefereeMessage = handlers.onRefereeMessage;
  }

  setLogger(cb: LogCallback | null) {
    this.logCallback = cb;
  }

  // ─── CLI WebSocket Handlers ──────────────────────────────────────────────

  handleCLIOpen(ws: ServerWebSocket<SocketData>, sessionId: string, role: AgentRole) {
    const key = `${sessionId}:${role}`;
    this.cliSockets.set(key, ws);
    console.log(`[ws-bridge] CLI ${role} connected for session ${sessionId}`);

    // Flush any pending messages
    const pending = this.pendingMessages.get(key);
    if (pending) {
      for (const msg of pending) {
        ws.send(msg + "\n");
      }
      this.pendingMessages.delete(key);
      console.log(`[ws-bridge] Flushed ${pending.length} pending messages to ${role}`);
    }
  }

  handleCLIMessage(ws: ServerWebSocket<SocketData>, raw: string | Buffer) {
    const data = ws.data as CLISocketData;
    const text = typeof raw === "string" ? raw : Buffer.from(raw).toString("utf-8");

    // NDJSON: split on newlines, parse each line
    const lines = text.split("\n").filter((l) => l.trim());
    for (const line of lines) {
      this.logCallback?.(data.role, "in", line);
      let msg: CLIMessage;
      try {
        msg = JSON.parse(line);
      } catch {
        console.warn(`[ws-bridge] Failed to parse CLI message from ${data.role}: ${line.substring(0, 200)}`);
        continue;
      }
      this.onCLIMessage?.(data.role, msg);
    }
  }

  handleCLIClose(ws: ServerWebSocket<SocketData>) {
    const data = ws.data as CLISocketData;
    const key = `${data.sessionId}:${data.role}`;
    this.cliSockets.delete(key);
    console.log(`[ws-bridge] CLI ${data.role} disconnected for session ${data.sessionId}`);
  }

  // ─── Browser WebSocket Handlers ──────────────────────────────────────────

  handleBrowserOpen(ws: ServerWebSocket<SocketData>) {
    this.browserSockets.add(ws);
    console.log(`[ws-bridge] Browser connected (total: ${this.browserSockets.size})`);
  }

  handleBrowserMessage(ws: ServerWebSocket<SocketData>, raw: string | Buffer) {
    const text = typeof raw === "string" ? raw : Buffer.from(raw).toString("utf-8");
    try {
      const msg: RefereeMessage = JSON.parse(text);
      this.onRefereeMessage?.(msg);
    } catch (err) {
      console.warn(`[ws-bridge] Failed to parse browser message: ${text.substring(0, 200)}`);
    }
  }

  handleBrowserClose(ws: ServerWebSocket<SocketData>) {
    this.browserSockets.delete(ws);
    console.log(`[ws-bridge] Browser disconnected (total: ${this.browserSockets.size})`);
  }

  // ─── Sending Messages ────────────────────────────────────────────────────

  sendToCLI(sessionId: string, role: AgentRole, msg: CLIOutgoingMessage) {
    const key = `${sessionId}:${role}`;
    const ndjson = JSON.stringify(msg);
    const ws = this.cliSockets.get(key);

    if (!ws) {
      console.log(`[ws-bridge] CLI ${role} not connected, queuing message`);
      const pending = this.pendingMessages.get(key) ?? [];
      pending.push(ndjson);
      this.pendingMessages.set(key, pending);
      return;
    }

    try {
      this.logCallback?.(role, "out", ndjson);
      // NDJSON requires newline delimiter
      ws.send(ndjson + "\n");
    } catch (err) {
      console.error(`[ws-bridge] Failed to send to CLI ${role}:`, err);
    }
  }

  broadcastToBrowsers(msg: SpectatorMessage) {
    if (this.browserSockets.size === 0) {
      return;
    }
    const json = JSON.stringify(msg);
    for (const ws of this.browserSockets) {
      try {
        ws.send(json);
      } catch {
        this.browserSockets.delete(ws);
      }
    }
  }

  // ─── Queries ─────────────────────────────────────────────────────────────

  hasBrowserConnections(): boolean {
    return this.browserSockets.size > 0;
  }

  isCLIConnected(sessionId: string, role: AgentRole): boolean {
    const key = `${sessionId}:${role}`;
    return this.cliSockets.has(key);
  }
}
