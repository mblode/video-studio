import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { sha256 } from "./cut-record.js";
import { VsError } from "./errors.js";
import { loadRawFilmJson } from "./shots.js";
import type { ShotsFile } from "./types.js";
import { cutRecordPath } from "./versions.js";

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const reelSchema = z.object({ mediaSha256: digest, storySha256: digest });
const text = z.string().trim().min(1);
const receiptSchema = reelSchema.extend({
  animatic: z.number().int().positive(),
  note: text,
  noteBehind: text.optional(),
  pass: z.enum(["draft", "final"]),
  verdict: z.enum(["locked", "rework"]),
  viewers: z.array(text).min(1),
  watchedAt: z.iso.datetime(),
});

export function storyHash(file: ShotsFile): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        cards: file.cards ?? [],
        defaultDuration: file.film.defaults?.duration,
        overlays: file.overlays ?? [],
        shots: file.shots.map(({ beat, duration, id, transition, trim }) => ({
          beat,
          duration: duration ?? file.film.defaults?.duration,
          id,
          transition,
          trim,
        })),
      })
    )
    .digest("hex");
}

async function readScreenings(
  path: string
): Promise<z.infer<typeof receiptSchema>[]> {
  if (!existsSync(path)) {
    return [];
  }
  const rows = z.array(receiptSchema).safeParse(await loadRawFilmJson(path));
  if (!rows.success) {
    throw new VsError("invalid_input", `invalid screening receipts in ${path}`);
  }
  return rows.data;
}

/** Whether the last screening of exactly this story said `locked`. */
export async function isStoryLocked(
  file: ShotsFile,
  shotsDir: string
): Promise<boolean> {
  const hash = storyHash(file);
  const rows = await readScreenings(join(shotsDir, "screenings.json"));
  return rows.findLast((row) => row.storySha256 === hash)?.verdict === "locked";
}

export async function assertStoryLocked(
  file: ShotsFile,
  shotsDir: string
): Promise<void> {
  if (!(await isStoryLocked(file, shotsDir))) {
    throw new VsError(
      "story_unlocked",
      "the current story has no locked screening",
      {
        hint: "watch a current numbered animatic and record its verdict with vs screen",
      }
    );
  }
}

export async function recordScreening(
  shotsDir: string,
  path: string,
  screening: {
    animatic: number;
    pass: "final" | "draft";
    viewers: string[];
    verdict: string;
    note: string;
    noteBehind?: string;
  }
): Promise<z.infer<typeof receiptSchema>> {
  const recordPath = cutRecordPath(path);
  if (!(existsSync(path) && existsSync(recordPath))) {
    throw new VsError(
      "file_not_found",
      `missing animatic or story record: ${path}`,
      { hint: "render a new numbered reel with vs animatic" }
    );
  }
  const reel = z
    .object({
      kind: z.literal("animatic"),
      render: z.object({ sha256: digest }),
      storySha256: digest,
    })
    .safeParse(await loadRawFilmJson(recordPath));
  if (!reel.success || reel.data.render.sha256 !== (await sha256(path))) {
    throw new VsError(
      "invalid_input",
      `animatic does not match its story record: ${path}`
    );
  }
  const receipt = receiptSchema.safeParse({
    ...screening,
    mediaSha256: reel.data.render.sha256,
    storySha256: reel.data.storySha256,
    watchedAt: new Date().toISOString(),
  });
  if (!receipt.success) {
    throw new VsError(
      "invalid_input",
      "a screening needs a viewer, a nonblank note and a verdict of locked or rework"
    );
  }
  const log = join(shotsDir, "screenings.json");
  const rows = await readScreenings(log);
  rows.push(receipt.data);
  await writeFile(`${log}.tmp`, `${JSON.stringify(rows, null, 2)}\n`);
  await rename(`${log}.tmp`, log);
  return receipt.data;
}
