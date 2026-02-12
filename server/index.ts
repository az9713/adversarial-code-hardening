import { Hono } from "hono";
import type { ServerWebSocket } from "bun";
import type { SocketData, CLISocketData, BrowserSocketData } from "./types.js";
import { CLILauncher } from "./cli-launcher.js";
import { WSBridge } from "./ws-bridge.js";
import { Orchestrator } from "./orchestrator.js";

const port = Number(process.env.PORT) || 4100;

const app = new Hono();
const launcher = new CLILauncher();
const bridge = new WSBridge();
const orchestrator = new Orchestrator(launcher, bridge, port);

// ─── REST API ────────────────────────────────────────────────────────────

app.get("/api/health", (c) => c.json({ ok: true, uptime: process.uptime() }));

app.get("/api/session", (c) => {
  const session = orchestrator.getSession();
  return c.json({ session });
});

app.get("/api/session/export", (c) => {
  const html = orchestrator.getSessionReportHtml();
  if (!html) {
    return c.json({ error: "No session available" }, 404);
  }
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Disposition": 'attachment; filename="session-report.html"',
    },
  });
});

// ─── Bun.serve with WebSocket ────────────────────────────────────────────

const server = Bun.serve<SocketData>({
  port,
  async fetch(req, server) {
    const url = new URL(req.url);

    // CLI WebSocket: /ws/cli/:sessionId/:role
    const cliMatch = url.pathname.match(/^\/ws\/cli\/([a-f0-9-]+)\/(builder|attacker)$/);
    if (cliMatch) {
      const sessionId = cliMatch[1];
      const role = cliMatch[2] as "builder" | "attacker";
      const upgraded = server.upgrade(req, {
        data: { kind: "cli" as const, sessionId, role },
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    // Browser WebSocket: /ws/browser
    if (url.pathname === "/ws/browser") {
      const upgraded = server.upgrade(req, {
        data: { kind: "browser" as const },
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    // Hono handles the rest
    return app.fetch(req);
  },
  websocket: {
    open(ws: ServerWebSocket<SocketData>) {
      const data = ws.data;
      if (data.kind === "cli") {
        bridge.handleCLIOpen(ws, data.sessionId, data.role);
        orchestrator.onCLIConnect(data.sessionId, data.role);
      } else if (data.kind === "browser") {
        bridge.handleBrowserOpen(ws);
        orchestrator.onBrowserConnect();
      }
    },
    message(ws: ServerWebSocket<SocketData>, msg: string | Buffer) {
      const data = ws.data;
      if (data.kind === "cli") {
        bridge.handleCLIMessage(ws, msg);
      } else if (data.kind === "browser") {
        bridge.handleBrowserMessage(ws, msg);
      }
    },
    close(ws: ServerWebSocket<SocketData>) {
      const data = ws.data;
      if (data.kind === "cli") {
        bridge.handleCLIClose(ws);
      } else if (data.kind === "browser") {
        bridge.handleBrowserClose(ws);
        orchestrator.onBrowserDisconnect();
      }
    },
  },
});

console.log(`[server] Adversarial Code Hardening server running on http://localhost:${port}`);

// ─── Graceful Shutdown ───────────────────────────────────────────────────

function cleanup() {
  console.log("\n[server] Shutting down...");
  orchestrator.shutdown();
  server.stop();
  process.exit(0);
}

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);
