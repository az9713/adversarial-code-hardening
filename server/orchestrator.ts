import type {
  AgentRole,
  AgentState,
  AgentMessage,
  CLIAssistantMessage,
  CLIControlRequest,
  CLIMessage,
  CLIOutgoingMessage,
  CLIResultMessage,
  HardenSession,
  PendingPermission,
  RefereeMessage,
  SessionPhase,
  SpectatorMessage,
  WaitReason,
} from "./types.js";
import { CLILauncher } from "./cli-launcher.js";
import { WSBridge } from "./ws-bridge.js";
import {
  BUILDER_SYSTEM_PROMPT,
  ATTACKER_SYSTEM_PROMPT,
  buildBuilderPrompt,
  buildAttackerPrompt,
} from "./prompts.js";
import { generateHtmlReport, saveReport } from "./report-generator.js";
import { mkdir } from "node:fs/promises";

const COUNTDOWN_SECONDS = 3;
const TURN_TIMEOUT_MS = 300_000;
const CONNECTION_TIMEOUT_MS = 30_000;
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

function extractCodeBlocks(text: string): string[] {
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  const re = new RegExp(CODE_BLOCK_RE.source, "g");
  while ((match = re.exec(text)) !== null) {
    blocks.push(match[1].trim());
  }
  return blocks;
}

function createAgentState(role: AgentRole): AgentState {
  return {
    role,
    connected: false,
    cliSessionId: null,
    pid: null,
    messages: [],
    streamingText: "",
    contextUsedPercent: 0,
    costUsd: 0,
    toolCalls: 0,
    currentActivity: "",
    currentDetail: "",
    turnStartedAt: 0,
  };
}

const TOOL_LABELS: Record<string, string> = {
  Read: "Reading file",
  Grep: "Searching code",
  Glob: "Finding files",
  Write: "Writing file",
  Edit: "Editing file",
  Bash: "Running command",
  WebSearch: "Searching web",
  TodoRead: "Reading todos",
  TodoWrite: "Writing todos",
};

function extractToolDetail(toolName: string, input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const inp = input as Record<string, unknown>;
  switch (toolName) {
    case "Read":
      return typeof inp.file_path === "string" ? inp.file_path : "";
    case "Write":
      return typeof inp.file_path === "string" ? inp.file_path : "";
    case "Edit":
      return typeof inp.file_path === "string" ? inp.file_path : "";
    case "Grep": {
      const pattern = typeof inp.pattern === "string" ? `"${inp.pattern}"` : "";
      const path = typeof inp.path === "string" ? ` in ${inp.path}` : "";
      return pattern + path;
    }
    case "Glob":
      return typeof inp.pattern === "string" ? inp.pattern : "";
    case "Bash": {
      const cmd = typeof inp.command === "string" ? inp.command : "";
      return cmd.length > 60 ? cmd.substring(0, 60) + "..." : cmd;
    }
    default:
      return "";
  }
}

export class Orchestrator {
  private session: HardenSession | null = null;
  private launcher: CLILauncher;
  private bridge: WSBridge;
  private port: number;

  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private activityTimer: ReturnType<typeof setInterval> | null = null;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private connectionTimer: ReturnType<typeof setTimeout> | null = null;
  private turnTimerPaused = false;
  private turnTimerRemaining = TURN_TIMEOUT_MS;

  private builderConnected = false;
  private attackerConnected = false;

  // Session logging
  private logStreams: { builder: Bun.FileSink | null; attacker: Bun.FileSink | null } = {
    builder: null,
    attacker: null,
  };

  // Browser disconnect cleanup
  private browserDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly BROWSER_DISCONNECT_TIMEOUT = 30_000;

  constructor(launcher: CLILauncher, bridge: WSBridge, port: number) {
    this.launcher = launcher;
    this.bridge = bridge;
    this.port = port;

    this.launcher.setCallbacks({
      onConnected: (sessionId, role) => this.handleCLIConnected(sessionId, role),
      onDisconnected: (sessionId, role, exitCode) => this.handleCLIDisconnected(sessionId, role, exitCode),
    });

    this.bridge.setHandlers({
      onCLIMessage: (role, msg) => this.handleCLIMessage(role, msg),
      onRefereeMessage: (msg) => this.handleRefereeMessage(msg),
    });
  }

  getSession(): HardenSession | null {
    return this.session;
  }

  getSessionReportHtml(): string | null {
    if (!this.session) return null;
    return generateHtmlReport(this.session);
  }

  // Called from server/index.ts when a CLI WebSocket opens
  onCLIConnect(sessionId: string, role: AgentRole) {
    this.handleCLIConnected(sessionId, role);
  }

  // ─── State Transitions ─────────────────────────────────────────────────

  private transition(phase: SessionPhase, waitReason: WaitReason | null = null) {
    if (!this.session) return;
    this.session.stateSeqNum++;
    this.session.phase = phase;
    this.session.waitReason = waitReason;
    console.log(`[orchestrator] → ${phase}${waitReason ? ` (${waitReason})` : ""} [seq=${this.session.stateSeqNum}, round=${this.session.round}]`);
    this.bridge.broadcastToBrowsers({
      type: "phase_change",
      phase,
      waitReason,
      round: this.session.round,
    });
  }

  // ─── Referee Message Handling ──────────────────────────────────────────

  private handleRefereeMessage(msg: RefereeMessage) {
    switch (msg.type) {
      case "start_session":
        this.startSession(msg.prompt);
        break;
      case "stop_session":
        this.stopSession();
        break;
      case "pause":
        this.pauseSession();
        break;
      case "resume":
        this.resumeSession();
        break;
      case "referee_message":
        this.handleRefereeInput(msg.content, msg.target);
        break;
      case "interrupt_active":
        this.interruptActive();
        break;
      case "permission_response":
        this.handlePermissionResponse(msg.requestId, msg.allow);
        break;
      case "retry_round":
        this.retryRound();
        break;
      case "continue_after_convergence":
        this.continueAfterConvergence();
        break;
    }
  }

  // ─── Session Lifecycle ─────────────────────────────────────────────────

  private startSession(prompt: string) {
    if (this.session && this.session.phase !== "IDLE" && this.session.phase !== "COMPLETE" && this.session.phase !== "ERROR") {
      console.log("[orchestrator] Session already running");
      return;
    }

    const sessionId = crypto.randomUUID();
    this.session = {
      id: sessionId,
      phase: "IDLE",
      waitReason: null,
      stateSeqNum: 0,
      round: 0,
      initialPrompt: prompt,
      builder: createAgentState("builder"),
      attacker: createAgentState("attacker"),
      latestBuilderCode: [],
      latestAttackerCode: [],
      totalCostUsd: 0,
      countdownRemaining: 0,
      queuedRefereeMessages: [],
      pendingPermission: null,
      errorMessage: null,
      createdAt: Date.now(),
    };

    this.builderConnected = false;
    this.attackerConnected = false;

    // Set up session logging
    this.setupSessionLogging(sessionId);

    this.transition("SPAWNING");

    // Spawn both CLIs
    const builderInfo = this.launcher.launch({
      sessionId,
      role: "builder",
      port: this.port,
      allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
    });
    this.session.builder.pid = builderInfo.pid;

    const attackerInfo = this.launcher.launch({
      sessionId,
      role: "attacker",
      port: this.port,
      allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
    });
    this.session.attacker.pid = attackerInfo.pid;

    // Connection timeout
    this.connectionTimer = setTimeout(() => {
      if (this.session?.phase === "SPAWNING") {
        this.handleError(`CLI connection timeout — one or both agents failed to connect within ${CONNECTION_TIMEOUT_MS / 1000}s`, true);
      }
    }, CONNECTION_TIMEOUT_MS);

    this.broadcastSessionState();
  }

  private stopSession() {
    if (!this.session) return;
    this.clearAllTimers();
    this.closeSessionLogs();
    this.launcher.killAll(this.session.id);
    this.transition("COMPLETE");
    this.broadcastSessionState();
    this.autoSaveReport();
  }

  private pauseSession() {
    if (!this.session) return;
    const phase = this.session.phase;
    if (phase === "BUILDER_COUNTDOWN" || phase === "ATTACKER_COUNTDOWN") {
      this.clearCountdown();
      this.transition("WAITING_FOR_REFEREE", "paused");
    } else if (phase === "BUILDER_ACTIVE" || phase === "ATTACKER_ACTIVE") {
      this.pauseTurnTimer();
      this.transition("WAITING_FOR_REFEREE", "paused");
    }
    this.broadcastSessionState();
  }

  private resumeSession() {
    if (!this.session || this.session.phase !== "WAITING_FOR_REFEREE") return;
    const reason = this.session.waitReason;

    if (reason === "paused") {
      // Figure out what we were doing based on round state
      if (this.session.latestBuilderCode.length > 0 && this.session.round > 0) {
        this.startAttackerTurn();
      } else {
        this.startBuilderTurn();
      }
    }
  }

  // ─── CLI Connection Handling ───────────────────────────────────────────

  private handleCLIConnected(sessionId: string, role: AgentRole) {
    if (!this.session || this.session.id !== sessionId) return;

    // Guard against duplicate calls
    if (role === "builder" && this.builderConnected) return;
    if (role === "attacker" && this.attackerConnected) return;

    if (role === "builder") {
      this.builderConnected = true;
      this.session.builder.connected = true;
    } else {
      this.attackerConnected = true;
      this.session.attacker.connected = true;
    }

    console.log(`[orchestrator] ${role} connected (builder=${this.builderConnected}, attacker=${this.attackerConnected})`);

    // Start the loop as soon as both WS connections open.
    // The CLI queues messages internally until hooks finish.
    if (this.builderConnected && this.attackerConnected && this.session.phase === "SPAWNING") {
      if (this.connectionTimer) {
        clearTimeout(this.connectionTimer);
        this.connectionTimer = null;
      }
      this.session.round = 1;
      this.startBuilderTurn();
    }

    this.broadcastSessionState();
  }

  private handleCLIDisconnected(sessionId: string, role: AgentRole, exitCode: number | null) {
    if (!this.session || this.session.id !== sessionId) return;

    if (role === "builder") this.session.builder.connected = false;
    else this.session.attacker.connected = false;

    if (this.session.phase !== "COMPLETE" && this.session.phase !== "ERROR") {
      this.handleError(`${role} process exited unexpectedly (code=${exitCode})`, true);
    }
  }

  // ─── CLI Message Handling (NDJSON) ─────────────────────────────────────

  private handleCLIMessage(role: AgentRole, msg: CLIMessage) {
    if (!this.session) return;

    // Any message from the active agent resets the turn timer — the agent is alive
    if (msg.type !== "keep_alive" && msg.type !== "system") {
      this.resetTurnTimerIfActive(role);
    }

    switch (msg.type) {
      case "system":
        if ("subtype" in msg && msg.subtype === "init") {
          const initMsg = msg as CLIMessage & { session_id: string };
          if (role === "builder") this.session.builder.cliSessionId = initMsg.session_id;
          else this.session.attacker.cliSessionId = initMsg.session_id;
          console.log(`[orchestrator] ${role} init received, cliSessionId=${initMsg.session_id}`);
        }
        break;

      case "assistant":
        this.handleAssistantMessage(role, msg);
        break;

      case "result":
        this.handleResultMessage(role, msg);
        break;

      case "stream_event":
        // Forward streaming text deltas
        if (msg.event_type === "content_block_delta" && (msg.data as any)?.delta?.text) {
          const text = (msg.data as any).delta.text;
          this.appendStreamingText(role, text);
          this.setActivity(role, "Generating response");
        }
        // Detect tool use start from stream
        if (msg.event_type === "content_block_start" && (msg.data as any)?.content_block?.type === "tool_use") {
          const block = (msg.data as any).content_block;
          if (block.name) this.broadcastToolActivity(role, block.name, block.input);
        }
        break;

      case "control_request":
        this.handleControlRequest(role, msg);
        break;

      case "keep_alive":
        // Silently consume
        break;
    }
  }

  private handleAssistantMessage(role: AgentRole, msg: CLIAssistantMessage) {
    if (!this.session) return;

    // Detect tool_use blocks for activity tracking
    for (const block of msg.message.content) {
      if (block.type === "tool_use" && block.name) {
        this.broadcastToolActivity(role, block.name, block.input);
      }
    }

    // Extract full text from content blocks
    const text = msg.message.content
      .filter((b) => b.type === "text" && b.text)
      .map((b) => b.text!)
      .join("\n");

    if (text) {
      this.setActivity(role, "Generating response");
    }

    // Update server-side streaming text (for result extraction).
    // Don't broadcast — stream_event deltas already sent incremental text to the browser.
    const agent = role === "builder" ? this.session.builder : this.session.attacker;
    agent.streamingText = text;
  }

  private handleResultMessage(role: AgentRole, msg: CLIResultMessage) {
    if (!this.session) return;
    this.clearTurnTimer();

    const agent = role === "builder" ? this.session.builder : this.session.attacker;
    const fullText = agent.streamingText;
    const codeBlocks = extractCodeBlocks(fullText);

    // Create agent message
    const agentMsg: AgentMessage = {
      round: this.session.round,
      role,
      text: fullText,
      codeBlocks,
      timestamp: Date.now(),
    };
    agent.messages.push(agentMsg);
    agent.streamingText = "";

    // Update cost + context
    if (msg.cost_usd) agent.costUsd += msg.cost_usd;
    if (msg.total_cost_usd) agent.costUsd = msg.total_cost_usd;
    if (msg.context_used_percent != null) agent.contextUsedPercent = msg.context_used_percent;
    this.session.totalCostUsd = this.session.builder.costUsd + this.session.attacker.costUsd;

    this.bridge.broadcastToBrowsers({ type: "agent_message", message: agentMsg });
    this.bridge.broadcastToBrowsers({
      type: "cost_update",
      builderCost: this.session.builder.costUsd,
      attackerCost: this.session.attacker.costUsd,
      totalCost: this.session.totalCostUsd,
    });

    // Context warnings
    if (agent.contextUsedPercent >= 80) {
      this.bridge.broadcastToBrowsers({
        type: "context_warning",
        role,
        percent: agent.contextUsedPercent,
      });
    }

    // Route based on role
    if (role === "builder") {
      this.handleBuilderResult(fullText, codeBlocks);
    } else {
      this.handleAttackerResult(fullText, codeBlocks);
    }
  }

  private handleBuilderResult(text: string, codeBlocks: string[]) {
    if (!this.session) return;

    if (codeBlocks.length === 0) {
      // Builder asked a question — pause for referee
      this.transition("WAITING_FOR_REFEREE", "builder_question");
      this.broadcastSessionState();
      return;
    }

    this.session.latestBuilderCode = codeBlocks;
    this.bridge.broadcastToBrowsers({
      type: "round_complete",
      round: this.session.round,
      builderCode: codeBlocks,
      attackerCode: this.session.latestAttackerCode,
    });

    // Start countdown before sending to attacker
    this.startCountdown("BUILDER_COUNTDOWN", () => {
      this.startAttackerTurn();
    });
  }

  private looksLikeConvergence(text: string): boolean {
    // No code blocks AND text matches convergence patterns
    const hasCode = CODE_BLOCK_RE.test(text);
    if (hasCode) return false;
    return CONVERGENCE_PATTERNS.some((re) => re.test(text));
  }

  private handleAttackerResult(text: string, codeBlocks: string[]) {
    if (!this.session) return;

    // Check for convergence — explicit marker or heuristic patterns
    if (this.looksLikeConvergence(text)) {
      this.transition("WAITING_FOR_REFEREE", "convergence");
      this.broadcastSessionState();
      return;
    }

    if (codeBlocks.length === 0) {
      // Attacker produced text but no code and no convergence signal — treat as question
      this.transition("WAITING_FOR_REFEREE", "attacker_question");
      this.broadcastSessionState();
      return;
    }

    this.session.latestAttackerCode = codeBlocks;
    this.bridge.broadcastToBrowsers({
      type: "round_complete",
      round: this.session.round,
      builderCode: this.session.latestBuilderCode,
      attackerCode: codeBlocks,
    });

    // Start countdown before sending to builder
    this.startCountdown("ATTACKER_COUNTDOWN", () => {
      this.session!.round++;
      this.startBuilderTurn();
    });
  }

  // ─── Turn Management ───────────────────────────────────────────────────

  private startBuilderTurn() {
    if (!this.session) return;

    this.transition("BUILDER_ACTIVE");
    this.session.builder.streamingText = "";
    this.session.builder.turnStartedAt = Date.now();
    this.session.builder.currentActivity = "";
    this.session.builder.currentDetail = "";
    this.startActivityTicker("builder");

    // Construct prompt
    const refereeNote = this.consumeQueuedMessages();
    let prompt: string;

    if (this.session.round === 1) {
      prompt = buildBuilderPrompt(1, this.session.initialPrompt, undefined, refereeNote);
    } else {
      const attackerOutput = this.session.attacker.messages
        .filter((m) => m.round === this.session!.round - 1)
        .map((m) => m.text)
        .join("\n\n");
      prompt = buildBuilderPrompt(this.session.round, this.session.initialPrompt, attackerOutput, refereeNote);
    }

    // Send to builder
    this.bridge.sendToCLI(this.session.id, "builder", this.makeUserMessage(prompt));

    this.startTurnTimer("builder");
    this.broadcastSessionState();
  }

  private startAttackerTurn() {
    if (!this.session) return;

    this.transition("ATTACKER_ACTIVE");
    this.session.attacker.streamingText = "";
    this.session.attacker.turnStartedAt = Date.now();
    this.session.attacker.currentActivity = "";
    this.session.attacker.currentDetail = "";
    this.startActivityTicker("attacker");

    const refereeNote = this.consumeQueuedMessages();
    const builderCode = this.session.latestBuilderCode.join("\n\n---\n\n");
    const prompt = buildAttackerPrompt(builderCode, refereeNote);

    this.bridge.sendToCLI(this.session.id, "attacker", this.makeUserMessage(prompt));

    this.startTurnTimer("attacker");
    this.broadcastSessionState();
  }

  // ─── Permission Handling ───────────────────────────────────────────────

  private handleControlRequest(role: AgentRole, msg: CLIControlRequest) {
    if (!this.session) return;

    const req = msg.request;
    if (req.subtype === "can_use_tool" && req.tool_name) {
      // Track tool activity
      this.broadcastToolActivity(role, req.tool_name, req.input);

      // Auto-approve safe tools
      if (SAFE_TOOLS.has(req.tool_name)) {
        this.bridge.sendToCLI(this.session.id, role, this.makeControlResponse(msg.request_id, true));
        return;
      }

      // Forward risky tools to referee
      this.pauseTurnTimer();
      this.session.pendingPermission = {
        requestId: msg.request_id,
        role,
        toolName: req.tool_name,
        toolInput: req.input,
      };

      this.bridge.broadcastToBrowsers({
        type: "permission_request",
        role,
        toolName: req.tool_name,
        toolInput: req.input,
        requestId: msg.request_id,
      });
    }
  }

  private handlePermissionResponse(requestId: string, allow: boolean) {
    if (!this.session?.pendingPermission) return;
    if (this.session.pendingPermission.requestId !== requestId) return;

    const { role } = this.session.pendingPermission;
    this.bridge.sendToCLI(this.session.id, role, this.makeControlResponse(requestId, allow));

    this.session.pendingPermission = null;
    this.resumeTurnTimer();
  }

  // ─── Referee Interactions ──────────────────────────────────────────────

  private handleRefereeInput(content: string, target: "builder" | "attacker" | "next_turn") {
    if (!this.session) return;

    if (target === "next_turn") {
      this.session.queuedRefereeMessages.push(content);
      this.broadcastSessionState();
      return;
    }

    // If we're waiting for referee (question from agent), send directly
    if (this.session.phase === "WAITING_FOR_REFEREE") {
      const waitReason = this.session.waitReason;
      if (
        (waitReason === "builder_question" && target === "builder") ||
        (waitReason === "attacker_question" && target === "attacker")
      ) {
        this.bridge.sendToCLI(this.session.id, target, this.makeUserMessage(content));
        if (target === "builder") {
          this.transition("BUILDER_ACTIVE");
          this.startTurnTimer("builder");
        } else {
          this.transition("ATTACKER_ACTIVE");
          this.startTurnTimer("attacker");
        }
        this.broadcastSessionState();
        return;
      }
    }

    // Otherwise queue for next turn
    this.session.queuedRefereeMessages.push(content);
    this.broadcastSessionState();
  }

  private interruptActive() {
    if (!this.session) return;
    // Queue an interrupt — for now just pause
    this.pauseSession();
  }

  private retryRound() {
    if (!this.session || this.session.phase !== "WAITING_FOR_REFEREE") return;

    const reason = this.session.waitReason;
    if (reason === "timeout" || reason === "error") {
      // Determine which agent to retry
      const lastPhase = this.session.builder.messages.length > this.session.attacker.messages.length
        ? "builder" : "attacker";
      if (lastPhase === "builder" || this.session.round === 1) {
        this.startBuilderTurn();
      } else {
        this.startAttackerTurn();
      }
    }
  }

  private continueAfterConvergence() {
    if (!this.session || this.session.phase !== "WAITING_FOR_REFEREE") return;
    if (this.session.waitReason !== "convergence") return;
    this.session.round++;
    this.startBuilderTurn();
  }

  // ─── Timers ────────────────────────────────────────────────────────────

  private startCountdown(phase: "BUILDER_COUNTDOWN" | "ATTACKER_COUNTDOWN", onComplete: () => void) {
    if (!this.session) return;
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

  private clearCountdown() {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private startTurnTimer(role: AgentRole) {
    this.turnTimerRemaining = TURN_TIMEOUT_MS;
    this.turnTimerPaused = false;
    this.clearTurnTimer();
    this.turnTimer = setTimeout(() => {
      if (this.session && (this.session.phase === "BUILDER_ACTIVE" || this.session.phase === "ATTACKER_ACTIVE")) {
        this.handleError(`${role} timed out after ${TURN_TIMEOUT_MS / 1000}s`, true);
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
      // We don't track exact remaining ms — just restart with full timeout on resume
    }
  }

  private resumeTurnTimer() {
    if (this.turnTimerPaused) {
      this.turnTimerPaused = false;
      const activeRole = this.session?.phase === "BUILDER_ACTIVE" ? "builder" : "attacker";
      this.startTurnTimer(activeRole);
    }
  }

  private clearTurnTimer() {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
  }

  private clearAllTimers() {
    this.clearCountdown();
    this.clearTurnTimer();
    this.clearActivityTicker();
    if (this.connectionTimer) {
      clearTimeout(this.connectionTimer);
      this.connectionTimer = null;
    }
  }

  // ─── CLI Message Helpers ────────────────────────────────────────────────

  private makeUserMessage(content: string): CLIOutgoingMessage {
    return {
      type: "user",
      message: { role: "user", content },
      parent_tool_use_id: null,
      session_id: "",
    };
  }

  private makeControlResponse(requestId: string, allow: boolean): CLIOutgoingMessage {
    return {
      type: "control_response",
      response: {
        subtype: "success",
        request_id: requestId,
        response: { behavior: allow ? "allow" : "deny" },
      },
    };
  }

  // ─── Activity Tracking ─────────────────────────────────────────────────

  private getElapsed(role: AgentRole): number {
    if (!this.session) return 0;
    const agent = role === "builder" ? this.session.builder : this.session.attacker;
    if (!agent.turnStartedAt) return 0;
    return Math.round((Date.now() - agent.turnStartedAt) / 1000);
  }

  private broadcastToolActivity(role: AgentRole, toolName: string, toolInput?: unknown) {
    if (!this.session) return;
    const agent = role === "builder" ? this.session.builder : this.session.attacker;
    agent.toolCalls++;
    agent.currentActivity = TOOL_LABELS[toolName] ?? `Using ${toolName}`;
    const detail = extractToolDetail(toolName, toolInput);
    // Only update stored detail if we got a non-empty one (stream_event start has empty input)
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

  private setActivity(role: AgentRole, activity: string) {
    if (!this.session) return;
    const agent = role === "builder" ? this.session.builder : this.session.attacker;
    if (agent.currentActivity === activity) return;
    agent.currentActivity = activity;
    agent.currentDetail = "";
    this.bridge.broadcastToBrowsers({
      type: "agent_activity",
      role,
      activity,
      detail: "",
      toolCalls: agent.toolCalls,
      elapsedSeconds: this.getElapsed(role),
    });
  }

  private startActivityTicker(role: AgentRole) {
    this.clearActivityTicker();
    // Broadcast elapsed time every 3 seconds so the UI always shows progress
    this.activityTimer = setInterval(() => {
      if (!this.session) { this.clearActivityTicker(); return; }
      const agent = role === "builder" ? this.session.builder : this.session.attacker;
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

  private clearActivityTicker() {
    if (this.activityTimer) {
      clearInterval(this.activityTimer);
      this.activityTimer = null;
    }
  }

  // ─── Session Logging ─────────────────────────────────────────────────

  private setupSessionLogging(sessionId: string) {
    const logDir = "sessions/logs";
    mkdir(logDir, { recursive: true }).catch((err) =>
      console.error("[orchestrator] Failed to create log dir:", err)
    );
    const builderFile = Bun.file(`${logDir}/${sessionId}-builder.ndjson`);
    const attackerFile = Bun.file(`${logDir}/${sessionId}-attacker.ndjson`);
    this.logStreams.builder = builderFile.writer();
    this.logStreams.attacker = attackerFile.writer();
    console.log(`[orchestrator] Session logs: ${logDir}/${sessionId}-{builder,attacker}.ndjson`);

    this.bridge.setLogger((role, dir, line) => {
      const stream = this.logStreams[role];
      if (!stream) return;
      const entry = JSON.stringify({ ts: Date.now(), dir, line: JSON.parse(line) });
      stream.write(entry + "\n");
    });
  }

  private closeSessionLogs() {
    this.bridge.setLogger(null);
    for (const role of ["builder", "attacker"] as const) {
      const stream = this.logStreams[role];
      if (stream) {
        stream.flush();
        stream.end();
        this.logStreams[role] = null;
      }
    }
  }

  // ─── Helpers ───────────────────────────────────────────────────────────

  private consumeQueuedMessages(): string | undefined {
    if (!this.session || this.session.queuedRefereeMessages.length === 0) return undefined;
    const combined = this.session.queuedRefereeMessages.join("\n");
    this.session.queuedRefereeMessages = [];
    return combined;
  }

  private handleError(message: string, canRetry: boolean) {
    if (!this.session) return;
    this.clearAllTimers();
    this.closeSessionLogs();
    this.session.errorMessage = message;
    this.transition("WAITING_FOR_REFEREE", canRetry ? "error" : "error");
    this.bridge.broadcastToBrowsers({ type: "error", message, canRetry });
    this.broadcastSessionState();
  }

  private appendStreamingText(role: AgentRole, text: string) {
    if (!this.session) return;
    const agent = role === "builder" ? this.session.builder : this.session.attacker;
    agent.streamingText += text;
    this.bridge.broadcastToBrowsers({ type: "stream_delta", role, text });
  }

  broadcastSessionState() {
    if (!this.session) return;
    this.bridge.broadcastToBrowsers({ type: "session_state", session: this.session });
  }

  // ─── Browser disconnect cleanup ────────────────────────────────────────

  onBrowserConnect() {
    if (this.browserDisconnectTimer) {
      clearTimeout(this.browserDisconnectTimer);
      this.browserDisconnectTimer = null;
    }
    // Send current session state
    this.broadcastSessionState();
  }

  onBrowserDisconnect() {
    if (!this.bridge.hasBrowserConnections()) {
      this.browserDisconnectTimer = setTimeout(() => {
        console.log("[orchestrator] No browsers connected for 30s — killing CLIs");
        if (this.session && this.session.phase !== "COMPLETE") {
          this.stopSession();
        }
      }, this.BROWSER_DISCONNECT_TIMEOUT);
    }
  }

  // ─── Report ───────────────────────────────────────────────────────────

  private autoSaveReport() {
    if (!this.session) return;
    saveReport(this.session)
      .then((filepath) => {
        this.bridge.broadcastToBrowsers({ type: "report_saved", path: filepath });
      })
      .catch((err) => {
        console.error("[orchestrator] Failed to save report:", err);
      });
  }

  // ─── Shutdown ──────────────────────────────────────────────────────────

  shutdown() {
    this.clearAllTimers();
    if (this.browserDisconnectTimer) clearTimeout(this.browserDisconnectTimer);
    this.launcher.killEverything();
  }
}
