import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import type { AudioInput } from "./audio-source.js";
import { warn } from "./commands/output.js";
import { probeClip } from "./ffmpeg.js";
import type { Pass } from "./paths.js";
import { cutRecordPath, versionLabel } from "./versions.js";

const shotSchema = z.object({
  id: z.string(),
  path: z.string().optional(),
  sha256: z.string().optional(),
  source: z.enum(["draft", "final", "slate", "still"]),
  version: z.number().int().optional(),
});

const cutSchema = z.object({
  audio: z.array(
    z.object({
      gainDb: z.number(),
      path: z.string(),
      role: z.enum(["effects", "music", "narration"]),
      sha256: z.string().optional(),
      source: z.string(),
    })
  ),
  createdAt: z.iso.datetime(),
  durationSeconds: z.number(),
  flags: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])),
  kind: z.enum(["animatic", "latest", "stitch"]),
  pass: z.enum(["draft", "final"]),
  render: z.object({ path: z.string(), sha256: z.string() }),
  schemaVersion: z.literal(1),
  shots: z.array(shotSchema),
  shotsFileSha256: z.string(),
  storySha256: z.string().optional(),
  why: z.string().optional(),
});

type CutRecord = z.infer<typeof cutSchema>;
type CutShot = z.infer<typeof shotSchema>;
export type CutShotSource = Omit<CutShot, "sha256">;

/** A cut record plus what `vs status` says about it. */
export interface CutSummary {
  changes: string[];
  createdAt: string;
  durationSeconds: number;
  file: string;
  kind: CutRecord["kind"];
  why?: string;
}

export async function sha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

/**
 * Capture the inputs before ffmpeg runs. Write the sibling record only after
 * the render succeeds, when its duration and hash are known.
 */
export async function prepareCutRecord(
  renderPath: string,
  input: {
    audio: AudioInput[];
    flags: CutRecord["flags"];
    kind: CutRecord["kind"];
    pass: Pass;
    shots: CutShotSource[];
    shotsFile: string;
    shotsFileSha256: string;
    storySha256?: string;
    why?: string;
  }
): Promise<() => Promise<string>> {
  const filmDir = dirname(resolve(input.shotsFile));
  const local = (path: string) => relative(filmDir, path);
  const shots: CutShot[] = [];
  for (const shot of input.shots) {
    shots.push(
      shot.path === undefined
        ? shot
        : { ...shot, path: local(shot.path), sha256: await sha256(shot.path) }
    );
  }
  const inputs = {
    audio: input.audio.map(({ check, gainDb, role }) => ({
      gainDb,
      path: local(check.path),
      role,
      sha256: check.sha256,
      source:
        check.status === "ok" && check.record
          ? check.record.kind
          : check.status,
    })),
    flags: input.flags,
    kind: input.kind,
    pass: input.pass,
    shots,
    shotsFileSha256: input.shotsFileSha256,
    storySha256: input.storySha256,
    why: input.why?.trim() || undefined,
  };
  return async () => {
    const { duration } = await probeClip(renderPath);
    const record: CutRecord = {
      ...inputs,
      createdAt: new Date().toISOString(),
      durationSeconds: duration,
      render: { path: local(renderPath), sha256: await sha256(renderPath) },
      schemaVersion: 1,
    };
    const path = cutRecordPath(renderPath);
    await writeFile(path, `${JSON.stringify(record, null, 2)}\n`, {
      flag: "wx",
    });
    return path;
  };
}

function describeShot(shot: CutShot): string {
  return shot.version === undefined
    ? shot.source
    : `${shot.source} ${versionLabel(shot.version)}`;
}

/** What differs between two cuts of the same kind, in an editor's words. */
function cutChanges(previous: CutRecord, next: CutRecord): string[] {
  const changes: string[] = [];
  const before = new Map(previous.shots.map((shot) => [shot.id, shot]));
  for (const shot of next.shots) {
    const old = before.get(shot.id);
    before.delete(shot.id);
    if (!old) {
      changes.push(`${shot.id}: added`);
    } else if (
      old.sha256 !== shot.sha256 ||
      old.source !== shot.source ||
      old.version !== shot.version
    ) {
      changes.push(`${shot.id}: ${describeShot(old)} → ${describeShot(shot)}`);
    }
  }
  for (const id of before.keys()) {
    changes.push(`${id}: removed`);
  }
  if (
    previous.shots.map((shot) => shot.id).join("\0") !==
      next.shots.map((shot) => shot.id).join("\0") &&
    changes.length === 0
  ) {
    changes.push("shot order changed");
  }
  for (const role of ["music", "effects", "narration"] as const) {
    const old = previous.audio.find((entry) => entry.role === role);
    const now = next.audio.find((entry) => entry.role === role);
    if (!isDeepStrictEqual(old, now)) {
      changes.push(
        `${role}: ${old ? `${old.path} (${old.source}, ${old.gainDb} dB)` : "none"} → ${now ? `${now.path} (${now.source}, ${now.gainDb} dB)` : "none"}`
      );
    }
  }
  if (next.durationSeconds.toFixed(2) !== previous.durationSeconds.toFixed(2)) {
    changes.push(
      `duration: ${previous.durationSeconds.toFixed(2)}s → ${next.durationSeconds.toFixed(2)}s`
    );
  }
  return changes;
}

/**
 * Every recorded cut in one render directory, oldest first, each compared with
 * the one before it. A render made before cut records existed has no record
 * and is simply not listed.
 */
export async function loadCuts(directory: string): Promise<CutSummary[]> {
  if (!existsSync(directory)) {
    return [];
  }
  const records: CutRecord[] = [];
  for (const name of await readdir(directory)) {
    if (!name.endsWith(".cut.json")) {
      continue;
    }
    const path = join(directory, name);
    try {
      records.push(cutSchema.parse(JSON.parse(await readFile(path, "utf-8"))));
    } catch {
      warn(`skipping unreadable or unsupported cut record: ${path}`);
    }
  }
  records.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const summaries: CutSummary[] = [];
  let previous: CutRecord | undefined;
  for (const record of records) {
    summaries.push({
      changes: previous ? cutChanges(previous, record) : [],
      createdAt: record.createdAt,
      durationSeconds: record.durationSeconds,
      file: basename(record.render.path),
      kind: record.kind,
      why: record.why,
    });
    previous = record;
  }
  return summaries;
}
