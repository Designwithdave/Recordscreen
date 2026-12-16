import { describe, expect, it, vi } from "vitest";
import * as path from "path";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" }, ipcMain: { handle: vi.fn() }, net: { fetch: vi.fn() } }));

const { resolveModelCachePath } = await import("./captions");

describe("resolveModelCachePath", () => {
  const root = path.resolve("/data/caption-models");

  it("maps allowed Whisper model files into the cache directory", () => {
    expect(
      resolveModelCachePath("https://huggingface.co/onnx-community/whisper-base/resolve/main/onnx/encoder_model_quantized.onnx", root),
    ).toBe(path.join(root, "onnx-community/whisper-base/resolve/main/onnx/encoder_model_quantized.onnx"));
  });

  it("allows custom models from other Hugging Face accounts", () => {
    expect(
      resolveModelCachePath("https://huggingface.co/someone/whisper-small-yoruba/resolve/main/onnx/decoder_model_merged_quantized.onnx", root),
    ).toBe(path.join(root, "someone/whisper-small-yoruba/resolve/main/onnx/decoder_model_merged_quantized.onnx"));
    expect(resolveModelCachePath("https://huggingface.co/someone/igbo-asr/resolve/main/config.json", root)).not.toBeNull();
  });

  it("rejects other hosts, non-model files, schemes and path traversal", () => {
    const bad = [
      "http://huggingface.co/onnx-community/whisper-base/resolve/main/config.json",
      "https://evil.example/onnx-community/whisper-base/resolve/main/config.json",
      "https://huggingface.co/someone/whisper-base/resolve/main/run.sh",
      "https://huggingface.co/someone/whisper-base/resolve/main/model.exe",
      "https://huggingface.co/onnx-community/whisper-base/blob/main/config.json",
      "https://huggingface.co/onnx-community/whisper-base/resolve/main/%2e%2e/%2e%2e/%2e%2e/secret",
      "https://huggingface.co/onnx-community/whisper-base/resolve/main/../../x",
      "not a url",
    ];
    for (const url of bad) expect(resolveModelCachePath(url, root)).toBeNull();
  });
});
