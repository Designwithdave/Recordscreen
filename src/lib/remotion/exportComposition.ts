import path from "node:path";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import type { EditorSessionRecord } from "@/state/editorSession";
import {
  buildScreenRecordingCompositionData,
  type ScreenRecordingCompositionProps,
} from "./buildCompositionData";

export async function exportEditorSessionWithRemotion(
  session: EditorSessionRecord,
  outputLocation: string,
): Promise<{ outputLocation: string }> {
  const inputProps: ScreenRecordingCompositionProps =
    buildScreenRecordingCompositionData(session);

  const entryPoint = path.resolve(process.cwd(), "src/remotion/Root.tsx");
  const bundled = await bundle({
    entryPoint,
    webpackOverride: (config) => config,
  });

  const composition = await selectComposition({
    serveUrl: bundled,
    id: "ScreenRecordingComposition",
    inputProps,
  });

  await renderMedia({
    composition,
    serveUrl: bundled,
    codec: "h264",
    outputLocation,
    inputProps,
  });

  return { outputLocation };
}
