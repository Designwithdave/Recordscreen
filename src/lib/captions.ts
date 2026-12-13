/**
 * Captions — data model and pure helpers shared by the recorder (live
 * captions), the editor (generate / edit / preview) and both export paths
 * (burn-in). Nothing in here touches the DOM, workers or IPC, so it is safe to
 * import from the export worker and easy to unit test.
 *
 * Times are always in SOURCE-VIDEO seconds — the same clock the compositor's
 * `videoTime` uses — so trimming a clip never needs the cues to be shifted.
 */

export type CaptionSource = "live" | "generated" | "manual";

export interface CaptionCue {
  id: string;
  /** Start, in source-video seconds. */
  start: number;
  /** End, in source-video seconds. Always > start. */
  end: number;
  text: string;
  source?: CaptionSource;
}

export type CaptionPosition = "bottom" | "top";

export interface CaptionStyle {
  /** Show captions in the editor preview. */
  visible: boolean;
  /** Draw captions into the exported video frames. */
  burnIn: boolean;
  /** Text size relative to the default (1 = default). */
  fontScale: number;
  position: CaptionPosition;
}

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  visible: true,
  burnIn: true,
  fontScale: 1,
  position: "bottom",
};

/** Whisper chunk as returned by the ASR pipeline with `return_timestamps`. */
export interface TranscriptChunk {
  text: string;
  timestamp: [number, number | null];
}

const MAX_CUE_CHARS = 84; // ~two lines of 42 characters, the usual subtitle limit
const MAX_CUE_SECONDS = 6;
const MIN_CUE_SECONDS = 0.6;

let cueCounter = 0;
export function createCueId(): string {
  cueCounter += 1;
  return `cue-${Date.now().toString(36)}-${cueCounter.toString(36)}`;
}

/**
 * Whisper emits these for silence / non-speech; they should never end up on
 * screen. Matching is on the whole (trimmed) text.
 */
const NON_SPEECH_PATTERNS = [
  /^\s*[[(].*[\])]\s*$/, // [BLANK_AUDIO], (music), [ Silence ]
  /^\s*[♪♫\s.]*\s*$/,
  /^\s*$/,
];

export function isNonSpeech(text: string): boolean {
  return NON_SPEECH_PATTERNS.some((pattern) => pattern.test(text));
}

export function cleanCaptionText(text: string): string {
  return text
    .replace(/\[(?:BLANK_AUDIO|MUSIC|NOISE|SILENCE)\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Split one span of speech into readable cues: at most ~84 characters and
 * ~6 seconds each, breaking on sentence ends first, then on word boundaries.
 * Time is shared out proportionally to text length.
 */
export function splitIntoCues(
  text: string,
  start: number,
  end: number,
  source: CaptionSource,
): CaptionCue[] {
  const clean = cleanCaptionText(text);
  if (!clean || isNonSpeech(clean)) return [];
  const safeEnd = Math.max(end, start + MIN_CUE_SECONDS);
  const duration = safeEnd - start;

  const words = clean.split(" ");
  const pieces: string[] = [];
  let current = "";
  const maxCharsByTime = Math.max(
    24,
    Math.floor((clean.length / Math.max(duration, 0.001)) * MAX_CUE_SECONDS),
  );
  const limit = Math.min(MAX_CUE_CHARS, maxCharsByTime);

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > limit && current) {
      pieces.push(current);
      current = word;
    } else {
      current = candidate;
    }
    // Prefer ending a cue at the end of a sentence once it has some length.
    if (/[.!?]$/.test(word) && current.length >= limit * 0.45) {
      pieces.push(current);
      current = "";
    }
  }
  if (current) pieces.push(current);

  const totalChars = pieces.reduce((sum, piece) => sum + piece.length, 0) || 1;
  const cues: CaptionCue[] = [];
  let cursor = start;
  pieces.forEach((piece, index) => {
    const share = (piece.length / totalChars) * duration;
    const cueEnd = index === pieces.length - 1 ? safeEnd : cursor + share;
    cues.push({ id: createCueId(), start: cursor, end: cueEnd, text: piece, source });
    cursor = cueEnd;
  });
  return cues;
}

/**
 * Convert Whisper chunks (relative to the audio that was transcribed) into
 * cues on the video clock. `offset` is where that audio starts in the video;
 * `audioDuration` closes a final chunk whose end timestamp is null.
 */
export function chunksToCues(
  chunks: TranscriptChunk[],
  offset: number,
  audioDuration: number,
  source: CaptionSource,
): CaptionCue[] {
  const cues: CaptionCue[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const [rawStart, rawEnd] = chunk.timestamp;
    if (!Number.isFinite(rawStart)) continue;
    const nextStart = chunks[i + 1]?.timestamp[0];
    const end =
      rawEnd !== null && Number.isFinite(rawEnd)
        ? rawEnd
        : Number.isFinite(nextStart)
          ? (nextStart as number)
          : audioDuration;
    cues.push(...splitIntoCues(chunk.text, offset + rawStart, offset + Math.max(end, rawStart), source));
  }
  return normalizeCues(cues);
}

/** Sort, drop empty cues, fix overlaps and clamp into [0, duration]. */
export function normalizeCues(cues: CaptionCue[], duration?: number): CaptionCue[] {
  const maxTime = duration !== undefined && Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  const sorted = cues
    .filter((cue) => cue.text.trim().length > 0 && Number.isFinite(cue.start) && Number.isFinite(cue.end))
    .map((cue) => ({
      ...cue,
      start: Math.max(0, Math.min(cue.start, maxTime)),
      end: Math.max(0, Math.min(cue.end, maxTime)),
    }))
    .sort((a, b) => a.start - b.start);

  const result: CaptionCue[] = [];
  for (const cue of sorted) {
    const previous = result[result.length - 1];
    if (previous && previous.end > cue.start) {
      previous.end = Math.max(previous.start + 0.05, cue.start);
    }
    if (cue.end - cue.start < 0.05) {
      if (cue.start + 0.05 > maxTime) continue;
      cue.end = cue.start + Math.min(MIN_CUE_SECONDS, maxTime - cue.start);
    }
    result.push(cue);
  }
  return result;
}

/** The cue visible at `time`, or null. Cues must be sorted (normalizeCues). */
export function getActiveCue(cues: readonly CaptionCue[] | null | undefined, time: number): CaptionCue | null {
  if (!cues || cues.length === 0 || !Number.isFinite(time)) return null;
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (time < cue.start) hi = mid - 1;
    else if (time >= cue.end) lo = mid + 1;
    else return cue;
  }
  return null;
}

// ── Subtitle file formats ─────────────────────────────────────────────────

function formatTimestamp(seconds: number, separator: "," | "."): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const pad = (value: number, size = 2) => value.toString().padStart(size, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}${separator}${pad(ms, 3)}`;
}

/**
 * SRT text. `trimStart` shifts cues so 0 is the start of the exported clip,
 * and cues outside [trimStart, trimEnd] are dropped or clipped.
 */
export function toSrt(cues: readonly CaptionCue[], trimStart = 0, trimEnd = Infinity): string {
  return clipCuesToRange(cues, trimStart, trimEnd)
    .map(
      (cue, index) =>
        `${index + 1}\n${formatTimestamp(cue.start, ",")} --> ${formatTimestamp(cue.end, ",")}\n${cue.text}\n`,
    )
    .join("\n");
}

export function toVtt(cues: readonly CaptionCue[], trimStart = 0, trimEnd = Infinity): string {
  const body = clipCuesToRange(cues, trimStart, trimEnd)
    .map((cue) => `${formatTimestamp(cue.start, ".")} --> ${formatTimestamp(cue.end, ".")}\n${cue.text}\n`)
    .join("\n");
  return `WEBVTT\n\n${body}`;
}

export function clipCuesToRange(
  cues: readonly CaptionCue[],
  rangeStart: number,
  rangeEnd: number,
): CaptionCue[] {
  return cues
    .filter((cue) => cue.end > rangeStart && cue.start < rangeEnd)
    .map((cue) => ({
      ...cue,
      start: Math.max(cue.start, rangeStart) - rangeStart,
      end: Math.min(cue.end, rangeEnd) - rangeStart,
    }));
}

// ── Drawing ───────────────────────────────────────────────────────────────

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// System fonts only: the export worker can't see the app's web fonts, and the
// preview must wrap lines exactly like the burned-in export.
export const CAPTION_FONT_FAMILY =
  '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif';

/** Greedy word wrap using the context's current font. */
export function wrapCaptionLines(ctx: Pick<Ctx2D, "measureText">, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Geometry shared by the canvas drawer and the editor's DOM overlay so the
 * preview and the export place captions identically. All values are in the
 * output frame's pixels.
 */
export function getCaptionLayout(frameWidth: number, frameHeight: number, style: Pick<CaptionStyle, "fontScale" | "position">) {
  const base = Math.min(frameWidth, frameHeight * (16 / 9));
  const fontSize = Math.max(12, Math.round(base * 0.028 * (style.fontScale || 1)));
  const margin = Math.round(frameHeight * 0.06);
  return {
    fontSize,
    lineHeight: Math.round(fontSize * 1.3),
    paddingX: Math.round(fontSize * 0.6),
    paddingY: Math.round(fontSize * 0.35),
    radius: Math.round(fontSize * 0.35),
    maxTextWidth: frameWidth * 0.8,
    margin,
    position: style.position,
  };
}

/** Draw one caption onto a full output frame. Leaves the context state as found. */
export function drawCaption(
  ctx: Ctx2D,
  text: string,
  frameWidth: number,
  frameHeight: number,
  style: Pick<CaptionStyle, "fontScale" | "position">,
): void {
  const clean = text.trim();
  if (!clean) return;
  const layout = getCaptionLayout(frameWidth, frameHeight, style);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.font = `600 ${layout.fontSize}px ${CAPTION_FONT_FAMILY}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const lines = wrapCaptionLines(ctx, clean, layout.maxTextWidth).slice(-3);
  const textWidth = Math.max(...lines.map((line) => ctx.measureText(line).width));
  const boxWidth = textWidth + layout.paddingX * 2;
  const boxHeight = lines.length * layout.lineHeight + layout.paddingY * 2;
  const boxX = (frameWidth - boxWidth) / 2;
  const boxY =
    layout.position === "top" ? layout.margin : frameHeight - layout.margin - boxHeight;

  ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(boxX, boxY, boxWidth, boxHeight, layout.radius);
  } else {
    ctx.rect(boxX, boxY, boxWidth, boxHeight);
  }
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  lines.forEach((line, index) => {
    ctx.fillText(
      line,
      frameWidth / 2,
      boxY + layout.paddingY + layout.lineHeight * index + layout.lineHeight / 2,
    );
  });
  ctx.restore();
}

/**
 * Options carried into the export compositors. `cues` must already be
 * normalized (sorted) so getActiveCue can binary-search them per frame.
 */
export interface CaptionRenderOptions {
  cues: CaptionCue[];
  style: Pick<CaptionStyle, "fontScale" | "position">;
}

export function drawCaptionAtTime(
  ctx: Ctx2D,
  captions: CaptionRenderOptions | null | undefined,
  videoTime: number,
  frameWidth: number,
  frameHeight: number,
): void {
  if (!captions || captions.cues.length === 0) return;
  const cue = getActiveCue(captions.cues, videoTime);
  if (cue) drawCaption(ctx, cue.text, frameWidth, frameHeight, captions.style);
}
