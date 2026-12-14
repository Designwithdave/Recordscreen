import { useEffect, useRef, useState } from "react";
import {
  isExportRunning,
  logExportActivity,
  startExportActivity,
  subscribeToExportPause,
} from "@/lib/exportActivity";

const THUMBNAIL_WIDTH = 96;
const THUMBNAIL_HEIGHT = 54;
const MAX_SAMPLES = 10;

const cache = new Map<string, string[]>();

function cacheKey(src: string, start: number, end: number, count: number) {
  return `${src}|${start.toFixed(2)}|${end.toFixed(2)}|${count}`;
}

function sampleCountFor(widthPx: number) {
  return Math.max(3, Math.min(MAX_SAMPLES, Math.round(widthPx / 90)));
}

/**
 * Renders a filmstrip of evenly spaced frames for a clip by seeking a hidden
 * video element and painting each stop onto a small canvas. Results are cached
 * per (src, range) so re-renders and selection changes never re-seek.
 */
export function useClipThumbnails(
  src: string | undefined,
  start: number,
  end: number,
  widthPx: number,
  paused = false
): string[] {
  const sampleCount = sampleCountFor(widthPx);
  const key = src ? cacheKey(src, start, end, sampleCount) : null;
  const [frames, setFrames] = useState<string[]>(() => (key ? cache.get(key) ?? [] : []));
  const loadTokenRef = useRef(0);

  useEffect(() => {
    if (paused || isExportRunning()) {
      logExportActivity("THUMBNAIL GENERATION PAUSED", { src: key });
      return;
    }
    if (!src || !key) {
      setFrames([]);
      return;
    }
    const cached = cache.get(key);
    if (cached) {
      logExportActivity("THUMBNAIL CACHE HIT", { src: key, frames: cached.length });
      setFrames(cached);
      return;
    }

    const token = ++loadTokenRef.current;
    let video: HTMLVideoElement | null = document.createElement("video");
    let cancelled = false;

    const span = Math.max(0.05, end - start);
    const stops: number[] = [];
    for (let index = 0; index < sampleCount; index += 1) {
      // Keep the first tile identical to the media-rail poster frame.
      stops.push(start + (span * index) / sampleCount);
    }

    const canvas = document.createElement("canvas");
    canvas.width = THUMBNAIL_WIDTH;
    canvas.height = THUMBNAIL_HEIGHT;
    const context = canvas.getContext("2d");
    if (!context) {
      setFrames([]);
      return;
    }

    const stopActivity = startExportActivity("thumbnail-generation", {
      src: key,
      frameCount: sampleCount,
    });

    const finish = (results: string[]) => {
      if (cancelled || token !== loadTokenRef.current) return;
      if (results.length) cache.set(key, results);
      setFrames(results);
    };

    const cleanup = () => {
      if (!video) return;
      video.removeAttribute("src");
      try {
        video.load();
      } catch {
        // Revoked blob URLs throw on load(); the element is discarded anyway.
      }
      video = null;
    };

    let generationFinished = false;
    const cancelGeneration = () => {
      if (generationFinished || cancelled) return;
      cancelled = true;
      loadTokenRef.current += 1;
      logExportActivity("THUMBNAIL GENERATION CANCELLED", { src: key, reason: "export-started" });
      stopActivity();
      cleanup();
    };
    const unsubscribeExportPause = subscribeToExportPause(cancelGeneration);

    const seekTo = (time: number) =>
      new Promise<void>((resolve, reject) => {
        if (!video) {
          reject(new Error("released"));
          return;
        }
        const onSeeked = () => {
          video?.removeEventListener("loadeddata", onLoadedData);
          video?.removeEventListener("seeked", onSeeked);
          video?.removeEventListener("error", onError);
          resolve();
        };
        const onError = () => {
          video?.removeEventListener("loadeddata", onLoadedData);
          video?.removeEventListener("seeked", onSeeked);
          video?.removeEventListener("error", onError);
          reject(new Error("seek failed"));
        };
        const onLoadedData = () => {
          video?.removeEventListener("seeked", onSeeked);
          video?.removeEventListener("loadeddata", onLoadedData);
          video?.removeEventListener("error", onError);
          resolve();
        };
        video.addEventListener("seeked", onSeeked, { once: true });
        video.addEventListener("error", onError, { once: true });
        if (Math.abs(video.currentTime - time) < 0.001) {
          if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) resolve();
          else video.addEventListener("loadeddata", onLoadedData, { once: true });
        } else {
          video.currentTime = time;
        }
      });

    const run = async () => {
      const results: string[] = [];
      try {
        await new Promise<void>((resolve, reject) => {
          if (!video) {
            reject(new Error("released"));
            return;
          }
          const onReady = () => {
            video?.removeEventListener("loadeddata", onReady);
            video?.removeEventListener("error", onError);
            resolve();
          };
          const onError = () => {
            video?.removeEventListener("loadeddata", onReady);
            video?.removeEventListener("error", onError);
            reject(new Error("load failed"));
          };
          if (video.readyState >= 2) {
            resolve();
            return;
          }
          video.addEventListener("loadeddata", onReady, { once: true });
          video.addEventListener("error", onError, { once: true });
          video.muted = true;
          video.preload = "auto";
          video.src = src;
          video.load();
        });

        for (const stop of stops) {
          await seekTo(Math.max(0, stop));
          if (cancelled || token !== loadTokenRef.current) return;
          context.drawImage(video as HTMLVideoElement, 0, 0, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
          results.push(canvas.toDataURL("image/jpeg", 0.62));
        }
        finish(results);
      } catch {
        finish(results.length > 1 ? results : []);
      } finally {
        generationFinished = true;
        stopActivity();
        cleanup();
        unsubscribeExportPause();
      }
    };

    void run();

    return () => {
      cancelled = true;
      logExportActivity("THUMBNAIL GENERATION CANCELLED", { src: key });
      stopActivity();
      cleanup();
      unsubscribeExportPause();
    };
  }, [end, key, paused, sampleCount, src, start]);

  return frames;
}
