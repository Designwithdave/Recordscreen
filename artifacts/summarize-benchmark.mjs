import fs from "node:fs";
for (const file of process.argv.slice(2)) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  console.log(file);
  for (const run of data.runs) {
    const profile = run.rendererActivity?.find((event) => event.text.includes("[ExportProfile]"));
    const activities = run.rendererActivity?.filter((event) => event.text.includes("[ExportActivity]") && /(START|STOP|OVERLAP|DEFERRED|ACTIVE DURING EXPORT|PAUSED)/.test(event.text)).map((event) => event.text.match(/\[ExportActivity\].*?(?:START|STOP|OVERLAP|DEFERRED|ACTIVE DURING EXPORT|PAUSED).*$/)?.[0]);
    console.log(JSON.stringify({
      run: run.run,
      elapsed: run.elapsed,
      estimateBefore: run.estimateBefore,
      bytes: run.fileSizeBytes,
      videoDuration: run.videoDurationSec,
      audioDuration: run.audioDurationSec,
      profile: profile?.text,
      activities,
    }));
  }
}
