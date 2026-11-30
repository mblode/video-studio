import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { StitchCommandOptions } from "./stitch.js";

function ffmpeg(args: string[]): void {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", ...args], {
    stdio: "pipe",
    timeout: 30_000,
  });
}

export function tone(path: string, frequency = 220): void {
  ffmpeg(["-f", "lavfi", "-i", `sine=frequency=${frequency}:duration=2`, path]);
}

function clip(path: string, colour: string): void {
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `color=c=${colour}:s=64x64:r=24:d=2`,
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=330:duration=2",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-shortest",
    path,
  ]);
}

interface FixtureShot {
  beat?: string;
  duration?: number;
  id: string;
  prompt: string;
}

/**
 * A real two-shot film on disk: shots.json, a final manifest and one
 * downloaded take per shot, small enough for ffmpeg to cut in well under a
 * second. Shot `a` also has a second take (v002) to swap to.
 */
export async function generatedFilm(
  film: Record<string, unknown> = {},
  shots: FixtureShot[] = [
    { duration: 5, id: "a", prompt: "A red field." },
    { duration: 5, id: "b", prompt: "A blue field." },
  ]
): Promise<{ dir: string; shotsFile: string }> {
  const dir = await mkdtemp(join(tmpdir(), "vs-film-"));
  const shotsFile = join(dir, "shots.json");
  await writeFile(
    shotsFile,
    JSON.stringify({ film: { title: "Fixture", ...film }, shots })
  );
  const entries: Record<string, unknown> = {};
  for (const [index, shot] of shots.entries()) {
    const takes = index === 0 ? [1, 2] : [1];
    await mkdir(join(dir, "output", "clips", shot.id), { recursive: true });
    const versions = takes.map((version) => {
      const outputPath = `output/clips/${shot.id}/v00${version}.mp4`;
      clip(join(dir, outputPath), version === 1 ? "red" : "green");
      return {
        outputPath,
        status: "downloaded",
        taskId: `${shot.id}-${version}`,
        version,
      };
    });
    entries[shot.id] = {
      attempts: takes.length,
      outputPath: versions[0]?.outputPath,
      selectedVersion: 1,
      shotId: shot.id,
      status: "downloaded",
      taskId: `${shot.id}-1`,
      versions,
    };
  }
  await writeFile(
    join(dir, "tasks.json"),
    JSON.stringify({ entries, shotsFile, version: 2 })
  );
  return { dir, shotsFile };
}

export function stitchOptions(
  overrides: Partial<StitchCommandOptions> = {}
): StitchCommandOptions {
  return {
    allowTempAudio: false,
    draft: false,
    dryRun: false,
    font: "Helvetica",
    grade: false,
    latest: false,
    musicGain: -12,
    muteClips: false,
    narrationGain: 0,
    sfxGain: 0,
    why: "Compare the selected takes.",
    xfade: 0,
    ...overrides,
  };
}
