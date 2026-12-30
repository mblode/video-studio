import { execFileSync } from "node:child_process";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { buildProgram } from "./program.js";
import { loadShotsFile } from "./shots.js";
import type { Shot, ShotsFile } from "./types.js";

const dirs: string[] = [];
async function fixtureDir() {
  const dir = await mkdtemp(join(tmpdir(), "vs-story-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true }))
  );
});

function vs(...args: string[]) {
  return buildProgram().parseAsync(args, { from: "user" });
}

it.each([
  { flags: ["--planned-duration", "61"], lock: true },
  { flags: ["--planned-duration", "60"], lock: false },
  { flags: ["--narrated"], lock: true },
  { flags: [], lock: false },
])("scaffolds reversible story lock with $flags", async ({ flags, lock }) => {
  const dir = await fixtureDir();
  await vs("init", dir, "--yes", "--duration", "5", ...flags);
  const { film } = await loadShotsFile(join(dir, "shots.json"));
  expect(film.defaults?.duration).toBe(5);
  expect(film.requireStoryLock ?? false).toBe(lock);
});

it("keeps both film registers on a forced re-scaffold", async () => {
  const dir = await fixtureDir();
  await vs("init", dir, "--yes");
  for (const name of ["AUDIO.md", "LESSONS.md"]) {
    expect(await readFile(join(dir, name), "utf-8")).toContain("|");
    await writeFile(join(dir, name), "Operator's entry");
  }
  await vs("init", dir, "--yes", "--force");
  for (const name of ["AUDIO.md", "LESSONS.md"]) {
    expect(await readFile(join(dir, name), "utf-8")).toBe("Operator's entry");
  }
});

it("gates finals on the latest verdict for the rendered story, not the story at screening time", async () => {
  const dir = await fixtureDir();
  const path = join(dir, "shots.json");
  const first: Shot = {
    beat: "The lamp is dark.",
    duration: 4,
    id: "wait",
    prompt: "Watch the lamp.",
    ratio: "adaptive",
    references: [{ role: "first_frame", type: "image", url: "./key.png" }],
  };
  const film: ShotsFile = {
    film: { requireStoryLock: true, title: "Signal" },
    shots: [
      first,
      {
        beat: "The lamp shines.",
        duration: 4,
        id: "shine",
        prompt: "A light comes on.",
      },
    ],
  };
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=gray:s=32x32",
    "-frames:v",
    "1",
    join(dir, "key.png"),
  ]);
  const save = () => writeFile(path, JSON.stringify(film));
  await save();
  const generate = (...flags: string[]) =>
    vs("generate", path, "--dry-run", ...flags);
  const screen = (verdict: string) =>
    vs(
      "screen",
      path,
      "--animatic",
      "1",
      "--viewer",
      "Alex",
      "Jo",
      "--verdict",
      verdict,
      "--note",
      "The light reads.",
      "--note-behind",
      "The timing carries the reveal."
    );
  const blocked = { code: "story_unlocked" };
  await expect(generate()).rejects.toMatchObject(blocked);
  await expect(
    vs("generate", path, "--yes", "--max-cost", "0.01")
  ).rejects.toMatchObject(blocked);
  await generate("--draft");
  await vs("animatic", path);
  first.duration = 5;
  await save();
  await screen("locked");
  await expect(generate()).rejects.toMatchObject(blocked);
  first.duration = 4;
  first.prompt = "A closer view of the lamp.";
  await save();
  await generate();
  film.shots.reverse();
  await save();
  await expect(generate()).rejects.toMatchObject(blocked);
  film.shots.reverse();
  await save();
  await screen("rework");
  await expect(generate()).rejects.toMatchObject(blocked);
  film.film.requireStoryLock = false;
  await save();
  await generate();
  expect(
    JSON.parse(await readFile(join(dir, "screenings.json"), "utf-8"))
  ).toMatchObject([
    {
      animatic: 1,
      noteBehind: "The timing carries the reveal.",
      verdict: "locked",
      viewers: ["Alex", "Jo"],
    },
    { animatic: 1, verdict: "rework", viewers: ["Alex", "Jo"] },
  ]);
  await appendFile(join(dir, "output", "animatics", "v001.mp4"), "changed");
  await expect(screen("locked")).rejects.toMatchObject({
    code: "invalid_input",
  });
}, 30_000);
