import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { buildProgram } from "../program.js";
import { generatedFilm, tone } from "./film-fixture.js";
import { setJsonMode } from "./output.js";

async function vs(...args: string[]) {
  const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  try {
    await buildProgram().parseAsync(["node", "vs", ...args, "--json"]);
    return JSON.parse(
      stdout.mock.calls.map(([chunk]) => String(chunk)).join("")
    );
  } finally {
    stdout.mockRestore();
  }
}

async function hash(file: string) {
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
}

afterEach(() => setJsonMode(!process.stdout.isTTY));

it("compares recorded cuts without losing older manifest entries or guessing at legacy cuts", async () => {
  const { shotsFile, dir } = await generatedFilm();
  const music = join(dir, "tone.wav");
  tone(music);
  await vs(
    "audio",
    "record",
    music,
    "--kind",
    "owned",
    "--note",
    "Synthetic tone"
  );
  const first = await vs("stitch", shotsFile, "--why", "First assembly");
  await vs("use", shotsFile, "a", "v002");
  const second = await vs(
    "stitch",
    shotsFile,
    "--music",
    music,
    "--xfade",
    "0.5",
    "--why",
    "Try the green take"
  );

  for (const [render, take] of [
    [first, 1],
    [second, 2],
  ] as const) {
    const record = JSON.parse(await readFile(render.cutRecord, "utf-8"));
    expect(record.shotsFileSha256).toBe(await hash(shotsFile));
    expect(record.render.sha256).toBe(await hash(render.outputPath));
    for (const [id, version] of [
      ["a", take],
      ["b", 1],
    ] as const) {
      const path = `output/clips/${id}/v00${version}.mp4`;
      expect(record.shots).toContainEqual({
        id,
        path,
        sha256: await hash(join(dir, path)),
        source: "final",
        version,
      });
    }
  }
  const record = JSON.parse(await readFile(second.cutRecord, "utf-8"));
  expect(record.audio).toMatchObject([
    {
      path: "tone.wav",
      role: "music",
      sha256: await hash(music),
      source: "owned",
    },
  ]);
  const finals = join(dir, "output", "renders", "final");
  await writeFile(join(finals, "legacy.mp4"), "");
  await writeFile(join(finals, "legacy.cut.json"), "{}");
  const status = await vs("status", shotsFile);
  expect(status.entries).toHaveLength(2);
  expect(status.cuts).toMatchObject([
    { changes: [], file: "v001.mp4", why: "First assembly" },
    {
      changes: [
        "a: final v001 → final v002",
        expect.stringContaining("music: none → tone.wav"),
        expect.stringContaining("duration:"),
      ],
      file: "v002.mp4",
      why: "Try the green take",
    },
  ]);
});

it("does not prompt or write a render when stdout is piped, and writes nothing in dry runs", async () => {
  const { shotsFile, dir } = await generatedFilm();
  const before = await readdir(dir, { recursive: true });
  await expect(vs("stitch", shotsFile)).rejects.toMatchObject({
    code: "invalid_input",
  });
  for (const command of ["animatic", "stitch"]) {
    expect(await vs(command, shotsFile, "--dry-run")).toMatchObject({
      dryRun: true,
    });
  }
  expect(await readdir(dir, { recursive: true })).toEqual(before);
});

it("records the still used by an animatic next to a custom output", async () => {
  const { shotsFile, dir } = await generatedFilm();
  const still = join(dir, "still.png");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=green:s=64x64",
    "-frames:v",
    "1",
    still,
  ]);
  await writeFile(
    shotsFile,
    JSON.stringify({
      film: { title: "Reel" },
      shots: [
        {
          duration: 4,
          id: "a",
          prompt: "Green.",
          references: [
            { role: "first_frame", type: "image", url: "still.png" },
          ],
        },
      ],
    })
  );
  const output = join(dir, "rough.mp4");
  const result = await vs("animatic", shotsFile, "--output", output);
  expect(result.cutRecord).toBe(join(dir, "rough.cut.json"));
  expect(JSON.parse(await readFile(result.cutRecord, "utf-8"))).toMatchObject({
    kind: "animatic",
    render: { path: "rough.mp4" },
    shots: [
      {
        id: "a",
        path: "still.png",
        sha256: await hash(still),
        source: "still",
      },
    ],
  });
});
