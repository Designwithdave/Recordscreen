# AI Agent

ScreenRec has a built-in AI agent. You type what you want, for example *"record my main screen for 15 seconds, make it 9:16 and add captions"*, and the agent operates the app for you: it records, styles the video, adds zoom and captions, and opens the export dialog.

Open it with the **Agent** button in the recorder or editor title bar, from **Window > AI Agent**, or with **Ctrl/Cmd+J**. The panel stays open beside the app while the agent works, so you can watch each step. The conversation is kept when you move between the recorder and the editor.

## Choose a provider

When you first open the panel it shows the settings. Pick a provider, paste a key if one is needed, and click **Test connection**.

| Provider | Key | Default model | Screenshots sent as images |
|---|---|---|---|
| Anthropic (Claude) | yes | `claude-sonnet-5-5` | yes |
| OpenAI | yes | `gpt-6.1-sol` | yes |
| Google Gemini | yes | `gemini-flash-latest` | yes |
| OpenRouter | yes | `openrouter/auto` | yes |
| Ollama (local) | no | `qwen3:8b` | no |
| LM Studio (local) | no | the model you choose | no |
| Custom (OpenAI-compatible) | optional | the model you choose | no |

- **Load models** lists the models your key can use. Pick one that supports **tool (function) calling**; models without it can chat but can't operate the app.
- Every provider has an editable **Base URL**, so the Custom option covers Groq, Together, Mistral, vLLM and any other server that implements `/chat/completions` with tools.
- Model names change often. If a default stops working, use Load models to pick a current one.

## What the agent can do

The agent uses the same tools as the [MCP server](MCP.md), connected inside the app. It works even when AI Control (MCP) is turned off.

- **Recorder:** list screens and windows, start, pause, resume and stop recordings, take screenshots, switch the mic and camera, wait (for timed recordings), and list saved recordings.
- **App:** check which screen is open, and go to the recorder from the editor.
- **Editor:** play, pause and seek; set the aspect ratio, padding, corner radius, shadow and background (a preset or a solid colour); turn auto zoom and follow-cursor on or off, set the zoom strength, and run Auto-tune zoom; set the cursor's visibility, size, click animation, spotlight and smoothing; generate, show, hide or clear captions; open the export dialog; save the project.

Outside AI apps connected over MCP get the editor tools too.

## Privacy and safety

- API keys stay in the main process. They are encrypted with the operating system's key store through Electron `safeStorage`, saved in `<userData>/agent-settings.json` (mode `0600`), and sent only to the provider you chose. The renderer never sees a key.
- **Ask before recording or screenshots** is on by default. Before the agent starts a recording or captures your screen, the panel shows **Allow / Deny**. You can turn this off in the agent settings.
- Screenshots go to the model only for cloud providers that accept images. Only the newest screenshot is kept in the conversation.
- The agent can't start an export on its own. It opens the export dialog, and you click Export.
- The agent stops after 25 steps per message. **Stop** cancels it immediately, including during a wait.

## How it works

| Part | File |
|---|---|
| Agent loop, in-process MCP client, confirmations | `electron/agent/agentRuntime.ts` |
| Anthropic and OpenAI-compatible adapters, model list | `electron/agent/providers.ts` |
| Settings and encrypted keys | `electron/agent/settings.ts` |
| IPC, and running app commands in the renderer | `electron/agent/ipc.ts` |
| Tool definitions, shared with outside AI apps | `electron/mcp/server.ts` |
| Renderer command router and editor API | `src/agent/editorBridge.ts` (used in `Editor.tsx` via `useAgentEditorBridge`) |
| Panel UI | `src/agent/AgentPanel.tsx`, `AgentHost.tsx`, `AgentButton.tsx` |

The editor's state lives in `Editor.tsx`. While the editor is mounted, it registers a small API (`useAgentEditorBridge`) that wraps its own setters, so a change the agent makes is the same as clicking the control yourself. Editor tools return an error when no recording is open.

## Limitations

- The editor tools cover the controls listed above. Trimming, splitting, camera layouts, the smart camera and the Background dialog's gradient and shader options aren't exposed yet.
- When the agent changes the editor, the change isn't recorded as a separate undo step.
- Replies appear all at once when each step finishes; they don't stream word by word.
