import type { AgentRole } from "./types.js";

export interface LaunchOptions {
  sessionId: string;
  role: AgentRole;
  port: number;
  allowedTools?: string[];
}

interface ProcessInfo {
  sessionId: string;
  role: AgentRole;
  proc: ReturnType<typeof Bun.spawn>;
  pid: number;
  connected: boolean;
  cliSessionId: string | null;
}

export class CLILauncher {
  private processes = new Map<string, ProcessInfo>();
  private onConnected: ((sessionId: string, role: AgentRole) => void) | null = null;
  private onDisconnected: ((sessionId: string, role: AgentRole, exitCode: number | null) => void) | null = null;

  setCallbacks(callbacks: {
    onConnected: (sessionId: string, role: AgentRole) => void;
    onDisconnected: (sessionId: string, role: AgentRole, exitCode: number | null) => void;
  }) {
    this.onConnected = callbacks.onConnected;
    this.onDisconnected = callbacks.onDisconnected;
  }

  launch(options: LaunchOptions): ProcessInfo {
    const { sessionId, role, port, allowedTools } = options;
    const key = `${sessionId}:${role}`;
    const sdkUrl = `ws://localhost:${port}/ws/cli/${sessionId}/${role}`;

    const args: string[] = [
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

    // Headless mode — empty prompt triggers on first user message via WS
    args.push("-p", "");

    console.log(`[cli-launcher] Spawning ${role} CLI: claude ${args.join(" ")}`);

    // Remove CLAUDECODE from child env — if set, Claude CLI refuses to start
    // ("cannot be launched inside another Claude Code session").
    const childEnv = { ...process.env };
    delete childEnv.CLAUDECODE;

    const proc = Bun.spawn(["claude", ...args], {
      cwd: process.cwd(),
      env: childEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const info: ProcessInfo = {
      sessionId,
      role,
      proc,
      pid: proc.pid,
      connected: false,
      cliSessionId: null,
    };

    this.processes.set(key, info);

    // Monitor stderr for debugging
    this.pipeStderr(info);

    // Monitor process exit
    proc.exited.then((exitCode) => {
      console.log(`[cli-launcher] ${role} (${sessionId}) exited with code ${exitCode}`);
      this.processes.delete(key);
      this.onDisconnected?.(sessionId, role, exitCode);
    });

    return info;
  }

  markConnected(sessionId: string, role: AgentRole, cliSessionId: string) {
    const key = `${sessionId}:${role}`;
    const info = this.processes.get(key);
    if (info) {
      info.connected = true;
      info.cliSessionId = cliSessionId;
      console.log(`[cli-launcher] ${role} (${sessionId}) connected, CLI session: ${cliSessionId}`);
      this.onConnected?.(sessionId, role);
    }
  }

  kill(sessionId: string, role: AgentRole) {
    const key = `${sessionId}:${role}`;
    const info = this.processes.get(key);
    if (info) {
      console.log(`[cli-launcher] Killing ${role} (${sessionId}) pid=${info.pid}`);
      info.proc.kill();
      this.processes.delete(key);
    }
  }

  killAll(sessionId: string) {
    this.kill(sessionId, "builder");
    this.kill(sessionId, "attacker");
  }

  killEverything() {
    for (const [key, info] of this.processes) {
      console.log(`[cli-launcher] Killing ${info.role} (${info.sessionId}) pid=${info.pid}`);
      info.proc.kill();
    }
    this.processes.clear();
  }

  isConnected(sessionId: string, role: AgentRole): boolean {
    const key = `${sessionId}:${role}`;
    return this.processes.get(key)?.connected ?? false;
  }

  getPid(sessionId: string, role: AgentRole): number | null {
    const key = `${sessionId}:${role}`;
    return this.processes.get(key)?.pid ?? null;
  }

  private async pipeStderr(info: ProcessInfo) {
    const stderr = info.proc.stderr;
    if (!stderr || typeof stderr === "number") return;
    const reader = (stderr as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value);
        for (const line of text.split("\n").filter((l) => l.trim())) {
          console.log(`[${info.role} stderr] ${line}`);
        }
      }
    } catch {
      // Process ended
    }
  }
}
