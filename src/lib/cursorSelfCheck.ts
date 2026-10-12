/**
 * cursorSelfCheck.ts
 *
 * Runs the cursor pipeline for real, in the real renderer.
 *
 * ── Why this runs in the app and not in vitest ─────────────────────────────────
 * The one link in the cursor chain that unit tests cannot reach is
 * `rasterizeSvg`: it calls `createImageBitmap`, which does not exist under
 * jsdom. So the pack assertions in `cursorPackData.test.ts` prove the *data* is
 * sound, and nothing proves the artwork actually rasterises.
 *
 * That gap is not academic. A pack whose SVG Chromium refuses to size — an
 * `<svg>` with only a `viewBox` and no intrinsic width/height is the classic
 * case — rasterises to a 0x0 bitmap. The preview then silently falls back to
 * the built-in arrow and the user concludes the feature is broken, with nothing
 * anywhere reporting a failure.
 *
 * This check runs during a smoke run and reports the outcome through the
 * existing `smoke:ready` handshake, which turns "the cursor pack silently does
 * nothing" into a red build.
 */

import { getCursorPackRegistry, type CursorPack } from "@/lib/cursorPack";
import { resolveCursorArtwork } from "@/lib/cursorArtwork";
import type { CursorType } from "@/lib/cursorSettings";

export interface CursorSelfCheckFailure {
  packId: string;
  cursorType: string;
  reason: string;
}

export interface CursorSelfCheckResult {
  ok: boolean;
  /** How many (pack, type) pairs were exercised. */
  attempted: number;
  failures: CursorSelfCheckFailure[];
  /**
   * Sizes of the first few bitmaps. Present because the interesting failure is
   * not an exception but a *0x0* bitmap, which looks like success from the
   * outside and draws nothing.
   */
  sampleSizes: Array<{ packId: string; cursorType: string; width: number; height: number }>;
}

/** Cursor types exercised per pack. */
const PROBE_TYPES: CursorType[] = ["default", "pointer", "text"];

/**
 * Verify every registered pack rasterises to a bitmap with real dimensions.
 *
 * Returns rather than throws: the caller reports the result, and a failure here
 * is information about the packs, not a reason to abort startup.
 */
export async function runCursorSelfCheck(): Promise<CursorSelfCheckResult> {
  const packs = getCursorPackRegistry();
  const failures: CursorSelfCheckFailure[] = [];
  const sampleSizes: CursorSelfCheckResult["sampleSizes"] = [];
  let attempted = 0;

  // `resolveCursorArtwork` memoises, so probing the same pair twice would read
  // a cache entry and prove nothing about rasterisation.
  for (const pack of packs) {
    for (const type of PROBE_TYPES) {
      attempted += 1;
      let resolved: Awaited<ReturnType<typeof resolveCursorArtwork>> = null;
      try {
        resolved = await resolveCursorArtwork(pack.id, type);
      } catch (err) {
        failures.push({
          packId: pack.id,
          cursorType: type,
          reason: `threw: ${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }

      if (!resolved || !resolved.bitmap) {
        failures.push({
          packId: pack.id,
          cursorType: type,
          reason: "resolveCursorArtwork returned no bitmap",
        });
        continue;
      }

      const { width, height } = resolved.bitmap;
      if (sampleSizes.length < 5) {
        sampleSizes.push({ packId: pack.id, cursorType: type, width, height });
      }

      // The failure this whole check exists for: a bitmap that decoded but has
      // no area. `drawImage` on it is a silent no-op, so the cursor would vanish
      // with no error anywhere.
      if (!(width > 0 && height > 0)) {
        failures.push({
          packId: pack.id,
          cursorType: type,
          reason: `rasterised to ${width}x${height} — draws nothing`,
        });
      }
    }
  }

  return { ok: failures.length === 0, attempted, failures, sampleSizes };
}

/**
 * Verify the built-in glyphs rasterise too.
 *
 * These are the fallback for every failure above, so a broken fallback turns
 * "the pack did not load" into "there is no cursor at all".
 */
export async function runBuiltinCursorSelfCheck(): Promise<CursorSelfCheckResult> {
  const failures: CursorSelfCheckFailure[] = [];
  const sampleSizes: CursorSelfCheckResult["sampleSizes"] = [];
  let attempted = 0;

  for (const type of PROBE_TYPES) {
    attempted += 1;
    const resolved = await resolveCursorArtwork(null, type);
    if (!resolved || !resolved.bitmap) {
      failures.push({
        packId: "<builtin>",
        cursorType: type,
        reason: "built-in glyph produced no bitmap",
      });
      continue;
    }
    const { width, height } = resolved.bitmap;
    if (sampleSizes.length < 5) {
      sampleSizes.push({ packId: "<builtin>", cursorType: type, width, height });
    }
    if (!(width > 0 && height > 0)) {
      failures.push({
        packId: "<builtin>",
        cursorType: type,
        reason: `built-in glyph rasterised to ${width}x${height}`,
      });
    }
  }

  return { ok: failures.length === 0, attempted, failures, sampleSizes };
}

/** Pack count only — cheap, and useful context when a check fails. */
export function registeredPackSummary(): { total: number; ids: string[] } {
  const packs: CursorPack[] = getCursorPackRegistry();
  return { total: packs.length, ids: packs.map((p) => p.id) };
}