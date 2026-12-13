# AI Control (MCP)

ScreenRec includes a built-in [Model Context Protocol](https://modelcontextprotocol.io) server. It lets AI assistants such as Claude Desktop, Claude Code and Cursor control the recorder: they can start, pause and stop recordings, take screenshots and find saved files.

## Turn it on

1. Open ScreenRec and go to **Window > AI Control (MCP)**. On Windows and Linux you can also use the tray icon's menu. On macOS, which has no tray icon, use the Window menu.
2. Choose **Window > Copy MCP Setup**. This copies the connection details, including your private token, to the clipboard.
3. Paste them into your AI app as shown below.

The server is **off by default**. It only listens on `127.0.0.1` (port `39517`) while ScreenRec is running.

### Claude Code

Run the `claude mcp add …` command from the copied setup:

```bash
claude mcp add --transport http screenrec http://127.0.0.1:39517/mcp --header "Authorization: Bearer <token>"
```

### Claude Desktop

Claude Desktop starts local servers as commands, so the setup uses [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) as a bridge. You need Node.js installed. Merge the copied JSON into `claude_desktop_config.json` (Settings > Developer > Edit Config), then restart Claude Desktop:

```json
{
  "mcpServers": {
    "screenrec": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://127.0.0.1:39517/mcp", "--header", "Authorization:${SCREENREC_AUTH}"],
      "env": { "SCREENREC_AUTH": "Bearer <token>" }
    }
  }
}
```

### Other clients

Any client that supports Streamable HTTP can connect to `http://127.0.0.1:39517/mcp` and send the header `Authorization: Bearer <token>`.

## Tools

| Tool | What it does |
|------|--------------|
| `get_recorder_status` | Shows the current phase (idle, countdown, recording, paused, processing, preview, editing, exporting), the timer, the source, mic and camera state, and the active session folder |
| `list_sources` | Lists the screens and windows that can be captured, with their ids |
| `start_recording` | Starts recording a `sourceId`. With no `sourceId` it uses the source already selected, or the primary screen. It waits until the countdown finishes and recording has begun |
| `pause_recording` / `resume_recording` | Pauses or resumes the current recording |
| `stop_recording` | Stops the recording, waits for the files to finish saving, and returns the session folder plus `video.webm`, `cursor.json` and `metadata.json` |
| `take_screenshot` | Returns a JPEG of a screen or window. It can also save a full-size PNG to `~/recordings/screenshots` |
| `list_recordings` | Lists saved sessions, newest first, with their duration and files |
| `set_microphone` / `set_camera` | Turns the mic or the webcam overlay on or off |

Try asking: *"Record my screen while I reproduce this bug, then tell me where the file is."*

## How it works

- `electron/mcp/server.ts` runs a **stateless** Streamable HTTP MCP server inside the Electron main process, built on `@modelcontextprotocol/sdk`.
- Recording happens in the studio renderer through MediaRecorder. The control tools send the same `floating:toolbar-command` IPC messages that the floating toolbar sends, so the countdown, scenes, webcam and saving all work exactly as they do when you click the buttons. `select-source` has an optional `autoStart` flag: the renderer captures that source and then starts recording.
- Recorder state comes from the `recorder:floating-state` updates the renderer already sends. Session paths come from `electron/ipc/recording.ts`, through `getActiveRecordingSession()` and `getLastRecordingArtifacts()`.
- Settings are stored in `<userData>/mcp-settings.json` (`enabled`, `port`, `token`). The file is created with mode `0600`.

## Security

- The server is off until you turn it on, and it binds to loopback only.
- Every request must include the bearer token. Tokens are compared with `timingSafeEqual`.
- Requests are refused if their `Host` header isn't `127.0.0.1:<port>` or `localhost:<port>`, or if they come from a browser (any `Origin` header). This blocks DNS-rebinding attacks and stops websites from reaching the server.
- ScreenRec shows a system notification whenever an AI client starts a recording.
- **Window > Reset MCP Token** creates a new token. Every connected client stops working until you set it up again.

## Configuration

| Setting | How |
|---------|-----|
| Port | Set `SCREENREC_MCP_PORT=40000`, or change `"port"` in `mcp-settings.json` |
| Enable at launch (dev and testing) | `SCREENREC_MCP=1` |

## Limitations

- ScreenRec must be running and the studio recorder screen must be loaded. If the editor is open, control commands have no effect until you go back to the recorder. `get_recorder_status` shows the current phase.
- When you stop a recording, ScreenRec opens it in the editor as usual. To start another recording, return to the recorder.
