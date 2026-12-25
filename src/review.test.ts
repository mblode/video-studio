import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runFfmpeg } from "./ffmpeg.js";
import {
  frameTimestamps,
  heldTailWarning,
  motionArgs,
  probeWarnings,
} from "./review.js";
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

describe("held tail", () => {
  let dir = "";
  const clip = (name: string) => join(dir, `${name}.mp4`);

  // Synthetic clips: a full-frame moving test pattern, optionally frozen on its
  // last frame.
  const render = (name: string, moving: number, frozen: number) =>
    runFfmpeg([
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=320x180:rate=24:duration=${moving}`,
      "-vf",
      `tpad=stop_mode=clone:stop_duration=${frozen}`,
      "-pix_fmt",
      "yuv420p",
      clip(name),
    ]);
  const check = async (
    name: string,
    trim?: { duration: number; start: number }
  ) => heldTailWarning(await runFfmpeg(motionArgs(clip(name), trim)));

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "vs-held-"));
    await render("moving", 4, 0);
    await render("short-settle", 3.5, 0.5);
    await render("held", 2.5, 1.5);
  });
  afterAll(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  it("flags a clip that freezes before its end", async () => {
    await expect(check("held")).resolves.toMatch(
      /held or frozen tail: the last 1\.\d\ds/u
    );
  });

  it("is silent on continuous motion and a brief settle", async () => {
    await expect(check("moving")).resolves.toBeUndefined();
    await expect(check("short-settle")).resolves.toBeUndefined();
  });

  it("only checks the part of the clip the trim keeps", async () => {
    await expect(
      check("held", { duration: 2.5, start: 0 })
    ).resolves.toBeUndefined();
  });
});
