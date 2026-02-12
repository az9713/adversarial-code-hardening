# Adversarial Code Hardening — Project Brainstorm

## Decision: Project #7 — Adversarial Code Hardening

Two Claude Code instances in a loop. One writes code. The other tries to break it. Your server is the referee. A solo dev watches and steers.

## Why This Project

- Ranked #1 for WebSocket necessity (Tier 1: breaks without it)
- Solo dev gets full value (unlike multi-human projects like War Room)
- Multi-Claude orchestration is the sweet spot
- Demonstrates bidirectional, persistent WebSocket connections

## Architecture

```
Claude A (builder) <-- WS (NDJSON) --> Your Server (Hono/Bun) <-- WS (NDJSON) --> Claude B (attacker)
                                             |
                                        WS (JSON)
                                             |
                                       Browser (React)
                                       (you = referee)
```

- Claude A and B are headless CLI sessions spawned with `--sdk-url`
- Server orchestrates the loop: extract code from A, send to B, extract exploits from B, send to A
- Browser shows split-panel view with both Claudes + referee input
- Referee can intervene at any round: redirect, pause, skip, add hints

## The Loop

1. Referee types initial prompt: "Write a login function"
2. Server sends prompt to Claude A via WebSocket
3. Claude A writes code, streams back via WebSocket
4. Server extracts code from A's output
5. Server sends code to Claude B: "Find vulnerabilities and write failing tests"
6. Claude B analyzes, writes exploit tests, streams back
7. Server extracts B's tests
8. Server sends tests to Claude A: "These tests expose bugs. Fix them."
9. Repeat until Claude B can't find more issues
10. Referee can intervene at any step

## UI Layout

```
+---------------------+----------------------+
|   BUILDER (Claude A) |   ATTACKER (Claude B) |
|                     |                      |
|  [streaming code]   |  [streaming attacks] |
|                     |                      |
+---------------------+----------------------+
|  Round N of M        [Pause] [Stop]        |
|  Status: Builder working...                |
+--------------------------------------------+
|  Referee: [type here_______________]  Send |
+--------------------------------------------+
```

## Test Scenarios

### 1. Login Function (easiest)
- Prompt: "Write a login function with email/password, check DB, return JWT"
- B finds: SQL injection, no rate limiting, plaintext comparison, JWT no expiry
- 3-5 rounds to converge

### 2. File Upload Endpoint
- Prompt: "Write Express endpoint for file uploads"
- B finds: path traversal, no size limit, no type validation, MIME bypass

### 3. URL Shortener
- Prompt: "Write URL shortener with create and redirect"
- B finds: open redirect, javascript: protocol, predictable codes, SSRF

### 4. Markdown Renderer
- Prompt: "Write function to render user Markdown as safe HTML"
- B finds: XSS, script injection, event handlers, CSS injection

### 5. Config Parser
- Prompt: "Write YAML config parser with validation"
- B finds: deserialization attacks, env var expansion, prototype pollution

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Bun |
| Server | Hono on Bun |
| Frontend | React 19 + TypeScript (strict) |
| State | Zustand |
| Styling | Tailwind CSS v4 |
| Build | Vite |
| Protocol | NDJSON over WebSocket (Claude), JSON over WebSocket (browser) |
| Claude CLI | `claude --sdk-url ws://localhost:PORT/ws/cli/{sessionId}` |

## Key Implementation Details (from companion-main analysis)

### WebSocket Protocol (NDJSON)
- CLI -> Server: system/init, assistant, result, stream_event, control_request (can_use_tool)
- Server -> CLI: user (prompt), control_response (permission), control_request (interrupt)
- Each JSON message is one line, newline-delimited

### Server Responsibilities
- Spawn two Claude CLI processes with --sdk-url
- Maintain WebSocket connections to both
- Parse NDJSON messages from each
- Route messages between them (extract code from A, send to B, etc.)
- Broadcast all events to browser via JSON WebSocket
- Handle referee input from browser and route to appropriate Claude
- Track round state (whose turn, round number, convergence)

### Message Flow for One Round
1. Server sends `{ type: "user", content: { type: "user_message", content: "..." } }` to Claude A
2. Claude A streams back: system/init -> assistant (tool_use, text) -> result
3. Server extracts code from assistant content blocks
4. Server sends `{ type: "user", content: { type: "user_message", content: "..." } }` to Claude B with extracted code
5. Claude B streams back: assistant -> result
6. Server extracts exploit tests from B's response
7. Loop back to step 1 with B's tests

### Permission Handling
- Both Claudes will send control_request (can_use_tool) for Bash, Edit, Write
- Server can auto-approve safe tools (Read, Grep, Glob)
- Server can forward risky tools to referee for approval
- Or use --allowedTools flag when spawning to pre-approve

## Reference Codebase: companion-main

Located at: C:\Users\simon\Downloads\companion-main

Key files to study:
- web/server/ws-bridge.ts (932 lines) — WebSocket message routing
- web/server/cli-launcher.ts — Process spawning with --sdk-url
- web/server/session-types.ts — TypeScript types for all message types
- web/server/routes.ts — REST API patterns
- web/src/store.ts — Zustand state management
- web/src/ws.ts — Browser WebSocket client
- web/src/components/ToolBlock.tsx — Rendering tool calls
- web/src/components/MessageFeed.tsx — Message rendering
- WEBSOCKET_PROTOCOL_REVERSED.md — Full protocol spec (44KB)

## Other Project Ideas Considered (for future reference)

### Tier 1 — WebSocket Essential (multi-party routing)
- #9 Incident War Room: N humans + 1 Claude (needs real team, not solo)
- #10 AI Debate & Consensus: 4-way selective routing, judge selects what to share
- #1 Multiplayer Coding Room: N humans controlling 1 Claude
- #7 Adversarial Hardening: 2 Claudes + human referee (SELECTED)

### Tier 2 — WebSocket Important (persistent state)
- #11 Progressive Checkpoints Agent: server as stateful proxy
- #8 Human-in-the-Loop Migration: hundreds of decisions over hours
- #12 Session Relay Race: persistent Claude session across human handoffs
- #2 Pipeline Orchestrator: chain Claude instances, human intervenes

### Tier 3 — WebSocket Convenience (one-way + occasional input)
- #5 Tournament: broadcast is SSE, only judge needs bidi
- #3 Voice Control: two one-way streams would work
- #4 Mobile Command: REST + push notifications suffice
- #6 X-ray Dashboard / Living Docs: file tailing works fine

## Claude Code Docs Key Points

- `claude --sdk-url ws://host:port/path` connects CLI to WebSocket server
- `-p` flag for headless/non-interactive mode
- `--allowedTools "Bash,Read,Edit"` for auto-approving tools
- `--output-format stream-json --verbose` for streaming
- Hooks: SessionStart, PreToolUse, PostToolUse, Stop, etc.
- Transcript files at ~/.claude/projects/{project}/{sessionId}.jsonl
- Current version: 2.1.39
- Agent SDK available in Python and TypeScript
