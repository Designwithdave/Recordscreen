/**
 * App/editor commands for the agent and MCP tools.
 *
 * The editor registers an EditorAgentApi while it is mounted
 * (useAgentEditorBridge). AgentHost routes "agent:app-command" requests from
 * the main process to runAppCommand() and sends the result back.
 */

import { useEffect, useRef } from "react";

export type AspectRatioChoice = "16:9" | "9:16" | "1:1" | "4:3" | "21:9" | "auto";
export type BackgroundPresetChoice = "indigo" | "rose" | "ocean" | "forest" | "neutral" | "amber";

export interface EditorAgentApi {
  getState(): Record<string, unknown>;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  setStyle(patch: {
    aspectRatio?: AspectRatioChoice;
    paddingPx?: number;
    borderRadius?: number;
    shadow?: number;
    backgroundPreset?: BackgroundPresetChoice;
    backgroundColor?: string;
  }): void;
  setZoom(patch: { autoZoom?: boolean; followCursor?: boolean; clickZoomStrength?: number }): void;
  aiTuneZoom(): Promise<void>;
  setCursor(patch: { visible?: boolean; scale?: number; clickAnimation?: boolean; spotlight?: boolean; smoothMotion?: boolean }): void;
  generateCaptions(): Promise<void>;
  setCaptionsVisible(visible: boolean): void;
  clearCaptions(): void;
  openExport(): void;
  save(): Promise<unknown> | unknown;
  openRecorder(): void;
}

let editorApi: { current: EditorAgentApi } | null = null;

/** Called by the editor on every render with fresh closures. */
export function useAgentEditorBridge(api: EditorAgentApi): void {
  const ref = useRef(api);
  ref.current = api;
  useEffect(() => {
    const handle = ref;
    editorApi = handle;
    return () => {
      if (editorApi === handle) editorApi = null;
    };
  }, []);
}

/** Tests only: register an editor API without React. */
export function setEditorAgentApiForTests(api: EditorAgentApi | null): void {
  editorApi = api ? { current: api } : null;
}

function requireEditor(): EditorAgentApi {
  if (!editorApi) throw new Error("No recording is open in the editor. Record something or open a project first.");
  return editorApi.current;
}

export function currentScreen(pathname: string): "recorder" | "editor" | "project" | "other" {
  if (pathname.startsWith("/editor")) return "editor";
  if (pathname.startsWith("/project")) return "project";
  if (pathname === "/" || pathname === "") return "recorder";
  return "other";
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(150);
  }
  return predicate();
}

export interface AppCommandContext {
  pathname: string;
  navigate: (to: string) => void;
}

export async function runAppCommand(
  name: string,
  args: Record<string, unknown>,
  ctx: AppCommandContext
): Promise<unknown> {
  switch (name) {
    case "get_app_state": {
      const screen = editorApi ? "editor" : currentScreen(ctx.pathname);
      return { screen, editor: editorApi ? editorApi.current.getState() : null };
    }

    case "open_recorder": {
      if (editorApi) {
        editorApi.current.openRecorder();
      } else if (currentScreen(ctx.pathname) !== "recorder") {
        ctx.navigate("/");
      }
      // Give the recorder a moment to mount before recording tools run.
      await waitUntil(() => !editorApi, 3000);
      await sleep(400);
      return { screen: "recorder" };
    }

    case "editor_playback": {
      const editor = requireEditor();
      const action = args.action as string;
      if (action === "play") editor.play();
      else if (action === "pause") editor.pause();
      else if (action === "seek") {
        if (typeof args.time !== "number") throw new Error("seek needs a time in seconds.");
        editor.seek(args.time);
      } else throw new Error(`Unknown playback action "${action}".`);
      await sleep(150);
      return editor.getState();
    }

    case "editor_set_style": {
      const editor = requireEditor();
      editor.setStyle(args as Parameters<EditorAgentApi["setStyle"]>[0]);
      await sleep(100);
      return editorApi?.current.getState();
    }

    case "editor_set_zoom": {
      const editor = requireEditor();
      const { aiTune, ...patch } = args as { aiTune?: boolean } & Parameters<EditorAgentApi["setZoom"]>[0];
      editor.setZoom(patch);
      if (aiTune) await editor.aiTuneZoom();
      await sleep(100);
      return editorApi?.current.getState();
    }

    case "editor_set_cursor": {
      const editor = requireEditor();
      editor.setCursor(args as Parameters<EditorAgentApi["setCursor"]>[0]);
      await sleep(100);
      return editorApi?.current.getState();
    }

    case "editor_captions": {
      const editor = requireEditor();
      const action = args.action as string;
      if (action === "show" || action === "hide") editor.setCaptionsVisible(action === "show");
      else if (action === "clear") editor.clearCaptions();
      else if (action === "generate") {
        const waitMs = Math.max(0, Number(args.waitSeconds ?? 300)) * 1000;
        const run = editor.generateCaptions();
        const finished = await Promise.race([run.then(() => true), sleep(waitMs).then(() => false)]);
        const state = editorApi?.current.getState() as { captions?: { status?: string; error?: string } } | undefined;
        if (state?.captions?.error) throw new Error(state.captions.error);
        if (!finished) return { stillRunning: true, note: "Captions are still being generated. Check get_app_state later.", state };
      } else throw new Error(`Unknown captions action "${action}".`);
      await sleep(100);
      return editorApi?.current.getState();
    }

    case "editor_open_export":
      requireEditor().openExport();
      return { opened: true, note: "The export dialog is open. The user chooses the format and clicks Export." };

    case "editor_save_project":
      await requireEditor().save();
      return { saved: true };

    default:
      throw new Error(`Unknown app command "${name}".`);
  }
}
