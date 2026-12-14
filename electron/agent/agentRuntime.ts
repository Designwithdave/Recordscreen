/**
 * In-app agent — runs in the Electron main process.
 *
 * Tools come from the same MCP server that outside AI apps use
 * (electron/mcp/server.ts), connected in-process through an in-memory
 * transport. So the agent and Claude Desktop/Code always see the same tools,
 * and the HTTP server does not need to be switched on for the agent to work.
 *
 * The renderer gets a stream of AgentEvents on "agent:event" and builds the
 * chat from them; the model-facing history lives here.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { app } from "electron";
import { buildMcpServer } from "../mcp/server";
import {
  callModel,
  cleanSchema,
  listModels,
  PROVIDER_PRESETS,
  type AgentMessage,
  type ModelConfig,
  type ToolCall,
  type ToolResult,
  type ToolSpec,
} from "./providers";
import { getModelConfig, shouldConfirmActions, type AgentSettingsUpdate } from "./settings";

export type AgentEvent =
  | { type: "status"; running: boolean }
  | { type: "assistant"; text: string }
  | { type: "tool_call"; callId: string; name: string; title: string; args: Record<string, unknown> }
  | { type: "tool_result"; callId: string; ok: boolean; summary: string; image?: string }
  | { type: "confirm"; confirmId: string; name: string; title: string; args: Record<string, unknown> }
  | { type: "error"; message: string }
  | { type: "done"; steps: number };

const MAX_STEPS = 25;
/** Tools that capture the screen or start a recording ask first (when enabled in settings). */
const CONFIRM_TOOLS = new Set(["start_recording", "take_screenshot"]);

let history: AgentMessage[] = [];
let running: AbortController | null = null;
let emit: (event: AgentEvent) => void = () => {};
const pendingConfirms = new Map<string, (approved: boolean) => void>();

let client: Client | null = null;
let toolTitles = new Map<string, string>();
let toolSpecs: ToolSpec[] | null = null;

export function setAgentEventSink(sink: (event: AgentEvent) => void): void {
  emit = sink;
}

async function getClient(): Promise<Client> {
  if (client) return client;
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = buildMcpServer();
  await server.connect(serverTransport);
  const c = new Client({ name: "screenrec-agent", version: app.getVersion() });
  await c.connect(clientTransport);
  client = c;
  return c;
}

async function getTools(): Promise<ToolSpec[]> {
  if (toolSpecs) return toolSpecs;
  const c = await getClient();
  const { tools } = await c.listTools();
  toolTitles = new Map(tools.map((t) => [t.name, t.title ?? t.annotations?.title ?? t.name]));
  toolSpecs = tools.map((t) => ({
    name: t.name,
    description: t.description ?? t.title ?? t.name,
    parameters: cleanSchema(t.inputSchema),
  }));
  return toolSpecs;
}

function systemPrompt(cfg: ModelConfig): string {
  return [
    "You are the assistant built into ScreenRec, a desktop screen recorder and video editor.",
    "You operate the app for the user through tools. Do what they ask with as few steps as needed, then reply in one or two short sentences saying what you did and anything they must do next.",
    "",
    "How the app works:",
    "- It has two main screens: the recorder (pick a screen or window, record) and the editor (style, zoom, cursor, captions, export). Call get_app_state when you need to know which one is open.",
    "- Recording tools (start_recording, stop_recording, …) need the recorder screen. If the editor is open, call open_recorder first.",
    "- When a recording stops, the app opens it in the editor automatically. Editor tools (editor_*) then work on it.",
    "- Exporting: editor_open_export opens the export dialog; the user picks the format and clicks Export.",
    "- Recording captures the user's real screen. Only start one when the user asked for it. For a timed recording, call start_recording, then wait, then stop_recording. If no length was given, leave it running and tell the user to ask you to stop.",
    "",
    "Rules: never invent file paths or results; report tool errors plainly and suggest a fix. Keep replies short; no markdown headings.",
    `Platform: ${process.platform}. Date: ${new Date().toISOString().slice(0, 10)}. Model: ${cfg.model} via ${PROVIDER_PRESETS[cfg.provider].label}.`,
  ].join("\n");
}

/** Keep only the newest screenshot in the context; older ones become a note. */
function withoutOldImages(messages: AgentMessage[]): AgentMessage[] {
  let seenImage = false;
  const out = [...messages];
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role !== "tool" || !m.results.some((r) => r.images.length)) continue;
    if (!seenImage) {
      seenImage = true;
      continue;
    }
    out[i] = {
      role: "tool",
      results: m.results.map((r) => (r.images.length ? { ...r, images: [], text: `${r.text}\n(older screenshot removed)` } : r)),
    };
  }
  return out;
}

function summarize(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > 220 ? `${oneLine.slice(0, 217)}…` : oneLine;
}

async function askToConfirm(call: ToolCall, signal: AbortSignal): Promise<boolean> {
  const confirmId = `${call.id}-confirm`;
  emit({ type: "confirm", confirmId, name: call.name, title: toolTitles.get(call.name) ?? call.name, args: call.args });
  return new Promise<boolean>((resolve) => {
    const finish = (approved: boolean) => {
      pendingConfirms.delete(confirmId);
      signal.removeEventListener("abort", onAbort);
      resolve(approved);
    };
    const onAbort = () => finish(false);
    signal.addEventListener("abort", onAbort);
    pendingConfirms.set(confirmId, finish);
  });
}

export function answerConfirm(confirmId: string, approved: boolean): void {
  pendingConfirms.get(confirmId)?.(approved);
}

async function runTool(call: ToolCall, signal: AbortSignal): Promise<ToolResult> {
  const title = toolTitles.get(call.name) ?? call.name;
  emit({ type: "tool_call", callId: call.id, name: call.name, title, args: call.args });

  if (CONFIRM_TOOLS.has(call.name) && shouldConfirmActions()) {
    const approved = await askToConfirm(call, signal);
    if (!approved) {
      const text = "The user declined this action.";
      emit({ type: "tool_result", callId: call.id, ok: false, summary: "Declined" });
      return { id: call.id, name: call.name, text, images: [], isError: true };
    }
  }

  try {
    const c = await getClient();
    const result = await c.callTool({ name: call.name, arguments: call.args }, undefined, { timeout: 15 * 60_000, signal });
    const parts = (result.content ?? []) as Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
    const text = parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n");
    const images = parts
      .filter((p) => p.type === "image" && p.data)
      .map((p) => ({ mimeType: p.mimeType ?? "image/png", data: p.data! }));
    const isError = Boolean(result.isError);
    emit({
      type: "tool_result",
      callId: call.id,
      ok: !isError,
      summary: summarize(text) || (images.length ? "Screenshot taken" : "Done"),
      image: images[0] ? `data:${images[0].mimeType};base64,${images[0].data}` : undefined,
    });
    return { id: call.id, name: call.name, text, images, isError };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    emit({ type: "tool_result", callId: call.id, ok: false, summary: message });
    return { id: call.id, name: call.name, text: message, images: [], isError: true };
  }
}

export function isAgentRunning(): boolean {
  return running !== null;
}

export async function sendAgentMessage(text: string): Promise<void> {
  if (running) throw new Error("The agent is still working. Stop it first.");
  const trimmed = text.trim();
  if (!trimmed) return;

  const controller = new AbortController();
  running = controller;
  emit({ type: "status", running: true });
  history.push({ role: "user", text: trimmed });

  let steps = 0;
  try {
    const cfg = getModelConfig();
    if (PROVIDER_PRESETS[cfg.provider].needsKey && !cfg.apiKey) {
      throw new Error(`Add your ${PROVIDER_PRESETS[cfg.provider].label} API key in Agent settings.`);
    }
    const tools = await getTools();

    while (steps < MAX_STEPS) {
      steps += 1;
      const turn = await callModel(cfg, systemPrompt(cfg), withoutOldImages(history), tools, controller.signal);
      history.push({ role: "assistant", text: turn.text, toolCalls: turn.toolCalls });
      if (turn.text) emit({ type: "assistant", text: turn.text });
      if (turn.toolCalls.length === 0) break;

      const results: ToolResult[] = [];
      for (const call of turn.toolCalls) {
        if (controller.signal.aborted) break;
        results.push(await runTool(call, controller.signal));
      }
      // Every tool call needs a result, even when stopped part-way.
      for (const call of turn.toolCalls.slice(results.length)) {
        results.push({ id: call.id, name: call.name, text: "Stopped by the user.", images: [], isError: true });
      }
      history.push({ role: "tool", results });
      if (controller.signal.aborted) break;
    }

    if (steps >= MAX_STEPS) emit({ type: "error", message: `Stopped after ${MAX_STEPS} steps. Ask again to continue.` });
  } catch (error) {
    if ((error as Error).name !== "AbortError" && !controller.signal.aborted) {
      emit({ type: "error", message: error instanceof Error ? error.message : String(error) });
      // Drop a dangling user turn so the next message starts cleanly.
      if (history[history.length - 1]?.role === "user") history.pop();
    }
  } finally {
    // If stopped mid-turn, make sure the history ends in a valid state.
    const last = history[history.length - 1];
    if (last?.role === "assistant" && last.toolCalls.length) {
      history.push({
        role: "tool",
        results: last.toolCalls.map((c) => ({ id: c.id, name: c.name, text: "Stopped by the user.", images: [], isError: true })),
      });
    }
    running = null;
    emit({ type: "done", steps });
    emit({ type: "status", running: false });
  }
}

export function stopAgent(): void {
  running?.abort();
  for (const finish of Array.from(pendingConfirms.values())) finish(false);
}

export function resetAgentConversation(): void {
  stopAgent();
  history = [];
}

/** Settings "Test" button: one tiny call with the given (unsaved) settings. */
export async function testAgentConnection(update: AgentSettingsUpdate): Promise<{ ok: boolean; message: string }> {
  try {
    const cfg = getModelConfig(update);
    if (PROVIDER_PRESETS[cfg.provider].needsKey && !cfg.apiKey) return { ok: false, message: "Enter an API key first." };
    const turn = await callModel(
      cfg,
      "Reply with the single word OK.",
      [{ role: "user", text: "ping" }],
      [{ name: "noop", description: "Does nothing.", parameters: { type: "object", properties: {} } }],
      AbortSignal.timeout(30000)
    );
    return { ok: true, message: `Connected to ${cfg.model}${turn.text ? `: “${summarize(turn.text).slice(0, 40)}”` : ""}` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function listAgentModels(update: AgentSettingsUpdate): Promise<{ ok: boolean; models: string[]; message?: string }> {
  try {
    const cfg = getModelConfig(update);
    return { ok: true, models: await listModels(cfg) };
  } catch (error) {
    return { ok: false, models: [], message: error instanceof Error ? error.message : String(error) };
  }
}

/** Test hook: inspect the model-facing history. */
export function getAgentHistoryForTests(): AgentMessage[] {
  return history;
}
