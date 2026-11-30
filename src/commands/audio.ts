import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  manualAudioSource,
  audioReleaseProblem,
  audioSourcePath,
  checkAudioSource,
  recordAudioSource,
} from "../audio-source.js";
import { VsError } from "../errors.js";
import { color, emit, fail, line, note, ok } from "./output.js";

export async function runAudioRecord(
  file: string,
  options: unknown
): Promise<void> {
  const fields = manualAudioSource.safeParse(options);
  if (!fields.success) {
    throw new VsError("invalid_input", "invalid manual audio source record", {
      hint: "use --kind licensed with --licensor, --licence and --proof, or --kind owned|temp with --note",
    });
  }
  const path = resolve(file);
  if (!existsSync(path)) {
    throw new VsError("file_not_found", `no audio file at ${path}`);
  }
  const record = await recordAudioSource(
    path,
    await readFile(path),
    fields.data
  );
  emit({ path, record, sidecar: audioSourcePath(path), status: "ok" }, () => {
    ok(`${record.kind} → ${audioSourcePath(path)}`);
  });
}

export async function runAudioCheck(files: string[]): Promise<void> {
  const checks = await Promise.all(
    files.map((file) => checkAudioSource(resolve(file)))
  );
  const problem = audioReleaseProblem(checks);
  emit(
    {
      code: problem?.code,
      error: problem?.message,
      files: checks.map((check) => ({
        kind: check.record?.kind,
        path: check.path,
        sha256: check.sha256,
        status: check.status,
      })),
      releasable: problem === undefined,
    },
    () => {
      for (const check of checks) {
        line(
          `${color(check.status === "ok" ? "green" : "red", check.status.padEnd(10))}  ${(check.record?.kind ?? "-").padEnd(9)}  ${check.path}`
        );
      }
    }
  );
  // One JSON document on stdout, so the failure is reported here rather than
  // thrown for the top-level handler to print a second one.
  if (problem) {
    fail(problem.message);
    if (problem.hint) {
      note(problem.hint);
    }
    process.exitCode = 1;
  }
}
