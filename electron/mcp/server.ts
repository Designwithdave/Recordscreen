/**
 * ScreenRec MCP server — Electron main process
 *
 * Exposes the recorder to AI assistants (Claude Desktop, Claude Code, Cursor…)
 * over the Model Context Protocol, using the Streamable HTTP transport on
 * http://127.0.0.1:<port>/mcp.
 *
 * Recording itself runs in the studio renderer (MediaRecorder), so control
 * tools reuse the existing `floating:toolbar-command` channel — the exact
 * path the floating toolbar uses. Nothing about recording is duplicated here.
 *
 * Security model:
 *   - off by default; the user turns it on from Window ▸ AI Control (MCP) or the tray
 *   - binds to 127.0.0.1 only
 *   - every request needs `Authorization: Bearer <token>` (token in userData, mode 0600)
 *   - Host header must be loopback and browser Origins are refused (DNS-rebinding guard)
 *   - a system notification is shown whenever an AI client starts a recording
 */

import * as http from "http";
import * as fs from "fs";
import * as path from "path";
import { timingSafeEqual } from "crypto";
import { app, desktopCapturer, Notification, screen } from "electron";
import type { BrowserWindow } from "electron";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod/v4";

import {
  getActiveRecordingSession,
  getLastRecordingArtifacts,
  getRecordingsRoot,
} from "../ipc/recording";
import { loadMcpSettings, saveMcpSettings, generateToken, type McpSettings } from "./settings";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Mirrors the renderer's FloatingToolbarCommand union (src/lib/nativeBridge.ts). */
export type RecorderCommand =
  | { type: "select-source"; sourceId: string; sourceName?: string; autoStart?: boolean }
  | { type: "start-recording" }
  | { type: "pause-recording" }
  | { type: "resume-recording" }
  | { type: "stop-recording" }
  | { type: "toggle-mic" }
  | { type: "toggle-camera" };

/** Shape reported by the studio renderer via `recorder:floating-state`. */
export interface RecorderStateSnapshot {
  recordingPhase?: string;
  status?: string;
  timer?: string;
  elapsedSeconds?: number;
  fileSizeBytes?: number;
  hasSource?: boolean;
  isMicEnabled?: boolean;
  isCameraEnabled?: boolean;
  sourceLabel?: string;
  liveSampleCount?: number;
}

/** What main.ts gives the MCP server so it never touches main.ts globals. */
export interface RecorderController {
  getMainWindow(): BrowserWindow | null;
  getRecorderState(): RecorderStateSnapshot | null;
  sendCommand(command: RecorderCommand): boolean;
  /**
   * Run a command in the renderer (app/editor bridge, src/agent/editorBridge.ts)
   * and resolve with its JSON result. Optional so older callers keep working.
   */
  runAppCommand?(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
}

export interface McpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  url: string;
  error: string | null;
}

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

let controller: RecorderController | null = null;
let settings: McpSettings | null = null;
let httpServer: http.Server | null = null;
let lastError: string | null = null;
const statusListeners = new Set<(status: McpStatus) => void>();

const ACTIVE_PHASES = new Set(["countdown", "recording", "paused"]);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function getSettings(): McpSettings {
  if (!settings) settings = loadMcpSettings();
  return settings;
}

function mcpUrl(port: number): string {
  return `http://127.0.0.1:${port}/mcp`;
}

// ---------------------------------------------------------------------------
// Recorder helpers
// ---------------------------------------------------------------------------

function requireController(): RecorderController {
  if (!controller) throw new Error("Recorder is not ready yet.");
  const win = controller.getMainWindow();
  if (!win || win.isDestroyed()) {
    throw new Error("The ScreenRec studio window is closed. Open ScreenRec and try again.");
  }
  return controller;
}

function phaseOf(state: RecorderStateSnapshot | null): string {
  return state?.recordingPhase ?? state?.status ?? "unknown";
}

function describeState() {
  const state = controller?.getRecorderState() ?? null;
  const session = getActiveRecordingSession();
  return {
    phase: phaseOf(state),
    elapsedSeconds: state?.elapsedSeconds ?? 0,
    timer: state?.timer ?? "00:00",
    fileSizeBytes: state?.fileSizeBytes ?? 0,
    hasSource: state?.hasSource ?? false,
    source: state?.sourceLabel ?? null,
    microphoneEnabled: state?.isMicEnabled ?? false,
    cameraEnabled: state?.isCameraEnabled ?? false,
    activeSession: session
      ? { sessionId: session.sessionId, startedAt: new Date(session.startTime).toISOString(), folder: session.outputDir }
      : null,
  };
}

async function waitFor(predicate: () => boolean, timeoutMs: number, intervalMs = 200): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(intervalMs);
  }
  return predicate();
}

async function listSources(types: Array<"screen" | "window">) {
  const sources = await desktopCapturer.getSources({
    types,
    thumbnailSize: { width: 0, height: 0 },
  });
  return sources.map((s) => ({
    id: s.id,
    name: s.name,
    type: s.id.startsWith("screen") ? ("screen" as const) : ("window" as const),
  }));
}

async function pickPrimaryScreen(): Promise<{ id: string; name: string } | null> {
  const screens = await listSources(["screen"]);
  return (
    screens.find((s) => s.name === "Entire Screen" || s.name === "Screen 1") ??
    screens[0] ??
    null
  );
}

function listSessionFiles(folder: string) {
  try {
    return fs
      .readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const filePath = path.join(folder, entry.name);
        return { name: entry.name, path: filePath, sizeBytes: fs.statSync(filePath).size };
      });
  } catch {
    return [];
  }
}

function listRecordings(limit: number) {
  const root = getRecordingsRoot();
  let dirs: fs.Dirent[] = [];
  try {
    dirs = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== "screenshots");
  } catch {
    return { folder: root, recordings: [] };
  }

  const recordings = dirs
    .map((dir) => {
      const folder = path.join(root, dir.name);
      let metadata: Record<string, unknown> | null = null;
      try {
        metadata = JSON.parse(fs.readFileSync(path.join(folder, "metadata.json"), "utf8"));
      } catch {
        // Older or in-progress sessions have no metadata.json.
      }
      const modifiedMs = fs.statSync(folder).mtimeMs;
      return {
        sessionId: dir.name,
        folder,
        modifiedAt: new Date(modifiedMs).toISOString(),
        durationSeconds: typeof metadata?.duration === "number" ? Math.round(metadata.duration * 10) / 10 : null,
        resolution: metadata?.resolution ?? null,
        files: listSessionFiles(folder),
        _sort: modifiedMs,
      };
    })
    .sort((a, b) => b._sort - a._sort)
    .slice(0, limit)
    .map(({ _sort, ...rest }) => rest);

  return { folder: root, recordings };
}

function notifyUser(body: string): void {
  try {
    if (Notification.isSupported()) {
      new Notification({ title: "ScreenRec", body, silent: false }).show();
    }
  } catch {
    // Notifications are best-effort.
  }
}

// MCP result helpers
function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}
function fail(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}
async function guard<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export function buildMcpServer(): McpServer {
  const server = new McpServer(
    { name: "screenrec", version: app.getVersion() },
    {
      instructions:
        "Controls the ScreenRec desktop screen recorder and editor on the user's computer. " +
        "get_app_state tells you whether the recorder or the editor is open; editor_* tools style, zoom, caption and export the open recording. " +
        "Call get_recorder_status first. Use list_sources to find a screen or window id, " +
        "start_recording to begin, stop_recording to finish and get the saved file paths. " +
        "Recordings capture the user's screen, so only start one when the user asked for it.",
    }
  );

  server.registerTool(
    "get_recorder_status",
    {
      title: "Get recorder status",
      description:
        "Current recorder state: phase (idle, countdown, recording, paused, processing, preview, editing, exporting), elapsed time, selected source, microphone/camera state and the active session folder.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => guard(async () => ok(describeState()))
  );

  server.registerTool(
    "list_sources",
    {
      title: "List capture sources",
      description: "List the screens and windows that can be recorded or screenshotted. Use the returned id with start_recording or take_screenshot.",
      inputSchema: {
        type: z.enum(["all", "screen", "window"]).default("all").describe("Which kind of source to list"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ type }) =>
      guard(async () => {
        const types: Array<"screen" | "window"> = type === "all" ? ["screen", "window"] : [type];
        return ok(await listSources(types));
      })
  );

  server.registerTool(
    "start_recording",
    {
      title: "Start recording",
      description:
        "Start a screen recording. With no sourceId it uses the source already selected in ScreenRec, or the primary screen if none is selected. The app shows its normal countdown first; this waits until recording has actually begun.",
      inputSchema: {
        sourceId: z.string().optional().describe("Screen or window id from list_sources"),
        waitSeconds: z.number().min(0).max(60).default(15).describe("How long to wait for recording to begin"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ sourceId, waitSeconds }) =>
      guard(async () => {
        const ctl = requireController();
        const before = phaseOf(ctl.getRecorderState());
        if (ACTIVE_PHASES.has(before)) {
          return fail(`A recording is already in progress (phase: ${before}). Stop it first.`);
        }

        let chosen: { id: string; name: string } | null = null;
        if (sourceId) {
          const all = await listSources(["screen", "window"]);
          chosen = all.find((s) => s.id === sourceId) ?? null;
          if (!chosen) return fail(`Unknown sourceId "${sourceId}". Call list_sources for valid ids.`);
        } else if (!ctl.getRecorderState()?.hasSource) {
          chosen = await pickPrimaryScreen();
          if (!chosen) return fail("No screen is available to record.");
        }

        const sent = chosen
          ? ctl.sendCommand({ type: "select-source", sourceId: chosen.id, sourceName: chosen.name, autoStart: true })
          : ctl.sendCommand({ type: "start-recording" });
        if (!sent) return fail("Could not reach the ScreenRec studio window.");

        notifyUser(`An AI assistant started a recording${chosen ? ` of "${chosen.name}"` : ""}.`);

        const started = await waitFor(
          () => phaseOf(ctl.getRecorderState()) === "recording",
          waitSeconds * 1000
        );
        return ok({
          started,
          note: started
            ? "Recording is running. Call stop_recording when done."
            : "The start command was sent but recording has not begun yet (it may still be counting down, or the source could not be captured). Check get_recorder_status.",
          status: describeState(),
        });
      })
  );

  server.registerTool(
    "pause_recording",
    {
      title: "Pause recording",
      description: "Pause the recording in progress.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () =>
      guard(async () => {
        const ctl = requireController();
        const phase = phaseOf(ctl.getRecorderState());
        if (phase !== "recording") return fail(`Nothing to pause (phase: ${phase}).`);
        ctl.sendCommand({ type: "pause-recording" });
        await waitFor(() => phaseOf(ctl.getRecorderState()) === "paused", 5000);
        return ok(describeState());
      })
  );

  server.registerTool(
    "resume_recording",
    {
      title: "Resume recording",
      description: "Resume a paused recording.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () =>
      guard(async () => {
        const ctl = requireController();
        const phase = phaseOf(ctl.getRecorderState());
        if (phase !== "paused") return fail(`Recording is not paused (phase: ${phase}).`);
        ctl.sendCommand({ type: "resume-recording" });
        await waitFor(() => phaseOf(ctl.getRecorderState()) === "recording", 5000);
        return ok(describeState());
      })
  );

  server.registerTool(
    "stop_recording",
    {
      title: "Stop recording",
      description:
        "Stop the recording in progress and wait for it to be saved. Returns the session folder and the saved files (video.webm, cursor.json, metadata.json). ScreenRec then opens the recording in its editor.",
      inputSchema: {
        waitSeconds: z.number().min(0).max(120).default(30).describe("How long to wait for the files to be written"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ waitSeconds }) =>
      guard(async () => {
        const ctl = requireController();
        const phase = phaseOf(ctl.getRecorderState());
        if (!ACTIVE_PHASES.has(phase)) return fail(`No recording in progress (phase: ${phase}).`);

        const session = getActiveRecordingSession();
        const previousStop = getLastRecordingArtifacts()?.stoppedAt ?? 0;
        ctl.sendCommand({ type: "stop-recording" });

        const deadline = Date.now() + waitSeconds * 1000;
        await waitFor(
          () => (getLastRecordingArtifacts()?.stoppedAt ?? 0) > previousStop,
          Math.max(0, deadline - Date.now())
        );

        // The renderer streams the video to disk; wait until the file stops growing.
        const artifacts = getLastRecordingArtifacts();
        const folder = artifacts ? path.dirname(artifacts.videoPath) : session?.outputDir ?? null;
        if (folder) {
          let lastSize = -1;
          let stableTicks = 0;
          while (Date.now() < deadline && stableTicks < 3) {
            const size = listSessionFiles(folder)
              .filter((f) => /\.(webm|mp4|mkv|mov)$/i.test(f.name))
              .reduce((sum, f) => sum + f.sizeBytes, 0);
            stableTicks = size > 0 && size === lastSize ? stableTicks + 1 : 0;
            lastSize = size;
            await sleep(500);
          }
        }

        const saved = artifacts && artifacts.stoppedAt > previousStop;
        return ok({
          stopped: !ACTIVE_PHASES.has(phaseOf(ctl.getRecorderState())),
          saved: Boolean(saved),
          sessionId: artifacts?.sessionId ?? session?.sessionId ?? null,
          durationSeconds: saved ? Math.round(artifacts!.duration * 10) / 10 : null,
          folder,
          files: folder ? listSessionFiles(folder) : [],
        });
      })
  );

  server.registerTool(
    "take_screenshot",
    {
      title: "Take screenshot",
      description:
        "Capture a still image of a screen or window and return it as an image. Defaults to the primary screen. Optionally saves a PNG into the recordings folder.",
      inputSchema: {
        sourceId: z.string().optional().describe("Screen or window id from list_sources (default: primary screen)"),
        maxWidth: z.number().int().min(320).max(3840).default(1600).describe("Downscale so the image is at most this wide"),
        saveToDisk: z.boolean().default(false).describe("Also save a full-resolution PNG to <recordings>/screenshots"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ sourceId, maxWidth, saveToDisk }) =>
      guard(async () => {
        const primary = screen.getPrimaryDisplay();
        const full = {
          width: Math.round(primary.size.width * primary.scaleFactor),
          height: Math.round(primary.size.height * primary.scaleFactor),
        };
        const sources = await desktopCapturer.getSources({
          types: sourceId?.startsWith("window") ? ["window"] : ["screen"],
          thumbnailSize: full,
        });
        const source = sourceId
          ? sources.find((s) => s.id === sourceId)
          : sources.find((s) => s.name === "Entire Screen" || s.name === "Screen 1") ?? sources[0];
        if (!source) return fail(sourceId ? `Unknown sourceId "${sourceId}".` : "No screen available.");

        const image = source.thumbnail;
        if (image.isEmpty()) return fail("The capture came back empty (screen-recording permission may be missing).");

        let savedPath: string | null = null;
        if (saveToDisk) {
          const dir = path.join(getRecordingsRoot(), "screenshots");
          fs.mkdirSync(dir, { recursive: true });
          savedPath = path.join(dir, `screenshot-${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
          fs.writeFileSync(savedPath, image.toPNG());
        }

        const size = image.getSize();
        const scaled = size.width > maxWidth ? image.resize({ width: maxWidth, quality: "good" }) : image;
        const jpeg = scaled.toJPEG(85);

        return {
          content: [
            { type: "image" as const, data: jpeg.toString("base64"), mimeType: "image/jpeg" },
            {
              type: "text" as const,
              text: JSON.stringify({ source: { id: source.id, name: source.name }, originalSize: size, savedPath }, null, 2),
            },
          ],
        };
      })
  );

  server.registerTool(
    "list_recordings",
    {
      title: "List recordings",
      description: "List saved recording sessions, newest first, with their folders, duration and files.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).default(20).describe("Maximum number of sessions to return"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ limit }) => guard(async () => ok(listRecordings(limit)))
  );

  const toggleTool = (
    name: "set_microphone" | "set_camera",
    title: string,
    key: "isMicEnabled" | "isCameraEnabled",
    command: RecorderCommand
  ) =>
    server.registerTool(
      name,
      {
        title,
        description: `${title}. Takes effect for the next recording (or the current one if the app supports switching mid-recording).`,
        inputSchema: { enabled: z.boolean().describe("true to turn on, false to turn off") },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async ({ enabled }) =>
        guard(async () => {
          const ctl = requireController();
          if (Boolean(ctl.getRecorderState()?.[key]) !== enabled) {
            ctl.sendCommand(command);
            await waitFor(() => Boolean(ctl.getRecorderState()?.[key]) === enabled, 4000);
          }
          return ok(describeState());
        })
    );

  toggleTool("set_microphone", "Turn the microphone on or off", "isMicEnabled", { type: "toggle-mic" });
  toggleTool("set_camera", "Turn the webcam overlay on or off", "isCameraEnabled", { type: "toggle-camera" });

  // ── App + editor tools (run in the renderer through runAppCommand) ──────────
  const appTool = (
    name: string,
    title: string,
    description: string,
    inputSchema: Record<string, z.ZodTypeAny> | undefined,
    readOnly: boolean,
    timeoutMs = 15000
  ) =>
    server.registerTool(
      name,
      {
        title,
        description,
        ...(inputSchema ? { inputSchema } : {}),
        annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
      },
      async (args: Record<string, unknown> = {}) =>
        guard(async () => {
          requireController();
          if (!controller?.runAppCommand) return fail("This ScreenRec build cannot run editor commands.");
          return ok(await controller.runAppCommand(name, args ?? {}, timeoutMs));
        })
    );

  appTool(
    "get_app_state",
    "Get app state",
    "Which screen ScreenRec is showing (recorder, editor or other) and, in the editor, a summary of the open recording: duration, playhead, style, zoom, cursor and captions.",
    undefined,
    true
  );
  appTool(
    "open_recorder",
    "Open the recorder",
    "Leave the editor and go to the recorder screen (saves the project first). Needed before start_recording when the editor is open.",
    undefined,
    false
  );
  appTool(
    "editor_playback",
    "Control playback",
    "Play, pause or seek the recording open in the editor.",
    {
      action: z.enum(["play", "pause", "seek"]),
      time: z.number().min(0).optional().describe("Seconds from the start, for seek"),
    },
    false
  );
  appTool(
    "editor_set_style",
    "Set canvas style",
    "Change how the recording is framed: aspect ratio, padding around the video card, corner radius, shadow and background. Only the fields you pass change.",
    {
      aspectRatio: z.enum(["16:9", "9:16", "1:1", "4:3", "21:9", "auto"]).optional().describe("auto fits the recording"),
      paddingPx: z.number().min(0).max(300).optional(),
      borderRadius: z.number().min(0).max(64).optional(),
      shadow: z.number().min(0).max(100).optional(),
      backgroundPreset: z.enum(["indigo", "rose", "ocean", "forest", "neutral", "amber"]).optional(),
      backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe("Solid background as #RRGGBB"),
    },
    false
  );
  appTool(
    "editor_set_zoom",
    "Set zoom",
    "Control automatic zoom. autoZoom zooms in on clicks; followCursor turns on the smart camera, which pans with the cursor while zoomed; clickZoomStrength sets the strongest zoom on the zoom lane (1.2 to 3); aiTune re-generates zoom keyframes from the cursor data.",
    {
      autoZoom: z.boolean().optional(),
      followCursor: z.boolean().optional(),
      clickZoomStrength: z.number().min(1.2).max(3).optional(),
      aiTune: z.boolean().optional().describe("true to run Auto-tune zoom now"),
    },
    false
  );
  appTool(
    "editor_set_cursor",
    "Set cursor",
    "Change how the cursor is drawn in the editor and export.",
    {
      visible: z.boolean().optional(),
      scale: z.number().min(0.5).max(3).optional(),
      clickAnimation: z.boolean().optional(),
      spotlight: z.boolean().optional(),
      smoothMotion: z.boolean().optional(),
    },
    false
  );
  appTool(
    "editor_captions",
    "Captions",
    "generate transcribes the recording's voice into captions (the first run downloads a speech model, about 41 MB) and waits for it to finish; show/hide toggles them on the video; clear removes them.",
    {
      action: z.enum(["generate", "show", "hide", "clear"]),
      waitSeconds: z.number().min(0).max(600).default(300).describe("For generate: how long to wait"),
    },
    false,
    610_000
  );
  appTool(
    "editor_open_export",
    "Open export",
    "Open the export dialog for the current recording so the user can choose the format and save it.",
    undefined,
    false
  );
  server.registerTool(
    "wait",
    {
      title: "Wait",
      description: "Pause for a number of seconds, e.g. between start_recording and stop_recording for a timed recording.",
      inputSchema: { seconds: z.number().min(1).max(600).describe("How long to wait") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ seconds }, extra) =>
      guard(async () => {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, seconds * 1000);
          extra?.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            resolve();
          });
        });
        return ok({ waitedSeconds: seconds, status: describeState() });
      })
  );
  appTool("editor_save_project", "Save project", "Save the current project.", undefined, false, 60_000);

  return server;
}

// ---------------------------------------------------------------------------
// HTTP layer
// ---------------------------------------------------------------------------

function tokenMatches(header: string | undefined, token: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7).trim());
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function sendJsonError(res: http.ServerResponse, status: number, message: string): void {
  if (res.headersSent) return;
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
}

async function readJsonBody(req: http.IncomingMessage): Promise<{ body: unknown; rawBody: Buffer }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += (chunk as Buffer).length;
    if (total > 4 * 1024 * 1024) throw new Error("Request body too large");
    chunks.push(chunk as Buffer);
  }
  const rawBody = Buffer.concat(chunks);
  const raw = rawBody.toString("utf8");
  return { body: raw ? JSON.parse(raw) : undefined, rawBody };
}

async function handleHttp(req: http.IncomingMessage, res: http.ServerResponse, port: number): Promise<void> {
  const { token } = getSettings();
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);

  // DNS-rebinding guard: only loopback Host headers, and no browser-originated requests.
  const host = (req.headers.host ?? "").toLowerCase();
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return sendJsonError(res, 403, "Forbidden host");
  }
  if (req.headers.origin) {
    return sendJsonError(res, 403, "Browser origins are not allowed");
  }

  if (url.pathname === "/health" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, name: "screenrec-mcp" }));
    return;
  }

  if (url.pathname !== "/mcp") return sendJsonError(res, 404, "Not found");
  if (!tokenMatches(req.headers.authorization, token)) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="screenrec"');
    return sendJsonError(res, 401, "Missing or invalid bearer token");
  }

  // Stateless Streamable HTTP: a fresh server+transport per request.
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJsonError(res, 405, "Method not allowed (stateless server: POST only)");
  }

  let parsed: { body: unknown; rawBody: Buffer };
  try {
    parsed = await readJsonBody(req);
  } catch (error) {
    return sendJsonError(res, 400, error instanceof Error ? error.message : "Invalid JSON");
  }

  // The SDK's Node adapter builds a Web Request from this IncomingMessage.
  // Preserve the bounded body we just parsed so the adapter can replay it
  // instead of waiting on the already-consumed request stream.
  (req as http.IncomingMessage & { rawBody?: Buffer }).rawBody = parsed.rawBody;

  const server = buildMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, parsed.body);
}

// ---------------------------------------------------------------------------
// Lifecycle (called from main.ts)
// ---------------------------------------------------------------------------

export function getMcpStatus(): McpStatus {
  const s = getSettings();
  return {
    enabled: s.enabled,
    running: Boolean(httpServer?.listening),
    port: s.port,
    url: mcpUrl(s.port),
    error: lastError,
  };
}

export function onMcpStatusChange(listener: (status: McpStatus) => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

function emitStatus(): void {
  const status = getMcpStatus();
  statusListeners.forEach((listener) => listener(status));
}

async function startHttpServer(): Promise<void> {
  if (httpServer) return;
  const { port } = getSettings();
  const server = http.createServer((req, res) => {
    handleHttp(req, res, port).catch((error) => {
      console.error("[MCP] Request failed:", error);
      sendJsonError(res, 500, "Internal server error");
    });
  });

  await new Promise<void>((resolve) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      lastError =
        error.code === "EADDRINUSE"
          ? `Port ${port} is already in use. Set SCREENREC_MCP_PORT or change "port" in mcp-settings.json.`
          : error.message;
      console.error("[MCP] Server error:", lastError);
      httpServer = null;
      resolve();
    });
    server.listen(port, "127.0.0.1", () => {
      lastError = null;
      httpServer = server;
      console.log(`[MCP] Listening on ${mcpUrl(port)}`);
      resolve();
    });
  });
}

async function stopHttpServer(): Promise<void> {
  const server = httpServer;
  httpServer = null;
  if (!server) return;
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

/** Wire the controller and start the server if the user has it enabled. */
export async function initMcpServer(recorderController: RecorderController): Promise<void> {
  controller = recorderController;
  if (getSettings().enabled) await startHttpServer();
  emitStatus();
}

export async function setMcpEnabled(enabled: boolean): Promise<McpStatus> {
  const s = getSettings();
  s.enabled = enabled;
  saveMcpSettings(s);
  if (enabled) await startHttpServer();
  else {
    await stopHttpServer();
    lastError = null;
  }
  emitStatus();
  return getMcpStatus();
}

export async function resetMcpToken(): Promise<McpStatus> {
  const s = getSettings();
  s.token = generateToken();
  saveMcpSettings(s);
  emitStatus();
  return getMcpStatus();
}

export async function shutdownMcpServer(): Promise<void> {
  await stopHttpServer();
}

/** Ready-to-paste client configuration (contains the secret token). */
export function getMcpConnectionInfo() {
  const s = getSettings();
  const url = mcpUrl(s.port);
  return {
    url,
    token: s.token,
    claudeCode: `claude mcp add --transport http screenrec ${url} --header "Authorization: Bearer ${s.token}"`,
    claudeDesktop: {
      mcpServers: {
        screenrec: {
          command: "npx",
          args: ["-y", "mcp-remote", url, "--header", "Authorization:${SCREENREC_AUTH}"],
          env: { SCREENREC_AUTH: `Bearer ${s.token}` },
        },
      },
    },
  };
}

export function formatMcpConnectionInfo(): string {
  const info = getMcpConnectionInfo();
  return [
    "ScreenRec MCP server",
    `URL: ${info.url}`,
    "",
    "Claude Code (run in a terminal):",
    info.claudeCode,
    "",
    "Claude Desktop (add to claude_desktop_config.json):",
    JSON.stringify(info.claudeDesktop, null, 2),
    "",
    "Keep this token private: anyone with it can record your screen while ScreenRec is running.",
  ].join("\n");
}
