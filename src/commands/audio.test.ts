import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  appendFile,
  copyFile,
  mkdtemp,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runAudioCheck, runAudioRecord } from "./audio.js";
import { generatedFilm, stitchOptions, tone } from "./film-fixture.js";
import type * as OutputModule from "./output.js";
import { runScore } from "./score.js";
import { runStitch } from "./stitch.js";

const reported = vi.hoisted(() => ({
  payloads: [] as unknown[],
  silent: () => {
    // progress lines are not under test
  },
}));

vi.mock("./output.js", async (importOriginal) => {
  const actual = await importOriginal<typeof OutputModule>();
  const { silent } = reported;
  return {
    ...actual,
    emit: (payload: unknown) => {
      reported.payloads.push(payload);
    },
    fail: silent,
    line: silent,
    note: silent,
    ok: silent,
    warn: silent,
  };
});

afterEach(() => {
  reported.payloads.length = 0;
  process.exitCode = undefined;
});

async function filmWithMusic() {
  const film = await generatedFilm();
  const music = join(film.dir, "music.wav");
  tone(music);
  return {
    ...film,
    finals: join(film.dir, "output", "renders", "final"),
    music,
  };
}

function recordTemp(file: string) {
  return runAudioRecord(file, {
    kind: "temp",
    note: "cutting reference, third-party recording",
  });
}

describe("the audio release gate on vs stitch", () => {
  it("refuses a final cut with unrecorded music and writes no mp4", async () => {
    const { finals, music, shotsFile } = await filmWithMusic();

    await expect(
      runStitch(shotsFile, stitchOptions({ music }))
    ).rejects.toMatchObject({ code: "audio_unrecorded" });
    expect(existsSync(finals)).toBe(false);
  });

  it("refuses the same cut as a dry run, so the preflight answers honestly", async () => {
    const { music, shotsFile } = await filmWithMusic();

    await expect(
      runStitch(shotsFile, stitchOptions({ dryRun: true, music }))
    ).rejects.toMatchObject({ code: "audio_unrecorded" });
  });

  it.each([{ draft: true }, { latest: true }])(
    "cuts unrecorded music under %o",
    async (stage) => {
      const { dir, music, shotsFile } = await filmWithMusic();
      await copyFile(join(dir, "tasks.json"), join(dir, "tasks-draft.json"));
      const output = join(dir, "reel.mp4");

      await runStitch(shotsFile, stitchOptions({ ...stage, music, output }));

      expect(existsSync(output)).toBe(true);
    }
  );

  it("keeps malformed metadata out of releases but accepts it in a draft or labelled temp cut", async () => {
    const { dir, finals, music, shotsFile } = await filmWithMusic();
    await writeFile(`${music}.source.json`, "{");
    await expect(
      runStitch(shotsFile, stitchOptions({ music }))
    ).rejects.toMatchObject({ code: "audio_unrecorded" });
    await copyFile(join(dir, "tasks.json"), join(dir, "tasks-draft.json"));
    const output = join(dir, "draft.mp4");
    await runStitch(shotsFile, stitchOptions({ draft: true, music, output }));
    expect(existsSync(output)).toBe(true);
    await runStitch(shotsFile, stitchOptions({ allowTempAudio: true, music }));
    expect(await readdir(finals)).toContain("v001-TEMP-AUDIO.mp4");
  });

  it("refuses temp music, then renders vNNN-TEMP-AUDIO.mp4 when told to", async () => {
    const { finals, music, shotsFile } = await filmWithMusic();
    await recordTemp(music);

    await expect(
      runStitch(shotsFile, stitchOptions({ music }))
    ).rejects.toMatchObject({ code: "audio_temp" });

    await runStitch(shotsFile, stitchOptions({ allowTempAudio: true, music }));
    expect(await readdir(finals)).toContain("v001-TEMP-AUDIO.mp4");
    expect(await readdir(finals)).not.toContain("v001.mp4");
  });

  it("gives the next cut a new number after a temp-audio render", async () => {
    const { finals, music, shotsFile } = await filmWithMusic();
    await recordTemp(music);
    await runStitch(shotsFile, stitchOptions({ allowTempAudio: true, music }));

    await runStitch(shotsFile, stitchOptions());

    expect(await readdir(finals)).toContain("v002.mp4");
  });

  it("cuts a final with owned music and keeps the plain name", async () => {
    const { finals, music, shotsFile } = await filmWithMusic();
    await runAudioRecord(music, { kind: "owned", note: "recorded in house" });

    await runStitch(shotsFile, stitchOptions({ music }));

    expect(await readdir(finals)).toContain("v001.mp4");
  });

  it("refuses recorded music once a byte of it changes", async () => {
    const { music, shotsFile } = await filmWithMusic();
    await runAudioRecord(music, { kind: "owned", note: "recorded in house" });
    await appendFile(music, "x");

    await expect(
      runStitch(shotsFile, stitchOptions({ music }))
    ).rejects.toMatchObject({ code: "audio_unrecorded" });
  });
});

describe("vs audio record and vs audio check", () => {
  it("reports an unrecorded file and exits non-zero", async () => {
    const { music } = await filmWithMusic();

    await runAudioCheck([music]);

    expect(reported.payloads.at(-1)).toMatchObject({
      code: "audio_unrecorded",
      files: [{ status: "unrecorded" }],
      releasable: false,
    });
    expect(process.exitCode).toBe(1);
  });

  it("reports a temp file as not releasable", async () => {
    const { music } = await filmWithMusic();
    await recordTemp(music);

    await runAudioCheck([music]);

    expect(reported.payloads.at(-1)).toMatchObject({
      code: "audio_temp",
      files: [{ kind: "temp", status: "temp" }],
      releasable: false,
    });
    expect(process.exitCode).toBe(1);
  });

  it("passes a licensed file and keeps what the licence record said", async () => {
    const { music } = await filmWithMusic();
    await runAudioRecord(music, {
      kind: "licensed",
      licence: "single production sync",
      licensor: "Example Music",
      proof: "invoices/2026-014.pdf",
    });

    await runAudioCheck([music]);

    expect(reported.payloads.at(-1)).toMatchObject({ releasable: true });
    expect(process.exitCode).toBeUndefined();
    expect(
      JSON.parse(await readFile(`${music}.source.json`, "utf-8"))
    ).toMatchObject({
      kind: "licensed",
      licensor: "Example Music",
      proof: "invoices/2026-014.pdf",
    });
  });

  it("fails the check after one byte of a recorded file changes", async () => {
    const { music } = await filmWithMusic();
    await runAudioRecord(music, { kind: "owned", note: "recorded in house" });
    await appendFile(music, "x");

    await runAudioCheck([music]);

    expect(reported.payloads.at(-1)).toMatchObject({
      files: [{ status: "changed" }],
      releasable: false,
    });
  });

  it.each([
    { kind: "licensed", licence: "sync", licensor: "Example", proof: " " },
    { kind: "generated", model: "model" },
    { kind: "owned", note: 5 },
    { kind: "owned", note: "recorded here", recordedAt: "not a date" },
  ])(
    "refuses an incomplete record even when the hash matches: %o",
    async (fields) => {
      const { music } = await filmWithMusic();
      await writeFile(
        `${music}.source.json`,
        JSON.stringify({
          audioSha256: createHash("sha256")
            .update(await readFile(music))
            .digest("hex"),
          recordedAt: new Date().toISOString(),
          schemaVersion: 1,
          ...fields,
        })
      );
      await runAudioCheck([music]);
      expect(reported.payloads.at(-1)).toMatchObject({
        code: "audio_unrecorded",
        releasable: false,
      });
      expect(process.exitCode).toBe(1);
    }
  );

  it("reserves generated records for the generator", async () => {
    const { music } = await filmWithMusic();
    await expect(
      runAudioRecord(music, {
        kind: "generated",
        model: "model",
        prompt: "prompt",
      })
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(existsSync(`${music}.source.json`)).toBe(false);
  });

  it("will not record a licence with no licensor or proof", async () => {
    const { music } = await filmWithMusic();

    await expect(
      runAudioRecord(music, { kind: "licensed", licence: "sync" })
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(existsSync(`${music}.source.json`)).toBe(false);
  });
});

describe("vs score source records", () => {
  const audio = Buffer.from("lyria audio").toString("base64");
  const client = {
    generateContent: () =>
      Promise.resolve({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { data: audio, mimeType: "audio/mpeg" } }],
            },
          },
        ],
      }),
  };

  it("writes a generated record with the prompt beside the score", async () => {
    const output = join(await mkdtemp(join(tmpdir(), "vs-score-")), "s.mp3");

    await runScore(
      { clip: false, dryRun: false, output, prompt: "slow strings" },
      { client: client as never }
    );
    await runAudioCheck([output]);

    expect(reported.payloads.at(-1)).toMatchObject({
      files: [{ kind: "generated", status: "ok" }],
      releasable: true,
    });
    const record = JSON.parse(await readFile(`${output}.source.json`, "utf-8"));
    expect(record.prompt).toContain("slow strings");
    expect(record.prompt).toContain("Instrumental only, no vocals.");
    expect(record.audioSha256).toBe(
      createHash("sha256").update(Buffer.from(audio, "base64")).digest("hex")
    );
    expect(new Date(record.recordedAt).toISOString()).toBe(record.recordedAt);
    expect(record.model).toBe("lyria-3-pro-preview");
  });

  it("writes nothing on a dry run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vs-score-"));

    await runScore({
      clip: false,
      dryRun: true,
      output: join(dir, "s.mp3"),
      prompt: "slow strings",
    });

    expect(await readdir(dir)).toEqual([]);
  });
});
