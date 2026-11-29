import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  ANIMATIC_FPS,
  pickShotStill,
  shotDuration,
  stillSegmentArgs,
  targetDimensions,
} from "../animatic.js";
import type { Dimensions } from "../animatic.js";
import { checkAudioInputs } from "../audio-source.js";
import { cardLabel, renderCardPng } from "../cards.js";
import { prepareCutRecord } from "../cut-record.js";
import type { CutShotSource } from "../cut-record.js";
import { assertFfmpeg, runFfmpeg } from "../ffmpeg.js";
import {
  decorateTimeline,
  decorationCommands,
  renderDecorations,
} from "../overlays.js";
import type { TimelineSegment } from "../overlays.js";
import { resolveOutput } from "../paths.js";
import type { Pass } from "../paths.js";
import { lintShotsFile } from "../shots.js";
import { buildStitchPlan, orderTimeline } from "../stitch.js";
import { storyHash } from "../story-lock.js";
import type { Overlay, TitleCard } from "../types.js";
import {
  assertNewVideoOutput,
  cutRecordPath,
  nextCutPath,
} from "../versions.js";
import { resolveFilm } from "./context.js";
import { withManifestLock } from "./lock.js";
import { emit, heading, line, note, ok, warn } from "./output.js";
import { cardImagePath, filmFrame } from "./stitch.js";

export interface AnimaticOptions {
  burnBeats?: boolean;
  draft: boolean;
  dryRun: boolean;
  font: string;
  music?: string;
  musicGain: number;
  narration?: string;
  narrationGain: number;
  output?: string;
  /** Why this reel was cut; kept in its cut record. */
  why?: string;
}

async function renderAnimatic(
  shotsFilePath: string,
  options: AnimaticOptions
): Promise<void> {
  await assertFfmpeg();
  const pass: Pass = options.draft ? "draft" : "final";
  const { file, outputDir, shotsDir, shotsFileSha256 } = await resolveFilm(
    shotsFilePath,
    {
      pass,
    }
  );
  for (const warning of lintShotsFile(file)) {
    warn(warning);
  }
  const frame = filmFrame(file);
  const defaultDuration = frame.duration;
  const dim: Dimensions = targetDimensions(frame.ratio);
  const workDir = join(outputDir, "animatic");
  const outputPath = resolveOutput(
    options.output,
    nextCutPath(join(outputDir, "animatics"))
  );

  const timeline = orderTimeline(file.shots, file.cards ?? []);
  // Jobs: each produces one uniform segment mp4 to concatenate.
  const segmentJobs: (TimelineSegment & {
    args: string[];
    description: string;
    slate?: { card: TitleCard; imagePath?: string; png: string };
    source?: CutShotSource;
  })[] = [];
  let lastStill: string | null = null;
  const overlays: Overlay[] = [...(file.overlays ?? [])];

  for (const [index, item] of timeline.entries()) {
    const seg = join(workDir, `seg-${index + 1}.mp4`);
    if (item.kind === "card") {
      const duration = item.card.duration ?? 3;
      const png = join(workDir, `card-${index + 1}.png`);
      segmentJobs.push({
        args: stillSegmentArgs(
          png,
          duration,
          dim,
          ANIMATIC_FPS,
          seg,
          item.card.fade !== false
        ),
        clip: { duration, path: seg, transition: 0 },
        description: `card "${cardLabel(item.card)}"`,
        id: item.card.id,
        slate: {
          card: item.card,
          imagePath: cardImagePath(item.card, shotsDir),
          png,
        },
      });
      continue;
    }
    const { shot } = item;
    const duration = shotDuration(shot, defaultDuration);
    const source = pickShotStill(shot, shotsDir);
    const still: string | null =
      source && existsSync(source) ? source : lastStill;
    if (still) {
      lastStill = still;
      if (options.burnBeats && shot.beat) {
        overlays.push({
          band: "#000000",
          fontSize: 42,
          on: shot.id,
          text: shot.beat,
          y: 0.82,
        });
      }
      segmentJobs.push({
        args: stillSegmentArgs(still, duration, dim, ANIMATIC_FPS, seg),
        clip: { duration, path: seg, transition: 0 },
        description: `${shot.id} (still)`,
        id: shot.id,
        source: { id: shot.id, path: still, source: "still" },
        trim: shot.trim,
      });
    } else {
      const png = join(workDir, `slate-${index + 1}.png`);
      segmentJobs.push({
        args: stillSegmentArgs(png, duration, dim, ANIMATIC_FPS, seg),
        clip: { duration, path: seg, transition: 0 },
        description: `${shot.id} (slate)`,
        id: shot.id,
        slate: {
          card: {
            after: "",
            fontSize: shot.beat ? 38 : undefined,
            text: [shot.id, shot.beat].filter(Boolean).join("\n"),
          },
          png,
        },
        source: { id: shot.id, source: "slate" },
        trim: shot.trim,
      });
    }
  }

  // The same pre-pass as `vs stitch`, so type timing is judged on the story
  // reel, before any video is paid for.
  const decorateDir = join(workDir, "overlays");
  const frameSpec = { ...dim, fps: ANIMATIC_FPS };
  const decorated = decorateTimeline(segmentJobs, {
    font: options.font,
    frame: frameSpec,
    overlays,
    workDir: decorateDir,
  });
  const concatListPath = join(workDir, "animatic-list.txt");
  const plan = buildStitchPlan(decorated.clips, {
    cardPaths: new Map(),
    concatListPath,
    font: options.font,
    musicGainDb: options.musicGain,
    musicPath: options.music,
    narrationGainDb: options.narrationGain,
    narrationPath: options.narration,
    outputPath,
    sfxGainDb: 0,
    xfade: 0,
  });

  if (options.dryRun) {
    const commands = [
      ...segmentJobs.map((job) => ({
        args: job.args,
        description: `segment: ${job.description}`,
      })),
      ...(await decorationCommands(decorated.decorations)),
      ...plan.steps,
    ];
    emit({ commands, dryRun: true, outputPath }, () => {
      for (const command of commands) {
        heading(`# ${command.description}`);
        line(`ffmpeg ${command.args.join(" ")}`);
      }
    });
    return;
  }

  assertNewVideoOutput(outputPath, cutRecordPath(outputPath));
  const audio = await checkAudioInputs(options);
  const writeRecord = await prepareCutRecord(outputPath, {
    audio,
    flags: {
      burnBeats: Boolean(options.burnBeats),
      draft: options.draft,
      font: options.font,
    },
    kind: "animatic",
    pass,
    shots: segmentJobs.flatMap((job) => (job.source ? [job.source] : [])),
    shotsFile: shotsFilePath,
    shotsFileSha256,
    storySha256: storyHash(file),
    why: options.why,
  });
  await mkdir(workDir, { recursive: true });
  await mkdir(dirname(outputPath), { recursive: true });
  for (const job of segmentJobs) {
    if (job.slate) {
      await renderCardPng(
        job.slate.card,
        dim.width,
        dim.height,
        job.slate.png,
        options.font,
        job.slate.imagePath
      );
    }
    await runFfmpeg(job.args);
    note(job.description);
  }
  await renderDecorations(decorated.decorations, frameSpec, decorateDir);
  if (plan.concatList) {
    await writeFile(concatListPath, plan.concatList, "utf-8");
  }
  for (const step of plan.steps) {
    await runFfmpeg(step.args);
  }
  const cutRecord = await writeRecord();
  emit({ cutRecord, outputPath, segments: segmentJobs.length }, () => {
    ok(outputPath);
  });
}

export function runAnimatic(
  shotsFilePath: string,
  options: AnimaticOptions
): Promise<void> {
  const render = () => renderAnimatic(shotsFilePath, options);
  return options.dryRun
    ? render()
    : withManifestLock(
        shotsFilePath,
        options.draft ? "draft" : "final",
        "animatic",
        render
      );
}
