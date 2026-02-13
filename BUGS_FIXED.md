# Bugs Fixed During Development

All issues discovered and fixed during the development and testing of the Adversarial Code Hardening tool, organized by category.

---

## Category 1: NDJSON Protocol Mismatch (3 issues)

These bugs stem from differences between the expected and actual Claude Code CLI WebSocket/NDJSON protocol format. The CLI's NDJSON protocol is undocumented and was reverse-engineered from the reference codebase (companion-main).

### #1 — Wrong NDJSON message format sent to CLI
- **Session**: e2b2f511
- **Symptom**: CLI crashed with `TypeError: undefined is not an object (evaluating '$.message.role')`
- **Cause**: Server sent `{"type":"user","content":"..."}` but CLI expects `{"type":"user","message":{"role":"user","content":"..."},"parent_tool_use_id":null,"session_id":""}`. Same mismatch for `control_response` messages.
- **Fix**: Rewrote message construction with helper methods matching the exact NDJSON protocol the CLI expects.
- **Files**: `server/types.ts`, `server/orchestrator.ts`, `server/ws-bridge.ts`

### #2 — control_request field path mismatch (silent drop → 5-min timeout)
- **Session**: bb9f31f9
- **Symptom**: Attacker timed out after 300s despite actively working (session logs proved it analyzed code and wrote exploits).
- **Cause**: `handleControlRequest` read `msg.request_type` and `msg.tool_name` (top-level fields), but the actual CLI sends them nested under `msg.request.subtype` and `msg.request.tool_name`. The condition `msg.request_type === "can_use_tool" && msg.tool_name` was always `false`, so every `control_request` was silently dropped. The CLI waited indefinitely for a `control_response` that never came.
- **Fix**: Updated `CLIControlRequest` type definition and `handleControlRequest` handler to read from `msg.request`.
- **Files**: `server/types.ts`, `server/orchestrator.ts`

### #3 — Doubled output in agent panel
- **Session**: bb9f31f9
- **Symptom**: Every attacker message appeared twice in the UI panel.
- **Cause**: Two separate code paths both sent text to the browser: (1) `stream_event` content_block_delta sent incremental text via `appendStreamDelta`, then (2) the `assistant` message handler broadcast the complete accumulated text as another `stream_delta`. The browser appended both, doubling the content.
- **Fix**: Removed `broadcastToBrowsers` call from `handleAssistantMessage`. Stream events already handle incremental delivery; the assistant handler now only updates server-side `streamingText` for result extraction.
- **Files**: `server/orchestrator.ts`

---

## Category 2: CLI Process Lifecycle (2 issues)

These bugs relate to spawning, connecting, and managing Claude Code CLI child processes.

### #4 — CLI connection timeout on first run
- **Session**: e2b2f511
- **Symptom**: "CLI connection timeout — one or both agents failed to connect within 10s" on the very first session start.
- **Cause**: Server waited for the CLI's `system/init` NDJSON message to mark agents as "connected", but session-start hooks (superpowers, etc.) run first and delay the init message by several seconds. The 10s timeout fired before init arrived.
- **Fix**: Trigger "connected" on WebSocket open event (not on init message arrival), matching the reference codebase behavior. Also increased connection timeout from 10s to 30s.
- **Files**: `server/orchestrator.ts`, `server/ws-bridge.ts`

### #5 — CLAUDECODE environment variable prevents CLI startup
- **Session**: bb9f31f9
- **Symptom**: "attacker process exited unexpectedly (code=1)" immediately on session start. Both log files were 0 bytes — CLI never connected.
- **Cause**: `cli-launcher.ts` passed `env: { ...process.env, CLAUDECODE: "1" }` to child processes. When the dev server is started from within a Claude Code session (where `CLAUDECODE` is already `"1"`), the child CLI detects the variable and refuses to start ("cannot be launched inside another Claude Code session"). The bug was always latent but was masked when the server was started from a regular terminal.
- **Fix**: Strip `CLAUDECODE` from the child environment before spawning.
- **Files**: `server/cli-launcher.ts`

---

## Category 3: Permission & Tool Access (2 issues)

These bugs relate to which tools the agents are allowed to use.

### #6 — Missing Write/Edit permissions
- **Session**: bb9f31f9
- **Symptom**: Status bar showed "Writing file: isPrime.test.ts" but the file never appeared on disk.
- **Cause**: Agents were launched with only `["Read", "Grep", "Glob"]` in `allowedTools`. Write and Edit were not included, and were not in `SAFE_TOOLS` for auto-approval either. The CLI reported tool activity but the server never granted permission.
- **Fix**: Added Write and Edit to both `allowedTools` and `SAFE_TOOLS`.
- **Files**: `server/orchestrator.ts`

### #7 — Missing Bash permission
- **Session**: bb9f31f9
- **Symptom**: After fixing #2, the attacker still couldn't run exploit tests because Bash tool requests were denied.
- **Cause**: Bash was not in `allowedTools` (so CLI couldn't request it) and not in `SAFE_TOOLS` (so it wouldn't be auto-approved even if requested).
- **Fix**: Added Bash to both `allowedTools` and `SAFE_TOOLS`.
- **Files**: `server/orchestrator.ts`

---

## Category 4: Orchestration Logic (2 issues)

These bugs relate to the server's orchestration of agent turns, timers, and convergence detection.

### #8 — Turn timeout too short and no reset on activity
- **Session**: 1068b89a
- **Symptom**: Agents timed out after 120s while actively performing tool calls (Read, Grep, Glob).
- **Cause**: Turn timer was set to 120s and never reset when CLI activity was detected. Tool calls that don't produce streaming text (like file reads and searches) gave no signal to the timer, so it expired during active work.
- **Fix**: Increased turn timeout to 300s and added timer reset on any CLI activity (tool use, streaming, etc.).
- **Files**: `server/orchestrator.ts`

### #9 — Convergence detection failure (false "asking a question" loop)
- **Session**: bb9f31f9
- **Symptom**: Attacker said "0 exploits — this implementation is airtight" but the UI showed "Attacker is asking you a question". The user answered "You can stop now" but the back-and-forth repeated 3 times.
- **Cause**: The orchestrator only recognized convergence via the exact magic string `NO_MORE_ISSUES`. When the attacker's result contained no code blocks and no magic string, it was classified as "attacker asked a question to the user" — triggering a needless human interaction loop.
- **Fix**: Added `CONVERGENCE_PATTERNS` regex array (matching phrases like "0 exploits", "nothing left to exploit", "implementation is airtight", etc.), added `looksLikeConvergence()` method, and strengthened the attacker system prompt to always emit `NO_MORE_ISSUES` when done.
- **Files**: `server/orchestrator.ts`, `server/prompts.ts`

---

## Category 5: UI/UX & Frontend (3 issues)

These bugs relate to what the user sees in the browser during a session.

### #10 — No progress indication in status bar
- **Session**: 1068b89a
- **Symptom**: Status bar only showed generic "Builder working" / "Attacker working" with no tool activity information, even during long runs.
- **Cause**: The implementation tried to hook into `control_request` messages for tool activity detection, but agents launched with `--allowedTools Read Grep Glob` had those tools auto-approved internally by the CLI — no `control_request` was ever sent over WebSocket. The hook point never fired.
- **Fix**: Three-layer detection approach: (1) `assistant` message hook scans for `tool_use` content blocks with tool names (reliable), (2) `stream_event` content_block_start hook (best-effort), (3) elapsed time counter as guaranteed fallback.
- **Files**: `server/orchestrator.ts`, `src/components/StatusBar.tsx`, `src/components/AgentPanel.tsx`

### #11 — Activity detail overwritten by ticker (reported 3 times)
- **Sessions**: 1068b89a, fc79b1ca
- **Symptom**: Status bar showed "Writing file" but no file path or command detail. Detail field was always empty. User reported this across 3 separate sessions: "This is the 3rd time we try to add details."
- **Cause**: `extractToolDetail()` correctly extracted file paths, search queries, and commands from tool inputs, but the activity ticker ran every 3 seconds and hardcoded `detail: ""`, immediately overwriting any real detail that `broadcastToolActivity` had just sent. The detail would flash for less than 3 seconds then disappear.
- **Fix**: Added `currentDetail: string` to `AgentState`. `broadcastToolActivity` stores the extracted detail on `agent.currentDetail`. The activity ticker reads `agent.currentDetail` instead of sending empty string. `setActivity` clears the stored detail when switching to non-tool activity.
- **Files**: `server/types.ts`, `server/orchestrator.ts`, `src/store.ts`, `src/ws.ts`, `src/components/StatusBar.tsx`, `src/components/AgentPanel.tsx`

### #12 — Vite HMR page flashing
- **Session**: bb9f31f9
- **Symptom**: UI kept flashing back to the start screen (session creation form) mid-session, then back to the active session.
- **Cause**: After adding Write/Edit permissions (#6), agents began writing files inside the project directory (e.g., `isPrime.test.ts`). Vite's file watcher detected these changes and triggered full page reloads, which reset the Zustand store to `session: null`, briefly showing the start form before the WebSocket reconnected and restored state.
- **Fix**: Added `watch.ignored` patterns in `vite.config.ts` for `sessions/`, `server/`, `dist/`, `.ignore/`.
- **Files**: `vite.config.ts`

---

## Category 6: Missing Feature (1 issue)

### #13 — No session logging / trace capability
- **Sessions**: 1068b89a, e2b2f511
- **Symptom**: After a session, there was no way to review what each agent actually did — what files they read, what they searched for, what tool results came back. User had to manually copy-paste builder and attacker turns into text files.
- **Cause**: Feature did not exist. No NDJSON trace capture or session replay was implemented.
- **Fix**: Implemented full NDJSON session logging to `sessions/logs/` directory with per-agent log files (`{sessionId}-builder.ndjson`, `{sessionId}-attacker.ndjson`). Each line contains `{"ts":..., "dir":"in"|"out", "line":{...}}`. Also added an HTML session report export with color-coded ping-pong turns.
- **Files**: `server/ws-bridge.ts`, `server/orchestrator.ts`, `server/report-generator.ts` (new)

---

## Summary by Category

| Category | Count | Bugs |
|----------|-------|------|
| NDJSON Protocol Mismatch | 3 | #1, #2, #3 |
| CLI Process Lifecycle | 2 | #4, #5 |
| Permission & Tool Access | 2 | #6, #7 |
| Orchestration Logic | 2 | #8, #9 |
| UI/UX & Frontend | 3 | #10, #11, #12 |
| Missing Feature | 1 | #13 |
| **Total** | **13** | |

## Key Observations

1. **Protocol bugs were the hardest to diagnose.** The NDJSON protocol is undocumented; bugs #1 and #2 caused silent failures (no error messages, just timeouts or crashes) that required reading raw session logs to root-cause.

2. **Cascading bug masking.** Several bugs masked each other. For example, the connection timeout (#4) prevented discovering the message format bug (#1). The control_request mismatch (#2) masked the missing Bash permission (#7). The CLAUDECODE crash (#5) was always latent but only surfaced when the server was started from within Claude Code.

3. **The activity detail bug (#11) was the most persistent.** It was reported and "fixed" three separate times across different sessions before the true root cause (the ticker overwriting detail) was identified via systematic debugging.

4. **Permission bugs were the simplest.** Bugs #6 and #7 were one-line fixes (adding tool names to arrays) but had outsized user impact — agents appeared to work but produced no visible output.

---

## Reusability: Generic vs Project-Specific

Which of these bugs would affect **any** future application using WebSocket + Claude Code CLI (`claude --sdk-url`)? This section classifies each issue by reusability.

### Generic — Would affect any WS + Claude CLI application (8 issues)

These are landmines in the undocumented Claude Code CLI WebSocket/NDJSON protocol. Any developer building a new application on top of `claude --sdk-url` is near-guaranteed to hit several of these.

#### Protocol knowledge (must-know for any CLI integration)

| # | Bug | Why it's generic |
|---|-----|-----------------|
| **#1** | Wrong NDJSON message format | The CLI expects `{"type":"user","message":{"role":"user","content":"..."},"parent_tool_use_id":null,"session_id":""}`, not the simpler `{"type":"user","content":"..."}`. Same for `control_response`. Anyone sending messages to CLI will get `TypeError` crashes until they match the exact format. This is not documented anywhere — the only way to discover the correct format is to reverse-engineer it from a working implementation or from raw WebSocket traces. |
| **#2** | control_request nested field path | Tool permission requests arrive with fields nested under `msg.request.subtype` and `msg.request.tool_name`, not at the top level (`msg.request_type` / `msg.tool_name`). Anyone implementing a permission handler will silently drop every request if they read the wrong path. The failure mode is especially insidious: no error, no crash — just a CLI that waits forever for a response that never comes, eventually hitting whatever timeout the app has configured. |
| **#3** | Doubled output from stream_event + assistant | The CLI sends the same text content through two separate message types: incremental chunks via `stream_event` (type `content_block_delta`) and the complete accumulated text via `assistant` messages. Any consumer that renders both to the UI will double the content. You must choose one delivery path — `stream_event` deltas for real-time streaming display, or `assistant` messages for final/complete text — and ignore or suppress the other for display purposes. |

#### Process management (must-know for spawning CLI)

| # | Bug | Why it's generic |
|---|-----|-----------------|
| **#4** | CLI connection timeout (init vs WS open) | When Claude Code CLI starts, session-start hooks (superpowers, user-configured hooks, etc.) run before the `system/init` NDJSON message is sent. These hooks can delay init by 5–15+ seconds depending on what's installed. Any app that gates "connected" on receiving the `system/init` message will timeout on systems with hooks. The correct approach is to mark the agent as connected when the WebSocket connection opens, and use a generous timeout (30s+) for the overall connection phase. |
| **#5** | CLAUDECODE env var prevents child CLI startup | Any application that spawns `claude` as a child process will inherit the parent's environment. If the parent is itself a Claude Code session (e.g., the developer is running their server from within Claude Code), `CLAUDECODE=1` is set in `process.env`. The child CLI detects this and exits immediately with code 1 ("cannot be launched inside another Claude Code session"). The fix is simple — strip `CLAUDECODE` from the child environment — but the failure mode is opaque: exit code 1 with no output, 0-byte logs, and no error message on stdout/stderr. |

#### Behavioral gotchas (good to know for robust implementations)

| # | Bug | Why it's generic |
|---|-----|-----------------|
| **#8** | Turn timeout with no reset on activity | Tools like Read, Grep, and Glob produce no streaming text output — they execute silently and return results in a `tool_result` message. Any timeout mechanism based on "no streaming output received" will fire during active tool use. The correct approach is to reset the timeout timer on **any** CLI message (including `control_request`, `keep_alive`, tool results), not just on streaming text deltas. |
| **#10** | Auto-approved tools don't emit control_request | When tools are passed via `--allowedTools`, the CLI auto-approves them internally — no `control_request` message is sent over WebSocket for those tools. Any app relying on `control_request` for tool activity tracking will see nothing for auto-approved tools. To detect tool activity, parse `assistant` message content blocks for `tool_use` entries (which contain `name` and `input` fields), or watch for `stream_event` messages with `content_block_start` type. |
| **#12** | Agent file writes trigger dev server reload | Any development setup with a file watcher (Vite, webpack, Next.js dev, nodemon, etc.) will trigger hot reloads or full page reloads when agents write files in the project directory. This applies to any app where the CLI agents might create or modify files within the watched directory tree. The fix is to exclude agent working directories (session folders, output directories, etc.) from the dev server's file watcher configuration. For Vite, this is `server.watch.ignored` in `vite.config.ts`. |

### Project-Specific — Unlikely to affect other applications (5 issues)

These bugs are tied to the specific design decisions, configuration choices, or application logic of the Adversarial Code Hardening tool.

| # | Bug | Why it's project-specific |
|---|-----|--------------------------|
| **#6** | Missing Write/Edit permissions | This was a configuration choice — which tools to include in `allowedTools` depends entirely on the application's requirements. The Adversarial Code Hardening tool initially launched agents with only read-only tools (`Read`, `Grep`, `Glob`), which was insufficient for agents that needed to write code. Other applications would make their own tool selection based on their use case. |
| **#7** | Missing Bash permission | Same as #6 — a project-specific configuration gap. The decision to include or exclude Bash depends on the application's security model and what agents need to do. This project needed agents to run exploit tests via Bash. |
| **#9** | Convergence detection failure | Specific to the adversarial builder/attacker loop logic. The concept of "convergence" (attacker has no more vulnerabilities to report) is unique to this application's ping-pong architecture. The magic string `NO_MORE_ISSUES` and the heuristic pattern matching are domain-specific solutions. Other applications would have entirely different completion criteria. |
| **#11** | Activity detail overwritten by ticker | Specific to this project's UI implementation pattern. The bug was caused by a 3-second interval ticker that hardcoded `detail: ""`, overwriting real tool detail data. This is an implementation-level timing issue in the activity broadcasting system, not a protocol or CLI behavior issue. |
| **#13** | No session logging / trace capability | A feature gap, not a bug. Whether an application needs NDJSON session logging depends on its debugging and auditing requirements. The implementation (per-agent log files, HTML report export) is specific to this project's needs. However, the *concept* of logging raw NDJSON traffic for debugging is highly recommended for any CLI integration — the protocol bugs (#1, #2) were only diagnosable because session logs existed. |

### Reusability Summary

| Classification | Count | Bugs | Impact |
|---------------|-------|------|--------|
| **Generic: Protocol** | 3 | #1, #2, #3 | Near-guaranteed to hit. Silent failures, hard to debug. |
| **Generic: Process** | 2 | #4, #5 | Guaranteed if using hooks (#4) or running inside Claude Code (#5). |
| **Generic: Behavioral** | 3 | #8, #10, #12 | Hit when building robust timeout/activity/dev systems. |
| **Project-specific** | 5 | #6, #7, #9, #11, #13 | Tied to this application's config, logic, or UI. |

### Recommendation for Future Projects

If you are building a new application using `claude --sdk-url`, treat the 8 generic issues as a **pre-flight checklist**:

1. **Message format** (#1): Use the exact NDJSON structure with nested `message` object and required null fields (`parent_tool_use_id`, `session_id`).
2. **control_request parsing** (#2): Read tool info from `msg.request.subtype` and `msg.request.tool_name`, not top-level fields.
3. **Stream deduplication** (#3): Choose either `stream_event` deltas or `assistant` messages for UI display — never both.
4. **Connection gating** (#4): Mark connected on WebSocket open, not on `system/init`. Use 30s+ timeout.
5. **Environment isolation** (#5): Strip `CLAUDECODE` (and potentially other Claude-internal env vars) from child process environment.
6. **Timer reset** (#8): Reset turn/activity timers on any CLI message, not just streaming text.
7. **Tool activity detection** (#10): Don't rely on `control_request` for auto-approved tools. Parse `assistant` tool_use blocks or `stream_event` content_block_start.
8. **File watcher exclusion** (#12): Exclude agent working directories from dev server file watchers.

---

## Building a Suite of Apps: Tiered Relevance Analysis

This project is the first in a planned suite of applications sharing the same technology stack (Bun, Hono, React 19, TypeScript, Zustand, Tailwind CSS v4, Vite, WebSocket) and architecture (N Claude Code CLI instances + server orchestrator + browser UI). Future apps include a 3-way debate tool (2 CLI agents + human user), code review assistants, writing tools, and more.

When building multiple apps on the same foundation, the question shifts from "generic vs project-specific" to: **which bugs should be eliminated at the framework level so they never recur?**

### Tier 1: Bake into shared protocol layer (will hit on EVERY app)

These are immutable facts about the Claude Code CLI WebSocket/NDJSON protocol. They don't change between apps. Any new app that talks to the CLI will hit all 5 of these unless the fixes are pre-built into a shared library.

| # | Bug | Why it hits every app |
|---|-----|----------------------|
| **#1** | Wrong NDJSON message format | Every app must send user messages and control responses to the CLI. The nested format (`message.role`, `message.content`, `parent_tool_use_id`, `session_id`) is required by the CLI regardless of what the app does. Building message constructors once eliminates this permanently. |
| **#2** | control_request nested field path | Every app that handles tool permissions (which is every app — even read-only tools may need approval in some configurations) must parse `msg.request.subtype` and `msg.request.tool_name`. A shared permission handler eliminates this. |
| **#3** | Doubled output from stream_event + assistant | Every app that streams agent output to a UI will face the same deduplication decision. A shared stream handler that picks one path (deltas for real-time, assistant for final) eliminates this. |
| **#4** | CLI connection timeout (init vs WS open) | Every app spawns CLI processes and waits for them to connect. Hooks will delay init on every developer's system. A shared launcher that gates on WS open eliminates this. |
| **#5** | CLAUDECODE env var prevents CLI startup | Every app that spawns `claude` as a child process will inherit the parent environment. Any developer running their server from within Claude Code will hit this. A shared launcher that strips `CLAUDECODE` eliminates this. |

**Elimination strategy**: Build a `claude-ws` shared library with correct message formatting, control_request parsing, stream deduplication, connection gating, and environment cleanup. All 5 bugs disappear permanently for every app in the suite.

### Tier 2: Bake into shared app template (will hit on most apps)

These are architectural patterns that repeat across apps with similar UI/UX. The specific details vary per app, but the underlying problems are the same.

| # | Bug | Relevance to debate app and future apps |
|---|-----|----------------------------------------|
| **#8** | Turn timeout no reset on activity | A debate app has long turns where agents research arguments using tools (Read, WebSearch, Grep). These tools produce no streaming text, so a naive timeout fires during active work. Any app with multi-minute agent turns needs activity-aware timeouts. |
| **#10** | Auto-approved tools don't emit control_request | A debate app wants to show "Debater A: Searching web for counterarguments..." in the UI. If WebSearch is in `allowedTools`, no `control_request` is emitted. The same `assistant` message parsing / `stream_event` detection approach applies to every app that wants tool activity in the UI. |
| **#11** | Activity detail overwritten by ticker | If the shared UI template includes a status bar with periodic activity updates (which it should — users need progress feedback during long turns), the same ticker-overwrites-detail bug will recur unless the `currentDetail` state pattern is built into the template. |
| **#12** | Vite HMR page flashing | A debate app probably won't have agents writing files, but a code review app, writing assistant, or any future app where agents create artifacts will hit this. Including watcher exclusions in the shared `vite.config.ts` template costs nothing and prevents the issue. |
| **#13** | Session logging | A debate app absolutely needs transcripts — reviewing the full debate after it ends is a core use case. A code review app needs audit trails. Every app benefits from NDJSON logging for debugging protocol issues. Build logging into the template from day 1. |

**Elimination strategy**: Create a shared app scaffold with a default orchestrator (activity-aware timeouts, tool detection via assistant messages, `currentDetail` state pattern), default `vite.config.ts` (watcher exclusions), reusable UI components (StatusBar, AgentPanel with detail support), and built-in session logging.

### Tier 3: Design-level lessons (different per app, same class of problem)

These aren't bugs to copy-paste fixes for — they're **categories of design decisions** that every new app must address. The specific solutions differ, but the questions are the same.

| # | Bug | Design question for each new app |
|---|-----|--------------------------------|
| **#6, #7** | Missing tool permissions | **"What tools do agents need?"** A debate app might need `WebSearch` and `Read` but not `Write` or `Bash`. A code review app needs `Read`, `Grep`, `Glob` but not `Write`. A writing assistant needs `Write` but not `Bash`. The lesson: explicitly design the tool permission set per app, document it, and test that agents can actually do what you expect them to do. Include a "tool smoke test" in the app's test plan. |
| **#9** | Convergence detection failure | **"How does the system know the interaction is complete?"** In the hardening app, convergence = "attacker found no more vulnerabilities" (detected via `NO_MORE_ISSUES` marker + heuristic patterns). In a debate app, completion might be = "both sides have made closing statements" or "N rounds completed" or "user calls the vote." In a code review app, completion = "reviewer approved" or "no more comments." The lesson: design the termination condition explicitly for each app, make it robust (magic strings + heuristic fallbacks), and test the failure mode where agents don't emit the expected signal. |

**Elimination strategy**: Create a per-app design checklist template that includes: (1) What tools do agents need? (2) How does the system detect completion? (3) What happens when agents don't follow the expected protocol? These questions must be answered during app design, not discovered during testing.

### Proposed Shared Framework Structure

Based on the bug tiers, the suite should be organized as:

```
claude-app-framework/
│
├── packages/
│   │
│   ├── claude-ws/                    ← Tier 1: Protocol layer (eliminates #1, #2, #3, #4, #5)
│   │   ├── cli-launcher.ts          ← Spawns CLI with env cleanup (#5),
│   │   │                               connection gating on WS open (#4),
│   │   │                               configurable timeout (default 30s)
│   │   ├── ws-bridge.ts             ← NDJSON parsing, correct message formatting (#1),
│   │   │                               built-in logging hook (#13),
│   │   │                               stream deduplication (#3)
│   │   ├── permission-handler.ts    ← Reads from msg.request.subtype (#2),
│   │   │                               configurable SAFE_TOOLS set,
│   │   │                               auto-approve + escalate-to-UI pattern
│   │   ├── types.ts                 ← Correct CLIControlRequest type (#2),
│   │   │                               all NDJSON message types,
│   │   │                               SpectatorMessage types for browser WS
│   │   └── index.ts                 ← Public API
│   │
│   ├── app-template/                 ← Tier 2: App scaffold (eliminates #8, #10, #11, #12, #13)
│   │   ├── orchestrator-base.ts     ← Activity-aware turn timer (#8),
│   │   │                               tool detection via assistant messages (#10),
│   │   │                               currentDetail state pattern (#11),
│   │   │                               session logging setup (#13),
│   │   │                               abstract methods: handleAgentResult(),
│   │   │                               detectCompletion(), buildPrompt()
│   │   ├── session-logger.ts        ← Per-agent NDJSON logging (#13),
│   │   │                               HTML report export with color-coded turns
│   │   ├── vite.config.base.ts      ← Watcher exclusions (#12):
│   │   │                               sessions/, server/, dist/, .ignore/
│   │   └── components/              ← Reusable React UI components
│   │       ├── StatusBar.tsx         ← Shows agent activity + detail (#11)
│   │       ├── AgentPanel.tsx        ← Streaming text + tool activity (#10, #11)
│   │       └── PermissionDialog.tsx  ← Tool approval UI for non-auto-approved tools
│   │
│   └── design-checklist/            ← Tier 3: Per-app design template
│       └── NEW_APP_CHECKLIST.md     ← Questions every new app must answer:
│                                       - What tools do agents need? (#6, #7)
│                                       - How is completion detected? (#9)
│                                       - What if agents don't follow protocol? (#9)
│                                       - Which directories might agents write to? (#12)
│
├── apps/
│   ├── adversarial-hardening/        ← Current app
│   │   ├── orchestrator.ts           ← Extends orchestrator-base
│   │   │                               Completion = NO_MORE_ISSUES + CONVERGENCE_PATTERNS
│   │   │                               Tools = Read, Grep, Glob, Write, Edit, Bash
│   │   ├── prompts.ts                ← Builder + Attacker system prompts
│   │   └── components/               ← App-specific UI (RefereePanel, etc.)
│   │
│   ├── three-way-debate/             ← Next app
│   │   ├── orchestrator.ts           ← Extends orchestrator-base
│   │   │                               Completion = round limit or user vote
│   │   │                               Tools = Read, WebSearch (no Write/Bash)
│   │   ├── prompts.ts                ← Debater A + Debater B system prompts
│   │   └── components/               ← App-specific UI (VotePanel, RoundTracker)
│   │
│   └── code-review/                  ← Future app
│       ├── orchestrator.ts           ← Extends orchestrator-base
│       │                               Completion = reviewer approved or N rounds
│       │                               Tools = Read, Grep, Glob (no Write/Bash)
│       ├── prompts.ts                ← Author + Reviewer system prompts
│       └── components/               ← App-specific UI (DiffView, CommentThread)
│
└── NEW_APP_CHECKLIST.md              ← Tier 3 design checklist for each new app
```

### How Each Bug Is Eliminated

| # | Bug | Eliminated by | Layer |
|---|-----|--------------|-------|
| #1 | Wrong NDJSON message format | `claude-ws/ws-bridge.ts` message constructors | Shared protocol |
| #2 | control_request nested path | `claude-ws/permission-handler.ts` + `claude-ws/types.ts` | Shared protocol |
| #3 | Doubled output | `claude-ws/ws-bridge.ts` stream deduplication | Shared protocol |
| #4 | CLI connection timeout | `claude-ws/cli-launcher.ts` WS-open gating | Shared protocol |
| #5 | CLAUDECODE env var | `claude-ws/cli-launcher.ts` env cleanup | Shared protocol |
| #6 | Missing Write/Edit permissions | `design-checklist/NEW_APP_CHECKLIST.md` tool audit | Per-app design |
| #7 | Missing Bash permission | `design-checklist/NEW_APP_CHECKLIST.md` tool audit | Per-app design |
| #8 | Turn timeout no reset | `app-template/orchestrator-base.ts` activity-aware timer | Shared template |
| #9 | Convergence detection | `design-checklist/NEW_APP_CHECKLIST.md` completion design | Per-app design |
| #10 | Auto-approved tools silent | `app-template/orchestrator-base.ts` assistant message parsing | Shared template |
| #11 | Activity detail overwritten | `app-template/orchestrator-base.ts` + `components/StatusBar.tsx` | Shared template |
| #12 | Vite HMR flashing | `app-template/vite.config.base.ts` watcher exclusions | Shared template |
| #13 | Session logging | `app-template/session-logger.ts` + `claude-ws/ws-bridge.ts` log hook | Shared template + protocol |

### Per-App Design Checklist (Tier 3)

Every new app in the suite should answer these questions before implementation begins. These correspond to the Tier 3 "design-level lessons" from bugs #6, #7, and #9.

```markdown
# New App Design Checklist

## 1. Agent Roles
- How many CLI agents does this app use?
- What is each agent's role / persona?
- Do agents interact with each other, with the user, or both?

## 2. Tool Permissions (lessons from bugs #6, #7)
- What tools does each agent need? List explicitly.
- Which tools should be auto-approved (SAFE_TOOLS)?
- Which tools require human approval via the UI?
- Smoke test: can each agent actually perform its core task
  with the granted permissions?

## 3. Completion Detection (lesson from bug #9)
- How does the system know the interaction is complete?
- What signal do agents emit when they're done?
  - Magic string marker? (e.g., NO_MORE_ISSUES, DEBATE_CONCLUDED)
  - Structural signal? (e.g., no code blocks in response)
  - Round counter? (e.g., after N rounds, stop automatically)
  - User action? (e.g., user clicks "End Debate" / "Approve")
- What happens when agents DON'T emit the expected signal?
  - Heuristic fallback patterns?
  - Timeout with graceful termination?
  - Escalate to user?
- Test the failure mode explicitly.

## 4. File System Impact (lesson from bug #12)
- Will agents write files? If so, where?
- Are those directories excluded from the dev server file watcher?
- Are those directories excluded from version control (.gitignore)?

## 5. Turn Management
- How long might a single turn take?
- Is the default 300s timeout sufficient, or does it need adjustment?
- Are there intermediate checkpoints where the user should be notified?
```
