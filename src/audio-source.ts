import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { z } from "zod";

import { VsError } from "./errors.js";

const text = z.string().regex(/\S/u);
const annotated = z.object({ note: text.optional(), title: text.optional() });
export const manualAudioSource = z.discriminatedUnion("kind", [
  annotated.extend({
    kind: z.literal("licensed"),
    licence: text,
    licensor: text,
    proof: text,
  }),
  annotated.extend({ kind: z.literal("owned"), note: text }),
  annotated.extend({ kind: z.literal("temp"), note: text }),
]);
const generated = annotated.extend({
  kind: z.literal("generated"),
  model: text,
  prompt: text,
});
const fieldsSchema = z.discriminatedUnion("kind", [
  manualAudioSource,
  generated,
]);
type AudioSourceFields = z.infer<typeof fieldsSchema>;
const recordSchema = fieldsSchema.and(
  z.object({
    audioSha256: z.hash("sha256"),
    recordedAt: z.iso.datetime(),
    schemaVersion: z.literal(1),
  })
);
type AudioSourceRecord = z.infer<typeof recordSchema>;

type AudioSourceStatus = "changed" | "ok" | "temp" | "unrecorded";

export interface AudioSourceCheck {
  path: string;
  record?: AudioSourceRecord;
  sha256?: string;
  status: AudioSourceStatus;
}

export function audioSourcePath(audioPath: string): string {
  return `${audioPath}.source.json`;
}

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export async function recordAudioSource(
  audioPath: string,
  audio: Buffer,
  fields: AudioSourceFields
): Promise<AudioSourceRecord> {
  const record = {
    ...fields,
    audioSha256: sha256(audio),
    recordedAt: new Date().toISOString(),
    schemaVersion: 1 as const,
  };
  const sidecar = audioSourcePath(audioPath);
  const tmp = `${sidecar}.part`;
  try {
    await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, "utf-8");
    await rename(tmp, sidecar);
  } finally {
    await rm(tmp, { force: true });
  }
  return record;
}

/**
 * Write generated audio and its source record together, the record first: a
 * crash between the renames leaves a record with no audio, never audio the
 * release gate would then refuse as unrecorded.
 */
export async function writeAudioWithSource(
  audioPath: string,
  audio: Buffer,
  fields: AudioSourceFields
): Promise<AudioSourceRecord> {
  const audioTmp = `${audioPath}.part`;
  try {
    await writeFile(audioTmp, audio);
    const record = await recordAudioSource(audioPath, audio, fields);
    await rename(audioTmp, audioPath);
    return record;
  } finally {
    await rm(audioTmp, { force: true });
  }
}

export async function checkAudioSource(
  audioPath: string
): Promise<AudioSourceCheck> {
  if (!existsSync(audioPath)) {
    throw new VsError("file_not_found", `no audio file at ${audioPath}`);
  }
  const hash = sha256(await readFile(audioPath));
  const sidecar = audioSourcePath(audioPath);
  let record: AudioSourceRecord;
  try {
    record = recordSchema.parse(JSON.parse(await readFile(sidecar, "utf-8")));
  } catch {
    return { path: audioPath, sha256: hash, status: "unrecorded" };
  }
  if (record.audioSha256 !== hash) {
    return { path: audioPath, record, sha256: hash, status: "changed" };
  }
  return {
    path: audioPath,
    record,
    sha256: hash,
    status: record.kind === "temp" ? "temp" : "ok",
  };
}

const RECORD_HINT =
  "record what each file is with `vs audio record <file> --kind licensed|owned|temp`; a draft or --latest cut accepts any audio, and --allow-temp-audio renders a file named -TEMP-AUDIO";

/** The failure a set of checks amounts to for a release, if any. */
export function audioReleaseProblem(
  checks: AudioSourceCheck[]
): VsError | undefined {
  const unrecorded = checks.filter(
    (check) => check.status === "unrecorded" || check.status === "changed"
  );
  if (unrecorded.length > 0) {
    return new VsError(
      "audio_unrecorded",
      `audio with no usable source record: ${unrecorded
        .map(
          (check) =>
            `${check.path} (${check.status === "changed" ? "changed since it was recorded" : "missing or invalid .source.json"})`
        )
        .join(", ")}`,
      { hint: RECORD_HINT }
    );
  }
  const temp = checks.filter((check) => check.status === "temp");
  if (temp.length > 0) {
    return new VsError(
      "audio_temp",
      `temp audio cannot go into a release: ${temp
        .map((check) => check.path)
        .join(", ")}`,
      {
        hint: "replace it with generated, licensed or owned audio and record that; --allow-temp-audio renders a file named -TEMP-AUDIO for cutting only",
      }
    );
  }
}

export interface AudioInput {
  check: AudioSourceCheck;
  gainDb: number;
  role: "effects" | "music" | "narration";
}

/** Every audio file a cut mixes in, with what its source record says. */
export async function checkAudioInputs(options: {
  effects?: string;
  effectsGain?: number;
  music?: string;
  musicGain: number;
  narration?: string;
  narrationGain: number;
}): Promise<AudioInput[]> {
  const inputs = [
    { gainDb: options.musicGain, path: options.music, role: "music" },
    {
      gainDb: options.effectsGain ?? 0,
      path: options.effects,
      role: "effects",
    },
    {
      gainDb: options.narrationGain,
      path: options.narration,
      role: "narration",
    },
  ] as const;
  const audio: AudioInput[] = [];
  for (const { gainDb, path, role } of inputs) {
    if (path !== undefined) {
      audio.push({
        check: await checkAudioSource(resolve(path)),
        gainDb,
        role,
      });
    }
  }
  return audio;
}
