# Adversarial Code Hardening — Architecture Document

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Component Architecture](#2-component-architecture)
3. [State Machine](#3-state-machine)
4. [Message Flow Diagrams](#4-message-flow-diagrams)
5. [Timer System](#5-timer-system)
6. [Data Model](#6-data-model)
7. [Convergence Detection](#7-convergence-detection)
8. [Session Logging](#8-session-logging)
9. [Error Handling](#9-error-handling)
10. [Security Considerations](#10-security-considerations)
11. [Performance Characteristics](#11-performance-characteristics)
12. [Extension Points](#12-extension-points)

---

## 1. System Overview

### Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│                           BROWSER LAYER                                 │
│  ┌────────────┐  ┌─────────────┐  ┌──────────────┐  ┌───────────────┐ │
│  │ StartForm  │  │ AgentPanel  │  │ StatusBar    │  │ RefereePanel  │ │
│  └────────────┘  └─────────────┘  └──────────────┘  └───────────────┘ │
│                            ↓ Zustand Store ↑                            │
│                            ↓    (src/ws.ts) ↑                           │
└────────────────────────────┼────────────────┼────────────────────────────┘
                             │ WebSocket JSON │
                             │                │
┌────────────────────────────┼────────────────┼────────────────────────────┐
│                            ↓                ↑                            │
│                       SERVER LAYER (Bun/Hono)                            │
│  ┌──────────────────────────────────────────────────────────────────┐   │
│  │ server/index.ts: Bun.serve                                       │   │
│  │  - HTTP routes (/api/health, /api/session, /api/session/export) │   │
│  │  - WebSocket upgrade handlers                                   │   │
│  │  - /ws/browser → Browser clients (JSON)                         │   │
│  │  - /ws/cli/:sessionId/:role → Claude CLI instances (NDJSON)     │   │
│  └──────────────────────────────────────────────────────────────────┘   │
│                             ↓           ↑                                │
│  ┌──────────────────────────┼───────────┼──────────────────────────┐   │
│  │ WSBridge (server/ws-bridge.ts)       │                          │   │
│  │  - CLI socket map: Map<"sessionId:role", WebSocket>             │   │
│  │  - Browser socket set: Set<WebSocket>                           │   │
│  │  - NDJSON parsing: split on \n, parse each line                 │   │
│  │  - Pending message queue: queued until CLI connects             │   │
│  │  - Logging hook: bidirectional NDJSON log per agent             │   │
│  └──────────────────────────┼───────────┼──────────────────────────┘   │
│                             ↓           ↑                                │
│  ┌──────────────────────────┼───────────┼──────────────────────────┐   │
│  │ Orchestrator (server/orchestrator.ts)│                          │   │
│  │  - 10-phase state machine                                       │   │
│  │  - Turn management (builder/attacker rotation)                  │   │
│  │  - 4 timer systems (connection, turn, countdown, activity)      │   │
│  │  - Permission routing (SAFE_TOOLS auto-approve)                 │   │
│  │  - Convergence detection (8 regex patterns + NO_MORE_ISSUES)    │   │
│  │  - Code block extraction                                        │   │
│  │  - Session logging setup/teardown                               │   │
│  └──────────────────────────┼───────────┼──────────────────────────┘   │
│                             ↓           ↑                                │
│  ┌──────────────────────────┼───────────┼──────────────────────────┐   │
│  │ CLILauncher (server/cli-launcher.ts) │                          │   │
│  │  - Process map: Map<"sessionId:role", ProcessInfo>              │   │
│  │  - Bun.spawn with claude --sdk-url ws://host:port/path          │   │
│  │  - CLAUDECODE env var stripping                                 │   │
│  │  - Stderr monitoring + process exit callback                    │   │
│  └──────────────────────────┼───────────┼──────────────────────────┘   │
│                             ↓           ↑                                │
└─────────────────────────────┼───────────┼────────────────────────────────┘
                              │ NDJSON WS │
                              │           │
┌─────────────────────────────┼───────────┼────────────────────────────────┐
│                             ↓           ↑                                │
│                 CLAUDE CODE CLI INSTANCES                                │
│  ┌────────────────────────────┐  ┌────────────────────────────┐         │
│  │ Builder (claude --sdk-url) │  │ Attacker (claude --sdk-url)│         │
│  │  - Role: Write secure code │  │  - Role: Break code        │         │
│  │  - System prompt injection │  │  - System prompt injection │         │
│  │  - Tool permission requests│  │  - Tool permission requests│         │
│  └────────────────────────────┘  └────────────────────────────┘         │
└─────────────────────────────────────────────────────────────────────────┘
```

### Why Two Different Protocols?

**NDJSON for Claude CLI:**
- Claude Code CLI speaks NDJSON (Newline-Delimited JSON)
- Each message is a complete JSON object terminated by `\n`
- Enables streaming: partial lines buffered until newline received
- Message types: `system`, `assistant`, `result`, `stream_event`, `control_request`, `keep_alive`
- Bidirectional: CLI sends events, server sends `user` messages and `control_response`

**JSON for Browser:**
- Browser WebSocket API works best with discrete JSON messages
- No need for streaming complexity (server already buffers NDJSON)
- Single message per WebSocket send/receive
- Message types: `RefereeMessage` (Browser → Server), `SpectatorMessage` (Server → Browser)

### Three-Tier Architecture

1. **Browser Layer (React)**: Human referee interface, renders agent outputs, controls session lifecycle
2. **Server Layer (Bun/Hono)**: Orchestrates two Claude CLI instances, manages state machine, routes messages
3. **Agent Layer (Claude CLI)**: Two headless Claude Code instances, one builds code, one attacks it

---

## 2. Component Architecture

### Server Layer

#### `server/index.ts`

Entry point for the entire application. Unifies HTTP and WebSocket using Bun's native WebSocket support.

**Structure:**
```typescript
const app = new Hono();            // HTTP routes
const launcher = new CLILauncher(); // Process manager
const bridge = new WSBridge();      // WebSocket router
const orchestrator = new Orchestrator(launcher, bridge, port);

const server = Bun.serve<SocketData>({
  port,
  fetch(req, server) {
    // WebSocket upgrade logic
    if (url.pathname.match(/^\/ws\/cli\/([a-f0-9-]+)\/(builder|attacker)$/)) {
      return server.upgrade(req, { data: { kind: "cli", sessionId, role } });
    }
    if (url.pathname === "/ws/browser") {
      return server.upgrade(req, { data: { kind: "browser" } });
    }
    // Hono handles REST
    return app.fetch(req);
  },
  websocket: {
    open(ws) { /* Route to bridge */ },
    message(ws, msg) { /* Route to bridge */ },
    close(ws) { /* Route to bridge */ },
  },
});
```

**HTTP Routes:**
- `GET /api/health` → `{ ok: true, uptime: number }`
- `GET /api/session` → `{ session: HardenSession | null }`
- `GET /api/session/export` → HTML report download (Content-Type: text/html)

**WebSocket Routes:**
- `/ws/cli/:sessionId/:role` → NDJSON connection from Claude CLI (builder or attacker)
- `/ws/browser` → JSON connection from React frontend

**SocketData Discriminated Union:**
```typescript
type SocketData =
  | { kind: "cli"; sessionId: string; role: AgentRole }
  | { kind: "browser" };
```

Each WebSocket connection carries this data for routing in `message()` and `close()` handlers.

**Graceful Shutdown:**
- SIGINT/SIGTERM handlers call `orchestrator.shutdown()` → kills all CLI processes
- Then calls `server.stop()` and `process.exit(0)`

---

#### `server/ws-bridge.ts` (WSBridge class)

Message router between CLI sockets (NDJSON) and browser sockets (JSON).

**State:**
```typescript
private cliSockets = new Map<string, ServerWebSocket>();       // Key: "sessionId:role"
private browserSockets = new Set<ServerWebSocket>();           // All connected browsers
private pendingMessages = new Map<string, string[]>();         // Queue before CLI connects
private onCLIMessage: (role, msg) => void;                     // Handler → Orchestrator
private onRefereeMessage: (msg) => void;                        // Handler → Orchestrator
private logCallback: (role, dir, line) => void;                // NDJSON logger
```

**CLI Socket Lifecycle:**
1. `handleCLIOpen(ws, sessionId, role)`:
   - Store socket in map with key `"${sessionId}:${role}"`
   - Flush any pending messages queued before connection
2. `handleCLIMessage(ws, raw)`:
   - Split on `\n`, parse each line as JSON
   - Call `logCallback` for each line (bidirectional logging)
   - Route parsed message to `onCLIMessage` handler
3. `handleCLIClose(ws)`:
   - Remove socket from map

**Browser Socket Lifecycle:**
1. `handleBrowserOpen(ws)`: Add to set
2. `handleBrowserMessage(ws, raw)`: Parse as JSON, route to `onRefereeMessage` handler
3. `handleBrowserClose(ws)`: Remove from set

**Sending Messages:**
```typescript
sendToCLI(sessionId, role, msg): void {
  const key = `${sessionId}:${role}`;
  const ndjson = JSON.stringify(msg);
  const ws = this.cliSockets.get(key);

  if (!ws) {
    // Queue message until CLI connects
    this.pendingMessages.get(key).push(ndjson);
  } else {
    this.logCallback?.(role, "out", ndjson);
    ws.send(ndjson + "\n");  // NDJSON requires \n delimiter
  }
}

broadcastToBrowsers(msg): void {
  const json = JSON.stringify(msg);
  for (const ws of this.browserSockets) {
    ws.send(json);
  }
}
```

**Message Queueing:**
- If CLI WebSocket hasn't connected yet, messages are queued in `pendingMessages`
- When CLI connects, queue is flushed immediately
- This handles race condition where `Orchestrator` sends user message before CLI WebSocket opens

**Logging Hook:**
- `setLogger(callback)` registers a function called for every NDJSON line in/out
- Used by `Orchestrator` to write bidirectional session logs

---

#### `server/orchestrator.ts` (Orchestrator class)

The brain of the system. Manages the 10-phase state machine, turn rotation, timers, and all game logic.

**State:**
```typescript
private session: HardenSession | null = null;
private launcher: CLILauncher;
private bridge: WSBridge;
private port: number;

// Timers
private countdownTimer: ReturnType<typeof setInterval> | null = null;
private activityTimer: ReturnType<typeof setInterval> | null = null;
private turnTimer: ReturnType<typeof setTimeout> | null = null;
private connectionTimer: ReturnType<typeof setTimeout> | null = null;
private turnTimerPaused = false;
private turnTimerRemaining = TURN_TIMEOUT_MS;

// Connection tracking
private builderConnected = false;
private attackerConnected = false;

// Session logging
private logStreams: { builder: Bun.FileSink | null; attacker: Bun.FileSink | null };

// Browser disconnect cleanup
private browserDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
private readonly BROWSER_DISCONNECT_TIMEOUT = 30_000;
```

**Constants:**
```typescript
const COUNTDOWN_SECONDS = 3;
const TURN_TIMEOUT_MS = 300_000;  // 5 minutes inactivity
const CONNECTION_TIMEOUT_MS = 30_000;  // 30s to connect both CLIs
const SAFE_TOOLS = new Set(["Read", "Grep", "Glob", "Write", "Edit", "Bash", "TodoRead", "WebSearch"]);
const CODE_BLOCK_RE = /```[\w]*\n([\s\S]*?)```/g;
const CONVERGENCE_PATTERNS = [
  /NO_MORE_ISSUES/,
  /0\s+exploits?\b/i,
  /no\s+(more\s+)?vulnerabilit/i,
  /nothing\s+(left\s+)?to\s+exploit/i,
  /implementation\s+is\s+airtight/i,
  /no\s+issues?\s+found/i,
  /code\s+is\s+(solid|secure|correct)/i,
  /all\s+(tests?|exploits?|issues?)\s+(pass|closed|fixed|resolved)/i,
];
```

**Session Lifecycle Methods:**

1. **`startSession(prompt: string)`**:
   - Generate UUID session ID
   - Create `HardenSession` object with round=0, phase=IDLE
   - Set up session logging (NDJSON files)
   - Transition to SPAWNING
   - Launch both CLIs via `CLILauncher`
   - Start connection timeout (30s)
   - Broadcast session state to browsers

2. **`stopSession()`**:
   - Clear all timers
   - Close session log streams
   - Kill all CLI processes
   - Transition to COMPLETE
   - Auto-save HTML report to `sessions/` directory
   - Broadcast final state

3. **`pauseSession()`**:
   - If in countdown phase: clear countdown, transition to WAITING_FOR_REFEREE (reason: paused)
   - If in active turn: pause turn timer, transition to WAITING_FOR_REFEREE (reason: paused)

4. **`resumeSession()`**:
   - If paused during builder turn: call `startBuilderTurn()`
   - If paused during attacker turn: call `startAttackerTurn()`

**Turn Management:**

```typescript
private startBuilderTurn() {
  this.transition("BUILDER_ACTIVE");
  this.session.builder.streamingText = "";
  this.session.builder.turnStartedAt = Date.now();
  this.startActivityTicker("builder");

  // Build prompt
  const refereeNote = this.consumeQueuedMessages();
  const prompt = this.session.round === 1
    ? buildBuilderPrompt(1, initialPrompt, undefined, refereeNote)
    : buildBuilderPrompt(round, initialPrompt, attackerOutput, refereeNote);

  // Send to CLI
  this.bridge.sendToCLI(sessionId, "builder", { type: "user", message: { role: "user", content: prompt } });

  this.startTurnTimer("builder");
}

private startAttackerTurn() {
  this.transition("ATTACKER_ACTIVE");
  this.session.attacker.streamingText = "";
  this.session.attacker.turnStartedAt = Date.now();
  this.startActivityTicker("attacker");

  const refereeNote = this.consumeQueuedMessages();
  const builderCode = this.session.latestBuilderCode.join("\n\n---\n\n");
  const prompt = buildAttackerPrompt(builderCode, refereeNote);

  this.bridge.sendToCLI(sessionId, "attacker", { type: "user", message: { role: "user", content: prompt } });

  this.startTurnTimer("attacker");
}
```

**CLI Message Handling:**

```typescript
private handleCLIMessage(role: AgentRole, msg: CLIMessage) {
  // Reset inactivity timer on any message except keep_alive/system
  if (msg.type !== "keep_alive" && msg.type !== "system") {
    this.resetTurnTimerIfActive(role);
  }

  switch (msg.type) {
    case "system":
      if (msg.subtype === "init") {
        // Store CLI session ID
        this.session[role].cliSessionId = msg.session_id;
      }
      break;

    case "assistant":
      // Extract text from content blocks
      // Update agent.streamingText (server-side buffer)
      // Detect tool_use blocks → broadcast activity
      break;

    case "result":
      // Turn complete
      this.clearTurnTimer();
      const fullText = agent.streamingText;
      const codeBlocks = extractCodeBlocks(fullText);

      // Create AgentMessage, push to agent.messages
      // Update cost/context from result message
      // Broadcast agent_message and cost_update

      // Route based on role
      if (role === "builder") this.handleBuilderResult(fullText, codeBlocks);
      else this.handleAttackerResult(fullText, codeBlocks);
      break;

    case "stream_event":
      if (msg.event_type === "content_block_delta" && msg.data.delta.text) {
        // Forward text delta to browser
        this.appendStreamingText(role, msg.data.delta.text);
        this.setActivity(role, "Generating response");
      }
      if (msg.event_type === "content_block_start" && msg.data.content_block.type === "tool_use") {
        // Broadcast tool activity start
        this.broadcastToolActivity(role, msg.data.content_block.name, msg.data.content_block.input);
      }
      break;

    case "control_request":
      this.handleControlRequest(role, msg);
      break;
  }
}
```

**Result Handling:**

```typescript
private handleBuilderResult(text: string, codeBlocks: string[]) {
  if (codeBlocks.length === 0) {
    // No code → builder asked a question
    this.transition("WAITING_FOR_REFEREE", "builder_question");
    return;
  }

  this.session.latestBuilderCode = codeBlocks;
  this.bridge.broadcastToBrowsers({ type: "round_complete", round, builderCode, attackerCode });

  // Start 3-second countdown before attacker turn
  this.startCountdown("BUILDER_COUNTDOWN", () => {
    this.startAttackerTurn();
  });
}

private handleAttackerResult(text: string, codeBlocks: string[]) {
  // Check for convergence signal
  if (this.looksLikeConvergence(text)) {
    this.transition("WAITING_FOR_REFEREE", "convergence");
    return;
  }

  if (codeBlocks.length === 0) {
    // No code, no convergence → attacker question
    this.transition("WAITING_FOR_REFEREE", "attacker_question");
    return;
  }

  this.session.latestAttackerCode = codeBlocks;
  this.bridge.broadcastToBrowsers({ type: "round_complete", round, builderCode, attackerCode });

  // Start 3-second countdown before builder turn (and increment round)
  this.startCountdown("ATTACKER_COUNTDOWN", () => {
    this.session.round++;
    this.startBuilderTurn();
  });
}
```

**Permission Handling:**

```typescript
private handleControlRequest(role: AgentRole, msg: CLIControlRequest) {
  if (msg.request.subtype === "can_use_tool") {
    const toolName = msg.request.tool_name;

    // Broadcast tool activity
    this.broadcastToolActivity(role, toolName, msg.request.input);

    // Auto-approve safe tools
    if (SAFE_TOOLS.has(toolName)) {
      this.bridge.sendToCLI(sessionId, role, {
        type: "control_response",
        response: { subtype: "success", request_id: msg.request_id, response: { behavior: "allow" } }
      });
      return;
    }

    // Escalate risky tools to referee
    this.pauseTurnTimer();
    this.session.pendingPermission = { requestId: msg.request_id, role, toolName, toolInput: msg.request.input };
    this.bridge.broadcastToBrowsers({ type: "permission_request", role, toolName, toolInput, requestId });
  }
}

private handlePermissionResponse(requestId: string, allow: boolean) {
  const { role } = this.session.pendingPermission;
  this.bridge.sendToCLI(sessionId, role, {
    type: "control_response",
    response: { subtype: "success", request_id: requestId, response: { behavior: allow ? "allow" : "deny" } }
  });
  this.session.pendingPermission = null;
  this.resumeTurnTimer();
}
```

**Activity Tracking:**

```typescript
const TOOL_LABELS: Record<string, string> = {
  Read: "Reading file",
  Grep: "Searching code",
  Glob: "Finding files",
  Write: "Writing file",
  Edit: "Editing file",
  Bash: "Running command",
  WebSearch: "Searching web",
  TodoRead: "Reading todos",
};

private broadcastToolActivity(role: AgentRole, toolName: string, toolInput?: unknown) {
  const agent = this.session[role];
  agent.toolCalls++;
  agent.currentActivity = TOOL_LABELS[toolName] ?? `Using ${toolName}`;
  const detail = extractToolDetail(toolName, toolInput);  // Extract file path, grep pattern, bash command, etc.
  if (detail) agent.currentDetail = detail;

  this.bridge.broadcastToBrowsers({
    type: "agent_activity",
    role,
    activity: agent.currentActivity,
    detail: agent.currentDetail,
    toolCalls: agent.toolCalls,
    elapsedSeconds: this.getElapsed(role),
  });
}

private startActivityTicker(role: AgentRole) {
  this.clearActivityTicker();
  // Broadcast every 3 seconds to keep UI elapsed time updated
  this.activityTimer = setInterval(() => {
    const agent = this.session[role];
    this.bridge.broadcastToBrowsers({
      type: "agent_activity",
      role,
      activity: agent.currentActivity || "Working",
      detail: agent.currentDetail,
      toolCalls: agent.toolCalls,
      elapsedSeconds: this.getElapsed(role),
    });
  }, 3000);
}
```

**Session Logging:**

```typescript
private setupSessionLogging(sessionId: string) {
  const logDir = "sessions/logs";
  await mkdir(logDir, { recursive: true });

  this.logStreams.builder = Bun.file(`${logDir}/${sessionId}-builder.ndjson`).writer();
  this.logStreams.attacker = Bun.file(`${logDir}/${sessionId}-attacker.ndjson`).writer();

  this.bridge.setLogger((role, dir, line) => {
    const stream = this.logStreams[role];
    const entry = JSON.stringify({ ts: Date.now(), dir, line: JSON.parse(line) });
    stream.write(entry + "\n");
  });
}

private closeSessionLogs() {
  this.bridge.setLogger(null);
  this.logStreams.builder?.flush().end();
  this.logStreams.attacker?.flush().end();
  this.logStreams = { builder: null, attacker: null };
}
```

**Browser Disconnect Cleanup:**

```typescript
onBrowserDisconnect() {
  if (!this.bridge.hasBrowserConnections()) {
    // Start 30s timer
    this.browserDisconnectTimer = setTimeout(() => {
      console.log("No browsers connected for 30s — killing CLIs");
      if (this.session && this.session.phase !== "COMPLETE") {
        this.stopSession();
      }
    }, 30_000);
  }
}

onBrowserConnect() {
  // Cancel cleanup timer
  if (this.browserDisconnectTimer) {
    clearTimeout(this.browserDisconnectTimer);
    this.browserDisconnectTimer = null;
  }
  // Send current session state to newly connected browser
  this.broadcastSessionState();
}
```

**Report Auto-Save:**

```typescript
private autoSaveReport() {
  saveReport(this.session)
    .then((filepath) => {
      this.bridge.broadcastToBrowsers({ type: "report_saved", path: filepath });
    })
    .catch((err) => {
      console.error("Failed to save report:", err);
    });
}
```

---

#### `server/cli-launcher.ts` (CLILauncher class)

Manages Claude CLI process lifecycle.

**State:**
```typescript
interface ProcessInfo {
  sessionId: string;
  role: AgentRole;
  proc: ReturnType<typeof Bun.spawn>;
  pid: number;
  connected: boolean;
  cliSessionId: string | null;
}

private processes = new Map<string, ProcessInfo>();  // Key: "sessionId:role"
private onConnected: ((sessionId, role) => void) | null;
private onDisconnected: ((sessionId, role, exitCode) => void) | null;
```

**Launching a CLI:**

```typescript
launch(options: LaunchOptions): ProcessInfo {
  const { sessionId, role, port, allowedTools } = options;
  const sdkUrl = `ws://localhost:${port}/ws/cli/${sessionId}/${role}`;

  const args = [
    "--sdk-url", sdkUrl,
    "--print",
    "--output-format", "stream-json",
    "--input-format", "stream-json",
    "--verbose",
  ];

  if (allowedTools) {
    for (const tool of allowedTools) {
      args.push("--allowedTools", tool);
    }
  }

  // Empty prompt triggers on first user message via WebSocket
  args.push("-p", "");

  // Strip CLAUDECODE env var (prevents "nested session" error)
  const childEnv = { ...process.env };
  delete childEnv.CLAUDECODE;

  const proc = Bun.spawn(["claude", ...args], {
    cwd: process.cwd(),
    env: childEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const info: ProcessInfo = { sessionId, role, proc, pid: proc.pid, connected: false, cliSessionId: null };
  this.processes.set(`${sessionId}:${role}`, info);

  // Monitor stderr for debugging
  this.pipeStderr(info);

  // Monitor process exit
  proc.exited.then((exitCode) => {
    this.processes.delete(`${sessionId}:${role}`);
    this.onDisconnected?.(sessionId, role, exitCode);
  });

  return info;
}
```

**Process Cleanup:**

```typescript
kill(sessionId: string, role: AgentRole) {
  const info = this.processes.get(`${sessionId}:${role}`);
  if (info) {
    info.proc.kill();
    this.processes.delete(`${sessionId}:${role}`);
  }
}

killAll(sessionId: string) {
  this.kill(sessionId, "builder");
  this.kill(sessionId, "attacker");
}

killEverything() {
  for (const [key, info] of this.processes) {
    info.proc.kill();
  }
  this.processes.clear();
}
```

---

#### `server/types.ts`

TypeScript type definitions for all messages and state.

**NDJSON Message Types (CLI → Server):**
- `CLISystemInitMessage`: `{ type: "system", subtype: "init", session_id, tools, model, permission_mode }`
- `CLIAssistantMessage`: `{ type: "assistant", message: { id, role: "assistant", content: CLIContentBlock[], model, stop_reason, usage } }`
- `CLIResultMessage`: `{ type: "result", subtype, session_id, result, is_error, duration_ms, cost_usd, total_cost_usd, usage, context_used_percent }`
- `CLIStreamEvent`: `{ type: "stream_event", event_type, data }`
- `CLIControlRequest`: `{ type: "control_request", request_id, request: { subtype: "can_use_tool", tool_name, input } }`
- `CLIKeepAlive`: `{ type: "keep_alive" }`

**NDJSON Message Types (Server → CLI):**
- `CLIUserMessage`: `{ type: "user", message: { role: "user", content }, parent_tool_use_id, session_id }`
- `CLIControlResponse`: `{ type: "control_response", response: { subtype: "success", request_id, response: { behavior: "allow" | "deny" } } }`

**Session State:**
- `HardenSession`: Full session state (see Data Model section)
- `AgentState`: Per-agent state (builder or attacker)
- `AgentMessage`: Single turn output from an agent
- `PendingPermission`: Active permission request awaiting referee decision

**Browser Messages:**
- `RefereeMessage` (Browser → Server): 9 variants (start_session, stop_session, pause, resume, referee_message, interrupt_active, permission_response, retry_round, continue_after_convergence)
- `SpectatorMessage` (Server → Browser): 11 variants (session_state, stream_delta, agent_message, round_complete, phase_change, countdown, cost_update, permission_request, context_warning, error, report_saved, agent_activity)

---

#### `server/prompts.ts`

System prompts and per-turn prompt builders.

**System Prompts:**

```typescript
export const BUILDER_SYSTEM_PROMPT = `You are the BUILDER. Your job is to write complete, runnable, secure code.

Rules:
- Write all code in fenced code blocks (\`\`\`language ... \`\`\`)
- When given failing tests or vulnerability reports, fix ALL issues
- You may use Read, Grep, Glob, Write, Edit, Bash freely
- Write complete files, not partial snippets
- Focus on correctness and security

Remember: you are the BUILDER. Write code that is resilient to attack.`;

export const ATTACKER_SYSTEM_PROMPT = `You are the ATTACKER. Your job is to find vulnerabilities and write exploit tests.

Rules:
- Analyze code carefully for security vulnerabilities, edge cases, logic errors
- Write exploit tests in fenced code blocks (\`\`\`language ... \`\`\`)
- You may use Read, Grep, Glob, Write, Edit, Bash freely
- Be thorough and adversarial — try to break everything
- IMPORTANT: When you cannot find any more vulnerabilities, you MUST end your response with the exact marker on its own line:

NO_MORE_ISSUES

This marker is required for the system to detect convergence. Never omit it when you believe the code is solid.

Remember: you are the ATTACKER. Break the code.`;
```

**Prompt Builders:**

```typescript
export function buildBuilderPrompt(round: number, initialPrompt: string, attackerOutput?: string, refereeNote?: string): string {
  let prompt = round === 1
    ? initialPrompt
    : `These tests expose vulnerabilities in your code. Fix ALL of them:\n\n${attackerOutput}`;

  if (refereeNote) {
    prompt += `\n\nAdditional note from referee: ${refereeNote}`;
  }

  return prompt;
}

export function buildAttackerPrompt(builderCode: string, refereeNote?: string): string {
  let prompt = `Analyze this code for vulnerabilities. Write exploit tests for any issues found:\n\n${builderCode}`;

  if (refereeNote) {
    prompt += `\n\nAdditional note from referee: ${refereeNote}`;
  }

  return prompt;
}
```

---

#### `server/report-generator.ts`

Generates self-contained HTML session reports.

**Key Functions:**

```typescript
export function generateHtmlReport(session: HardenSession): string {
  // 1. Merge and sort all messages (builder.messages + attacker.messages)
  // 2. Group by round
  // 3. Render each message with role-colored styling
  // 4. Parse text into prose segments and code blocks
  // 5. Generate summary table (round, code blocks, convergence)
  // 6. Embed all CSS inline (no external dependencies)
  // 7. Return complete HTML document
}

export async function saveReport(session: HardenSession): Promise<string> {
  const html = generateHtmlReport(session);
  const dir = join(process.cwd(), "sessions");
  await mkdir(dir, { recursive: true });

  const dateStr = new Date(session.createdAt).toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const slug = slugify(session.initialPrompt);
  const filename = `${dateStr}-${slug}.html`;
  const filepath = join(dir, filename);

  await writeFile(filepath, html, "utf-8");
  return filepath;
}
```

**Styling:**
- Dark theme (`#0a0a0a` background)
- Builder turns: blue left border (`#3b82f6`), blue background tint (`#0c1426`)
- Attacker turns: red left border (`#ef4444`), red background tint (`#1a0c0c`)
- Code blocks: monospace font, syntax-agnostic (no Prism/highlight.js)
- Responsive layout, max-width 900px

---

### Frontend Layer

#### `src/main.tsx`

React 19 entry point.

```typescript
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { connectWS } from "./ws.ts";

connectWS();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

---

#### `src/App.tsx`

Root component. Conditional rendering based on session state.

```typescript
export default function App() {
  const session = useAppStore((s) => s.session);

  if (!session || session.phase === "IDLE") {
    return <StartForm />;
  }

  return (
    <div className="app-container">
      <StatusBar />
      <div className="panels">
        <AgentPanel role="builder" />
        <AgentPanel role="attacker" />
      </div>
      <RefereePanel />
      {session.pendingPermission && <PermissionDialog />}
      {session.errorMessage && <ErrorBanner />}
      {session.builder.contextUsedPercent >= 80 && <ContextWarning role="builder" />}
      {session.attacker.contextUsedPercent >= 80 && <ContextWarning role="attacker" />}
    </div>
  );
}
```

---

#### `src/store.ts`

Zustand store for global state.

**State:**
```typescript
interface AppState {
  session: HardenSession | null;
  builderStreaming: string;
  attackerStreaming: string;
  connectionStatus: "disconnected" | "connecting" | "connected";
  countdownSeconds: number;
  reportPath: string | null;
  builderActivity: AgentActivity;
  attackerActivity: AgentActivity;
}
```

**Actions:**
- `setSession(session)`: Replace entire session object
- `appendStreamDelta(role, text)`: Append to streaming text buffer
- `addAgentMessage(message)`: Push to agent.messages, clear streaming buffer
- `setPhase(phase, waitReason, round)`: Update phase and clear streaming on active transitions
- `setCountdown(seconds)`: Update countdown display
- `updateCost(builderCost, attackerCost, totalCost)`: Update all cost fields
- `setPermissionRequest(role, toolName, toolInput, requestId)`: Show permission dialog
- `clearPermissionRequest()`: Hide permission dialog
- `setContextWarning(role, percent)`: Update context warning threshold
- `setError(message, canRetry)`: Show error banner
- `setReportPath(path)`: Store path to saved HTML report
- `setAgentActivity(role, activity, detail, toolCalls, elapsedSeconds)`: Update activity display
- `clearSession()`: Reset all state to null/empty

---

#### `src/ws.ts`

Browser WebSocket client with auto-reconnect.

**Connection Lifecycle:**

```typescript
export function connectWS() {
  const url = `ws://${window.location.host}/ws/browser`;
  ws = new WebSocket(url);

  ws.onopen = () => {
    useAppStore.getState().setConnectionStatus("connected");
  };

  ws.onclose = () => {
    useAppStore.getState().setConnectionStatus("disconnected");
    ws = null;
    setTimeout(connectWS, 2000);  // Auto-reconnect after 2s
  };

  ws.onmessage = (event) => {
    const msg: SpectatorMessage = JSON.parse(event.data);
    handleMessage(msg);
  };
}
```

**Message Routing:**

```typescript
function handleMessage(msg: SpectatorMessage) {
  switch (msg.type) {
    case "session_state": store.setSession(msg.session); updateTabTitle(...); break;
    case "stream_delta": store.appendStreamDelta(msg.role, msg.text); break;
    case "agent_message": store.addAgentMessage(msg.message); break;
    case "phase_change": store.setPhase(...); updateTabTitle(...); break;
    case "countdown": store.setCountdown(msg.seconds); break;
    case "cost_update": store.updateCost(...); break;
    case "permission_request": store.setPermissionRequest(...); updateTabTitle(...); break;
    case "context_warning": store.setContextWarning(...); break;
    case "error": store.setError(...); updateTabTitle(...); break;
    case "report_saved": store.setReportPath(msg.path); break;
    case "agent_activity": store.setAgentActivity(...); break;
  }
}
```

**Tab Title Updates:**

```typescript
function updateTabTitle(phase: string, waitReason: string | null) {
  if (phase === "WAITING_FOR_REFEREE" || phase === "ERROR") {
    document.title = "(!) Action needed — Adversarial Code Hardening";
  } else {
    document.title = "Adversarial Code Hardening";
  }
}
```

---

## 3. State Machine

### Phase Diagram

```
                                  ┌──────┐
                                  │ IDLE │ (no session)
                                  └──┬───┘
                                     │ start_session
                                     ↓
                                ┌─────────┐
                                │SPAWNING │ (launching CLIs)
                                └────┬────┘
                                     │ both CLIs connect
                        connection   │ within 30s
                         timeout →   ↓
                      ┌─────────────────────┐
                      │  BUILDER_ACTIVE     │ (builder's turn)
                      └──────────┬──────────┘
                                 │
              ┌──────────────────┼──────────────────┐
              │                  │                  │
      builder_question      code blocks       timeout/error
       (no code)             received
              │                  │                  │
              ↓                  ↓                  ↓
        ┌────────────────┐  ┌──────────────────┐  ┌────────────────┐
        │WAITING_FOR_    │  │BUILDER_COUNTDOWN │  │WAITING_FOR_    │
        │REFEREE         │  │ (3s countdown)   │  │REFEREE         │
        │(builder_q)     │  └────────┬─────────┘  │(timeout/error) │
        └────────────────┘           │            └────────────────┘
              ↑                      │ countdown              │
              │                      │ complete               │
              │                      │   or                   │
              │                      │ paused                 │
              │                      ↓                        ↓
              │             ┌─────────────────┐       ┌────────────────┐
              │             │ATTACKER_ACTIVE  │←──────│WAITING_FOR_    │
              │             │(attacker's turn)│       │REFEREE (paused)│
              │             └────────┬────────┘       └────────────────┘
              │                      │                        ↑
              │   ┌──────────────────┼──────────────────┐     │
              │   │                  │                  │     │
              │  convergence     code blocks       timeout/   │
              │   detected        received          error     │
              │   │                  │                  │     │
              │   ↓                  ↓                  ↓     │
              │ ┌────────────────┐  ┌──────────────────┐     │
              └─┤WAITING_FOR_    │  │ATTACKER_COUNTDOWN│─────┘
                │REFEREE         │  │ (3s countdown)   │
                │(convergence)   │  └────────┬─────────┘
                └────────────────┘           │
                      │                      │ countdown
         continue_    │                      │ complete
         after_conv   │                      │ round++
                      │                      │
                      ↓                      ↓
                ┌──────────────────────────────┐
                │     BUILDER_ACTIVE           │ (loop back)
                └──────────────────────────────┘


                      stop_session
                           ↓
                      ┌─────────┐
                      │COMPLETE │ (terminal)
                      └─────────┘

                      error (canRetry=false)
                           ↓
                      ┌─────────┐
                      │  ERROR  │ (terminal)
                      └─────────┘
```

### Phase Transitions

| From Phase | Event | To Phase | Wait Reason | Notes |
|------------|-------|----------|-------------|-------|
| IDLE | start_session | SPAWNING | null | Launch both CLIs |
| SPAWNING | both CLIs connect | BUILDER_ACTIVE | null | Round = 1 |
| SPAWNING | connection timeout | WAITING_FOR_REFEREE | error | After 30s |
| BUILDER_ACTIVE | result (code blocks present) | BUILDER_COUNTDOWN | null | Start 3s countdown |
| BUILDER_ACTIVE | result (no code blocks) | WAITING_FOR_REFEREE | builder_question | Builder asked a question |
| BUILDER_ACTIVE | timeout/error | WAITING_FOR_REFEREE | timeout/error | 5min inactivity or crash |
| BUILDER_ACTIVE | pause | WAITING_FOR_REFEREE | paused | Manual pause |
| BUILDER_COUNTDOWN | countdown complete | ATTACKER_ACTIVE | null | Send builder code to attacker |
| BUILDER_COUNTDOWN | pause | WAITING_FOR_REFEREE | paused | Manual pause |
| ATTACKER_ACTIVE | result (code blocks present) | ATTACKER_COUNTDOWN | null | Start 3s countdown |
| ATTACKER_ACTIVE | result (convergence detected) | WAITING_FOR_REFEREE | convergence | NO_MORE_ISSUES or pattern match |
| ATTACKER_ACTIVE | result (no code, no convergence) | WAITING_FOR_REFEREE | attacker_question | Attacker asked a question |
| ATTACKER_ACTIVE | timeout/error | WAITING_FOR_REFEREE | timeout/error | 5min inactivity or crash |
| ATTACKER_ACTIVE | pause | WAITING_FOR_REFEREE | paused | Manual pause |
| ATTACKER_COUNTDOWN | countdown complete | BUILDER_ACTIVE | null | Round++, send attacker code to builder |
| ATTACKER_COUNTDOWN | pause | WAITING_FOR_REFEREE | paused | Manual pause |
| WAITING_FOR_REFEREE (paused) | resume | BUILDER_ACTIVE or ATTACKER_ACTIVE | null | Resume from pause |
| WAITING_FOR_REFEREE (builder_question) | referee_message (target: builder) | BUILDER_ACTIVE | null | Referee answers builder |
| WAITING_FOR_REFEREE (attacker_question) | referee_message (target: attacker) | ATTACKER_ACTIVE | null | Referee answers attacker |
| WAITING_FOR_REFEREE (convergence) | continue_after_convergence | BUILDER_ACTIVE | null | Round++, force another round |
| WAITING_FOR_REFEREE (timeout/error) | retry_round | BUILDER_ACTIVE or ATTACKER_ACTIVE | null | Retry failed turn |
| Any | stop_session | COMPLETE | null | Terminate session, save report |
| Any (unrecoverable error) | handleError(..., canRetry=false) | ERROR | error | Terminal error |

---

## 4. Message Flow Diagrams

### Session Start Flow

```
Browser                      Server                     CLILauncher                 CLI Processes
  │                            │                            │                            │
  │ start_session              │                            │                            │
  ├────────────────────────────>                            │                            │
  │                            │ Create HardenSession       │                            │
  │                            │ Transition: SPAWNING       │                            │
  │                            │ setupSessionLogging()      │                            │
  │                            │                            │                            │
  │                            │ launch(builder)            │                            │
  │                            ├───────────────────────────>│                            │
  │                            │                            │ Bun.spawn("claude",       │
  │                            │                            │   "--sdk-url",            │
  │                            │                            │   "ws://host/cli/.../     │
  │                            │                            │    builder")              │
  │                            │                            ├────────────────────────────>
  │                            │                            │                            │
  │                            │ launch(attacker)           │                            │
  │                            ├───────────────────────────>│                            │
  │                            │                            │ Bun.spawn("claude",       │
  │                            │                            │   "--sdk-url",            │
  │                            │                            │   "ws://host/cli/.../     │
  │                            │                            │    attacker")             │
  │                            │                            ├────────────────────────────>
  │                            │ Start 30s connection timer │                            │
  │                            │                            │                            │
  │                            │                            │                  Builder WebSocket
  │                            │                            │                  CONNECT
  │                            │<───────────────────────────────────────────────┤
  │                            │ WSBridge.handleCLIOpen()   │                  │
  │                            │ (store socket, flush queue)│                  │
  │                            │                            │                  │
  │                            │                            │                  Attacker WebSocket
  │                            │                            │                  CONNECT
  │                            │<───────────────────────────────────────────────┤
  │                            │ WSBridge.handleCLIOpen()   │                  │
  │                            │ (store socket, flush queue)│                  │
  │                            │                            │                  │
  │                            │ Both connected!            │                  │
  │                            │ Clear connection timer     │                  │
  │                            │ Round = 1                  │                  │
  │                            │ Transition: BUILDER_ACTIVE │                  │
  │                            │                            │                  │
  │                            │ buildBuilderPrompt(1)      │                  │
  │                            │ sendToCLI(builder, user)   │                  │
  │                            ├───────────────────────────────────────────────>
  │                            │                            │ NDJSON: {type: "user",...}
  │                            │                            │                  │
  │<───────────────────────────┤ broadcastToBrowsers(       │                  │
  │ {type: "phase_change"}     │   session_state)           │                  │
  │                            │                            │                  │
```

---

### Agent Turn Flow

```
Server                     CLI                          Browser
  │                          │                              │
  │ sendToCLI(user)          │                              │
  ├─────────────────────────>│                              │
  │ NDJSON: {type:"user",...}│                              │
  │                          │                              │
  │<─────────────────────────┤ stream_event (content_block_start)
  │                          │                              │
  │ broadcastToBrowsers()    │                              │
  ├──────────────────────────────────────────────────────────>
  │                          │ {type: "stream_delta", ...}  │
  │                          │                              │
  │<─────────────────────────┤ stream_event (content_block_delta)
  │ appendStreamingText()    │                              │
  │ broadcastToBrowsers()    │                              │
  ├──────────────────────────────────────────────────────────>
  │                          │ {type: "stream_delta", ...}  │
  │                          │                              │
  │ (repeat deltas)          │                              │
  │                          │                              │
  │<─────────────────────────┤ stream_event (content_block_stop)
  │                          │                              │
  │<─────────────────────────┤ assistant (complete message)
  │ handleAssistantMessage() │                              │
  │ (extract text, detect    │                              │
  │  tool_use blocks)        │                              │
  │                          │                              │
  │<─────────────────────────┤ control_request (if tool used)
  │ handleControlRequest()   │                              │
  │                          │                              │
  │ (if safe tool)           │                              │
  │ sendToCLI(control_resp)  │                              │
  ├─────────────────────────>│                              │
  │ NDJSON: {type:"control_  │                              │
  │          response",      │                              │
  │          allow}          │                              │
  │                          │                              │
  │ (if risky tool)          │                              │
  │ pauseTurnTimer()         │                              │
  │ broadcastToBrowsers()    │                              │
  ├──────────────────────────────────────────────────────────>
  │                          │ {type: "permission_request"} │
  │                          │                              │
  │                          │              User clicks Allow/Deny
  │                          │                              │
  │<─────────────────────────────────────────────────────────┤
  │ permission_response      │                              │
  │ handlePermissionResponse()                              │
  │ sendToCLI(control_resp)  │                              │
  ├─────────────────────────>│                              │
  │ resumeTurnTimer()        │                              │
  │                          │                              │
  │<─────────────────────────┤ result (turn complete)
  │ handleResultMessage()    │                              │
  │ clearTurnTimer()         │                              │
  │ extractCodeBlocks()      │                              │
  │ handleBuilderResult()    │                              │
  │   or                     │                              │
  │ handleAttackerResult()   │                              │
  │                          │                              │
  │ broadcastToBrowsers()    │                              │
  ├──────────────────────────────────────────────────────────>
  │                          │ {type: "agent_message"}      │
  │                          │ {type: "round_complete"}     │
  │                          │ {type: "phase_change"}       │
  │                          │                              │
```

---

### Permission Flow (Detailed)

```
CLI                       Server                    Browser
  │                          │                          │
  │ control_request          │                          │
  │ {type:"control_request", │                          │
  │  request_id:"abc123",    │                          │
  │  request:{               │                          │
  │    subtype:"can_use_tool"│                          │
  │    tool_name:"Bash",     │                          │
  │    input:{command:"rm"}  │                          │
  │  }}                      │                          │
  ├─────────────────────────>│                          │
  │                          │ handleControlRequest()   │
  │                          │                          │
  │                          │ SAFE_TOOLS.has("Bash")   │
  │                          │ → true                   │
  │                          │                          │
  │                          │ (auto-approve)           │
  │                          │ sendToCLI(control_resp)  │
  │<─────────────────────────┤                          │
  │ {type:"control_response",│                          │
  │  response:{              │                          │
  │    subtype:"success",    │                          │
  │    request_id:"abc123",  │                          │
  │    response:{            │                          │
  │      behavior:"allow"    │                          │
  │    }}}                   │                          │
  │                          │                          │
  │ (tool executes)          │                          │
  │                          │                          │


  (For risky tools like TodoWrite, WebSearch, etc.):

CLI                       Server                    Browser
  │                          │                          │
  │ control_request          │                          │
  │ {tool_name:"TodoWrite"}  │                          │
  ├─────────────────────────>│                          │
  │                          │ handleControlRequest()   │
  │                          │                          │
  │                          │ SAFE_TOOLS.has("TodoWrite")
  │                          │ → false                  │
  │                          │                          │
  │                          │ pauseTurnTimer()         │
  │                          │ pendingPermission = {...}│
  │                          │ broadcastToBrowsers()    │
  │                          ├─────────────────────────>│
  │                          │ {type:"permission_       │
  │                          │  request",               │
  │                          │  role:"builder",         │
  │                          │  toolName:"TodoWrite",   │
  │                          │  requestId:"abc123"}     │
  │                          │                          │
  │                          │              PermissionDialog shows
  │                          │              User reviews, clicks Allow
  │                          │                          │
  │                          │<─────────────────────────┤
  │                          │ {type:"permission_       │
  │                          │  response",              │
  │                          │  requestId:"abc123",     │
  │                          │  allow:true}             │
  │                          │                          │
  │                          │ handlePermissionResponse()
  │                          │ sendToCLI(control_resp)  │
  │<─────────────────────────┤                          │
  │ {behavior:"allow"}       │                          │
  │                          │ clearPendingPermission() │
  │                          │ resumeTurnTimer()        │
  │                          │                          │
  │ (tool executes)          │                          │
  │                          │                          │
```

---

## 5. Timer System

The orchestrator manages 4 independent timer systems.

### 1. Connection Timer

**Purpose:** Ensure both CLIs connect within 30 seconds after spawn.

**Lifecycle:**
- **Started:** When session transitions to SPAWNING
- **Cleared:** When both builder and attacker WebSocket connections open
- **Fires:** After 30s, calls `handleError("CLI connection timeout...", canRetry=true)`

**Code:**
```typescript
this.connectionTimer = setTimeout(() => {
  if (this.session?.phase === "SPAWNING") {
    this.handleError("CLI connection timeout — one or both agents failed to connect within 30s", true);
  }
}, 30_000);
```

---

### 2. Turn Timer

**Purpose:** Detect agent inactivity (5 minutes without any message).

**Lifecycle:**
- **Started:** When transitioning to BUILDER_ACTIVE or ATTACKER_ACTIVE
- **Reset:** On ANY CLI message except `keep_alive` and `system`
- **Paused:** During permission requests (turn timer paused, not cleared)
- **Resumed:** After permission response sent
- **Cleared:** When `result` message received (turn complete)
- **Fires:** After 5 minutes, calls `handleError("${role} timed out after 300s", canRetry=true)`

**Code:**
```typescript
private startTurnTimer(role: AgentRole) {
  this.turnTimerRemaining = TURN_TIMEOUT_MS;
  this.turnTimerPaused = false;
  this.clearTurnTimer();
  this.turnTimer = setTimeout(() => {
    if (this.session?.phase === "BUILDER_ACTIVE" || this.session?.phase === "ATTACKER_ACTIVE") {
      this.handleError(`${role} timed out after 300s`, true);
    }
  }, TURN_TIMEOUT_MS);
}

private resetTurnTimerIfActive(role: AgentRole) {
  if (!this.turnTimer || this.turnTimerPaused) return;
  const expectedPhase = role === "builder" ? "BUILDER_ACTIVE" : "ATTACKER_ACTIVE";
  if (this.session?.phase !== expectedPhase) return;
  // Agent sent a message — restart the inactivity timer
  this.startTurnTimer(role);
}

private pauseTurnTimer() {
  if (this.turnTimer && !this.turnTimerPaused) {
    clearTimeout(this.turnTimer);
    this.turnTimer = null;
    this.turnTimerPaused = true;
  }
}

private resumeTurnTimer() {
  if (this.turnTimerPaused) {
    this.turnTimerPaused = false;
    const activeRole = this.session?.phase === "BUILDER_ACTIVE" ? "builder" : "attacker";
    this.startTurnTimer(activeRole);  // Restart with full timeout
  }
}
```

**Note:** Turn timer does NOT track exact remaining milliseconds. When resumed, it restarts with full 300s timeout. This simplifies implementation and is acceptable since permission requests are typically resolved quickly.

---

### 3. Countdown Timer

**Purpose:** 3-second visual countdown between turns.

**Lifecycle:**
- **Started:** When transitioning to BUILDER_COUNTDOWN or ATTACKER_COUNTDOWN
- **Cleared:** After countdown reaches 0 or on manual pause
- **Fires:** Every 1 second, decrements `session.countdownRemaining`, broadcasts countdown to browser

**Code:**
```typescript
private startCountdown(phase: "BUILDER_COUNTDOWN" | "ATTACKER_COUNTDOWN", onComplete: () => void) {
  this.transition(phase);
  this.session.countdownRemaining = COUNTDOWN_SECONDS;
  this.bridge.broadcastToBrowsers({ type: "countdown", seconds: COUNTDOWN_SECONDS });

  this.countdownTimer = setInterval(() => {
    if (!this.session) { this.clearCountdown(); return; }
    this.session.countdownRemaining--;
    this.bridge.broadcastToBrowsers({ type: "countdown", seconds: this.session.countdownRemaining });

    if (this.session.countdownRemaining <= 0) {
      this.clearCountdown();
      onComplete();
    }
  }, 1000);
}
```

**onComplete Callbacks:**
- BUILDER_COUNTDOWN → `startAttackerTurn()`
- ATTACKER_COUNTDOWN → `session.round++; startBuilderTurn()`

---

### 4. Activity Ticker

**Purpose:** Broadcast current activity + elapsed time every 3 seconds to keep UI updated.

**Lifecycle:**
- **Started:** When transitioning to BUILDER_ACTIVE or ATTACKER_ACTIVE
- **Cleared:** When turn completes or phase changes away from active
- **Fires:** Every 3 seconds, broadcasts `agent_activity` message with:
  - `activity`: Current tool label (e.g., "Reading file")
  - `detail`: File path, grep pattern, bash command, etc.
  - `toolCalls`: Total tool calls this turn
  - `elapsedSeconds`: Time since `agent.turnStartedAt`

**Code:**
```typescript
private startActivityTicker(role: AgentRole) {
  this.clearActivityTicker();
  this.activityTimer = setInterval(() => {
    if (!this.session) { this.clearActivityTicker(); return; }
    const agent = this.session[role];
    const expectedPhase = role === "builder" ? "BUILDER_ACTIVE" : "ATTACKER_ACTIVE";
    if (this.session.phase !== expectedPhase) { this.clearActivityTicker(); return; }

    this.bridge.broadcastToBrowsers({
      type: "agent_activity",
      role,
      activity: agent.currentActivity || "Working",
      detail: agent.currentDetail,
      toolCalls: agent.toolCalls,
      elapsedSeconds: this.getElapsed(role),
    });
  }, 3000);
}
```

**Note:** Activity ticker does NOT overwrite stored `agent.currentActivity` or `agent.currentDetail`. It reads stored values and broadcasts them. These values are set by `broadcastToolActivity()` when tool use is detected.

---

### 5. Browser Disconnect Timer

**Purpose:** Kill CLI processes if all browsers disconnect for 30 seconds.

**Lifecycle:**
- **Started:** When last browser WebSocket closes
- **Cleared:** When any browser reconnects
- **Fires:** After 30 seconds, calls `stopSession()`

**Code:**
```typescript
onBrowserDisconnect() {
  if (!this.bridge.hasBrowserConnections()) {
    this.browserDisconnectTimer = setTimeout(() => {
      console.log("No browsers connected for 30s — killing CLIs");
      if (this.session && this.session.phase !== "COMPLETE") {
        this.stopSession();
      }
    }, 30_000);
  }
}

onBrowserConnect() {
  if (this.browserDisconnectTimer) {
    clearTimeout(this.browserDisconnectTimer);
    this.browserDisconnectTimer = null;
  }
  this.broadcastSessionState();
}
```

---

## 6. Data Model

### HardenSession

Complete session state.

```typescript
interface HardenSession {
  id: string;                        // UUID
  phase: SessionPhase;               // Current phase in state machine
  waitReason: WaitReason | null;     // Why waiting (if phase=WAITING_FOR_REFEREE)
  stateSeqNum: number;               // Monotonically increasing state version
  round: number;                     // Current round (starts at 1)
  initialPrompt: string;             // User's initial task prompt
  builder: AgentState;               // Builder agent state
  attacker: AgentState;              // Attacker agent state
  latestBuilderCode: string[];       // Most recent code blocks from builder
  latestAttackerCode: string[];      // Most recent code blocks from attacker
  totalCostUsd: number;              // Sum of builder + attacker costs
  countdownRemaining: number;        // Seconds remaining in countdown (3, 2, 1, 0)
  queuedRefereeMessages: string[];   // Messages to inject in next turn
  pendingPermission: PendingPermission | null;  // Active permission request
  errorMessage: string | null;       // Last error message
  createdAt: number;                 // Session start timestamp
}
```

---

### AgentState

Per-agent state (builder or attacker).

```typescript
interface AgentState {
  role: AgentRole;                   // "builder" | "attacker"
  connected: boolean;                // WebSocket connection status
  cliSessionId: string | null;       // Claude CLI internal session ID
  pid: number | null;                // Process ID
  messages: AgentMessage[];          // All completed turns from this agent
  streamingText: string;             // Accumulator for current turn (before result)
  contextUsedPercent: number;        // 0-100, from result.context_used_percent
  costUsd: number;                   // Cumulative cost for this agent
  toolCalls: number;                 // Total tool calls this turn
  currentActivity: string;           // Current tool label ("Reading file")
  currentDetail: string;             // Tool detail (file path, command, etc.)
  turnStartedAt: number;             // Timestamp when turn started
}
```

---

### AgentMessage

Single completed turn from an agent.

```typescript
interface AgentMessage {
  round: number;                     // Which round this message belongs to
  role: AgentRole;                   // "builder" | "attacker"
  text: string;                      // Full text content (from assistant message)
  codeBlocks: string[];              // Extracted code blocks (via regex)
  timestamp: number;                 // When message completed
}
```

---

### PendingPermission

Active permission request awaiting referee decision.

```typescript
interface PendingPermission {
  requestId: string;                 // From control_request.request_id
  role: AgentRole;                   // Which agent requested permission
  toolName: string;                  // Name of tool (e.g., "TodoWrite")
  toolInput: unknown;                // Tool input JSON
}
```

---

### SessionPhase (enum)

```typescript
type SessionPhase =
  | "IDLE"                // No session active
  | "SPAWNING"            // Launching CLI processes
  | "BUILDER_ACTIVE"      // Builder's turn (waiting for response)
  | "BUILDER_COUNTDOWN"   // 3s countdown after builder output
  | "ATTACKER_ACTIVE"     // Attacker's turn (waiting for response)
  | "ATTACKER_COUNTDOWN"  // 3s countdown after attacker output
  | "EXTRACTING"          // (unused in current implementation)
  | "WAITING_FOR_REFEREE" // Paused, waiting for human input
  | "COMPLETE"            // Session finished (terminal)
  | "ERROR";              // Unrecoverable error (terminal)
```

---

### WaitReason (enum)

Why session is in WAITING_FOR_REFEREE phase.

```typescript
type WaitReason =
  | "builder_question"    // Builder produced no code, needs guidance
  | "attacker_question"   // Attacker produced no code, no convergence, needs guidance
  | "convergence"         // Attacker signaled convergence (NO_MORE_ISSUES or pattern match)
  | "timeout"             // Turn timeout (5min inactivity)
  | "error"               // CLI crash or other error
  | "permission"          // (unused — permissions now block turn inline)
  | "paused";             // Manual pause by referee
```

---

## 7. Convergence Detection

Convergence is detected in `handleAttackerResult()` when the attacker produces a response with **no code blocks** AND matches one of the convergence patterns.

### Primary Signal

Magic string: `NO_MORE_ISSUES`

Attacker system prompt explicitly instructs:
> When you cannot find any more vulnerabilities, you MUST end your response with the exact marker on its own line: NO_MORE_ISSUES

### Secondary Heuristics

If `NO_MORE_ISSUES` is not present, check against 8 regex patterns:

```typescript
const CONVERGENCE_PATTERNS = [
  /NO_MORE_ISSUES/,
  /0\s+exploits?\b/i,                                    // "0 exploits"
  /no\s+(more\s+)?vulnerabilit/i,                        // "no vulnerabilities", "no more vulnerabilities"
  /nothing\s+(left\s+)?to\s+exploit/i,                   // "nothing to exploit", "nothing left to exploit"
  /implementation\s+is\s+airtight/i,                     // "implementation is airtight"
  /no\s+issues?\s+found/i,                               // "no issues found"
  /code\s+is\s+(solid|secure|correct)/i,                 // "code is solid", "code is secure"
  /all\s+(tests?|exploits?|issues?)\s+(pass|closed|fixed|resolved)/i,  // "all tests pass", "all issues fixed"
];
```

### Detection Logic

```typescript
private looksLikeConvergence(text: string): boolean {
  // Must have NO code blocks
  const hasCode = CODE_BLOCK_RE.test(text);
  if (hasCode) return false;

  // Must match at least one convergence pattern
  return CONVERGENCE_PATTERNS.some((re) => re.test(text));
}
```

### Handling Convergence

When convergence detected:
1. Transition to `WAITING_FOR_REFEREE` with `waitReason: "convergence"`
2. Broadcast to browser (shows "Convergence Detected" banner)
3. Referee can:
   - Click "Stop Session" → transition to COMPLETE, save report
   - Click "Continue After Convergence" → round++, startBuilderTurn() (force another round)

---

## 8. Session Logging

Bidirectional NDJSON logging of all CLI communication for debugging.

### Log Files

- `sessions/logs/{sessionId}-builder.ndjson`
- `sessions/logs/{sessionId}-attacker.ndjson`

### Format

Each line is a JSON object:

```json
{
  "ts": 1707845123456,
  "dir": "in",
  "line": { "type": "assistant", "message": {...}, "session_id": "..." }
}
```

- `ts`: Timestamp (milliseconds)
- `dir`: `"in"` (CLI → Server) or `"out"` (Server → CLI)
- `line`: The actual NDJSON message (parsed back into JSON for readability)

### Lifecycle

**Setup (on session start):**
```typescript
private setupSessionLogging(sessionId: string) {
  const logDir = "sessions/logs";
  await mkdir(logDir, { recursive: true });

  this.logStreams.builder = Bun.file(`${logDir}/${sessionId}-builder.ndjson`).writer();
  this.logStreams.attacker = Bun.file(`${logDir}/${sessionId}-attacker.ndjson`).writer();

  this.bridge.setLogger((role, dir, line) => {
    const stream = this.logStreams[role];
    const entry = JSON.stringify({ ts: Date.now(), dir, line: JSON.parse(line) });
    stream.write(entry + "\n");
  });
}
```

**Logging (on every NDJSON message):**
- WSBridge calls `this.logCallback?.(role, "in"|"out", line)` for each parsed NDJSON line
- Orchestrator's logger writes to appropriate file

**Teardown (on session stop):**
```typescript
private closeSessionLogs() {
  this.bridge.setLogger(null);
  this.logStreams.builder?.flush().end();
  this.logStreams.attacker?.flush().end();
  this.logStreams = { builder: null, attacker: null };
}
```

### Use Cases

- **Debugging protocol issues**: Inspect exact messages sent/received
- **Reproducing bugs**: Replay session from logs
- **Performance analysis**: Measure time between messages
- **Cost tracking**: Verify cost calculations match usage in logs

---

## 9. Error Handling

All errors funnel through `handleError(message: string, canRetry: boolean)`.

### Error Sources

1. **CLI connection timeout** (30s): Both CLIs didn't connect after spawn
2. **CLI process exit**: CLI crashed or terminated unexpectedly
3. **Turn timeout** (300s): No activity from CLI for 5 minutes
4. **Unexpected exceptions**: JSON parse errors, etc. (caught in try/catch blocks)

### Error Handling Flow

```typescript
private handleError(message: string, canRetry: boolean) {
  if (!this.session) return;

  // Clean up all resources
  this.clearAllTimers();
  this.closeSessionLogs();

  // Update session state
  this.session.errorMessage = message;
  this.transition("WAITING_FOR_REFEREE", "error");

  // Notify browser
  this.bridge.broadcastToBrowsers({ type: "error", message, canRetry });
  this.broadcastSessionState();
}
```

### Retry Logic

If `canRetry=true`, browser shows "Retry Round" button:

```typescript
private retryRound() {
  if (!this.session || this.session.phase !== "WAITING_FOR_REFEREE") return;

  const reason = this.session.waitReason;
  if (reason === "timeout" || reason === "error") {
    // Determine which agent to retry based on message history
    const lastPhase = this.session.builder.messages.length > this.session.attacker.messages.length
      ? "builder" : "attacker";

    if (lastPhase === "builder" || this.session.round === 1) {
      this.startBuilderTurn();
    } else {
      this.startAttackerTurn();
    }
  }
}
```

### Non-Retryable Errors

If `canRetry=false`, session transitions to ERROR phase (terminal). Requires full session restart.

---

## 10. Security Considerations

### No Authentication

This is a **single-user local development tool**. No authentication layer. Anyone with network access to the server can control sessions.

### Filesystem Access

CLI processes run with **full user filesystem access**. No sandboxing.

**Mitigation:**
- SAFE_TOOLS set limits which tools auto-approve (Read, Grep, Glob, Write, Edit, Bash)
- Risky tools (TodoWrite, WebSearch, etc.) require human approval via permission dialog

### Tool Permission System

**Auto-approved tools:**
```typescript
const SAFE_TOOLS = new Set([
  "Read", "Grep", "Glob",    // Read-only operations
  "Write", "Edit",            // File modifications (expected in builder role)
  "Bash",                     // Command execution (required for testing)
  "TodoRead", "WebSearch"     // Read-only external operations
]);
```

**Escalated tools (require approval):**
- TodoWrite (modifies shared state)
- Any future tools not in SAFE_TOOLS

### CLAUDECODE Environment Variable

CLIs are spawned with `CLAUDECODE` env var stripped:

```typescript
const childEnv = { ...process.env };
delete childEnv.CLAUDECODE;
```

**Reason:** Claude CLI refuses to start if `CLAUDECODE` is set, preventing nested Claude Code sessions.

### No Remote Access

Default configuration binds to `localhost:4100`. No remote access by default.

To expose remotely, user must explicitly set `PORT` env var and configure firewall/reverse proxy. No built-in TLS support.

### In-Memory State Only

All session state is in-memory. Server restart wipes all active sessions. No persistence layer.

**Exception:** Session logs and HTML reports are written to `sessions/` directory.

### Code Injection Risks

User-provided prompts are embedded in agent system prompts. No sanitization. Malicious prompts could:
- Confuse agents
- Inject jailbreak attempts
- Cause unexpected behavior

**Mitigation:** This is a developer tool. Users control their own prompts. No untrusted input.

---

## 11. Performance Characteristics

### WebSocket Message Throughput

**Bottleneck:** Claude CLI output rate (typically 10-50 messages/second during streaming)

**Server overhead:** Minimal. NDJSON parsing and JSON broadcasting are fast operations.

**Scalability:** Single session only. No multi-user support. Server could support multiple concurrent sessions if `Orchestrator` was made session-aware (map of sessions by ID).

### Memory Usage

**Proportional to:**
- Session text accumulation (all agent messages stored in `AgentState.messages`)
- Streaming text buffers (cleared after each turn)
- Log file buffering (Bun.FileSink handles buffering)

**Typical usage:** 10-50 MB per session (depends on turn count and message length)

**Memory leak risks:**
- None detected. All timers cleared on session stop.
- WebSocket cleanup handled by Bun runtime.

### CPU Usage

**Server-side processing:**
- NDJSON parsing: negligible (simple string split + JSON.parse)
- Regex operations: extractCodeBlocks() and convergence detection (runs once per result, not on every delta)
- JSON serialization: broadcastToBrowsers() (minimal for <100 browsers)

**Typical CPU:** <5% on modern hardware during active session

### Network

**Localhost-only:** No network latency. WebSocket messages are effectively IPC.

**Message sizes:**
- CLI → Server: stream_event deltas are typically <1KB
- Server → Browser: Same (forwarded deltas)
- Largest messages: assistant messages with full turn history (10-100 KB)

### Context Window Monitoring

**Warning threshold:** 80% of context window

When `result.context_used_percent >= 80`:
```typescript
this.bridge.broadcastToBrowsers({
  type: "context_warning",
  role,
  percent: agent.contextUsedPercent,
});
```

Browser shows warning banner: "Context window 85% full — consider stopping soon"

---

## 12. Extension Points

### Adding New Agent Roles

**Required changes:**

1. **types.ts:**
   ```typescript
   export type AgentRole = "builder" | "attacker" | "reviewer";
   ```

2. **orchestrator.ts:**
   - Add `reviewer: AgentState` to `HardenSession`
   - Add `private reviewerConnected = false`
   - Modify turn management (3-way rotation instead of 2-way)
   - Add `startReviewerTurn()` method
   - Update connection logic in `handleCLIConnected()`

3. **cli-launcher.ts:**
   - No changes needed (role is parameterized)

4. **prompts.ts:**
   - Add `REVIEWER_SYSTEM_PROMPT`
   - Add `buildReviewerPrompt()`

5. **Frontend:**
   - Add third `AgentPanel` in `App.tsx`
   - Update Zustand store with `reviewerStreaming`, `reviewerActivity`

---

### Adding New Tool Permissions

**Example: Make Bash a risky tool requiring approval**

**orchestrator.ts:**
```typescript
const SAFE_TOOLS = new Set([
  "Read", "Grep", "Glob", "Write", "Edit",  // Remove "Bash"
  "TodoRead", "WebSearch"
]);
```

Now all `Bash` tool uses will trigger permission dialog.

**Example: Auto-approve new tool**

```typescript
const SAFE_TOOLS = new Set([
  "Read", "Grep", "Glob", "Write", "Edit", "Bash",
  "TodoRead", "WebSearch",
  "MyNewTool"  // Auto-approve
]);
```

---

### Adding New Convergence Patterns

**orchestrator.ts:**
```typescript
const CONVERGENCE_PATTERNS = [
  /NO_MORE_ISSUES/,
  /0\s+exploits?\b/i,
  // ... existing patterns ...
  /code\s+passed\s+all\s+fuzzing/i,  // New pattern
  /security\s+audit\s+complete/i,     // Another pattern
];
```

---

### Adding New Browser Message Types

**Example: Add "skip_turn" referee action**

1. **types.ts:**
   ```typescript
   export type RefereeMessage =
     | { type: "start_session"; prompt: string }
     | { type: "stop_session" }
     | { type: "skip_turn" }  // NEW
     | ...;
   ```

2. **orchestrator.ts:**
   ```typescript
   private handleRefereeMessage(msg: RefereeMessage) {
     switch (msg.type) {
       case "skip_turn":
         this.skipTurn();
         break;
       // ...
     }
   }

   private skipTurn() {
     if (this.session?.phase === "BUILDER_ACTIVE") {
       this.startAttackerTurn();  // Skip builder
     } else if (this.session?.phase === "ATTACKER_ACTIVE") {
       this.session.round++;
       this.startBuilderTurn();  // Skip attacker
     }
   }
   ```

3. **Frontend:**
   - Add "Skip Turn" button in `RefereePanel`
   - Call `sendMessage({ type: "skip_turn" })`

---

### Adding New UI Components

**Example: Add round history sidebar**

1. **Create component:**
   ```typescript
   // src/components/RoundHistory.tsx
   export function RoundHistory() {
     const session = useAppStore(s => s.session);
     if (!session) return null;

     return (
       <div className="round-history">
         {Array.from({ length: session.round }).map((_, i) => (
           <div key={i}>Round {i + 1}</div>
         ))}
       </div>
     );
   }
   ```

2. **Add to App.tsx:**
   ```typescript
   return (
     <div className="app-container">
       <StatusBar />
       <div className="main-layout">
         <RoundHistory />  {/* NEW */}
         <div className="panels">
           <AgentPanel role="builder" />
           <AgentPanel role="attacker" />
         </div>
       </div>
       <RefereePanel />
     </div>
   );
   ```

---

### Modifying CLI Message Handling

**Example: Extract and display tool result content**

**orchestrator.ts:**
```typescript
case "assistant":
  this.handleAssistantMessage(role, msg);

  // NEW: Extract tool_result blocks
  for (const block of msg.message.content) {
    if (block.type === "tool_result" && block.content) {
      this.bridge.broadcastToBrowsers({
        type: "tool_result",
        role,
        toolResultId: block.id,
        content: block.content,
        isError: block.is_error,
      });
    }
  }
  break;
```

**types.ts:**
```typescript
export type SpectatorMessage =
  | ...
  | { type: "tool_result"; role: AgentRole; toolResultId: string; content: string; isError: boolean };
```

**Frontend:**
```typescript
case "tool_result":
  // Store in Zustand, display in AgentPanel
  break;
```

---

### Adding Session Persistence

**Example: Save/restore sessions to SQLite**

1. **Add dependency:** `bun add better-sqlite3`

2. **Create schema:**
   ```sql
   CREATE TABLE sessions (
     id TEXT PRIMARY KEY,
     data TEXT,  -- JSON serialized HardenSession
     created_at INTEGER,
     updated_at INTEGER
   );
   ```

3. **orchestrator.ts:**
   ```typescript
   import Database from "better-sqlite3";

   private db = new Database("sessions.db");

   private saveSessionToDB() {
     this.db.prepare(`
       INSERT OR REPLACE INTO sessions (id, data, updated_at)
       VALUES (?, ?, ?)
     `).run(this.session.id, JSON.stringify(this.session), Date.now());
   }

   loadSession(id: string): HardenSession | null {
     const row = this.db.prepare("SELECT data FROM sessions WHERE id = ?").get(id);
     return row ? JSON.parse(row.data) : null;
   }
   ```

4. **Call `saveSessionToDB()` after every state change:**
   ```typescript
   private transition(phase: SessionPhase, waitReason: WaitReason | null = null) {
     // ... existing code ...
     this.saveSessionToDB();
   }
   ```

---

## Conclusion

This architecture document provides a complete reference for the Adversarial Code Hardening system. Key design principles:

1. **Separation of concerns**: WSBridge handles transport, Orchestrator handles logic, CLILauncher handles processes
2. **Explicit state machine**: 10 phases with well-defined transitions
3. **Dual protocol**: NDJSON for CLI (streaming), JSON for browser (discrete messages)
4. **Timer-based coordination**: 4 independent timer systems for different aspects of session management
5. **Human-in-the-loop**: Referee controls session lifecycle and approves risky operations
6. **Convergence detection**: Multi-strategy approach (magic string + regex patterns)
7. **Comprehensive logging**: Bidirectional NDJSON logs for debugging
8. **Extension-friendly**: Clear extension points for new roles, tools, UI components

For implementation details, refer to the source files in `server/` and `src/`.
