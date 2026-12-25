import {
  ASPECT_RATIO_VALUE,
  DURATION_AUTO,
  RESOLUTION_SHORT_SIDE,
} from "./types.js";
import type { ManifestEntry } from "./types.js";

/** Just shy of EOF, where a seek still lands on a frame. */
const LAST_FRAME = 0.98;

/** The fewest frames that leave no more than a second between two of them. */
function framesPerSecondCount(duration: number): number {
  return Math.ceil(duration * LAST_FRAME) + 1;
}

/**
 * Frame sample points across the clip. We force the FIRST frame (~0%) and the
 * LAST frame (~98%) and spread the rest between: the first frame is what you
 * eyeball against the reference still for identity drift. The default is one a
 * second, because a defect lasting under two seconds sat unseen between three
 * samples of a 30s take.
 */
export function frameTimestamps(
  duration: number,
  count = framesPerSecondCount(duration)
): number[] {
  if (count <= 1) {
    return [duration / 2];
  }
  const start = 0;
  const end = LAST_FRAME;
  const step = (end - start) / (count - 1);
  return Array.from({ length: count }, (_, i) =>
    Number((duration * (start + i * step)).toFixed(2))
  );
}

export interface ProbeSummary {
  duration: number;
  height: number;
  width: number;
}

/**
 * Cheap artifact heuristics: the probed clip vs what we asked for. A clip that
 * came back the wrong length, aspect, or resolution is the most common silent
 * failure, and these flags surface it in the contact sheet without opening the
 * mp4.
 */
export function probeWarnings(
  probe: ProbeSummary,
  params: ManifestEntry["params"]
): string[] {
  const warnings: string[] = [];
  if (!params) {
    return warnings;
  }
  if (
    params.duration !== DURATION_AUTO &&
    Math.abs(probe.duration - params.duration) > 1
  ) {
    warnings.push(
      `duration ${probe.duration.toFixed(1)}s vs requested ${params.duration}s`
    );
  }
  const actualRatio = probe.width / probe.height;
  // `adaptive` is deliberately undefined: the delivered frame is only knowable
  // after generation, so there is nothing to compare against.
  const expectedRatio = ASPECT_RATIO_VALUE[params.ratio];
  if (
    expectedRatio &&
    Math.abs(actualRatio - expectedRatio) / expectedRatio > 0.05
  ) {
    warnings.push(
      `aspect ${probe.width}x${probe.height} (${actualRatio.toFixed(2)}) vs requested ${params.ratio}`
    );
  }
  const shortSide = Math.min(probe.width, probe.height);
  // An unset resolution means the request let the API choose, so there is no
  // requested value to hold the clip against.
  const expectedShort =
    params.resolution && RESOLUTION_SHORT_SIDE[params.resolution];
  if (
    expectedShort &&
    Math.abs(shortSide - expectedShort) / expectedShort > 0.1
  ) {
    warnings.push(
      `short side ${shortSide}px vs requested ${params.resolution}`
    );
  }
  return warnings;
}

const MOTION_SAMPLES_PER_SECOND = 4;
/** Mean luma change (of 255) under which a quarter second reads as a held frame: blinks sit at 0.6-1.6, camera drift near 5. */
const HELD_FRAME_DIFF = 2;
const MIN_HELD_SECONDS = 1;

/** Prints the mean change between frames a quarter second apart, over the part of the clip the cut uses. */
export function motionArgs(
  input: string,
  trim?: { duration: number; start: number }
): string[] {
  return [
    "-v",
    "error",
    ...(trim ? ["-ss", String(trim.start), "-t", String(trim.duration)] : []),
    "-i",
    input,
    "-an",
    "-vf",
    `fps=${MOTION_SAMPLES_PER_SECOND}:round=down,scale=160:90,format=gray,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`,
    "-f",
    "null",
    "-",
  ];
}

/** Advisory only: a small movement on a static frame also reads as held. */
export function heldTailWarning(motionOutput: string): string | undefined {
  const diffs = Array.from(
    motionOutput.matchAll(/YAVG=(?<diff>[\d.]+)/gu),
    (match) => Number(match.groups?.diff)
  );
  const lastMoving = diffs.findLastIndex((diff) => diff >= HELD_FRAME_DIFF);
  const held = (diffs.length - 1 - lastMoving) / MOTION_SAMPLES_PER_SECOND;
  if (held < MIN_HELD_SECONDS) {
    return;
  }
  return `held or frozen tail: the last ${held.toFixed(2)}s barely move — watch it, then trim it, retake with an action that runs to the end, or set "intentionalHold": true on the shot`;
}

export interface ReviewRow {
  entry?: ManifestEntry;
  frameFiles: string[];
  promptExcerpt: string;
  shotId: string;
  warnings: string[];
}

export function renderIndexMd(
  rows: ReviewRow[],
  shotsFileName: string
): string {
  const lines: string[] = [
    "# Review contact sheet",
    "",
    `Retake any shot with: \`vs generate ${shotsFileName} --shot <id> --force\``,
    "",
  ];
  for (const row of rows) {
    lines.push(`## ${row.shotId}`, "");
    if (!row.entry) {
      lines.push("**Not generated.**", "");
      continue;
    }
    const { params } = row.entry;
    const selected =
      row.entry.selectedVersion === undefined
        ? ""
        : ` · selected v${String(row.entry.selectedVersion).padStart(3, "0")}`;
    lines.push(
      `- status: ${row.entry.status} · attempts: ${row.entry.attempts}${selected} · task: ${row.entry.taskId}`,
      params
        ? `- ${params.model} · ${params.duration}s · ${params.ratio} · ${params.resolution ?? "api default"}${params.seed === undefined ? "" : ` · seed ${params.seed}`}`
        : "- (no params recorded)",
      `- prompt: ${row.promptExcerpt}`
    );
    for (const warning of row.warnings ?? []) {
      lines.push(`- ⚠️ ${warning}`);
    }
    lines.push("");
    for (const frame of row.frameFiles) {
      lines.push(`![${row.shotId}](${frame})`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}
