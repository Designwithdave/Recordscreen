import { describe, expect, it } from "vitest";
import { buildAudioFilter } from "./audioFilter";

describe("buildAudioFilter", () => {
  it("trims to the source clip interval and resets timestamps", () => {
    expect(buildAudioFilter(2.1, 12.9, 1)).toBe(
      "atrim=start=2.100000:duration=12.900000,asetpts=PTS-STARTPTS",
    );
  });

  it.each([
    [0.5, "atempo=0.5000"],
    [1, null],
    [1.5, "atempo=1.5000"],
    [2, "atempo=2.0000"],
    [4, "atempo=2,atempo=2.0000"],
  ])("applies playback speed %s to the trimmed audio", (rate, expectedTempo) => {
    const filter = buildAudioFilter(2.1, 12.9, rate);
    expect(filter).toContain("atrim=start=2.100000:duration=12.900000");
    expect(filter).toContain("asetpts=PTS-STARTPTS");
    if (expectedTempo) expect(filter).toContain(expectedTempo);
    else expect(filter).not.toContain("atempo=");
  });
});
