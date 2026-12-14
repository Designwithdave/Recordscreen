/**
 * Audio plumbing for captions: Whisper wants 16 kHz mono Float32 PCM.
 *
 *  - decodeToWhisperPcm(): a finished recording (Blob or URL) → PCM, for
 *    "Generate captions" in the editor.
 *  - LiveAudioChunker: a live MediaStream → PCM chunks cut at pauses in
 *    speech, for live captions while recording.
 */

export const WHISPER_SAMPLE_RATE = 16000;

export class NoAudioTrackError extends Error {
  constructor() {
    super("This recording has no audio track to transcribe.");
    this.name = "NoAudioTrackError";
  }
}

async function readSource(source: Blob | string): Promise<ArrayBuffer> {
  if (typeof source !== "string") return source.arrayBuffer();
  const response = await fetch(source);
  if (!response.ok) throw new Error(`Could not read the recording (${response.status}).`);
  return response.arrayBuffer();
}

/** Mix to mono and resample to 16 kHz with an OfflineAudioContext. */
export async function resampleToWhisper(buffer: AudioBuffer): Promise<Float32Array> {
  const length = Math.max(1, Math.ceil(buffer.duration * WHISPER_SAMPLE_RATE));
  const offline = new OfflineAudioContext(1, length, WHISPER_SAMPLE_RATE);
  const node = offline.createBufferSource();
  node.buffer = buffer;
  node.connect(offline.destination);
  node.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0).slice();
}

export async function decodeToWhisperPcm(source: Blob | string): Promise<Float32Array> {
  const data = await readSource(source);
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(data);
  } catch {
    throw new NoAudioTrackError();
  } finally {
    void ctx.close();
  }
  if (decoded.length === 0 || decoded.duration === 0) throw new NoAudioTrackError();
  return resampleToWhisper(decoded);
}

export function rms(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0;
  const end = Math.min(to, samples.length);
  for (let i = from; i < end; i++) sum += samples[i] * samples[i];
  const count = end - from;
  return count > 0 ? Math.sqrt(sum / count) : 0;
}

/** Linear-interpolation resampler for live audio (cheap, good enough for ASR). */
export function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input.slice();
  const ratio = fromRate / toRate;
  const length = Math.floor(input.length / ratio);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const pos = i * ratio;
    const index = Math.floor(pos);
    const frac = pos - index;
    const a = input[index] ?? 0;
    const b = input[index + 1] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

export interface LiveAudioChunk {
  /** 16 kHz mono PCM. */
  pcm: Float32Array;
  /** Where this chunk starts on the recording clock, in seconds. */
  startTime: number;
  /** True if the chunk contains enough energy to be worth transcribing. */
  hasSpeech: boolean;
}

export interface LiveAudioChunkerOptions {
  /** Shortest chunk before a pause may close it. */
  minChunkSeconds?: number;
  /** Chunks are force-closed at this length even mid-speech. */
  maxChunkSeconds?: number;
  /** Silence this long ends a chunk. */
  pauseSeconds?: number;
  /** RMS below this counts as silence. */
  silenceRms?: number;
  onChunk: (chunk: LiveAudioChunk) => void;
}

/**
 * Taps a MediaStream's audio and emits chunks cut at natural pauses. The
 * clock only advances while `setRecording(true)`, so pausing a recording
 * pauses the caption timeline with it and cue times stay on the video clock.
 */
export class LiveAudioChunker {
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;
  private pending: Float32Array[] = [];
  private pendingSamples = 0;
  private silentSamples = 0;
  private speechSamples = 0;
  private recordedSamples = 0;
  private chunkStartSample = 0;
  private recording = false;
  private readonly opts: Required<Omit<LiveAudioChunkerOptions, "onChunk">> & Pick<LiveAudioChunkerOptions, "onChunk">;

  constructor(options: LiveAudioChunkerOptions) {
    this.opts = {
      minChunkSeconds: options.minChunkSeconds ?? 1.5,
      maxChunkSeconds: options.maxChunkSeconds ?? 6,
      pauseSeconds: options.pauseSeconds ?? 0.45,
      silenceRms: options.silenceRms ?? 0.012,
      onChunk: options.onChunk,
    };
  }

  /**
   * Attach (or re-attach) an audio source. Re-attaching keeps the clock and
   * any buffered speech, so a stream swap mid-take doesn't shift later cues.
   */
  start(stream: MediaStream): void {
    this.teardownGraph();
    const tracks = stream.getAudioTracks();
    if (tracks.length === 0) return;
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(new MediaStream(tracks));
    // ScriptProcessorNode is deprecated but needs no separate worklet module,
    // which keeps this working under the app's file:// + strict CSP setup.
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const sink = ctx.createGain();
    sink.gain.value = 0; // keep the graph pulling without playing the mic back
    processor.onaudioprocess = (event) => this.handleAudio(event.inputBuffer.getChannelData(0), ctx.sampleRate);
    source.connect(processor);
    processor.connect(sink);
    sink.connect(ctx.destination);
    this.ctx = ctx;
    this.source = source;
    this.processor = processor;
    this.sink = sink;
    void ctx.resume().catch(() => undefined);
  }

  setRecording(recording: boolean): void {
    if (this.recording && !recording) this.flush();
    this.recording = recording;
  }

  /** Recording-clock time in seconds. */
  get currentTime(): number {
    return this.recordedSamples / WHISPER_SAMPLE_RATE;
  }

  stop(): void {
    this.flush();
    this.teardownGraph();
    this.recording = false;
  }

  private teardownGraph(): void {
    this.processor?.disconnect();
    this.source?.disconnect();
    this.sink?.disconnect();
    if (this.processor) this.processor.onaudioprocess = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.source = null;
    this.processor = null;
    this.sink = null;
  }

  private handleAudio(input: Float32Array, sampleRate: number): void {
    if (!this.recording) return;
    const pcm = resampleLinear(input, sampleRate, WHISPER_SAMPLE_RATE);
    if (this.pendingSamples === 0) this.chunkStartSample = this.recordedSamples;
    this.pending.push(pcm);
    this.pendingSamples += pcm.length;
    this.recordedSamples += pcm.length;

    const level = rms(pcm);
    if (level < this.opts.silenceRms) {
      this.silentSamples += pcm.length;
    } else {
      this.silentSamples = 0;
      this.speechSamples += pcm.length;
    }

    const seconds = this.pendingSamples / WHISPER_SAMPLE_RATE;
    const pause = this.silentSamples / WHISPER_SAMPLE_RATE;
    const longEnough = seconds >= this.opts.minChunkSeconds;
    if (seconds >= this.opts.maxChunkSeconds || (longEnough && pause >= this.opts.pauseSeconds)) {
      this.flush();
    } else if (this.speechSamples === 0 && pause >= this.opts.pauseSeconds) {
      // Pure silence so far: drop it rather than letting it pile up.
      this.reset();
    }
  }

  private flush(): void {
    if (this.pendingSamples === 0) return;
    const pcm = new Float32Array(this.pendingSamples);
    let offset = 0;
    for (const part of this.pending) {
      pcm.set(part, offset);
      offset += part.length;
    }
    // Speech must make up at least ~0.25 s of the chunk; otherwise Whisper
    // tends to hallucinate filler ("Thank you.") on near-silence.
    const hasSpeech = this.speechSamples >= WHISPER_SAMPLE_RATE * 0.25;
    const startTime = this.chunkStartSample / WHISPER_SAMPLE_RATE;
    this.reset();
    this.opts.onChunk({ pcm, startTime, hasSpeech });
  }

  private reset(): void {
    this.pending = [];
    this.pendingSamples = 0;
    this.silentSamples = 0;
    this.speechSamples = 0;
  }
}

export interface PcmWindow {
  /** Offset of this window in the full audio, in seconds. */
  start: number;
  pcm: Float32Array;
}

/**
 * Split long audio into windows Whisper can take in one pass (≤ maxSeconds),
 * cutting at the quietest 100 ms in the last few seconds of each window so
 * words aren't sliced in half.
 */
export function splitPcmAtPauses(pcm: Float32Array, maxSeconds = 28, searchSeconds = 4): PcmWindow[] {
  const rate = WHISPER_SAMPLE_RATE;
  const maxLen = Math.floor(maxSeconds * rate);
  const frame = Math.floor(0.1 * rate);
  const windows: PcmWindow[] = [];
  let start = 0;
  while (start < pcm.length) {
    let end = Math.min(pcm.length, start + maxLen);
    if (end < pcm.length) {
      const searchFrom = Math.max(start + frame, end - Math.floor(searchSeconds * rate));
      let bestCut = end;
      let bestLevel = Infinity;
      for (let pos = searchFrom; pos + frame <= end; pos += frame) {
        const level = rms(pcm, pos, pos + frame);
        if (level < bestLevel) {
          bestLevel = level;
          bestCut = pos + Math.floor(frame / 2);
        }
      }
      end = bestCut;
    }
    windows.push({ start: start / rate, pcm: pcm.subarray(start, end) });
    start = end;
  }
  return windows;
}
