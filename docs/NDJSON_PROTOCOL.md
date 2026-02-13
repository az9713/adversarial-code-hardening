# Claude Code CLI NDJSON WebSocket Protocol

**Complete Protocol Reference (Reverse-Engineered)**

This document is the definitive reference for the Claude Code CLI NDJSON WebSocket protocol. Everything here was reverse-engineered from a working implementation and validated through discovering and fixing 13 protocol-related bugs. Anthropic has not publicly documented this protocol.

Version: Claude Code CLI 2.1.39
Last updated: 2026-02-12

---

## Table of Contents

1. [What is NDJSON?](#1-what-is-ndjson)
2. [How Claude Code CLI Uses WebSocket](#2-how-claude-code-cli-uses-websocket)
3. [Connection Lifecycle](#3-connection-lifecycle)
4. [Messages FROM the CLI (CLI → Server)](#4-messages-from-the-cli-cli--server)
5. [Messages TO the CLI (Server → CLI)](#5-messages-to-the-cli-server--cli)
6. [Complete TypeScript Type Definitions](#6-complete-typescript-type-definitions)
7. [Stream Deduplication](#7-stream-deduplication)
8. [Tool Activity Detection](#8-tool-activity-detection)
9. [Common Pitfalls and Bugs](#9-common-pitfalls-and-bugs)
10. [Wire Format](#10-wire-format)
11. [Session Logging Pattern](#11-session-logging-pattern)
12. [Quick Reference](#12-quick-reference)

---

## 1. What is NDJSON?

### JSON: JavaScript Object Notation

JSON is a text format for structured data:

```json
{
  "type": "user",
  "message": {
    "role": "user",
    "content": "Hello"
  }
}
```

JSON objects are self-contained and must be parsed as a complete unit.

### NDJSON: Newline-Delimited JSON

NDJSON is a sequence of JSON objects separated by newline characters (`\n`):

```
{"type":"user","message":{"role":"user","content":"Hello"}}
{"type":"assistant","message":{"role":"assistant","content":"Hi there!"}}
{"type":"result","subtype":"success"}
```

Unlike a JSON array (`[{...},{...}]`), NDJSON is a flat stream of independent objects:
- Each line is a complete, valid JSON object
- Lines are separated by newline characters
- No enclosing array brackets
- No commas between objects

### Why NDJSON?

NDJSON is ideal for streaming protocols:

1. **Streaming-Friendly**: Parse each line independently as it arrives. No need to buffer the entire response.
2. **Incremental Processing**: Process messages as they arrive, don't wait for completion.
3. **Simple Framing**: The newline character provides natural message boundaries.
4. **Fault Tolerant**: A malformed line doesn't corrupt the entire stream.

### NDJSON Over WebSocket

WebSocket provides message framing through frames. When using NDJSON over WebSocket:

- **Each WebSocket frame = one JSON object**
- The frame boundary serves as the delimiter
- Trailing newline is optional (but harmless)
- Multiple JSON objects can be packed in a single frame if newline-separated

Example sending:
```typescript
ws.send(JSON.stringify(msg));           // Works (no newline)
ws.send(JSON.stringify(msg) + "\n");    // Also works (with newline)
```

Example receiving:
```typescript
ws.on('message', (raw) => {
  const text = raw.toString();
  const lines = text.split('\n').filter(line => line.trim());
  for (const line of lines) {
    const msg = JSON.parse(line);
    // Process msg
  }
});
```

---

## 2. How Claude Code CLI Uses WebSocket

### The Connection Model

When you run `claude --sdk-url ws://host:port/path`:

- The **Claude Code CLI becomes a WebSocket CLIENT**
- Your **server is the WebSocket SERVER**
- The CLI **connects TO your server** (not the other way around)

This is critical to understand: you spawn the CLI process, and it immediately attempts to connect to your WebSocket endpoint.

### Required CLI Flags

To run Claude Code CLI in headless WebSocket mode:

```bash
claude --sdk-url ws://localhost:PORT/ws/cli/SESSION_ID/ROLE \
       --print \
       --output-format stream-json \
       --input-format stream-json \
       --verbose \
       --allowedTools Read Grep Glob Write Edit Bash \
       -p ""
```

#### Flag Explanations

| Flag | Purpose | Critical? |
|------|---------|-----------|
| `--sdk-url` | WebSocket endpoint to connect to | YES |
| `--print` | Enable output to stdout/WebSocket | YES |
| `--output-format stream-json` | Send messages as NDJSON | YES |
| `--input-format stream-json` | Accept messages as NDJSON | YES |
| `--verbose` | Enable `stream_event` messages (token streaming) | YES (for streaming UI) |
| `--allowedTools` | Tools that don't require permission requests | NO (but recommended) |
| `-p ""` | Initial prompt (empty = wait for first message over WS) | YES |

#### Tool Permission Modes

The `--allowedTools` flag controls which tools the CLI can use without asking for permission:

```bash
# Auto-approve common tools (no control_request sent for these)
--allowedTools Read Grep Glob Write Edit Bash

# No auto-approval (control_request for EVERY tool)
# (omit --allowedTools flag)
```

**CRITICAL**: Tools listed in `--allowedTools` are approved **internally** by the CLI. Your server will **never see a `control_request`** for these tools. See [Section 8: Tool Activity Detection](#8-tool-activity-detection) for how to track their usage.

### Environment Variables

**WARNING**: Do NOT set the `CLAUDECODE` environment variable when spawning the CLI process. This variable causes the CLI to exit with code 1 without explanation. If your system has it set globally, unset it:

```typescript
const env = { ...process.env };
delete env.CLAUDECODE;

Bun.spawn(['claude', '--sdk-url', wsUrl, ...], { env });
```

---

## 3. Connection Lifecycle

### Complete Connection Flow

```
┌─────────────────────────────────────────────────────────────────┐
│ 1. Your server starts listening on a WebSocket endpoint         │
│    Example: ws://localhost:3000/ws/cli/abc-123/builder          │
└─────────────────────────────────────────────────────────────────┘
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│ 2. You spawn the Claude CLI as a child process:                 │
│    claude --sdk-url ws://localhost:3000/ws/cli/abc-123/builder  │
│           --print --output-format stream-json ...                │
└─────────────────────────────────────────────────────────────────┘
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│ 3. CLI connects to your WebSocket endpoint                      │
│    Timing: Usually within 1-5 seconds                           │
│    WebSocket: onopen handler fires                              │
│    ⚠️  MARK AGENT AS "CONNECTED" HERE (not on init!)           │
└─────────────────────────────────────────────────────────────────┘
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│ 4. CLI runs session-start hooks                                 │
│    - Loads superpowers.md                                       │
│    - Runs initialization scripts                                │
│    - Sets up environment                                        │
│    Timing: Can take 5-15+ seconds (sometimes much longer)       │
│    ⚠️  NO MESSAGES SENT DURING THIS TIME                        │
└─────────────────────────────────────────────────────────────────┘
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│ 5. CLI sends system/init message                                │
│    {"type":"system","subtype":"init","session_id":"..."}        │
│    This signals the CLI is ready to receive messages            │
└─────────────────────────────────────────────────────────────────┘
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│ 6. You send the first user message                              │
│    {"type":"user","message":{"role":"user","content":"..."}...} │
└─────────────────────────────────────────────────────────────────┘
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│ 7. CLI processes the message                                    │
│    - Sends stream_event messages (token-by-token streaming)     │
│    - Sends assistant messages (complete LLM responses)          │
│    - Sends control_request messages (permission requests)       │
│    - Executes approved tool calls internally                    │
└─────────────────────────────────────────────────────────────────┘
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│ 8. CLI sends result message                                     │
│    {"type":"result","subtype":"success",...}                    │
│    Signals the turn is complete (all tool calls resolved)       │
└─────────────────────────────────────────────────────────────────┘
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│ 9. You can send another user message for the next turn          │
│    Loop back to step 6                                          │
└─────────────────────────────────────────────────────────────────┘
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│ 10. To end the session: kill the CLI process                    │
│     WebSocket will close automatically                          │
└─────────────────────────────────────────────────────────────────┘
```

### CRITICAL Timing Note: When to Mark Agent as "Connected"

**WRONG** (causes connection timeouts):
```typescript
ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.type === 'system' && msg.subtype === 'init') {
    markAgentAsConnected();  // TOO LATE!
  }
});
```

**CORRECT**:
```typescript
ws.on('open', () => {
  markAgentAsConnected();  // Immediately on WebSocket open
});

ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.type === 'system' && msg.subtype === 'init') {
    markAgentAsReady();  // Optional: track "ready to receive messages" state
  }
});
```

**Why?** Session-start hooks can delay the `system/init` message by 5-15+ seconds (sometimes much longer). If you gate connection status on receiving `system/init`, you'll hit connection timeouts before the CLI is considered "connected".

---

## 4. Messages FROM the CLI (CLI → Server)

These are messages your server receives from the Claude Code CLI.

### 4.1 system/init

**First message after hooks complete.** Signals the CLI is ready to receive user messages.

```json
{
  "type": "system",
  "subtype": "init",
  "session_id": "abc-123-def-456",
  "cwd": "/Users/dev/project",
  "tools": ["Task", "Bash", "Glob", "Grep", "Read", "Edit", "Write"],
  "mcp_servers": [],
  "model": "claude-sonnet-4-5-20250929",
  "permissionMode": "default",
  "claude_code_version": "2.1.39"
}
```

#### Fields

| Field | Type | Description |
|-------|------|-------------|
| `type` | `"system"` | Message type |
| `subtype` | `"init"` | Message subtype |
| `session_id` | `string` | CLI-generated session ID. Use this in subsequent messages. |
| `cwd` | `string` | Current working directory where CLI was launched |
| `tools` | `string[]` | Available tools (e.g., `["Read", "Write", "Bash"]`) |
| `mcp_servers` | `any[]` | Model Context Protocol servers (usually empty) |
| `model` | `string` | LLM model being used |
| `permissionMode` | `string` | Permission mode (`"default"`, `"auto"`, etc.) |
| `claude_code_version` | `string` | CLI version (e.g., `"2.1.39"`) |

#### Usage

```typescript
if (msg.type === 'system' && msg.subtype === 'init') {
  // Store the session_id for subsequent messages
  const cliSessionId = msg.session_id;

  // Now send the first user message
  sendUserMessage(cliSessionId, "Write a function to check if a number is prime");
}
```

---

### 4.2 assistant

**Complete LLM response** with content blocks. Sent after the LLM finishes generating.

```json
{
  "type": "assistant",
  "message": {
    "id": "msg_01ABC123DEF456",
    "role": "assistant",
    "content": [
      {
        "type": "text",
        "text": "I'll create a prime number checker function."
      },
      {
        "type": "tool_use",
        "id": "toolu_01XYZ789",
        "name": "Write",
        "input": {
          "file_path": "/src/prime.ts",
          "content": "export function isPrime(n: number): boolean {\n  if (n < 2) return false;\n  for (let i = 2; i <= Math.sqrt(n); i++) {\n    if (n % i === 0) return false;\n  }\n  return true;\n}\n"
        }
      }
    ],
    "model": "claude-sonnet-4-5-20250929",
    "stop_reason": "tool_use",
    "usage": {
      "input_tokens": 1200,
      "output_tokens": 145
    }
  },
  "session_id": "abc-123-def-456"
}
```

#### Content Block Types

**Text Block**:
```typescript
{
  type: "text",
  text: "I'll read that file."
}
```

**Tool Use Block**:
```typescript
{
  type: "tool_use",
  id: "toolu_01XYZ789",        // Unique tool call ID
  name: "Read",                 // Tool name
  input: {                      // Tool-specific input
    file_path: "/src/index.ts"
  }
}
```

**Tool Result Block** (when continuing conversation):
```typescript
{
  type: "tool_result",
  tool_use_id: "toolu_01XYZ789",
  content: "File contents here...",
  is_error: false
}
```

#### Stop Reasons

| Value | Meaning |
|-------|---------|
| `"end_turn"` | LLM finished talking, no tool use |
| `"tool_use"` | LLM wants to use one or more tools |
| `"max_tokens"` | Hit token limit mid-generation |
| `"stop_sequence"` | Hit a configured stop sequence |

#### Usage

```typescript
if (msg.type === 'assistant') {
  const content = msg.message.content;

  // Extract text blocks
  const textBlocks = content.filter(block => block.type === 'text');
  const fullText = textBlocks.map(b => b.text).join('\n');

  // Extract tool calls
  const toolCalls = content.filter(block => block.type === 'tool_use');
  console.log(`Agent used ${toolCalls.length} tools`);

  // Check if more tools are coming
  if (msg.message.stop_reason === 'tool_use') {
    // Tool results will arrive, then another assistant message
  } else if (msg.message.stop_reason === 'end_turn') {
    // Agent is done talking
  }
}
```

---

### 4.3 result

**Signals turn completion.** Sent after the LLM finishes and all tool calls have resolved.

```json
{
  "type": "result",
  "subtype": "success",
  "session_id": "abc-123-def-456",
  "result": "Created prime checker function in /src/prime.ts",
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

#### Subtypes

| Subtype | Meaning |
|---------|---------|
| `"success"` | Task completed successfully |
| `"error_during_execution"` | Tool execution failed |
| `"error_max_turns"` | Hit max conversation turns |
| `"error_max_budget_usd"` | Hit cost budget limit |

#### Fields

| Field | Type | Description |
|-------|------|-------------|
| `subtype` | `string` | Success or error type |
| `result` | `string` | Human-readable summary |
| `is_error` | `boolean` | Whether this result represents an error |
| `duration_ms` | `number` | Total turn duration (including tool calls) |
| `duration_api_ms` | `number` | Time spent waiting for API responses |
| `num_turns` | `number` | Number of LLM turns in this conversation |
| `cost_usd` | `number` | Cost of this turn |
| `total_cost_usd` | `number` | Cumulative session cost |
| `context_used_percent` | `number` | Percentage of context window used (0-100) |
| `usage` | `object` | Token usage breakdown |

#### Usage

```typescript
if (msg.type === 'result') {
  if (msg.subtype === 'success') {
    console.log(`Turn complete: ${msg.result}`);
    console.log(`Cost: $${msg.cost_usd.toFixed(4)}`);
    console.log(`Context: ${msg.context_used_percent}%`);

    // Send next user message or end session
  } else {
    console.error(`Error: ${msg.result}`);
  }
}
```

---

### 4.4 stream_event

**Token-by-token streaming.** Only sent when CLI is launched with `--verbose` flag.

There are three event types: `content_block_start`, `content_block_delta`, `content_block_stop`.

#### content_block_start

Signals a new content block (text or tool_use) is starting.

**Text Block Start**:
```json
{
  "type": "stream_event",
  "event_type": "content_block_start",
  "data": {
    "index": 0,
    "content_block": {
      "type": "text",
      "text": ""
    }
  }
}
```

**Tool Use Block Start**:
```json
{
  "type": "stream_event",
  "event_type": "content_block_start",
  "data": {
    "index": 1,
    "content_block": {
      "type": "tool_use",
      "id": "toolu_01XYZ789",
      "name": "Read",
      "input": {}
    }
  }
}
```

#### content_block_delta

Incremental text or tool input JSON.

**Text Delta**:
```json
{
  "type": "stream_event",
  "event_type": "content_block_delta",
  "data": {
    "index": 0,
    "delta": {
      "type": "text_delta",
      "text": "Hello"
    }
  }
}
```

Multiple deltas for the same block (index) should be concatenated:
```json
{"data":{"index":0,"delta":{"type":"text_delta","text":"I'll "}}}
{"data":{"index":0,"delta":{"type":"text_delta","text":"create "}}}
{"data":{"index":0,"delta":{"type":"text_delta","text":"a function."}}}
```
Result: "I'll create a function."

**Tool Input JSON Delta**:
```json
{
  "type": "stream_event",
  "event_type": "content_block_delta",
  "data": {
    "index": 1,
    "delta": {
      "type": "input_json_delta",
      "partial_json": "{\"file_path\":"
    }
  }
}
```

Tool input arrives as incremental JSON fragments. You must accumulate them to reconstruct the full input object.

#### content_block_stop

Signals a content block is complete.

```json
{
  "type": "stream_event",
  "event_type": "content_block_stop",
  "data": {
    "index": 0
  }
}
```

#### Usage Pattern

```typescript
// Track blocks by index
const blocks = new Map<number, { type: string; text: string }>();

if (msg.type === 'stream_event') {
  const { event_type, data } = msg;

  if (event_type === 'content_block_start') {
    const { index, content_block } = data;
    blocks.set(index, {
      type: content_block.type,
      text: content_block.type === 'text' ? '' : ''
    });
  }

  if (event_type === 'content_block_delta') {
    const { index, delta } = data;
    const block = blocks.get(index);

    if (delta.type === 'text_delta') {
      block.text += delta.text;
      // Broadcast delta to UI for real-time display
      broadcastToUI({ type: 'stream_delta', text: delta.text });
    }
  }

  if (event_type === 'content_block_stop') {
    const { index } = data;
    const block = blocks.get(index);
    // Block is complete
  }
}
```

---

### 4.5 control_request

**Permission request from CLI.** Sent when the CLI wants to use a tool that requires approval.

**CRITICAL**: Fields are NESTED under `request`. This is the most common source of bugs.

```json
{
  "type": "control_request",
  "request_id": "550e8400-e29b-41d4-a716-446655440000",
  "request": {
    "subtype": "can_use_tool",
    "tool_name": "Bash",
    "input": {
      "command": "npm test",
      "description": "Run test suite"
    },
    "tool_use_id": "toolu_01XYZ789",
    "permission_suggestions": []
  },
  "session_id": "abc-123-def-456"
}
```

#### Fields

| Field | Type | Description |
|-------|------|-------------|
| `request_id` | `string` | UUID for this request. Use this in your `control_response`. |
| `request.subtype` | `string` | Request type (usually `"can_use_tool"`) |
| `request.tool_name` | `string` | Name of the tool (e.g., `"Bash"`, `"Write"`) |
| `request.input` | `object` | Tool-specific input parameters |
| `request.tool_use_id` | `string` | Matches `tool_use` block ID from `assistant` message |
| `session_id` | `string` | Session identifier |

#### WRONG Field Access (causes silent timeout)

```typescript
// ❌ WRONG - these fields don't exist at top level
const toolName = msg.tool_name;        // undefined
const toolInput = msg.input;           // undefined
const requestType = msg.request_type;  // undefined
```

#### CORRECT Field Access

```typescript
// ✅ CORRECT - fields are nested under `request`
const toolName = msg.request.tool_name;
const toolInput = msg.request.input;
const requestType = msg.request.subtype;
```

#### Usage

```typescript
if (msg.type === 'control_request') {
  const { request_id, request, session_id } = msg;

  // Access nested fields correctly
  const toolName = request.tool_name;
  const toolInput = request.input;

  // Prompt user for approval
  const allow = await promptUser(`Allow ${toolName}?`, toolInput);

  // Send response (see Section 5.2)
  sendControlResponse(request_id, allow);
}
```

#### Tools That Never Send control_request

Tools listed in `--allowedTools` are auto-approved **internally** by the CLI. Your server will never receive a `control_request` for them.

Example:
```bash
claude --allowedTools Read Write Edit
```

If the LLM uses `Read`, `Write`, or `Edit`, **no `control_request` is sent**. The tool executes immediately. See [Section 8: Tool Activity Detection](#8-tool-activity-detection) for tracking these.

---

### 4.6 keep_alive

**Periodic heartbeat.** Sent every ~30 seconds to keep the WebSocket connection alive.

```json
{
  "type": "keep_alive"
}
```

#### Usage

```typescript
if (msg.type === 'keep_alive') {
  // Silently consume, no action needed
}
```

---

### 4.7 tool_progress

**Heartbeat during long tool execution.** Sent every few seconds while a tool is running.

```json
{
  "type": "tool_progress",
  "tool_use_id": "toolu_01XYZ789",
  "tool_name": "Bash",
  "elapsed_time_seconds": 15
}
```

#### Usage

```typescript
if (msg.type === 'tool_progress') {
  console.log(`${msg.tool_name} running for ${msg.elapsed_time_seconds}s`);
  // Update UI with progress indicator
}
```

---

## 5. Messages TO the CLI (Server → CLI)

These are messages your server sends to the Claude Code CLI.

### 5.1 user

**User message to the LLM.** This is how you send prompts to the CLI.

```json
{
  "type": "user",
  "message": {
    "role": "user",
    "content": "Write a function to check if a number is prime"
  },
  "parent_tool_use_id": null,
  "session_id": ""
}
```

#### Fields

| Field | Type | Description | Required |
|-------|------|-------------|----------|
| `type` | `"user"` | Message type | YES |
| `message.role` | `"user"` | Must be `"user"` | YES |
| `message.content` | `string` | The prompt/message text | YES |
| `parent_tool_use_id` | `string \| null` | `null` for top-level, or tool_use_id for sub-agent | YES |
| `session_id` | `string` | `""` for first message, then use `session_id` from `system/init` | YES |

#### WRONG Format (causes TypeError: undefined is not an object)

```json
{
  "type": "user",
  "content": "Write a function..."
}
```

This will crash the CLI with `TypeError: undefined is not an object (evaluating 'message.role')`.

#### CORRECT Format

```json
{
  "type": "user",
  "message": {
    "role": "user",
    "content": "Write a function..."
  },
  "parent_tool_use_id": null,
  "session_id": ""
}
```

#### Usage

**First message** (before receiving `system/init`):
```typescript
const msg = {
  type: "user",
  message: {
    role: "user",
    content: "Write a prime checker function"
  },
  parent_tool_use_id: null,
  session_id: ""  // Empty for first message
};
ws.send(JSON.stringify(msg) + "\n");
```

**Subsequent messages** (after receiving `system/init`):
```typescript
const msg = {
  type: "user",
  message: {
    role: "user",
    content: "Now add error handling"
  },
  parent_tool_use_id: null,
  session_id: cliSessionId  // Use session_id from system/init
};
ws.send(JSON.stringify(msg) + "\n");
```

#### Helper Function

```typescript
export function makeUserMessage(
  content: string,
  sessionId: string = ""
): CLIUserMessage {
  return {
    type: "user",
    message: {
      role: "user",
      content
    },
    parent_tool_use_id: null,
    session_id: sessionId
  };
}
```

---

### 5.2 control_response

**Approve or deny a tool permission request.** Sent in response to a `control_request`.

**CRITICAL**: This has a **triple-nested structure**. Most bugs come from wrong nesting.

#### Allow (Approve)

```json
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "550e8400-e29b-41d4-a716-446655440000",
    "response": {
      "behavior": "allow"
    }
  }
}
```

#### Deny (Reject)

```json
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "550e8400-e29b-41d4-a716-446655440000",
    "response": {
      "behavior": "deny"
    }
  }
}
```

#### Modify Input (Advanced)

You can approve with modified input:

```json
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "550e8400-e29b-41d4-a716-446655440000",
    "response": {
      "behavior": "allow",
      "updatedInput": {
        "command": "npm test -- --safe-mode"
      }
    }
  }
}
```

#### WRONG Format (CLI waits forever)

```json
{
  "type": "control_response",
  "request_id": "...",
  "allow": true
}
```

This will cause the CLI to silently wait forever for a properly formatted response.

#### CORRECT Format

The response has THREE levels of nesting:
1. Top level: `{ type: "control_response", response: {...} }`
2. Middle level: `{ subtype: "success", request_id: "...", response: {...} }`
3. Inner level: `{ behavior: "allow" }`

#### Usage

```typescript
export function makeControlResponse(
  requestId: string,
  allow: boolean
): CLIControlResponse {
  return {
    type: "control_response",
    response: {
      subtype: "success",
      request_id: requestId,
      response: {
        behavior: allow ? "allow" : "deny"
      }
    }
  };
}

// Usage
const response = makeControlResponse(msg.request_id, true);
ws.send(JSON.stringify(response) + "\n");
```

---

## 6. Complete TypeScript Type Definitions

Copy-paste ready type definitions for your codebase.

```typescript
// ─────────────────────────────────────────────────────────────────────────────
// Messages FROM Claude CLI (CLI → Server)
// ─────────────────────────────────────────────────────────────────────────────

export interface CLISystemInitMessage {
  type: "system";
  subtype: "init";
  session_id: string;
  cwd?: string;
  tools?: string[];
  mcp_servers?: any[];
  model?: string;
  permission_mode?: string;
  permissionMode?: string;
  claude_code_version?: string;
}

export interface CLISystemStatusMessage {
  type: "system";
  subtype: string;
  [key: string]: unknown;
}

export interface CLIContentBlock {
  type: "text" | "tool_use" | "tool_result";
  // Text block
  text?: string;
  // Tool use block
  id?: string;
  name?: string;
  input?: unknown;
  // Tool result block
  tool_use_id?: string;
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
    stop_reason?: "end_turn" | "tool_use" | "max_tokens" | "stop_sequence";
    usage?: {
      input_tokens: number;
      output_tokens: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
    };
  };
  session_id: string;
}

export interface CLIResultMessage {
  type: "result";
  subtype: "success" | "error_during_execution" | "error_max_turns" | "error_max_budget_usd";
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
  event_type: "content_block_start" | "content_block_delta" | "content_block_stop";
  data?: {
    index?: number;
    content_block?: {
      type: "text" | "tool_use";
      text?: string;
      id?: string;
      name?: string;
      input?: any;
    };
    delta?: {
      type: "text_delta" | "input_json_delta";
      text?: string;
      partial_json?: string;
    };
  };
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
}

export type CLIMessage =
  | CLISystemInitMessage
  | CLISystemStatusMessage
  | CLIAssistantMessage
  | CLIResultMessage
  | CLIStreamEvent
  | CLIControlRequest
  | CLIKeepAlive
  | CLIToolProgress;

// ─────────────────────────────────────────────────────────────────────────────
// Messages TO Claude CLI (Server → CLI)
// ─────────────────────────────────────────────────────────────────────────────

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

// ─────────────────────────────────────────────────────────────────────────────
// Helper Constructors
// ─────────────────────────────────────────────────────────────────────────────

export function makeUserMessage(
  content: string,
  sessionId: string = ""
): CLIUserMessage {
  return {
    type: "user",
    message: {
      role: "user",
      content
    },
    parent_tool_use_id: null,
    session_id: sessionId
  };
}

export function makeControlResponse(
  requestId: string,
  allow: boolean,
  updatedInput?: unknown
): CLIControlResponse {
  return {
    type: "control_response",
    response: {
      subtype: "success",
      request_id: requestId,
      response: {
        behavior: allow ? "allow" : "deny",
        ...(updatedInput !== undefined && { updatedInput })
      }
    }
  };
}
```

---

## 7. Stream Deduplication

### The Problem

The CLI sends the same text content through **TWO different paths**:

1. **`stream_event` messages**: Token-by-token incremental chunks (real-time streaming)
2. **`assistant` messages**: Complete accumulated text (after LLM finishes)

If you broadcast both to your UI, you'll see **doubled output**.

### Example

```
stream_event: "I'll "
stream_event: "create "
stream_event: "a function."
assistant: "I'll create a function."  ← Same text, complete
```

### The Solution

Use each path for a different purpose:

1. **`stream_event` deltas → UI streaming**: Append each delta to the display for real-time feedback
2. **`assistant` messages → Server processing**: Extract complete text for logging, code extraction, analysis

### Implementation Pattern

```typescript
// For real-time UI display
if (msg.type === 'stream_event' && msg.event_type === 'content_block_delta') {
  const delta = msg.data.delta;
  if (delta.type === 'text_delta') {
    // Append to UI buffer
    streamingTextBuffer += delta.text;

    // Broadcast to browser for real-time display
    broadcastToBrowser({
      type: 'stream_delta',
      role: agentRole,
      text: delta.text
    });
  }
}

// For server-side text extraction (DO NOT broadcast to UI)
if (msg.type === 'assistant') {
  const textBlocks = msg.message.content.filter(b => b.type === 'text');
  const completeText = textBlocks.map(b => b.text).join('\n');

  // Extract code blocks for server-side analysis
  const codeBlocks = extractCodeBlocks(completeText);

  // Store complete message
  storeMessage({ role: agentRole, text: completeText });

  // Clear streaming buffer
  streamingTextBuffer = '';
}
```

### Key Rules

- **NEVER** broadcast both `stream_event` deltas AND `assistant` text to the UI
- Use `stream_event` for real-time streaming display
- Use `assistant` for final text extraction and processing
- Clear streaming buffer when `assistant` message arrives

---

## 8. Tool Activity Detection

### The Problem

Tools passed via `--allowedTools` are auto-approved **internally** by the CLI. No `control_request` is sent for these tools.

Example:
```bash
claude --allowedTools Read Write Edit Bash
```

If the LLM uses any of these tools, your server **never sees a permission request**. The tool executes silently.

### Why This Matters

Without tool activity detection:
- UI shows "Waiting..." while CLI is actively working
- Connection timeouts during long tool operations
- No visibility into what the agent is doing

### Solution: Three-Layer Detection

Use multiple signals to detect tool activity:

#### Layer 1: Parse `assistant` Messages (Most Reliable)

```typescript
if (msg.type === 'assistant') {
  const toolCalls = msg.message.content.filter(b => b.type === 'tool_use');

  for (const tool of toolCalls) {
    console.log(`Tool detected: ${tool.name}`);
    updateActivity(`Using ${tool.name}`);
    incrementToolCounter();
  }
}
```

**Pros**: Most reliable, always present
**Cons**: Only fires after LLM finishes (not during tool execution)

#### Layer 2: Watch `stream_event` Start Events (Early Signal)

```typescript
if (msg.type === 'stream_event' && msg.event_type === 'content_block_start') {
  const block = msg.data?.content_block;
  if (block?.type === 'tool_use') {
    console.log(`Tool starting: ${block.name}`);
    updateActivity(`Starting ${block.name}...`);
  }
}
```

**Pros**: Early signal (fires as soon as LLM decides to use tool)
**Cons**: Requires `--verbose` flag

#### Layer 3: Periodic Activity Ticker (Fallback)

```typescript
// Start timer when turn begins
turnStartedAt = Date.now();

// Update every second
setInterval(() => {
  const elapsedSeconds = Math.floor((Date.now() - turnStartedAt) / 1000);
  updateActivity(`Active for ${elapsedSeconds}s`);
}, 1000);
```

**Pros**: Guaranteed activity signal even when tools are silent
**Cons**: Low detail, doesn't show what tool is running

### Complete Implementation

```typescript
class AgentActivityTracker {
  private turnStartedAt = 0;
  private currentActivity = "Idle";
  private toolCallCount = 0;
  private activityTimer: Timer | null = null;

  startTurn() {
    this.turnStartedAt = Date.now();
    this.currentActivity = "Thinking...";
    this.toolCallCount = 0;

    // Fallback ticker
    this.activityTimer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - this.turnStartedAt) / 1000);
      this.broadcastActivity(elapsed);
    }, 1000);
  }

  handleMessage(msg: CLIMessage) {
    // Layer 1: Assistant message (most reliable)
    if (msg.type === 'assistant') {
      const toolCalls = msg.message.content.filter(b => b.type === 'tool_use');
      if (toolCalls.length > 0) {
        this.toolCallCount += toolCalls.length;
        const toolNames = toolCalls.map(t => t.name).join(', ');
        this.currentActivity = `Used tools: ${toolNames}`;
      }
    }

    // Layer 2: Stream event (early signal)
    if (msg.type === 'stream_event' && msg.event_type === 'content_block_start') {
      const block = msg.data?.content_block;
      if (block?.type === 'tool_use') {
        this.currentActivity = `Using ${block.name}...`;
      }
    }

    // Layer 3: Tool progress (long-running tools)
    if (msg.type === 'tool_progress') {
      this.currentActivity = `${msg.tool_name} running (${msg.elapsed_time_seconds}s)`;
    }
  }

  endTurn() {
    if (this.activityTimer) {
      clearInterval(this.activityTimer);
      this.activityTimer = null;
    }
    this.currentActivity = "Idle";
  }

  private broadcastActivity(elapsedSeconds: number) {
    broadcast({
      type: 'agent_activity',
      activity: this.currentActivity,
      toolCalls: this.toolCallCount,
      elapsedSeconds
    });
  }
}
```

---

## 9. Common Pitfalls and Bugs

Here are the 8 most common bugs that affect ANY application using this protocol. All were discovered through painful debugging.

### Bug 1: Wrong Message Format → TypeError Crash

**Symptom**: CLI crashes with `TypeError: undefined is not an object (evaluating 'message.role')`

**Cause**: Sending user message without proper nesting

```typescript
// ❌ WRONG
ws.send(JSON.stringify({
  type: "user",
  content: "Hello"
}));

// ✅ CORRECT
ws.send(JSON.stringify({
  type: "user",
  message: { role: "user", content: "Hello" },
  parent_tool_use_id: null,
  session_id: ""
}));
```

### Bug 2: Wrong control_request Field Path → Silent Timeout

**Symptom**: CLI waits forever after control_request, no error shown

**Cause**: Accessing fields at wrong nesting level

```typescript
// ❌ WRONG - fields don't exist at top level
const toolName = msg.tool_name;        // undefined
const toolInput = msg.input;           // undefined

// ✅ CORRECT - fields are nested under `request`
const toolName = msg.request.tool_name;
const toolInput = msg.request.input;
```

### Bug 3: Rendering Both Stream Paths → Doubled Output

**Symptom**: UI shows duplicate text

**Cause**: Broadcasting both `stream_event` deltas AND `assistant` text

```typescript
// ❌ WRONG - broadcasts same text twice
if (msg.type === 'stream_event') {
  broadcastToUI(msg.data.delta.text);
}
if (msg.type === 'assistant') {
  broadcastToUI(msg.message.content[0].text);  // DUPLICATE!
}

// ✅ CORRECT - use streams for UI, assistant for server processing
if (msg.type === 'stream_event') {
  broadcastToUI(msg.data.delta.text);  // Real-time display
}
if (msg.type === 'assistant') {
  storeInDatabase(msg.message.content);  // Server-side only
}
```

### Bug 4: Gating on system/init → Connection Timeout

**Symptom**: Agent never marked as "connected", connection timeout errors

**Cause**: Waiting for `system/init` before marking agent connected

```typescript
// ❌ WRONG - init can take 5-15+ seconds
ws.on('message', (msg) => {
  if (msg.type === 'system' && msg.subtype === 'init') {
    markConnected();  // TOO LATE!
  }
});

// ✅ CORRECT - mark connected immediately on WebSocket open
ws.on('open', () => {
  markConnected();  // Immediately
});
```

### Bug 5: CLAUDECODE Environment Variable → Process Exit Code 1

**Symptom**: CLI process exits immediately with code 1, no error message

**Cause**: `CLAUDECODE` environment variable is set

```typescript
// ❌ WRONG - inherits CLAUDECODE if set
Bun.spawn(['claude', '--sdk-url', wsUrl]);

// ✅ CORRECT - explicitly unset CLAUDECODE
const env = { ...process.env };
delete env.CLAUDECODE;
Bun.spawn(['claude', '--sdk-url', wsUrl], { env });
```

### Bug 6: Timer Only on Streaming Text → Timeout During Tool Calls

**Symptom**: Activity timer stops updating during tool execution

**Cause**: Only resetting timer on `stream_event` (text), not on tool activity

```typescript
// ❌ WRONG - only tracks text streaming
if (msg.type === 'stream_event') {
  resetActivityTimer();
}

// ✅ CORRECT - track ALL activity
if (msg.type === 'stream_event' ||
    msg.type === 'assistant' ||
    msg.type === 'tool_progress') {
  resetActivityTimer();
}
```

### Bug 7: Relying on control_request for Tool Tracking → Missing Auto-Approved Tools

**Symptom**: UI shows no activity while agent uses auto-approved tools

**Cause**: Tools in `--allowedTools` don't send `control_request`

```typescript
// ❌ WRONG - only detects non-auto-approved tools
if (msg.type === 'control_request') {
  trackToolUse(msg.request.tool_name);
}

// ✅ CORRECT - parse assistant messages for ALL tool calls
if (msg.type === 'assistant') {
  const tools = msg.message.content.filter(b => b.type === 'tool_use');
  tools.forEach(t => trackToolUse(t.name));
}
```

### Bug 8: No Vite Watch Exclusion → UI Reloads During Agent File Writes

**Symptom**: Browser UI reloads whenever agent writes files in project

**Cause**: Vite watches all files, including agent workspace

```typescript
// vite.config.ts
export default {
  server: {
    watch: {
      ignored: [
        '**/sessions/**',      // Exclude session logs
        '**/agent-workspace/**' // Exclude agent files
      ]
    }
  }
}
```

---

## 10. Wire Format

### NDJSON Over WebSocket

**Wire format**: Each WebSocket frame contains one or more JSON objects separated by newlines.

#### Sending Messages

Both formats are valid:

```typescript
// Without trailing newline (frame boundary = delimiter)
ws.send(JSON.stringify(msg));

// With trailing newline (explicit delimiter)
ws.send(JSON.stringify(msg) + "\n");
```

The CLI accepts both. The newline is optional because the WebSocket frame boundary serves as the delimiter.

#### Receiving Messages

A single WebSocket frame can contain multiple NDJSON lines:

```
{"type":"assistant","message":{...}}\n{"type":"result","subtype":"success"}
```

Always split on newlines and parse each line:

```typescript
ws.on('message', (raw) => {
  const text = typeof raw === 'string' ? raw : raw.toString('utf-8');

  // Split on newlines
  const lines = text.split('\n');

  for (const line of lines) {
    // Skip empty lines
    if (!line.trim()) continue;

    try {
      const msg = JSON.parse(line);
      handleMessage(msg);
    } catch (err) {
      console.error('Failed to parse line:', line.substring(0, 200));
    }
  }
});
```

### Character Encoding

Always UTF-8:

```typescript
// Encoding when sending
const text = JSON.stringify(msg);
const bytes = Buffer.from(text, 'utf-8');
ws.send(bytes);

// Decoding when receiving
const text = Buffer.from(raw).toString('utf-8');
```

---

## 11. Session Logging Pattern

**CRITICAL**: Log all NDJSON traffic for debugging. The first 3 protocol bugs were only discoverable by reading raw session logs.

### Log Format

Store each message as a timestamped NDJSON line:

```json
{"ts":1707782400000,"dir":"in","line":{"type":"system","subtype":"init",...}}
{"ts":1707782401000,"dir":"out","line":{"type":"user","message":{...}}}
{"ts":1707782402000,"dir":"in","line":{"type":"stream_event",...}}
```

### Implementation

```typescript
import { appendFileSync } from 'fs';
import { join } from 'path';

class SessionLogger {
  private logPath: string;

  constructor(sessionId: string, role: string) {
    const filename = `${sessionId}-${role}.ndjson`;
    this.logPath = join('sessions', 'logs', filename);
  }

  logIncoming(line: string) {
    this.log('in', line);
  }

  logOutgoing(line: string) {
    this.log('out', line);
  }

  private log(dir: 'in' | 'out', line: string) {
    try {
      const parsed = JSON.parse(line);
      const entry = {
        ts: Date.now(),
        dir,
        line: parsed
      };
      appendFileSync(this.logPath, JSON.stringify(entry) + '\n');
    } catch (err) {
      // Log malformed line as-is
      const entry = {
        ts: Date.now(),
        dir,
        line: { raw: line, error: 'parse_failed' }
      };
      appendFileSync(this.logPath, JSON.stringify(entry) + '\n');
    }
  }
}

// Usage with WebSocket bridge
class WSBridge {
  private logger: SessionLogger | null = null;

  setLogger(sessionId: string, role: string) {
    this.logger = new SessionLogger(sessionId, role);
  }

  handleCLIMessage(msg: string) {
    this.logger?.logIncoming(msg);
    // ... process message
  }

  sendToCLI(msg: CLIOutgoingMessage) {
    const line = JSON.stringify(msg);
    this.logger?.logOutgoing(line);
    ws.send(line + '\n');
  }
}
```

### File Naming Convention

```
sessions/
  logs/
    abc-123-def-builder.ndjson
    abc-123-def-attacker.ndjson
```

Format: `{sessionId}-{role}.ndjson`

### Why This is Critical

Real bugs discovered through session logs:

1. **Bug**: CLI not responding → **Log**: No `system/init` message sent → **Cause**: `CLAUDECODE` env var set
2. **Bug**: Permission timeout → **Log**: `control_response` sent with wrong structure → **Cause**: Missing triple-nesting
3. **Bug**: Doubled UI output → **Log**: Both `stream_event` and `assistant` broadcasted → **Cause**: No deduplication

Without logs, these bugs would be impossible to diagnose.

---

## 12. Quick Reference

### Message Types Summary

#### FROM CLI (CLI → Server)

| Type | When | Purpose |
|------|------|---------|
| `system/init` | Once after hooks | CLI is ready, provides session_id |
| `assistant` | After LLM responds | Complete LLM response with tool calls |
| `result` | After turn complete | Turn complete, provides cost/usage |
| `stream_event` | During generation (with --verbose) | Token-by-token streaming |
| `control_request` | Before restricted tool | Permission request for tool |
| `keep_alive` | Every ~30s | Heartbeat to keep connection alive |
| `tool_progress` | During long tool execution | Progress indicator |

#### TO CLI (Server → CLI)

| Type | When | Purpose |
|------|------|---------|
| `user` | Start of turn | Send prompt to LLM |
| `control_response` | After control_request | Approve/deny tool permission |

### Critical Field Paths

```typescript
// control_request - fields are NESTED under `request`
msg.request.tool_name   // ✅ CORRECT
msg.tool_name           // ❌ WRONG (undefined)

// user message - must have nested `message` object
{ type: "user", message: { role: "user", content: "..." } }  // ✅ CORRECT
{ type: "user", content: "..." }                              // ❌ WRONG (TypeError)

// control_response - triple nested
{
  type: "control_response",
  response: {                    // Level 1
    subtype: "success",
    request_id: "...",
    response: {                  // Level 2
      behavior: "allow"          // Level 3
    }
  }
}
```

### Connection Timing

```
0s   → Spawn CLI process
1-5s → WebSocket open (mark as "connected" HERE)
5-15s+ → system/init arrives (mark as "ready" here)
```

### Tool Detection Layers

1. `assistant` message content blocks (most reliable)
2. `stream_event` `content_block_start` (early signal)
3. Periodic activity ticker (fallback)

### Helper Functions

```typescript
// User message
function makeUserMessage(content: string, sessionId = "") {
  return {
    type: "user",
    message: { role: "user", content },
    parent_tool_use_id: null,
    session_id: sessionId
  };
}

// Control response
function makeControlResponse(requestId: string, allow: boolean) {
  return {
    type: "control_response",
    response: {
      subtype: "success",
      request_id: requestId,
      response: { behavior: allow ? "allow" : "deny" }
    }
  };
}
```

### CLI Spawn Command

```bash
claude --sdk-url ws://localhost:PORT/ws/cli/SESSION/ROLE \
       --print \
       --output-format stream-json \
       --input-format stream-json \
       --verbose \
       --allowedTools Read Grep Glob Write Edit Bash \
       -p ""
```

### Environment Setup

```typescript
const env = { ...process.env };
delete env.CLAUDECODE;  // CRITICAL: prevents exit code 1
Bun.spawn(['claude', ...], { env });
```

---

## Appendix A: Complete Message Flow Example

Here's a complete example of a typical session:

### 1. CLI Connects (WebSocket opens)

```
← (empty frame, WebSocket connection established)
```

Your handler:
```typescript
ws.on('open', () => {
  markAgentAsConnected();  // Do this immediately
});
```

### 2. CLI Sends system/init

```json
← {"type":"system","subtype":"init","session_id":"abc-123","tools":["Read","Write"],"model":"claude-sonnet-4-5-20250929"}
```

### 3. Server Sends First Prompt

```json
→ {"type":"user","message":{"role":"user","content":"Write a function isPrime(n)"},"parent_tool_use_id":null,"session_id":""}
```

### 4. CLI Streams Response (with --verbose)

```json
← {"type":"stream_event","event_type":"content_block_start","data":{"index":0,"content_block":{"type":"text","text":""}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":0,"delta":{"type":"text_delta","text":"I'll "}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":0,"delta":{"type":"text_delta","text":"create "}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":0,"delta":{"type":"text_delta","text":"that function."}}}
← {"type":"stream_event","event_type":"content_block_stop","data":{"index":0}}
← {"type":"stream_event","event_type":"content_block_start","data":{"index":1,"content_block":{"type":"tool_use","id":"toolu_01XYZ","name":"Write","input":{}}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":1,"delta":{"type":"input_json_delta","partial_json":"{\"file"}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":1,"delta":{"type":"input_json_delta","partial_json":"_path\":\""}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":1,"delta":{"type":"input_json_delta","partial_json":"/prime.ts\""}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":1,"delta":{"type":"input_json_delta","partial_json":",\"content"}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":1,"delta":{"type":"input_json_delta","partial_json":"\":\"export"}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":1,"delta":{"type":"input_json_delta","partial_json":" function"}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":1,"delta":{"type":"input_json_delta","partial_json":" isPrime(n)...\""}}}
← {"type":"stream_event","event_type":"content_block_delta","data":{"index":1,"delta":{"type":"input_json_delta","partial_json":"}"}}}
← {"type":"stream_event","event_type":"content_block_stop","data":{"index":1}}
```

### 5. CLI Sends Complete assistant Message

```json
← {"type":"assistant","message":{"id":"msg_01ABC","role":"assistant","content":[{"type":"text","text":"I'll create that function."},{"type":"tool_use","id":"toolu_01XYZ","name":"Write","input":{"file_path":"/prime.ts","content":"export function isPrime(n) { ... }"}}],"stop_reason":"tool_use","usage":{"input_tokens":500,"output_tokens":120}},"session_id":"abc-123"}
```

### 6. CLI Executes Tool (auto-approved via --allowedTools)

```
(No control_request sent, tool executes internally)
```

### 7. CLI Sends result

```json
← {"type":"result","subtype":"success","result":"Created prime checker","duration_ms":5000,"cost_usd":0.008,"total_cost_usd":0.008,"context_used_percent":12,"usage":{"input_tokens":500,"output_tokens":120},"session_id":"abc-123"}
```

### 8. Server Sends Next Prompt

```json
→ {"type":"user","message":{"role":"user","content":"Add error handling"},"parent_tool_use_id":null,"session_id":"abc-123"}
```

(Loop continues...)

---

## Appendix B: Debugging Checklist

When things aren't working:

### CLI won't connect
- [ ] Is WebSocket server listening before spawning CLI?
- [ ] Is `--sdk-url` correctly formatted (`ws://host:port/path`)?
- [ ] Is `CLAUDECODE` environment variable unset?
- [ ] Check CLI stdout/stderr for error messages

### CLI connects but no messages
- [ ] Is `--print` flag present?
- [ ] Is `--output-format stream-json` present?
- [ ] Check session logs for incoming messages
- [ ] Wait 15+ seconds for session-start hooks to complete

### CLI crashes on first message
- [ ] Is user message properly nested? (`message.role` must exist)
- [ ] Is `session_id` field present (even if empty string)?
- [ ] Is `parent_tool_use_id` field present?

### Permission requests timing out
- [ ] Are you accessing `msg.request.tool_name` (not `msg.tool_name`)?
- [ ] Is control_response triple-nested correctly?
- [ ] Is `request_id` matching exactly?
- [ ] Check session logs for response format

### Duplicate text in UI
- [ ] Are you broadcasting both stream_event deltas AND assistant text?
- [ ] Use stream_event for UI, assistant for server processing only

### Missing tool activity
- [ ] Are tools in `--allowedTools`? (no control_request for these)
- [ ] Are you parsing assistant message content blocks?
- [ ] Do you have a fallback activity ticker?

### Enable verbose logging
```typescript
// Log every incoming message
ws.on('message', (raw) => {
  console.log('← CLI:', raw.toString());
});

// Log every outgoing message
const originalSend = ws.send.bind(ws);
ws.send = (data) => {
  console.log('→ CLI:', data.toString());
  return originalSend(data);
};
```

---

## Document History

- **2026-02-12**: Initial version (Claude Code CLI 2.1.39)
- Reverse-engineered from working implementation
- Validated through 13 bug fixes
- 900+ lines of complete protocol documentation

---

**END OF DOCUMENT**
