# Project Instructions for Claude Code

## Overview

This is **Adversarial Code Hardening**, a web application where two Claude Code CLI instances compete in a loop: one BUILDS code, one ATTACKS it (finds vulnerabilities and writes exploit tests). A human REFEREE watches in a browser UI and can intervene.

The system uses a three-tier WebSocket architecture: CLI agents communicate with a server orchestrator via NDJSON, and the server communicates with the browser via JSON.

## Tech Stack

- **Runtime**: Bun (v1.2+) for both server and package management
- **Server**: Hono web framework on Bun.serve with native WebSocket
- **Frontend**: React 19 (function components only) with Zustand for state management
- **Styling**: Tailwind CSS v4 (utility-first, no CSS modules)
- **Build Tool**: Vite 6 with React Fast Refresh
- **Language**: TypeScript strict mode throughout
- **Protocols**:
  - Browser ↔ Server: WebSocket with JSON messages
  - Server ↔ CLI: WebSocket with NDJSON (newline-delimited JSON)

## Architecture

```
Claude A (builder) <-NDJSON-> Server (Hono/Bun) <-NDJSON-> Claude B (attacker)
                                    |
                                WS (JSON)
                                    |
                              Browser (React)
```

- Two headless Claude Code CLI instances spawned via `claude --sdk-url ws://...`
- Server orchestrates turns, manages state machine, handles permissions
- Browser UI shows real-time streaming, status, and referee controls
- All state flows through Zustand store (no local state for shared data)

## Development Commands

```bash
bun run dev      # Start both server (4100) + Vite dev server (5173)
bun run server   # Start backend only
bun run client   # Start Vite only
```

## Key Files

| Path | Purpose |
|------|---------|
| `server/orchestrator.ts` | State machine, turn management, timers, convergence detection |
| `server/ws-bridge.ts` | WebSocket routing, NDJSON parsing, message logging |
| `server/cli-launcher.ts` | Spawns Claude CLI processes with env cleanup |
| `server/types.ts` | All TypeScript types (NDJSON messages, state, etc.) |
| `server/prompts.ts` | Builder & Attacker system prompts |
| `src/store.ts` | Zustand store (single source of truth for UI state) |
| `src/ws.ts` | Browser WebSocket client, message handlers |
| `src/components/AgentPanel.tsx` | Split view for Builder/Attacker streaming output |
| `src/components/StatusBar.tsx` | Phase, activity, cost, context usage display |

## Code Conventions

### TypeScript

- **Strict mode**: `"strict": true` in tsconfig.json
- **No `any`**: Only allowed in NDJSON parsing where type is truly unknown
- **Explicit types**: All function signatures must have return types
- **Interfaces over types**: Use `interface` for object shapes, `type` for unions

### Server (Bun + Hono)

- WebSocket uses Bun's native WebSocket API (not `ws` library)
- All NDJSON messages must match exact nested format from `server/types.ts`
- Use helper functions `sendToCLI()` and `broadcastToBrowsers()` for message sending
- Session state is in-memory (no database)

### Frontend (React + Zustand)

- **Function components only**: No class components
- **Zustand for shared state**: All state that crosses component boundaries goes in `store.ts`
- **Local state only for UI-only state**: Form inputs, modal visibility, etc.
- **No prop drilling**: Use Zustand selectors instead
- **Tailwind v4 for styling**: No CSS modules, no inline styles (except when required)

### File Organization

- `server/` = Backend (Bun + Hono)
- `src/` = Frontend (React)
- `docs/` = Documentation
- `sessions/logs/` = NDJSON session logs (auto-created)
- `sessions/reports/` = HTML session reports (auto-created)

## NDJSON Protocol Rules

The Claude Code CLI uses an undocumented NDJSON protocol. These rules are critical:

### 1. Message Format (Bug #1)

User messages to CLI MUST use nested structure:

```typescript
{
  "type": "user",
  "message": {
    "role": "user",
    "content": "your message here"
  },
  "parent_tool_use_id": null,
  "session_id": "abc123"
}
```

NOT the simpler `{"type":"user","content":"..."}`. The CLI will crash with `TypeError: undefined is not an object` if you use the wrong format.

Control responses MUST use:

```typescript
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "xyz789",
    "response": {
      "behavior": "allow" | "deny",
      "updatedInput": ...
    }
  }
}
```

### 2. Control Request Parsing (Bug #2)

Tool permission requests arrive with nested fields:

```typescript
{
  "type": "control_request",
  "request_id": "xyz",
  "request": {
    "subtype": "can_use_tool",  // NOT at msg.request_type
    "tool_name": "Write",       // NOT at msg.tool_name
    "input": {...}
  }
}
```

Always read from `msg.request.subtype` and `msg.request.tool_name`, never from top-level fields.

### 3. Stream Deduplication (Bug #3)

The CLI sends text content via TWO paths:

1. `stream_event` messages with `content_block_delta` events (incremental chunks)
2. `assistant` messages with complete accumulated text in `content` blocks

For UI display, choose ONE path:
- Use `stream_event` deltas for real-time streaming display
- Use `assistant` messages only to update server-side `streamingText` for final extraction

Never broadcast both to the browser or text will be doubled.

## CLI Spawning Rules

### 1. Strip CLAUDECODE (Bug #5)

Before spawning, strip the `CLAUDECODE` environment variable:

```typescript
const env = { ...process.env };
delete env.CLAUDECODE;

Bun.spawn(["claude", ...args], { env });
```

If `CLAUDECODE=1` is inherited from parent, the child CLI will exit immediately (code 1).

### 2. Gate on WebSocket Open (Bug #4)

Mark agent as "connected" when the WebSocket connection opens, NOT when `system/init` message arrives:

```typescript
ws.on("open", () => {
  agent.connected = true;
});
```

Session-start hooks can delay `system/init` by 5-15+ seconds.

### 3. Use 30s+ Connection Timeout (Bug #4)

Default connection timeout should be at least 30 seconds to account for hook delays:

```typescript
const CONNECTION_TIMEOUT_MS = 30000;
```

## Common Pitfalls

Reference `BUGS_FIXED.md` for detailed explanations. The 8 generic bugs that affect any WebSocket + Claude CLI integration:

1. **Wrong NDJSON message format**: CLI expects nested `message` object with `role` and `content` fields
2. **control_request field path**: Read from `msg.request.subtype` not `msg.request_type`
3. **Doubled output**: Choose stream_event OR assistant for UI display, never both
4. **Connection gating**: Mark connected on WS open, not on system/init
5. **CLAUDECODE env var**: Strip from child environment before spawning
6. **Timer reset**: Reset turn timeout on ANY CLI activity, not just streaming text
7. **Auto-approved tools**: Don't rely on control_request for tool activity tracking
8. **Vite HMR**: Exclude agent working directories from file watcher

## Testing

No automated tests currently. To test manually:

1. Start dev server: `bun run dev`
2. Open browser: `http://localhost:5173`
3. Start session with a simple prompt (e.g., "Write a function isPrime(n)")
4. Verify:
   - Builder panel shows streaming output
   - Attacker panel shows streaming output after Builder completes
   - Status bar updates with activity, cost, context usage
   - Code blocks are extracted correctly
   - Convergence is detected when Attacker finds no issues
   - Session report is generated on stop
5. Check session logs in `sessions/logs/{sessionId}-builder.ndjson` and `sessions/logs/{sessionId}-attacker.ndjson`

## Debugging

- Enable NDJSON logging by default (already implemented in `server/ws-bridge.ts`)
- Session logs are in `sessions/logs/`
- Each line: `{"ts":timestamp,"dir":"in"|"out","line":{...NDJSON message...}}`
- Use logs to debug protocol issues (wrong message format, missing fields, etc.)

## State Machine Phases

```
IDLE → SPAWNING → BUILDER_ACTIVE → BUILDER_COUNTDOWN → ATTACKER_ACTIVE →
ATTACKER_COUNTDOWN → (loop back to BUILDER_ACTIVE or WAITING_FOR_REFEREE)
```

- `WAITING_FOR_REFEREE`: Paused for human input (convergence, question, error, manual pause)
- `COMPLETE`: Session ended successfully
- `ERROR`: Session ended due to error

## Convergence Detection

System detects when Attacker has no more vulnerabilities via:

1. Magic marker `NO_MORE_ISSUES` on its own line
2. Heuristic patterns: "0 exploits", "nothing left to exploit", "implementation is airtight", etc.
3. Structural signal: No code blocks in Attacker response + heuristic patterns

When detected: phase → `WAITING_FOR_REFEREE`, `waitReason: "convergence"`

## Permission Handling

Safe tools (auto-approved): `Read`, `Grep`, `Glob`, `Write`, `Edit`, `Bash`

All safe tools are auto-approved by server without UI confirmation. To add a tool that requires human approval, remove it from `SAFE_TOOLS` array.

## Working with Existing Code

- Always read the file before editing (required by Edit tool)
- Match existing TypeScript patterns (interfaces, explicit types, strict mode)
- Follow existing Tailwind patterns (utility classes, no inline styles)
- Use existing Zustand store structure (don't create new stores)
- Use existing WebSocket message types from `server/types.ts`

## Adding New Features

1. Read related files first to understand patterns
2. Add types to `server/types.ts` if needed
3. Implement server logic in `server/orchestrator.ts` or new file
4. Add Zustand state to `src/store.ts` if needed
5. Create React component in `src/components/` following existing patterns
6. Test manually with a real session

## File Paths

Always use absolute paths in your responses. The working directory is:

```
C:\Users\simon\Downloads\companion_inspired\
```

When referencing files, use full absolute paths like:

```
C:\Users\simon\Downloads\companion_inspired\server\orchestrator.ts
```
