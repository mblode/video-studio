import { describe, expect, it } from "vitest";

import { frameTimestamps, probeWarnings } from "./review.js";
import type { ManifestEntry } from "./types.js";

const params: NonNullable<ManifestEntry["params"]> = {
  duration: 10,
  generateAudio: true,
  model: "m",
  ratio: "16:9",
  resolution: "1080p",
  watermark: false,
};

const gaps = (stamps: number[]) =>
  stamps.slice(1).map((stamp, index) => stamp - (stamps[index] ?? 0));

describe("frameTimestamps", () => {
  it.each([4, 8.041667, 10.5, 15, 30, 30.041667])(
    "leaves no gap above a second in a %ss clip",
    (duration) => {
      const stamps = frameTimestamps(duration);
      expect(stamps[0]).toBe(0);
      expect(stamps.at(-1)).toBeLessThan(duration);
      expect(duration - (stamps.at(-1) ?? 0)).toBeLessThan(1);
      expect(Math.max(...gaps(stamps))).toBeLessThanOrEqual(1 + 1e-9);
    }
  );

  it("still takes an explicit frame count", () => {
    expect(frameTimestamps(30, 3)).toEqual([0, 14.7, 29.4]);
    expect(frameTimestamps(30, 1)).toEqual([15]);
  });
});

describe("probeWarnings", () => {
  it("is silent when the clip matches what was requested", () => {
    expect(
      probeWarnings({ duration: 10, height: 1080, width: 1920 }, params)
    ).toEqual([]);
  });

  it("flags a clip that came back the wrong length", () => {
    const warnings = probeWarnings(
      { duration: 6, height: 1080, width: 1920 },
      params
    );
    expect(warnings.some((w) => w.includes("duration"))).toBe(true);
  });

  it("flags a wrong aspect ratio", () => {
    const warnings = probeWarnings(
      { duration: 10, height: 1080, width: 1080 },
      params
    );
    expect(warnings.some((w) => w.includes("aspect"))).toBe(true);
  });

  it("flags a clip rendered below the requested resolution", () => {
    const warnings = probeWarnings(
      { duration: 10, height: 480, width: 854 },
      params
    );
    expect(warnings.some((w) => w.includes("short side"))).toBe(true);
  });

  it("never flags an auto-duration (-1) clip on length", () => {
    const warnings = probeWarnings(
      { duration: 4, height: 1080, width: 1920 },
      { ...params, duration: -1 }
    );
    expect(warnings.some((w) => w.includes("duration"))).toBe(false);
  });

  it("is silent when no params were recorded", () => {
    expect(probeWarnings({ duration: 6, height: 480, width: 854 })).toEqual([]);
  });
});
