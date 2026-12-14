import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";

const cdpBase = "http://127.0.0.1:9224";
const targets = await fetch(`${cdpBase}/json/list`).then((response) => response.json());
const target = targets.find((entry) => entry.type === "page" && entry.url.includes("5173"));
if (!target) throw new Error("The ScreenRec Electron page is not available on CDP 9224");

const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});

let id = 0;
const pending = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data.toString());
  if (!message.id) return;
  const operation = pending.get(message.id);
  if (!operation) return;
  pending.delete(message.id);
  if (message.error) operation.reject(new Error(message.error.message));
  else operation.resolve(message.result);
});

const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const messageId = ++id;
  pending.set(messageId, { resolve, reject });
  socket.send(JSON.stringify({ id: messageId, method, params }));
});

const evaluate = async (expression) => {
  const response = await cdp("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (response.result?.exceptionDetails) {
    throw new Error(response.result.exceptionDetails.exception?.description ?? "Renderer evaluation failed");
  }
  return response.result?.result?.value;
};

try {
  await cdp("Runtime.enable");
  const priorStopped = await evaluate(`(async () => {
    try { await window.electronBridge.stopRecording(); return 'stopped-previous-session'; }
    catch { return 'no-previous-session'; }
  })()`);
  console.log(priorStopped);
  await evaluate(`(async () => {
    const bridge = window.electronBridge;
    if (!bridge?.startRecording || !bridge?.beginCapture || !bridge?.stopRecording) throw new Error('Recorder bridge unavailable');
    await bridge.startRecording({ captureTelemetry: true, frameRate: 30 });
    await bridge.beginCapture(Date.now());
    return 'started';
  })()`);
  console.log("telemetry recording started");

  const powershell = String.raw`
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class ScreenRecMouseSmoke {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, System.UIntPtr extraInfo);
}
'@;
[ScreenRecMouseSmoke]::SetCursorPos(1400, 850) | Out-Null;
Start-Sleep -Milliseconds 200;
[ScreenRecMouseSmoke]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero);
Start-Sleep -Milliseconds 70;
[ScreenRecMouseSmoke]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero);
Start-Sleep -Milliseconds 250;
[ScreenRecMouseSmoke]::mouse_event(0x0008, 0, 0, 0, [UIntPtr]::Zero);
Start-Sleep -Milliseconds 70;
[ScreenRecMouseSmoke]::mouse_event(0x0010, 0, 0, 0, [UIntPtr]::Zero);
`;
  const input = spawnSync("powershell.exe", ["-NoProfile", "-Command", powershell], {
    encoding: "utf8",
    timeout: 10_000,
  });
  if (input.status !== 0) throw new Error(input.stderr || `Mouse input process exited ${input.status}`);
  await delay(400);

  await evaluate("(async () => { await window.electronBridge.stopRecording(); return 'stopped'; })()");
  const root = `${process.env.USERPROFILE}/recordings`;
  const latest = fs.readdirSync(root)
    .map((name) => path.join(root, name))
    .filter((entry) => fs.statSync(entry).isDirectory())
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  const datasetPath = path.join(latest, "cursor.json");
  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
  const clicks = dataset.samples.filter((sample) => sample.click).map((sample) => ({
    button: sample.button,
    x: sample.x,
    y: sample.y,
    t: sample.t,
  }));
  console.log(JSON.stringify({ sessionId: path.basename(latest), cursorDatasetPath: datasetPath, source: dataset.source, sampleCount: dataset.samples.length, clicks }, null, 2));
  const buttons = new Set(clicks.map((click) => click.button));
  if (!buttons.has(1) || !buttons.has(2)) throw new Error(`Expected left and right click identities, found ${JSON.stringify([...buttons])}`);
} finally {
  socket.close();
}
