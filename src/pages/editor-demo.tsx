import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { buildEditorTimelineState } from "@/lib/timelineState";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import { useEditorSessionStore } from "@/state/editorSession";

const SAMPLE_VIDEO_URL = "/dev-samples/editor-sample.mp4";
const SAMPLE_THUMBNAIL_URL = "/dev-samples/editor-sample-thumbnail.jpg";
const SAMPLE_WAVEFORM_URL = "/dev-samples/editor-sample-waveform.json";
const SAMPLE_DURATION = 15;

const SAMPLE_ZOOM_KEYFRAMES: ZoomKeyframe[] = [
  {
    time: 2.1,
    originX: 50,
    originY: 50,
    scale: 1.85,
    duration: 2.5,
    easing: "easeOut",
    source: "click",
    label: "Click",
  },
  {
    time: 7,
    originX: 50,
    originY: 50,
    scale: 1.35,
    duration: 2.4,
    easing: "easeOut",
    source: "hover",
    label: "Pause",
  },
];

type DemoNavigationState = {
  editorDemo?: {
    name: string;
    duration: number;
    thumbnailUrl: string;
    waveform: number[];
  };
};

export default function EditorDemoPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const createSession = useEditorSessionStore((state) => state.createSession);
  const patchSession = useEditorSessionStore((state) => state.patchSession);
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!import.meta.env.DEV || searchParams.get("demo") !== "1") {
      navigate("/", { replace: true });
      return;
    }
    if (started.current) return;
    started.current = true;

    let cancelled = false;
    void (async () => {
      try {
        const [videoResponse, waveformResponse] = await Promise.all([
          fetch(SAMPLE_VIDEO_URL),
          fetch(SAMPLE_WAVEFORM_URL),
        ]);
        if (!videoResponse.ok) throw new Error("The development sample video was not found.");
        if (!waveformResponse.ok) throw new Error("The development sample waveform was not found.");
        const [recordedBlob, waveform] = await Promise.all([
          videoResponse.blob(),
          waveformResponse.json() as Promise<number[]>,
        ]);
        if (cancelled) return;

        const session = createSession({
          recordedVideoUrl: SAMPLE_VIDEO_URL,
          recordedBlob,
          zoomKeyframes: SAMPLE_ZOOM_KEYFRAMES,
        });
        const timelineState = buildEditorTimelineState({
          currentTime: 3.4,
          duration: SAMPLE_DURATION,
          recordedVideoUrl: SAMPLE_VIDEO_URL,
          zoomKeyframes: SAMPLE_ZOOM_KEYFRAMES,
        });
        timelineState.clips = timelineState.clips.filter((clip) => clip.id === "screen-clip");
        patchSession(session.asset.id, {
          asset: {
            ...session.asset,
            duration: SAMPLE_DURATION,
            width: 1366,
            height: 768,
          },
          timelineState,
        });

        const state: DemoNavigationState = {
          editorDemo: {
            name: "Recording 1",
            duration: SAMPLE_DURATION,
            thumbnailUrl: SAMPLE_THUMBNAIL_URL,
            waveform,
          },
        };
        navigate(`/editor/${session.asset.id}?demo=1`, { replace: true, state });
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Could not load the editor sample.");
        }
      }
    })();

    return () => {
      cancelled = true;
      started.current = false;
    };
  }, [createSession, navigate, patchSession, searchParams]);

  return (
    <main className="sr-theme flex h-screen items-center justify-center bg-bg text-text" data-theme="dark">
      <p role={error ? "alert" : "status"} className="text-sm text-text-2">
        {error ?? "Preparing the editor sample…"}
      </p>
    </main>
  );
}
