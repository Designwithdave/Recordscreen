/**
 * Sequential decoded-frame reader for export.
 *
 * The old export path seeked an <video> element once per output frame and
 * waited for `seeked` (up to 80 ms each). That alone capped export at roughly
 * real-time. This reader demuxes the recording (WebM or MP4) with mediabunny
 * and decodes it front-to-back with WebCodecs `VideoDecoder` (hardware where
 * available), handing out a VideoFrame for each requested output timestamp.
 *
 * Requests must be monotonically non-decreasing. When the output frame rate is
 * higher than the source frame rate the same decoded sample is handed out more
 * than once (as separate VideoFrame objects, so each can be transferred and
 * closed independently).
 */
import {
  ALL_FORMATS,
  BlobSource,
  Input,
  VideoSampleSink,
  type VideoSample,
} from "mediabunny";

export class SourceFrameReader {
  private iterator: AsyncGenerator<VideoSample, void, unknown> | null = null;
  private current: VideoSample | null = null;
  private lookahead: VideoSample | null = null;
  private exhausted = false;
  private lastRequested = -Infinity;
  private closed = false;

  private constructor(
    private readonly input: Input,
    private readonly sink: VideoSampleSink,
    readonly width: number,
    readonly height: number
  ) {}

  /**
   * Opens a reader for the blob, or returns null when the container/codec can't
   * be demuxed or decoded here (the caller then falls back to seeking).
   */
  static async open(blob: Blob | null | undefined): Promise<SourceFrameReader | null> {
    if (!blob || blob.size === 0) return null;
    if (typeof VideoDecoder === "undefined" || typeof VideoFrame === "undefined") {
      return null;
    }

    let input: Input | null = null;
    try {
      input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) {
        input.dispose?.();
        return null;
      }
      const sink = new VideoSampleSink(track);
      return new SourceFrameReader(
        input,
        sink,
        track.displayWidth,
        track.displayHeight
      );
    } catch (error) {
      console.warn("[SourceFrameReader] Cannot decode source; using seek fallback", error);
      try {
        input?.dispose?.();
      } catch {
        // ignore
      }
      return null;
    }
  }

  /**
   * Returns a new VideoFrame showing the source at `time` (seconds): the last
   * decoded sample whose timestamp is <= time. Before the first sample, the
   * first sample is returned. After the end, the last sample is held.
   */
  async frameAt(time: number, outputTimestampUs: number): Promise<VideoFrame> {
    if (this.closed) throw new Error("[SourceFrameReader] reader is closed");
    if (time + 1e-6 < this.lastRequested) {
      throw new Error(
        `[SourceFrameReader] timestamps must not go backwards (${time} < ${this.lastRequested})`
      );
    }
    this.lastRequested = time;

    if (!this.iterator) {
      // Start a little before the first request so the sample that is on
      // screen at `time` is included (export segments start mid-file).
      this.iterator = this.sink.samples(Math.max(0, time - 1));
      this.current = await this.pull();
      this.lookahead = await this.pull();
    }

    // Advance while the next sample starts at or before the requested time.
    // A small epsilon absorbs rounding between container timebases and
    // frameIndex / fps arithmetic.
    while (this.lookahead && this.lookahead.timestamp <= time + 1e-4) {
      this.current?.close();
      this.current = this.lookahead;
      this.lookahead = await this.pull();
    }

    const sample = this.current ?? this.lookahead;
    if (!sample) {
      throw new Error("[SourceFrameReader] source has no decodable frames");
    }

    const decoded = sample.toVideoFrame();
    // Re-stamp with the output timeline so the encoder sees monotonic timestamps.
    const frame = new VideoFrame(decoded, { timestamp: outputTimestampUs });
    decoded.close();
    return frame;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.current?.close();
    this.lookahead?.close();
    this.current = null;
    this.lookahead = null;
    try {
      await this.iterator?.return(undefined);
    } catch {
      // ignore
    }
    try {
      this.input.dispose?.();
    } catch {
      // ignore
    }
  }

  private async pull(): Promise<VideoSample | null> {
    if (this.exhausted || !this.iterator) return null;
    const next = await this.iterator.next();
    if (next.done) {
      this.exhausted = true;
      return null;
    }
    return (next.value as VideoSample | undefined) ?? null;
  }
}
