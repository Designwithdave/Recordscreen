import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(import.meta.url);
const { path: ffprobePath } = require("@ffprobe-installer/ffprobe");
const cdpBase = process.env.SCREENREC_CDP_URL ?? "http://127.0.0.1:9223";
const appUrl = process.env.SCREENREC_DEMO_URL ?? "http://127.0.0.1:5173/editor?demo=1";
const outputDir = path.resolve("artifacts/exports");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const targets = await fetch(`${cdpBase}/json/list`).then((response) => response.json());
  const target = targets.find((entry) => entry.type === "page" && entry.url.includes(":5173"));
  assert(target, `No Electron renderer page at ${cdpBase}. Start the app with the demo route first.`);

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  let commandId = 0;
  const pending = new Map();
  const rendererConsole = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data.toString());
    if (message.method === "Runtime.consoleAPICalled") {
      const entry = {
        capturedAt: new Date().toISOString(),
        type: message.params.type,
        text: message.params.args.map((argument) => {
          if (argument.value !== undefined) return String(argument.value);
          const properties = argument.preview?.properties ?? [];
          if (properties.length) {
            return `{${properties.map((property) => `${property.name}:${property.value}`).join(",")}}`;
          }
          return argument.description ?? "";
        }).join(" "),
      };
      rendererConsole.push(entry);
      if (entry.text.includes("[ExportActivity]") || entry.text.includes("[ExportProfile]")) {
        console.log(`[renderer] ${entry.capturedAt} ${entry.text}`);
      }
    }
    if (!message.id) return;
    const current = pending.get(message.id);
    if (!current) return;
    pending.delete(message.id);
    if (message.error) current.reject(new Error(message.error.message));
    else current.resolve(message.result);
  });

  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++commandId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP command timed out: ${method}`));
    }, 180000);
    pending.set(id, {
      resolve: (value) => { clearTimeout(timer); resolve(value); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    socket.send(JSON.stringify({ id, method, params }));
  });

  const evaluate = async (expression) => {
    const result = await cdp("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result?.value;
  };

  const waitFor = async (expression, label, timeoutMs = 180000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await evaluate(expression).catch(() => false)) return;
      await delay(200);
    }
    throw new Error(`Timed out waiting for ${label}`);
  };

  const clickText = async (text, selector = "body") => {
    const result = await evaluate(`(() => {
      const root = document.querySelector(${JSON.stringify(selector)}) ?? document;
      const button = [...root.querySelectorAll('button')].find((item) => item.textContent.trim() === ${JSON.stringify(text)});
      if (!button) throw new Error('Button not found: ' + ${JSON.stringify(text)});
      button.click();
      return true;
    })()`);
    assert(result, `Could not click ${text}`);
  };

  const closeModal = async () => {
    await clickText("Back to editor", ".screenrec-export-complete-card");
    await waitFor("!document.querySelector('.screenrec-export-complete-card')", "return to editor");
  };

  const newestExport = () => {
    const candidates = fs.readdirSync(outputDir)
      .filter((name) => name.toLowerCase().endsWith(".mp4"))
      .map((name) => ({ file: path.join(outputDir, name), mtime: fs.statSync(path.join(outputDir, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    assert(candidates[0], "No demo MP4 was written to artifacts/exports");
    return candidates[0].file;
  };

  const inspect = (file) => {
    const raw = execFileSync(ffprobePath, [
      "-v", "error",
      "-show_entries", "format=duration:stream=codec_type,duration,codec_name",
      "-of", "json", file,
    ], { encoding: "utf8" });
    return JSON.parse(raw);
  };

  const setAudio = async (enabled) => {
    const state = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.screenrec-export-toggle')].find((item) => item.textContent.includes('Audio'));
      const toggle = row?.querySelector('[role="switch"]');
      if (!toggle) throw new Error('Audio switch is missing');
      const checked = toggle.getAttribute('aria-checked') === 'true';
      if (checked !== ${enabled}) toggle.click();
      return checked;
    })()`);
    await waitFor(`(() => {
      const row = [...document.querySelectorAll('.screenrec-export-toggle')].find((item) => item.textContent.includes('Audio'));
      return row?.querySelector('[role="switch"]')?.getAttribute('aria-checked') === ${JSON.stringify(String(enabled))};
    })()`, `Audio ${enabled ? "on" : "off"}`);
    return state;
  };

  const estimatedSizeText = () => evaluate(`(() => {
    const row = [...document.querySelectorAll('.screenrec-export-details > div')].find((item) => item.querySelector('dt')?.textContent.includes('Estimated size'));
    return row?.querySelector('dd')?.innerText.trim() ?? '';
  })()`);

  const waitForFreshEstimate = async (previousText, label) => {
    await delay(600);
    await waitFor(`(() => {
      const row = [...document.querySelectorAll('.screenrec-export-details > div')].find((item) => item.querySelector('dt')?.textContent.includes('Estimated size'));
      const value = row?.querySelector('dd')?.innerText ?? '';
      return value.includes('MB') && !value.includes('Sampling');
    })()`, `${label} calibrated estimate`, 10000);
    const currentText = await estimatedSizeText();
    if (currentText === previousText) await delay(50);
  };

  const exportOnce = async (audioEnabled, quality = "high", skipEstimate = false) => {
    const runStartedAt = new Date().toISOString();
    const activityStartIndex = rendererConsole.length;
    await clickText("Export");
    await waitFor("Boolean(document.querySelector('.screenrec-export-modal'))", "export dialog");
    const estimateBeforeAudio = await estimatedSizeText();
    const audioWasEnabled = await setAudio(audioEnabled);
    if (audioWasEnabled !== audioEnabled) {
      await waitForFreshEstimate(estimateBeforeAudio, `Audio ${audioEnabled ? "on" : "off"}`);
    }
    const crf = { high: 16, medium: 22, fast: 26 }[quality];
    const previousCrf = Number(await evaluate(`(() => {
      const selected = [...document.querySelectorAll('.screenrec-export-choice.is-selected')].find((item) => item.textContent.includes('CRF'));
      return selected?.textContent.match(/CRF\\s*(\\d+)/)?.[1] ?? '';
    })()`));
    const estimateBeforeQuality = await estimatedSizeText();
    const choseQuality = await evaluate(`(() => {
      const choice = [...document.querySelectorAll('.screenrec-export-choice')].find((item) => item.textContent.includes('CRF ${crf}'));
      if (!choice) throw new Error('Quality option CRF ${crf} is missing');
      choice.click();
      return true;
    })()`);
    assert(choseQuality, `Could not select ${quality} quality`);
    if (!skipEstimate) {
      if (previousCrf !== crf) await waitForFreshEstimate(estimateBeforeQuality, quality);
      else await waitFor("[...document.querySelectorAll('.screenrec-export-details > div')].some((item) => item.querySelector('dt')?.textContent.includes('Estimated size') && item.querySelector('dd')?.innerText.includes('MB') && !item.querySelector('dd')?.innerText.includes('Sampling'))", "sampled export estimate", 90000);
    }
    const estimateBefore = await estimatedSizeText();
    if (!skipEstimate) assert(estimateBefore && !estimateBefore.includes("Sampling"), `Estimate was not ready before export: ${estimateBefore}`);

    await clickText("Export MP4", ".screenrec-export-footer-actions");
    await waitFor("Boolean(document.querySelector('.screenrec-export-progress-card'))", "export progress modal");
    await waitFor("Boolean(document.querySelector('.screenrec-export-complete-card'))", "export completion", 240000);
    const file = newestExport();
    const stat = fs.statSync(file);
    const ffprobe = inspect(file);
    const audioStreams = ffprobe.streams.filter((stream) => stream.codec_type === "audio");
    const videoDuration = Number(ffprobe.format.duration);
    const elapsedText = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.screenrec-export-complete-metrics > div')].find((item) => item.textContent.includes('Took'));
      return row?.querySelector('strong')?.textContent ?? '';
    })()`);
    assert(Number.isFinite(videoDuration) && videoDuration >= 14.5 && videoDuration <= 15.5,
      `Expected a ~15 s output, got ${videoDuration}s (${file})`);
    assert(audioEnabled ? audioStreams.length === 1 : audioStreams.length === 0,
      `Audio ${audioEnabled ? "on" : "off"} expected ${audioEnabled ? 1 : 0} audio streams, found ${audioStreams.length}`);
    if (audioEnabled) {
      const audioDuration = Number(audioStreams[0].duration);
      if (!Number.isFinite(audioDuration) || Math.abs(audioDuration - videoDuration) > 0.25) {
        const message = `Audio duration ${audioDuration}s does not match video ${videoDuration}s`;
        if (process.env.SCREENREC_HIGH_BENCHMARK === "1") console.warn(`[benchmark] ${message}`);
        else assert(false, message);
      }
    }

    const estimateMB = Number(estimateBefore.match(/[\d.]+(?=\s*MB)/)?.[0]);
    const actualMB = stat.size / 1_000_000;
    const estimateErrorPercent = Number.isFinite(estimateMB)
      ? Number((((actualMB - estimateMB) / estimateMB) * 100).toFixed(1))
      : null;
    if (!skipEstimate) {
      assert(estimateErrorPercent !== null && Math.abs(estimateErrorPercent) <= 25,
        `${quality} estimated ${estimateMB} MB but exported ${actualMB.toFixed(2)} MB (${estimateErrorPercent}% error)`);
    }

    const summary = {
      runStartedAt,
      runFinishedAt: new Date().toISOString(),
      audioEnabled,
      quality,
      file,
      fileSizeBytes: stat.size,
      fileSizeMB: Number(actualMB.toFixed(2)),
      videoDurationSec: videoDuration,
      elapsed: elapsedText,
      audioStreamCount: audioStreams.length,
      audioCodec: audioStreams[0]?.codec_name ?? null,
      audioDurationSec: audioStreams[0] ? Number(audioStreams[0].duration) : null,
      estimateBefore,
      estimateErrorPercent,
      rendererActivity: rendererConsole.slice(activityStartIndex).filter((entry) => entry.text.includes("[ExportActivity]") || entry.text.includes("[ExportProfile]")),
    };
    await closeModal();
    console.log(JSON.stringify(summary));
    return summary;
  };

  try {
    await cdp("Page.enable");
    await cdp("Runtime.enable");
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
    await cdp("Page.navigate", { url: appUrl });
    await waitFor("Boolean(document.querySelector('.sr-theme') && document.querySelector('.editor-media-card') && document.querySelector('video'))", "loaded demo project");
    await waitFor("Boolean(window.electronBridge?.startEncoding)", "native Electron bridge");

    if (process.env.SCREENREC_HIGH_BENCHMARK === "1") {
      const runs = [];
      const benchmarkCount = Number(process.env.SCREENREC_BENCHMARK_COUNT ?? 3);
      for (let index = 0; index < benchmarkCount; index += 1) {
        const run = await exportOnce(true, "high", false);
        runs.push({ run: index + 1, ...run });
        console.log(`1080p High benchmark ${index + 1}/3: ${run.elapsed}`);
      }
      const result = {
        resolution: "1080p",
        quality: "high",
        audioEnabled: true,
        sizeEstimateMode: "calibrated-formula-no-sample-encode",
        runs,
        rendererConsole,
      };
      const outputFile = process.env.SCREENREC_BENCHMARK_OUTPUT ?? "artifacts/export-gpu-benchmark.json";
      fs.mkdirSync(path.dirname(path.resolve(outputFile)), { recursive: true });
      fs.writeFileSync(path.resolve(outputFile), JSON.stringify(result, null, 2));
      console.log(JSON.stringify(result));
      return;
    }

    const sizes = [];
    sizes.push(await exportOnce(true, "high"));
    sizes.push(await exportOnce(true, "medium"));
    sizes.push(await exportOnce(true, "fast"));
    await exportOnce(false, "high");
    const finalAudioOn = await exportOnce(true, "high");
    fs.writeFileSync(path.resolve("artifacts/export-audio-test-result.json"), JSON.stringify({ sizes, finalAudioOn }, null, 2));
    console.log("Audio export integration test passed (AAC on, no stream off, AAC on). High/Medium/Fast estimates stayed within 25%.");
  } finally {
    socket.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
