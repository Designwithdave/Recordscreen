import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { path: ffprobePath } = require("@ffprobe-installer/ffprobe");
for (const file of ["dev-samples/editor-sample.mp4", "artifacts/exports/Recording 1.mp4"]) {
  console.log(file);
  console.log(execFileSync(ffprobePath, ["-v", "error", "-show_entries", "format=duration:stream=index,codec_type,codec_name,duration,start_time,nb_frames", "-of", "json", file], { encoding: "utf8" }));
}
