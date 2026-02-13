import { create } from "zustand";
import type {
  HardenSession,
  AgentMessage,
  AgentRole,
  SessionPhase,
  WaitReason,
  PendingPermission,
} from "../server/types.js";

export interface AgentActivity {
  activity: string;
  detail: string;
  toolCalls: number;
  elapsedSeconds: number;
}

export interface AppState {
  session: HardenSession | null;
  builderStreaming: string;
  attackerStreaming: string;
  connectionStatus: "disconnected" | "connecting" | "connected";
  countdownSeconds: number;
  reportPath: string | null;
  builderActivity: AgentActivity;
  attackerActivity: AgentActivity;

  // Actions
  setSession: (session: HardenSession) => void;
  setConnectionStatus: (status: "disconnected" | "connecting" | "connected") => void;
  appendStreamDelta: (role: AgentRole, text: string) => void;
  addAgentMessage: (message: AgentMessage) => void;
  setPhase: (phase: SessionPhase, waitReason: WaitReason | null, round: number) => void;
  setCountdown: (seconds: number) => void;
  updateCost: (builderCost: number, attackerCost: number, totalCost: number) => void;
  setPermissionRequest: (role: AgentRole, toolName: string, toolInput: unknown, requestId: string) => void;
  clearPermissionRequest: () => void;
  setContextWarning: (role: AgentRole, percent: number) => void;
  setError: (message: string, canRetry: boolean) => void;
  setReportPath: (path: string) => void;
  setAgentActivity: (role: AgentRole, activity: string, detail: string, toolCalls: number, elapsedSeconds: number) => void;
  clearSession: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  session: null,
  builderStreaming: "",
  attackerStreaming: "",
  connectionStatus: "disconnected",
  countdownSeconds: 0,
  reportPath: null,
  builderActivity: { activity: "", detail: "", toolCalls: 0, elapsedSeconds: 0 },
  attackerActivity: { activity: "", detail: "", toolCalls: 0, elapsedSeconds: 0 },

  setSession: (session) =>
    set({
      session,
      builderStreaming: session.builder.streamingText,
      attackerStreaming: session.attacker.streamingText,
    }),

  setConnectionStatus: (status) => set({ connectionStatus: status }),

  appendStreamDelta: (role, text) =>
    set((state) => {
      if (role === "builder") {
        return { builderStreaming: state.builderStreaming + text };
      } else {
        return { attackerStreaming: state.attackerStreaming + text };
      }
    }),

  addAgentMessage: (message) =>
    set((state) => {
      if (!state.session) return {};
      const session = { ...state.session };
      if (message.role === "builder") {
        session.builder = {
          ...session.builder,
          messages: [...session.builder.messages, message],
        };
        return { session, builderStreaming: "" };
      } else {
        session.attacker = {
          ...session.attacker,
          messages: [...session.attacker.messages, message],
        };
        return { session, attackerStreaming: "" };
      }
    }),

  setPhase: (phase, waitReason, round) =>
    set((state) => {
      if (!state.session) return {};
      return {
        session: { ...state.session, phase, waitReason, round },
        // Clear streaming on phase changes to active
        ...(phase === "BUILDER_ACTIVE" ? { builderStreaming: "" } : {}),
        ...(phase === "ATTACKER_ACTIVE" ? { attackerStreaming: "" } : {}),
      };
    }),

  setCountdown: (seconds) => set({ countdownSeconds: seconds }),

  updateCost: (builderCost, attackerCost, totalCost) =>
    set((state) => {
      if (!state.session) return {};
      return {
        session: {
          ...state.session,
          builder: { ...state.session.builder, costUsd: builderCost },
          attacker: { ...state.session.attacker, costUsd: attackerCost },
          totalCostUsd: totalCost,
        },
      };
    }),

  setPermissionRequest: (role, toolName, toolInput, requestId) =>
    set((state) => {
      if (!state.session) return {};
      return {
        session: {
          ...state.session,
          pendingPermission: { requestId, role, toolName, toolInput },
        },
      };
    }),

  clearPermissionRequest: () =>
    set((state) => {
      if (!state.session) return {};
      return {
        session: { ...state.session, pendingPermission: null },
      };
    }),

  setContextWarning: (role, percent) =>
    set((state) => {
      if (!state.session) return {};
      const session = { ...state.session };
      if (role === "builder") {
        session.builder = { ...session.builder, contextUsedPercent: percent };
      } else {
        session.attacker = { ...session.attacker, contextUsedPercent: percent };
      }
      return { session };
    }),

  setError: (message, canRetry) =>
    set((state) => {
      if (!state.session) return {};
      return {
        session: { ...state.session, errorMessage: message, phase: "WAITING_FOR_REFEREE" as const, waitReason: "error" as const },
      };
    }),

  setReportPath: (path) => set({ reportPath: path }),

  setAgentActivity: (role, activity, detail, toolCalls, elapsedSeconds) =>
    set((state) => {
      if (role === "builder") {
        return { builderActivity: { activity, detail, toolCalls, elapsedSeconds } };
      } else {
        return { attackerActivity: { activity, detail, toolCalls, elapsedSeconds } };
      }
    }),

  clearSession: () =>
    set({
      session: null,
      builderStreaming: "",
      attackerStreaming: "",
      countdownSeconds: 0,
      reportPath: null,
      builderActivity: { activity: "", detail: "", toolCalls: 0, elapsedSeconds: 0 },
      attackerActivity: { activity: "", detail: "", toolCalls: 0, elapsedSeconds: 0 },
    }),
}));
