/**
 * Agent IPC — wires the agent runtime to the renderer.
 *
 * Renderer → main (invoke): agent:get-settings, agent:update-settings,
 *   agent:test, agent:list-models, agent:send, agent:stop, agent:reset,
 *   agent:confirm, agent:is-running
 * Main → renderer: agent:event (AgentEvent stream)
 *
 * Also provides runAppCommand: main → renderer request/response used by the
 * app/editor tools ("agent:app-command" → "agent:app-result").
 */

import { BrowserWindow, ipcMain } from "electron";
import {
  answerConfirm,
  isAgentRunning,
  listAgentModels,
  resetAgentConversation,
  sendAgentMessage,
  setAgentEventSink,
  stopAgent,
  testAgentConnection,
} from "./agentRuntime";
import { getAgentSettingsView, updateAgentSettings, type AgentSettingsUpdate } from "./settings";

const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
let nextRequestId = 1;

export function createAppCommandRunner(getMainWindow: () => BrowserWindow | null) {
  return (name: string, args: Record<string, unknown>, timeoutMs = 15000): Promise<unknown> => {
    const win = getMainWindow();
    if (!win || win.isDestroyed()) return Promise.reject(new Error("The ScreenRec window is closed."));
    const requestId = `cmd-${nextRequestId++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error(`The app did not answer "${name}" in time.`));
      }, timeoutMs);
      pending.set(requestId, { resolve, reject, timer });
      win.webContents.send("agent:app-command", { requestId, name, args });
    });
  };
}

export function registerAgentIpc(): void {
  ipcMain.on("agent:app-result", (_event, payload: { requestId: string; ok: boolean; result?: unknown; error?: string }) => {
    const entry = pending.get(payload?.requestId);
    if (!entry) return;
    pending.delete(payload.requestId);
    clearTimeout(entry.timer);
    if (payload.ok) entry.resolve(payload.result ?? { ok: true });
    else entry.reject(new Error(payload.error || "The command failed."));
  });

  setAgentEventSink((event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("agent:event", event);
    }
  });

  ipcMain.handle("agent:get-settings", () => getAgentSettingsView());
  ipcMain.handle("agent:update-settings", (_e, update: AgentSettingsUpdate) => updateAgentSettings(update ?? {}));
  ipcMain.handle("agent:test", (_e, update: AgentSettingsUpdate) => testAgentConnection(update ?? {}));
  ipcMain.handle("agent:list-models", (_e, update: AgentSettingsUpdate) => listAgentModels(update ?? {}));
  ipcMain.handle("agent:send", (_e, text: string) => {
    if (isAgentRunning()) return { ok: false, error: "The agent is still working." };
    // Fire and forget: progress arrives as agent:event.
    void sendAgentMessage(String(text ?? ""));
    return { ok: true };
  });
  ipcMain.handle("agent:stop", () => {
    stopAgent();
    return true;
  });
  ipcMain.handle("agent:reset", () => {
    resetAgentConversation();
    return true;
  });
  ipcMain.handle("agent:confirm", (_e, confirmId: string, approved: boolean) => {
    answerConfirm(String(confirmId), Boolean(approved));
    return true;
  });
  ipcMain.handle("agent:is-running", () => isAgentRunning());
}
