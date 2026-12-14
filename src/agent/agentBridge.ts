/**
 * Renderer side of the in-app agent IPC (see electron/agent/ipc.ts).
 * Kept separate from nativeBridge so the agent can evolve on its own.
 */

export type ProviderId = "anthropic" | "openai" | "gemini" | "openrouter" | "ollama" | "lmstudio" | "custom";

export interface ProviderPreset {
  id: ProviderId;
  label: string;
  format: "anthropic" | "openai";
  defaultBaseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  supportsImages: boolean;
  keyHelpUrl?: string;
  note?: string;
}

export interface AgentSettingsView {
  provider: ProviderId;
  model: string;
  baseUrl: string;
  hasKey: boolean;
  keysSaved: ProviderId[];
  encryptionAvailable: boolean;
  confirmActions: boolean;
  presets: Record<ProviderId, ProviderPreset>;
}

export interface AgentSettingsUpdate {
  provider?: ProviderId;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  confirmActions?: boolean;
}

export type AgentEvent =
  | { type: "status"; running: boolean }
  | { type: "assistant"; text: string }
  | { type: "tool_call"; callId: string; name: string; title: string; args: Record<string, unknown> }
  | { type: "tool_result"; callId: string; ok: boolean; summary: string; image?: string }
  | { type: "confirm"; confirmId: string; name: string; title: string; args: Record<string, unknown> }
  | { type: "error"; message: string }
  | { type: "done"; steps: number };

export interface AppCommandRequest {
  requestId: string;
  name: string;
  args: Record<string, unknown>;
}

interface AgentElectronBridge {
  agentGetSettings(): Promise<AgentSettingsView>;
  agentUpdateSettings(update: AgentSettingsUpdate): Promise<AgentSettingsView>;
  agentTest(update: AgentSettingsUpdate): Promise<{ ok: boolean; message: string }>;
  agentListModels(update: AgentSettingsUpdate): Promise<{ ok: boolean; models: string[]; message?: string }>;
  agentSend(text: string): Promise<{ ok: boolean; error?: string }>;
  agentStop(): Promise<boolean>;
  agentReset(): Promise<boolean>;
  agentConfirm(confirmId: string, approved: boolean): Promise<boolean>;
  agentIsRunning(): Promise<boolean>;
  onAgentEvent(cb: (event: AgentEvent) => void): void;
  offAgentEvent(cb: (event: AgentEvent) => void): void;
  onAgentAppCommand(cb: (request: AppCommandRequest) => void): void;
  offAgentAppCommand(cb: (request: AppCommandRequest) => void): void;
  agentAppResult(payload: { requestId: string; ok: boolean; result?: unknown; error?: string }): void;
}

function bridge(): AgentElectronBridge | null {
  const candidate = (window as unknown as { electronBridge?: Partial<AgentElectronBridge> }).electronBridge;
  return candidate && typeof candidate.agentSend === "function" ? (candidate as AgentElectronBridge) : null;
}

/** False in the browser preview: the agent needs the desktop app (keys stay in the main process). */
export function isAgentAvailable(): boolean {
  return bridge() !== null;
}

function need(): AgentElectronBridge {
  const b = bridge();
  if (!b) throw new Error("The AI agent is available in the ScreenRec desktop app.");
  return b;
}

export const agentBridge = {
  getSettings: () => need().agentGetSettings(),
  updateSettings: (update: AgentSettingsUpdate) => need().agentUpdateSettings(update),
  test: (update: AgentSettingsUpdate) => need().agentTest(update),
  listModels: (update: AgentSettingsUpdate) => need().agentListModels(update),
  send: (text: string) => need().agentSend(text),
  stop: () => need().agentStop(),
  reset: () => need().agentReset(),
  confirm: (confirmId: string, approved: boolean) => need().agentConfirm(confirmId, approved),
  isRunning: () => need().agentIsRunning(),
  onEvent: (cb: (event: AgentEvent) => void) => bridge()?.onAgentEvent(cb),
  offEvent: (cb: (event: AgentEvent) => void) => bridge()?.offAgentEvent(cb),
  onAppCommand: (cb: (request: AppCommandRequest) => void) => bridge()?.onAgentAppCommand(cb),
  offAppCommand: (cb: (request: AppCommandRequest) => void) => bridge()?.offAgentAppCommand(cb),
  appResult: (payload: { requestId: string; ok: boolean; result?: unknown; error?: string }) => bridge()?.agentAppResult(payload),
};
