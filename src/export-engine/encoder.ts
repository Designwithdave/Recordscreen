import { nativeBridge, type NativeEncodeResult } from "../lib/nativeBridge";
import type { FFmpegQualityPreset } from "../lib/ffmpegExport";

const QUALITY_SETTINGS: Record<
  FFmpegQualityPreset,
  { crf: number; preset: string }
> = {
  high: { crf: 18, preset: "veryfast" },
  medium: { crf: 22, preset: "veryfast" },
  low: { crf: 26, preset: "ultrafast" },
};

export interface NativeExportEncoderOptions {
  width: number;
  height: number;
  fps: number;
  quality: FFmpegQualityPreset;
  playbackRate: number;
  audioSource: ArrayBuffer | null;
  audioStartTime: number;
  audioDuration: number;
}

export class NativeExportEncoder {
  private readonly bytesPerFrame: number;
  private readonly frameChunkCapacity: number;
  private readonly frameChunk: Uint8Array;
  private chunkFrameCount = 0;
  private finished = false;

  constructor(
    private readonly options: NativeExportEncoderOptions
  ) {
    this.bytesPerFrame = options.width * options.height * 4;
    this.frameChunkCapacity = this.bytesPerFrame >= 6_000_000 ? 2 : 4;
    this.frameChunk = new Uint8Array(
      this.bytesPerFrame * this.frameChunkCapacity
    );
  }

  async start(): Promise<void> {
    const quality = QUALITY_SETTINGS[this.options.quality];
    await nativeBridge.startStreamEncoding({
      width: this.options.width,
      height: this.options.height,
      fps: this.options.fps,
      crf: quality.crf,
      preset: quality.preset,
      audioSource: this.options.audioSource,
      audioStartTime: this.options.audioStartTime,
      audioDuration: this.options.audioDuration,
      playbackRate: this.options.playbackRate,
    });
  }

  async addFrame(frameBytes: Uint8Array): Promise<boolean> {
    if (frameBytes.byteLength !== this.bytesPerFrame) {
      throw new Error(
        `[NativeExportEncoder] Invalid frame size ${frameBytes.byteLength}; expected ${this.bytesPerFrame}`
      );
    }

    this.frameChunk.set(
      frameBytes,
      this.bytesPerFrame * this.chunkFrameCount
    );
    this.chunkFrameCount += 1;

    if (this.chunkFrameCount >= this.frameChunkCapacity) {
      return this.flush();
    }

    return true;
  }

  async flush(): Promise<boolean> {
    if (this.chunkFrameCount <= 0) {
      return true;
    }

    const chunkLength = this.bytesPerFrame * this.chunkFrameCount;
    const result = await nativeBridge.encodeFrameWithStatus(
      this.frameChunk.subarray(0, chunkLength)
    );
    this.chunkFrameCount = 0;
    return result.ok;
  }

  async finalize(): Promise<NativeEncodeResult> {
    if (this.finished) {
      throw new Error("[NativeExportEncoder] finalize() already called");
    }

    this.finished = true;
    await this.flush();
    return nativeBridge.finishEncoding();
  }

  async cancel(): Promise<void> {
    if (this.finished) {
      return;
    }

    this.finished = true;
    await nativeBridge.abortEncoding();
  }
}
