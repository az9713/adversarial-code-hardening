# Known Bugs — Symptom-First Diagnostic Reference

> 13 bugs discovered building apps with `claude --sdk-url` WebSocket mode.
> 8 are **generic** (will hit any WS + CLI app). 5 are **project-specific**.
> Organized by symptom for quick diagnosis when something goes wrong.

## Quick Diagnosis Table

| What you see | Likely bug | Generic? |
|---|---|---|
| `TypeError: undefined is not an object (evaluating '$.message.role')` | [#1 Wrong message format](#1--cli-crashes-with-typeerror-on-messagerole) | Yes |
| Agent times out despite being active (300s silence) | [#2 control_request field path](#2--agent-times-out-despite-active-work-300s-silence) | Yes |
| Every message appears twice in UI | [#3 Doubled output](#3--every-agent-message-appears-twice-in-ui) | Yes |
| "CLI connection timeout" on first start | [#4 Init vs WS open gating](#4--cli-connection-timeout-on-first-session-start) | Yes |
| "process exited unexpectedly (code=1)", 0-byte logs | [#5 CLAUDECODE env var](#5--process-exited-unexpectedly-code1-0-byte-logs) | Yes |
| Tool activity reported but no file written | [#6 Missing tool permissions](#6--agent-reports-tool-activity-but-nothing-happens-on-disk) | No |
| Agent can't run tests/commands | [#7 Missing Bash permission](#7--agent-cant-run-commands-after-fixing-2) | No |
| Agent times out during Read/Grep/Glob tool calls | [#8 Timer not reset on activity](#8--agent-times-out-during-tool-calls-readgrepglob) | Yes |
| "Asking you a question" loop when agent is done | [#9 Convergence detection failure](#9--asking-a-question-loop-when-agent-says-its-done) | No |
| Status bar shows "Working" with no tool detail | [#10 Auto-approved tools silent](#10--status-bar-shows-working-but-no-tool-activity-detail) | Yes |
| Tool detail flashes then disappears | [#11 Ticker overwrites detail](#11--tool-detail-flashes-briefly-then-disappears) | No |
| UI flashes back to start screen mid-session | [#12 Vite HMR reload](#12--ui-flashes-back-to-start-screen-mid-session) | Yes |
| No way to review what agents did after session | [#13 No session logging](#13--no-way-to-review-agent-activity-after-session-ends) | No |

---

## Generic Bugs (affect any WS + CLI app)

### #1 — CLI crashes with TypeError on $.message.role

**Symptom**: CLI process crashes immediately when you send the first user message. Error: `TypeError: undefined is not an object (evaluating '$.message.role')`.

**Cause**: You sent a flat message like `{"type":"user","content":"..."}`. The CLI expects a nested structure with `message.role`, `parent_tool_use_id`, and `session_id`.

**Fix**: Use the correct nested format:
```json
{
  "type": "user",
  "message": { "role": "user", "content": "Your prompt" },
  "parent_tool_use_id": null,
  "session_id": ""
}
```

Same issue applies to `control_response` — it requires triple-nested structure:
```json
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "...",
    "response": { "behavior": "allow" }
  }
}
```

**Difficulty**: High. No documentation exists for the correct format. Must reverse-engineer from working code or protocol traces.

---

### #2 — Agent times out despite active work (300s silence)

**Symptom**: Agent is clearly working (session logs show it analyzing code, writing exploits, making tool calls), but it hits the turn timeout. No `control_response` is ever sent back to the CLI for its permission requests.

**Cause**: Your `handleControlRequest` reads fields at the wrong path. The CLI sends tool info **nested** under `msg.request`:
- Correct: `msg.request.subtype` and `msg.request.tool_name`
- Wrong: `msg.request_type` and `msg.tool_name` (top-level, don't exist)

Since the fields are `undefined`, your condition `msg.request_type === "can_use_tool" && msg.tool_name` is always `false`. Every `control_request` is silently dropped. The CLI waits forever for a response.

**Fix**:
```typescript
const req = msg.request;  // Access the NESTED request object
if (req.subtype === "can_use_tool" && req.tool_name) {
  // Handle permission...
}
```

**Difficulty**: Very high. No error message, no crash — just a silent timeout. Only diagnosable by reading raw NDJSON session logs and noticing `control_request` messages with no matching `control_response`.

---

### #3 — Every agent message appears twice in UI

**Symptom**: Agent panel shows doubled text. Every response is rendered twice.

**Cause**: The CLI sends the same content through two paths:
1. `stream_event` (`content_block_delta`): Incremental text chunks
2. `assistant`: Complete accumulated text

If you broadcast both to the browser, the UI appends both — doubling everything.

**Fix**: Pick ONE path for display:
- Use `stream_event` deltas for real-time streaming to browser
- Use `assistant` messages for server-side state only (don't broadcast to UI)

```typescript
// assistant handler — update server state ONLY
function handleAssistantMessage(role, msg) {
  agent.streamingText = extractText(msg);  // Server-side
  // Do NOT call broadcastToBrowsers() here
}
```

---

### #4 — "CLI connection timeout" on first session start

**Symptom**: Server logs "CLI connection timeout — one or both agents failed to connect within 10s" immediately when starting a session. Works fine if you increase timeout to 60s.

**Cause**: You're gating "connected" on receiving the `system/init` NDJSON message. But session-start hooks (superpowers, user-configured hooks, etc.) run before init and can take 5-15+ seconds.

**Fix**: Mark agents as connected when the **WebSocket connection opens**, not when `system/init` arrives. Use 30s+ timeout.

```typescript
// Correct: gate on WS open
wss.on("connection", (ws) => {
  markConnected(sessionId, role);
});

// Wrong: gate on init message
// handleCLIMessage(msg) { if (msg.type === "system" && msg.subtype === "init") markConnected() }
```

---

### #5 — "process exited unexpectedly (code=1)", 0-byte logs

**Symptom**: CLI process exits immediately with code 1. Log files are 0 bytes. No error on stdout or stderr. No WebSocket connection attempt.

**Cause**: `CLAUDECODE=1` is in the child process environment. This happens when you start your dev server from within a Claude Code session. The child CLI detects `CLAUDECODE` and refuses to start ("cannot be launched inside another Claude Code session").

**Fix**: Strip `CLAUDECODE` from child env before spawning:
```typescript
const childEnv = { ...process.env };
delete childEnv.CLAUDECODE;

const proc = Bun.spawn(["claude", ...args], { env: childEnv });
```

**Note**: This bug is always latent but only surfaces when the dev server is launched from within Claude Code. It works fine from a regular terminal.

---

### #8 — Agent times out during tool calls (Read/Grep/Glob)

**Symptom**: Agent times out after 120s while actively performing Read, Grep, or Glob tool calls. These tools don't produce streaming text.

**Cause**: Turn timer only resets on streaming text (`stream_event` deltas). Tools like Read, Grep, Glob execute silently — they send `assistant` messages with `tool_use` blocks but no streaming text. The timer doesn't see any activity and fires.

**Fix**: Reset the timer on ANY substantive CLI message, not just streaming text:
```typescript
function handleCLIMessage(role, msg) {
  if (msg.type !== "keep_alive" && msg.type !== "system") {
    resetTurnTimer(role);
  }
}
```

Also increase default timeout to 300s+ (agents often chain 5-10 tool calls per turn).

---

### #10 — Status bar shows "Working" but no tool activity detail

**Symptom**: Status bar shows generic "Builder working" / "Attacker working" with no tool names, file paths, or command details, even during long runs with heavy tool use.

**Cause**: You're relying on `control_request` messages to detect tool activity. But tools passed via `--allowedTools` are auto-approved internally by the CLI — no `control_request` is ever sent over WebSocket for those tools.

**Fix**: Three-layer detection:
```typescript
// Layer 1 (reliable): Parse assistant message tool_use blocks
for (const block of msg.message.content) {
  if (block.type === "tool_use" && block.name) {
    showToolActivity(role, block.name, block.input);
  }
}

// Layer 2 (early signal): Watch stream_event content_block_start
if (msg.event_type === "content_block_start" &&
    msg.data?.content_block?.type === "tool_use") {
  showToolActivity(role, msg.data.content_block.name);
}

// Layer 3 (fallback): Elapsed time ticker
setInterval(() => showActivity(role, "Working", elapsed), 3000);
```

---

### #12 — UI flashes back to start screen mid-session

**Symptom**: During an active session, the browser UI suddenly shows the session creation form (start screen), then snaps back to the active session a moment later. Happens repeatedly.

**Cause**: Agents are writing files inside the project directory (e.g., `isPrime.test.ts`). Your dev server's file watcher (Vite, webpack, etc.) detects the changes and triggers a hot/full page reload. The reload resets your frontend state store to `session: null`, showing the start screen until WebSocket reconnects and restores state.

**Fix**: Exclude agent working directories from file watcher:
```typescript
// vite.config.ts
export default defineConfig({
  server: {
    watch: {
      ignored: ["**/sessions/**", "**/server/**", "**/dist/**", "**/.ignore/**"],
    },
  },
});
```

---

## Project-Specific Bugs

These are tied to specific design decisions. They illustrate patterns, but the exact fix depends on your app.

### #6 — Agent reports tool activity but nothing happens on disk

**Symptom**: Status bar shows "Writing file: isPrime.test.ts" but the file never appears.

**Cause**: `allowedTools` list doesn't include Write/Edit. The CLI reports the intent to use the tool, but the server never grants permission.

**Lesson**: Explicitly list every tool each agent needs. Smoke-test that agents can actually perform their core task with granted permissions.

---

### #7 — Agent can't run commands after fixing #2

**Symptom**: After fixing the control_request field path (#2), the agent still can't execute tests or commands.

**Cause**: Bash was not in `allowedTools` or `SAFE_TOOLS`. Permission requests for Bash were correctly parsed now, but still denied.

**Lesson**: When adding permission handling, verify the SAFE_TOOLS set matches what agents need.

---

### #9 — "Asking a question" loop when agent says it's done

**Symptom**: Agent says "0 exploits found, implementation is airtight" but UI shows "Agent is asking you a question." Answering "You can stop now" repeats the loop.

**Cause**: Completion detection relied on a single magic string (`NO_MORE_ISSUES`). Agent's natural-language "I'm done" response had no code blocks and no magic string, so the orchestrator classified it as "asking a question."

**Lesson**: Design robust completion detection with multiple signals:
- Magic string marker as primary signal
- Heuristic pattern matching as fallback (regex for "0 exploits", "nothing to exploit", etc.)
- Strengthen system prompt to always emit the marker
- Test the failure mode where agent doesn't emit the expected signal

---

### #11 — Tool detail flashes briefly then disappears

**Symptom**: Status bar shows "Writing file" with a file path for a split second, then the path vanishes. Reported 3 separate times across sessions.

**Cause**: `extractToolDetail()` correctly extracted the detail, but a 3-second activity ticker overwrote it with `detail: ""` on the next tick.

**Lesson**: When combining event-driven updates with periodic tickers, the ticker must read stored state, not overwrite it:
```typescript
// Store detail on agent state
agent.currentDetail = extractedDetail;

// Ticker reads stored detail
setInterval(() => {
  broadcast({ detail: agent.currentDetail });  // NOT detail: ""
}, 3000);
```

---

### #13 — No way to review agent activity after session ends

**Symptom**: After a session, no record of what agents did — what files they read, searched for, or what tool results came back.

**Cause**: Feature gap. No NDJSON trace capture was implemented.

**Lesson**: Log all raw NDJSON traffic per-agent from day 1. Protocol bugs (#1, #2) are only diagnosable from raw session logs.

```typescript
// Log every message in both directions
function logLine(role: string, dir: "in" | "out", line: string) {
  logStream.write(JSON.stringify({ ts: Date.now(), dir, line: JSON.parse(line) }) + "\n");
}
```

File naming: `sessions/logs/{sessionId}-{role}.ndjson`

---

## Classification Summary

| Category | Bugs | Generic? |
|---|---|---|
| NDJSON Protocol Mismatch | #1, #2, #3 | Yes — near-guaranteed to hit |
| CLI Process Lifecycle | #4, #5 | Yes — guaranteed with hooks or Claude Code env |
| Permission & Tool Access | #6, #7 | No — depends on app's tool requirements |
| Orchestration Logic | #8, #9 | #8 yes, #9 no |
| UI/UX & Frontend | #10, #11, #12 | #10 and #12 yes, #11 no |
| Missing Feature | #13 | No — but strongly recommended for all apps |

## Cascading Bug Masking

Several bugs mask each other. Be aware of this when debugging:

- **#4 masks #1**: Connection timeout prevents discovering the message format crash
- **#2 masks #7**: Silent control_request drop masks the missing Bash permission
- **#5 masks everything**: If CLI never starts, no other bugs are observable
- **#1 masks #2, #3**: If messages crash the CLI, you never reach permission handling or streaming

**Debugging order**: Fix process lifecycle first (#5, #4), then protocol format (#1), then permission handling (#2), then everything else.
