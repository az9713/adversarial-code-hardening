import type { ServerWebSocket } from "bun";

// ─── WebSocket Socket Data ───────────────────────────────────────────────────

export interface CLISocketData {
  kind: "cli";
  sessionId: string;
  role: AgentRole;
}

export interface BrowserSocketData {
  kind: "browser";
}

export type SocketData = CLISocketData | BrowserSocketData;

// ─── Agent Roles ─────────────────────────────────────────────────────────────

export type AgentRole = "builder" | "attacker";

// ─── Session State Machine ───────────────────────────────────────────────────

export type SessionPhase =
  | "IDLE"
  | "SPAWNING"
  | "BUILDER_ACTIVE"
  | "BUILDER_COUNTDOWN"
  | "ATTACKER_ACTIVE"
  | "ATTACKER_COUNTDOWN"
  | "EXTRACTING"
  | "WAITING_FOR_REFEREE"
  | "COMPLETE"
  | "ERROR";

export type WaitReason =
  | "builder_question"
  | "attacker_question"
  | "convergence"
  | "timeout"
  | "error"
  | "permission"
  | "paused";

// ─── NDJSON Messages FROM Claude CLI ─────────────────────────────────────────

export interface CLISystemInitMessage {
  type: "system";
  subtype: "init";
  session_id: string;
  tools?: string[];
  model?: string;
  permission_mode?: string;
}

export interface CLISystemStatusMessage {
  type: "system";
  subtype: string;
  [key: string]: unknown;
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
  subtype: string;
  session_id: string;
  result?: string;
  is_error?: boolean;
  duration_ms?: number;
  duration_api_ms?: number;
  num_turns?: number;
  cost_usd?: number;
  total_cost_usd?: number;
  usage?: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  context_used_percent?: number;
}

export interface CLIStreamEvent {
  type: "stream_event";
  event_type: string;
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

export type CLIMessage =
  | CLISystemInitMessage
  | CLISystemStatusMessage
  | CLIAssistantMessage
  | CLIResultMessage
  | CLIStreamEvent
  | CLIControlRequest
  | CLIKeepAlive;

// ─── NDJSON Messages TO Claude CLI ───────────────────────────────────────────

export interface CLIUserMessage {
  type: "user";
  message: {
    role: "user";
    content: string;
  };
  parent_tool_use_id: null;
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

// ─── Session Data ────────────────────────────────────────────────────────────

export interface AgentState {
  role: AgentRole;
  connected: boolean;
  cliSessionId: string | null;
  pid: number | null;
  messages: AgentMessage[];
  streamingText: string;
  contextUsedPercent: number;
  costUsd: number;
  toolCalls: number;
  currentActivity: string;
  currentDetail: string;
  turnStartedAt: number;
}

export interface AgentMessage {
  round: number;
  role: AgentRole;
  text: string;
  codeBlocks: string[];
  timestamp: number;
}

export interface HardenSession {
  id: string;
  phase: SessionPhase;
  waitReason: WaitReason | null;
  stateSeqNum: number;
  round: number;
  initialPrompt: string;
  builder: AgentState;
  attacker: AgentState;
  latestBuilderCode: string[];
  latestAttackerCode: string[];
  totalCostUsd: number;
  countdownRemaining: number;
  queuedRefereeMessages: string[];
  pendingPermission: PendingPermission | null;
  errorMessage: string | null;
  createdAt: number;
}

export interface PendingPermission {
  requestId: string;
  role: AgentRole;
  toolName: string;
  toolInput: unknown;
}

// ─── Browser → Server Messages ───────────────────────────────────────────────

export type RefereeMessage =
  | { type: "start_session"; prompt: string }
  | { type: "stop_session" }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "referee_message"; content: string; target: "builder" | "attacker" | "next_turn" }
  | { type: "interrupt_active" }
  | { type: "permission_response"; requestId: string; allow: boolean }
  | { type: "retry_round" }
  | { type: "continue_after_convergence" };

// ─── Server → Browser Messages ───────────────────────────────────────────────

export type SpectatorMessage =
  | { type: "session_state"; session: HardenSession }
  | { type: "stream_delta"; role: AgentRole; text: string }
  | { type: "agent_message"; message: AgentMessage }
  | { type: "round_complete"; round: number; builderCode: string[]; attackerCode: string[] }
  | { type: "phase_change"; phase: SessionPhase; waitReason: WaitReason | null; round: number }
  | { type: "countdown"; seconds: number }
  | { type: "cost_update"; builderCost: number; attackerCost: number; totalCost: number }
  | { type: "permission_request"; role: AgentRole; toolName: string; toolInput: unknown; requestId: string }
  | { type: "context_warning"; role: AgentRole; percent: number }
  | { type: "error"; message: string; canRetry: boolean }
  | { type: "report_saved"; path: string }
  | { type: "agent_activity"; role: AgentRole; activity: string; detail: string; toolCalls: number; elapsedSeconds: number };
