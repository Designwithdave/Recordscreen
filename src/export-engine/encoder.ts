import { nativeBridge, type NativeEncodeResult } from "../lib/nativeBridge";
import type { FFmpegQualityPreset } from "../lib/ffmpegExport";
import { EXPORT_QUALITY_CRF } from "../lib/exportQuality";

const QUALITY_SETTINGS: Record<
  FFmpegQualityPreset,
  { crf: number; preset: string }
> = {
  high: { crf: EXPORT_QUALITY_CRF.high, preset: "veryfast" },
  medium: { crf: EXPORT_QUALITY_CRF.medium, preset: "veryfast" },
  low: { crf: EXPORT_QUALITY_CRF.low, preset: "ultrafast" },
};

const TARGET_FRAME_CHUNK_BYTES = 64 * 1024 * 1024;
const MAX_FRAME_CHUNK_CAPACITY = 16;
const TARGET_MJPEG_CHUNK_BYTES = 12 * 1024 * 1024;
const MAX_ENCODER_QUEUE_SIZE = 8;
const RESUME_ENCODER_QUEUE_SIZE = 4;
// WebCodecs emits many small H.264 chunks. Crossing Electron IPC once per
// chunk is noticeably slower than writing a few larger Annex-B buffers.
const TARGET_ENCODED_CHUNK_BATCH_BYTES = 512 * 1024;

export interface WebCodecsExportConfig {
  encoderConfig: VideoEncoderConfig;
  codec: string;
  bitrate: number;
}

export interface WebCodecsExportMetrics {
  framesEncoded: number;
  chunksMuxed: number;
  encodedBytes: number;
  totalEncodeEnqueueMs: number;
  totalBackpressureWaitMs: number;
  totalEncoderFlushMs: number;
  nativeFinishMs: number;
  totalMuxWaitMs: number;
  maxEncodeQueueSize: number;
  maxMuxQueueDepth: number;
  backpressureWaits: number;
}

export interface NativeExportEncoderOptions {
  width: number;
  height: number;
  fps: number;
  quality: FFmpegQualityPreset;
  inputFormat?: "rgba" | "mjpeg";
  playbackRate: number;
  audioSource: ArrayBuffer | null;
  audioSourceMimeType?: string | null;
  audioStartTime: number;
  audioDuration: number;
  outputDuration: number;
}

export async function resolveWebCodecsEncodedConfig(
  width: number,
  height: number,
  fps: number,
  quality: FFmpegQualityPreset
): Promise<WebCodecsExportConfig | null> {
  if (
    typeof VideoEncoder === "undefined" ||
    typeof VideoFrame === "undefined" ||
    typeof EncodedVideoChunk === "undefined"
  ) {
    return null;
  }

  for (const candidate of createWebCodecsConfigCandidates(
    width,
    height,
    fps,
    quality
  )) {
    try {
      const support = await VideoEncoder.isConfigSupported(
        candidate.encoderConfig
      );
      if (support.supported === true) {
        return candidate;
      }
    } catch {
      // Try the next codec/profile candidate.
    }
  }

  return null;
}

function createWebCodecsConfigCandidates(
  width: number,
  height: number,
  fps: number,
  quality: FFmpegQualityPreset
): WebCodecsExportConfig[] {
  const bitrate = resolveWebCodecsBitrate(width, height, fps, quality);
  const codecs = [
    "avc1.64002A",
    "avc1.4D402A",
    "avc1.42001F",
  ];

  return codecs.map((codec) => ({
    codec,
    bitrate,
    encoderConfig: {
      codec,
      width,
      height,
      framerate: fps,
      bitrate,
      hardwareAcceleration: "prefer-hardware",
      avc: { format: "annexb" },
    } as VideoEncoderConfig,
  }));
}

function resolveWebCodecsBitrate(
  width: number,
  height: number,
  fps: number,
  quality: FFmpegQualityPreset
): number {
  const bitsPerPixelByQuality: Record<FFmpegQualityPreset, number> = {
    low: 0.045,
    medium: 0.07,
    // Avoid banding/blocking in animated shader backgrounds at 1080p.
    high: 0.14,
  };
  const target = width * height * fps * bitsPerPixelByQuality[quality];
  return Math.max(4_000_000, Math.round(target));
}

export class WebCodecsExportEncoder {
  private encoder: VideoEncoder | null = null;
  private encoderError: Error | null = null;
  private encodeChain: Promise<boolean> = Promise.resolve(true);
  private muxQueueDepth = 0;
  private pendingChunks: Uint8Array[] = [];
  private pendingChunkBytes = 0;
  private finished = false;
  private readonly metrics: WebCodecsExportMetrics = {
    framesEncoded: 0,
    chunksMuxed: 0,
    encodedBytes: 0,
    totalEncodeEnqueueMs: 0,
    totalBackpressureWaitMs: 0,
    totalEncoderFlushMs: 0,
    nativeFinishMs: 0,
    totalMuxWaitMs: 0,
    maxEncodeQueueSize: 0,
    maxMuxQueueDepth: 0,
    backpressureWaits: 0,
  };

  constructor(
    private readonly options: NativeExportEncoderOptions,
    private readonly config: WebCodecsExportConfig
  ) {}

  get codec(): string {
    return this.config.codec;
  }

  get bitrate(): number {
    return this.config.bitrate;
  }

  getMetrics(): WebCodecsExportMetrics {
    return { ...this.metrics };
  }

  async start(): Promise<void> {
    await nativeBridge.startEncodedVideoEncoding({
      width: this.options.width,
      height: this.options.height,
      fps: this.options.fps,
      audioSource: this.options.audioSource,
      audioSourceMimeType: this.options.audioSourceMimeType,
      audioStartTime: this.options.audioStartTime,
      audioDuration: this.options.audioDuration,
      outputDuration: this.options.outputDuration,
      playbackRate: this.options.playbackRate,
    });

    this.encoder = new VideoEncoder({
      output: (chunk) => this.handleEncodedChunk(chunk),
      error: (error) => {
        this.encoderError =
          error instanceof Error ? error : new Error(String(error));
      },
    });
    this.encoder.configure(this.config.encoderConfig);
  }

  async addFrame(
    frame: VideoFrame,
    options: { keyFrame: boolean }
  ): Promise<void> {
    if (!this.encoder) {
      frame.close();
      throw new Error("[WebCodecsExportEncoder] start() must be called first");
    }
    if (this.encoderError) {
      frame.close();
      throw this.encoderError;
    }

    const encodeStart = performance.now();
    try {
      this.encoder.encode(frame, options);
      this.metrics.framesEncoded += 1;
      this.metrics.totalEncodeEnqueueMs += performance.now() - encodeStart;
      this.metrics.maxEncodeQueueSize = Math.max(
        this.metrics.maxEncodeQueueSize,
        this.encoder.encodeQueueSize
      );
    } finally {
      frame.close();
    }

    await this.waitForBackpressure();
  }

  async addFrameBatch(
    frames: VideoFrame[],
    getOptions: (index: number) => { keyFrame: boolean }
  ): Promise<void> {
    if (!this.encoder) {
      for (const f of frames) f.close();
      throw new Error("[WebCodecsExportEncoder] start() must be called first");
    }
    if (this.encoderError) {
      for (const f of frames) f.close();
      throw this.encoderError;
    }

    const encodeStart = performance.now();
    let encodedCount = 0;
    for (let i = 0; i < frames.length; i++) {
      try {
        this.encoder.encode(frames[i], getOptions(i));
      } catch {
        this.encoderError = new Error("[WebCodecsExportEncoder] Failed to enqueue a rendered frame");
        break;
      }
      frames[i].close();
      encodedCount += 1;
    }
    for (let i = encodedCount; i < frames.length; i++) frames[i].close();
    this.metrics.framesEncoded += encodedCount;
    this.metrics.totalEncodeEnqueueMs += performance.now() - encodeStart;
    this.metrics.maxEncodeQueueSize = Math.max(
      this.metrics.maxEncodeQueueSize,
      this.encoder.encodeQueueSize
    );

    await this.waitForBackpressure();
  }

  async finalize(): Promise<NativeEncodeResult> {
    if (this.finished) {
      throw new Error("[WebCodecsExportEncoder] finalize() already called");
    }
    if (!this.encoder) {
      throw new Error("[WebCodecsExportEncoder] start() must be called first");
    }

    this.finished = true;
    const flushStartedAt = performance.now();
    await this.encoder.flush();
    this.metrics.totalEncoderFlushMs += performance.now() - flushStartedAt;
    if (this.encoderError) {
      throw this.encoderError;
    }

    // The final encoder callback can leave a partial batch pending.
    this.flushPendingChunks();
    const ok = await this.encodeChain;
    if (!ok) {
      throw new Error("[WebCodecsExportEncoder] Encoded stream stopped unexpectedly");
    }

    const nativeFinishStartedAt = performance.now();
    const result = await nativeBridge.finishEncoding();
    this.metrics.nativeFinishMs += performance.now() - nativeFinishStartedAt;
    return result;
  }

  async cancel(): Promise<void> {
    if (this.finished) {
      return;
    }

    this.finished = true;
    try {
      this.encoder?.close();
    } catch {
      // Encoder may already be closed after errors.
    }
    await nativeBridge.abortEncoding();
  }

  close(): void {
    try {
      this.encoder?.close();
    } catch {
      // Encoder may already be closed after finalize/cancel.
    }
  }

  private handleEncodedChunk(chunk: EncodedVideoChunk): void {
    const bytes = new Uint8Array(chunk.byteLength);
    chunk.copyTo(bytes);
    this.metrics.chunksMuxed += 1;
    this.metrics.encodedBytes += bytes.byteLength;

    this.pendingChunks.push(bytes);
    this.pendingChunkBytes += bytes.byteLength;
    if (this.pendingChunkBytes >= TARGET_ENCODED_CHUNK_BATCH_BYTES) {
      this.flushPendingChunks();
    }
  }

  private flushPendingChunks(): void {
    if (this.pendingChunkBytes === 0) {
      return;
    }

    const chunks = this.pendingChunks;
    const totalBytes = this.pendingChunkBytes;
    this.pendingChunks = [];
    this.pendingChunkBytes = 0;

    // FFmpeg's h264 demuxer accepts concatenated Annex-B chunks, so batching
    // is lossless and preserves the exact WebCodecs output stream.
    const batch = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      batch.set(chunk, offset);
      offset += chunk.byteLength;
    }

    this.muxQueueDepth += 1;
    this.metrics.maxMuxQueueDepth = Math.max(
      this.metrics.maxMuxQueueDepth,
      this.muxQueueDepth
    );

    this.encodeChain = this.encodeChain.then(async (ok) => {
      const muxStart = performance.now();
      if (!ok) {
        this.muxQueueDepth -= 1;
        return false;
      }

      try {
        const result = await nativeBridge.encodeVideoChunkWithStatus(batch);
        return result.ok;
      } finally {
        this.muxQueueDepth -= 1;
        this.metrics.totalMuxWaitMs += performance.now() - muxStart;
      }
    });
  }

  private async waitForBackpressure(): Promise<void> {
    if (
      !this.encoder ||
      this.encoder.encodeQueueSize <= MAX_ENCODER_QUEUE_SIZE
    ) {
      return;
    }

    this.metrics.backpressureWaits += 1;
    const startedAt = performance.now();
    while (this.encoder.encodeQueueSize > RESUME_ENCODER_QUEUE_SIZE) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    this.metrics.totalBackpressureWaitMs += performance.now() - startedAt;
  }
}

export class NativeExportEncoder {
  private readonly bytesPerFrame: number;
  private readonly inputFormat: "rgba" | "mjpeg";
  private frameChunk: Uint8Array;
  private chunkFrameCount = 0;
  private chunkByteLength = 0;
  private finished = false;

  constructor(
    private readonly options: NativeExportEncoderOptions
  ) {
    this.inputFormat = options.inputFormat ?? "rgba";
    this.bytesPerFrame = options.width * options.height * 4;
    if (this.inputFormat === "rgba") {
      const frameChunkCapacity = Math.min(
        MAX_FRAME_CHUNK_CAPACITY,
        Math.max(2, Math.floor(TARGET_FRAME_CHUNK_BYTES / this.bytesPerFrame))
      );
      this.frameChunk = new Uint8Array(this.bytesPerFrame * frameChunkCapacity);
    } else {
      this.frameChunk = new Uint8Array(TARGET_MJPEG_CHUNK_BYTES);
    }
  }

  async start(): Promise<void> {
    const quality = QUALITY_SETTINGS[this.options.quality];
    await nativeBridge.startStreamEncoding({
      width: this.options.width,
      height: this.options.height,
      fps: this.options.fps,
      inputFormat: this.inputFormat,
      crf: quality.crf,
      preset: quality.preset,
      audioSource: this.options.audioSource,
      audioSourceMimeType: this.options.audioSourceMimeType,
      audioStartTime: this.options.audioStartTime,
      audioDuration: this.options.audioDuration,
      outputDuration: this.options.outputDuration,
      playbackRate: this.options.playbackRate,
    });
  }

  async addFrame(frameBytes: Uint8Array): Promise<boolean> {
    if (this.inputFormat === "rgba" && frameBytes.byteLength !== this.bytesPerFrame) {
      throw new Error(
        `[NativeExportEncoder] Invalid frame size ${frameBytes.byteLength}; expected ${this.bytesPerFrame}`
      );
    }

    if (this.inputFormat === "rgba") {
      this.chunkByteLength = this.bytesPerFrame * this.chunkFrameCount;
    }
    if (frameBytes.byteLength > this.frameChunk.byteLength) {
      if (this.chunkFrameCount > 0 && !(await this.flush())) return false;
      this.frameChunk = new Uint8Array(frameBytes.byteLength);
    } else if (this.chunkByteLength + frameBytes.byteLength > this.frameChunk.byteLength) {
      if (!(await this.flush())) return false;
    }
    this.frameChunk.set(frameBytes, this.chunkByteLength);
    this.chunkByteLength += frameBytes.byteLength;
    this.chunkFrameCount += 1;

    if (
      (this.inputFormat === "rgba" && this.chunkFrameCount >= Math.floor(this.frameChunk.byteLength / this.bytesPerFrame)) ||
      (this.inputFormat === "mjpeg" && this.chunkByteLength >= TARGET_MJPEG_CHUNK_BYTES)
    ) {
      return this.flush();
    }

    return true;
  }

  async flush(): Promise<boolean> {
    if (this.chunkFrameCount <= 0) {
      return true;
    }

    const chunkLength = this.chunkByteLength;
    const result = await nativeBridge.encodeFrameWithStatus(
      this.frameChunk.subarray(0, chunkLength)
    );
    this.chunkFrameCount = 0;
    this.chunkByteLength = 0;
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
