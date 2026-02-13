# Claude Code CLI NDJSON Protocol Reference

> Reverse-engineered from Claude Code CLI v2.1.39 and validated against a working implementation.
> This is the protocol used when launching `claude --sdk-url ws://host:port/path`.

## Connection Flow

```
Your Server (WS)                          Claude Code CLI
     |                                         |
     |<-------- WebSocket CONNECT -------------|  (CLI connects to your --sdk-url)
     |                                         |
     |          (hooks run: superpowers, etc.)  |  <-- can take 5-15s
     |                                         |
     |<--- {"type":"system","subtype":"init"} --|  (CLI ready, sends capabilities)
     |                                         |
     |--- {"type":"user","message":{...}} ---->|  (you send first prompt)
     |                                         |
     |                                         |  LLM processing...
     |                                         |
     |<--- {"type":"stream_event",...} --------|  (token-by-token, if --verbose)
     |<--- {"type":"stream_event",...} --------|
     |<--- {"type":"assistant",...} ------------|  (complete response)
     |                                         |
     |  (if tool needs permission)             |
     |<--- {"type":"control_request",...} ------|
     |                                         |
     |--- {"type":"control_response",...} ---->|  (approve/deny)
     |                                         |
     |<--- {"type":"assistant",...} ------------|  (continues after approval)
     |<--- {"type":"result",...} ---------------|  (turn complete)
     |                                         |
     |--- {"type":"user","message":{...}} ---->|  (next turn)
```

**Key timing note**: Mark agents as "connected" when the WebSocket opens, NOT when `system/init` arrives. Session-start hooks delay init by 5-15+ seconds.

## CLI Launch Command

```bash
claude --sdk-url ws://localhost:PORT/ws/cli/SESSION_ID/ROLE \
       --print \
       --output-format stream-json \
       --input-format stream-json \
       --verbose \
       --allowedTools Read \
       --allowedTools Grep \
       --allowedTools Glob \
       -p ""
```

Required flags: `--sdk-url`, `--print`, `--output-format stream-json`, `--input-format stream-json`
The `-p ""` empty prompt is required; the CLI waits for the first `user` message over WS.
`--verbose` is required to receive `stream_event` messages.

## Message Types (CLI -> Server)

### system/init

First message after connection. Contains CLI capabilities.

```json
{
  "type": "system",
  "subtype": "init",
  "cwd": "/path/to/working/dir",
  "session_id": "abc-123-def",
  "tools": ["Task", "Bash", "Glob", "Grep", "Read", "Edit", "Write"],
  "mcp_servers": [],
  "model": "claude-sonnet-4-5-20250929",
  "permissionMode": "default",
  "claude_code_version": "2.1.39"
}
```

### assistant

Full LLM response. Content blocks contain text and/or tool_use entries.

```json
{
  "type": "assistant",
  "message": {
    "id": "msg_01ABC123",
    "role": "assistant",
    "content": [
      { "type": "text", "text": "I'll read that file for you." },
      {
        "type": "tool_use",
        "id": "toolu_01XYZ",
        "name": "Read",
        "input": { "file_path": "/src/index.ts" }
      }
    ],
    "model": "claude-sonnet-4-5-20250929",
    "stop_reason": "tool_use",
    "usage": { "input_tokens": 1200, "output_tokens": 45 }
  },
  "session_id": "abc-123-def"
}
```

**Content block types:**
- `text`: `{ type: "text", text: "..." }`
- `tool_use`: `{ type: "tool_use", id: "toolu_...", name: "Read", input: {...} }`
- `tool_result`: `{ type: "tool_result", content: "...", is_error: false }`

### result

Signals turn completion. Sent after the LLM finishes and all tool calls resolve.

```json
{
  "type": "result",
  "subtype": "success",
  "session_id": "abc-123-def",
  "result": "Here is the file content...",
  "is_error": false,
  "duration_ms": 12500,
  "duration_api_ms": 8200,
  "num_turns": 3,
  "cost_usd": 0.015,
  "total_cost_usd": 0.042,
  "context_used_percent": 23,
  "usage": {
    "input_tokens": 5000,
    "output_tokens": 800,
    "cache_read_input_tokens": 3200,
    "cache_creation_input_tokens": 0
  }
}
```

**Error subtypes**: `"error_during_execution"`, `"error_max_turns"`, `"error_max_budget_usd"`

### stream_event

Token-by-token streaming. Only sent with `--verbose` flag.

**content_block_start** — signals a new content block:
```json
{
  "type": "stream_event",
  "event_type": "content_block_start",
  "data": {
    "index": 0,
    "content_block": { "type": "text", "text": "" }
  }
}
```

For tool_use blocks:
```json
{
  "type": "stream_event",
  "event_type": "content_block_start",
  "data": {
    "index": 1,
    "content_block": { "type": "tool_use", "id": "toolu_01XYZ", "name": "Read", "input": {} }
  }
}
```

**content_block_delta** — incremental text or JSON:
```json
{
  "type": "stream_event",
  "event_type": "content_block_delta",
  "data": {
    "index": 0,
    "delta": { "type": "text_delta", "text": "Hello" }
  }
}
```

For tool input JSON:
```json
{
  "type": "stream_event",
  "event_type": "content_block_delta",
  "data": {
    "index": 1,
    "delta": { "type": "input_json_delta", "partial_json": "{\"file_path\":" }
  }
}
```

**content_block_stop** — block complete:
```json
{
  "type": "stream_event",
  "event_type": "content_block_stop",
  "data": { "index": 0 }
}
```

### control_request

CLI asks server for permission to use a tool.

```json
{
  "type": "control_request",
  "request_id": "uuid-here",
  "request": {
    "subtype": "can_use_tool",
    "tool_name": "Bash",
    "input": { "command": "npm test" },
    "tool_use_id": "toolu_01XYZ"
  },
  "session_id": "abc-123-def"
}
```

**Critical**: Fields are nested under `msg.request`, NOT at the top level.
- Tool name: `msg.request.tool_name` (NOT `msg.tool_name`)
- Subtype: `msg.request.subtype` (NOT `msg.request_type`)

### keep_alive

Periodic heartbeat. Silently consume.

```json
{ "type": "keep_alive" }
```

### tool_progress

Heartbeat during long tool execution:
```json
{
  "type": "tool_progress",
  "tool_use_id": "toolu_01XYZ",
  "tool_name": "Bash",
  "elapsed_time_seconds": 15
}
```

## Message Types (Server -> CLI)

### user message

Send a prompt or follow-up to the CLI agent.

```json
{
  "type": "user",
  "message": {
    "role": "user",
    "content": "Write a function that checks if a number is prime."
  },
  "parent_tool_use_id": null,
  "session_id": ""
}
```

**Required fields:**
- `message.role` must be `"user"`
- `parent_tool_use_id`: `null` for top-level, or a tool_use_id for sub-agent responses
- `session_id`: `""` for first message, or the `session_id` from init

**Wrong format** (causes `TypeError: undefined is not an object`):
```json
{ "type": "user", "content": "..." }
```

### control_response

Approve or deny a tool permission request.

**Allow:**
```json
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "uuid-matching-the-request",
    "response": {
      "behavior": "allow"
    }
  }
}
```

**Deny:**
```json
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "uuid-matching-the-request",
    "response": {
      "behavior": "deny"
    }
  }
}
```

**Wrong format** (CLI silently waits forever for a valid response):
```json
{ "type": "control_response", "request_id": "...", "allow": true }
```

## Complete TypeScript Type Definitions

```typescript
// ─── Messages FROM Claude CLI (CLI -> Server) ─────────────────────

export interface CLISystemInitMessage {
  type: "system";
  subtype: "init";
  session_id: string;
  cwd?: string;
  tools?: string[];
  model?: string;
  permission_mode?: string;
  claude_code_version?: string;
}

export interface CLIContentBlock {
  type: "text" | "tool_use" | "tool_result";
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  content?: string;
  is_error?: boolean;
}

export interface CLIAssistantMessage {
  type: "assistant";
  message: {
    id: string;
    role: "assistant";
    content: CLIContentBlock[];
    model?: string;
    stop_reason?: string;
    usage?: { input_tokens: number; output_tokens: number };
  };
  session_id: string;
}

export interface CLIResultMessage {
  type: "result";
  subtype: string;  // "success" | "error_during_execution" | "error_max_turns"
  session_id: string;
  result?: string;
  is_error?: boolean;
  duration_ms?: number;
  duration_api_ms?: number;
  num_turns?: number;
  cost_usd?: number;
  total_cost_usd?: number;
  context_used_percent?: number;
  usage?: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
}

export interface CLIStreamEvent {
  type: "stream_event";
  event_type: string;
  // content_block_start: data.content_block.type, data.content_block.name
  // content_block_delta: data.delta.type (text_delta | input_json_delta), data.delta.text
  // content_block_stop:  data.index
  data?: unknown;
}

export interface CLIControlRequest {
  type: "control_request";
  request_id: string;
  request: {
    subtype: "can_use_tool" | "interrupt" | string;
    tool_name?: string;
    input?: unknown;
    tool_use_id?: string;
    permission_suggestions?: unknown[];
  };
  session_id?: string;
}

export interface CLIKeepAlive {
  type: "keep_alive";
}

export interface CLIToolProgress {
  type: "tool_progress";
  tool_use_id: string;
  tool_name: string;
  elapsed_time_seconds: number;
  session_id?: string;
}

export type CLIMessage =
  | CLISystemInitMessage
  | CLIAssistantMessage
  | CLIResultMessage
  | CLIStreamEvent
  | CLIControlRequest
  | CLIKeepAlive
  | CLIToolProgress;

// ─── Messages TO Claude CLI (Server -> CLI) ─────────────────────

export interface CLIUserMessage {
  type: "user";
  message: {
    role: "user";
    content: string;
  };
  parent_tool_use_id: string | null;
  session_id: string;
}

export interface CLIControlResponse {
  type: "control_response";
  response: {
    subtype: "success";
    request_id: string;
    response: {
      behavior: "allow" | "deny";
      updatedInput?: unknown;
    };
  };
}

export type CLIOutgoingMessage = CLIUserMessage | CLIControlResponse;

// ─── Helper constructors ────────────────────────────────────────

export function makeUserMessage(content: string, sessionId = ""): CLIUserMessage {
  return {
    type: "user",
    message: { role: "user", content },
    parent_tool_use_id: null,
    session_id: sessionId,
  };
}

export function makeControlResponse(requestId: string, allow: boolean): CLIControlResponse {
  return {
    type: "control_response",
    response: {
      subtype: "success",
      request_id: requestId,
      response: { behavior: allow ? "allow" : "deny" },
    },
  };
}
```

## Wire Format

Each message is a single JSON object terminated by `\n` (newline). This is NDJSON — one JSON per line.

```
{"type":"user","message":{"role":"user","content":"Hello"},"parent_tool_use_id":null,"session_id":""}\n
```

When sending over WebSocket, each WebSocket message contains exactly one NDJSON line (no trailing newline needed — the WebSocket frame boundary serves as the delimiter).

## Session Logging

For debugging protocol issues, log all NDJSON traffic per-agent:

```typescript
function logMessage(role: string, direction: "in" | "out", line: string) {
  const entry = JSON.stringify({
    ts: Date.now(),
    dir: direction,
    line: JSON.parse(line),
  });
  logStream.write(entry + "\n");
}
```

File naming convention: `sessions/logs/{sessionId}-{role}.ndjson`

This is critical for diagnosing protocol bugs. The 3 protocol bugs (#1, #2, #3) were only discoverable by reading raw session logs.
