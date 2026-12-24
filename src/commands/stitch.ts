import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { isCancel, text } from "@clack/prompts";

import {
  ANIMATIC_FPS,
  normalizeClipArgs,
  pickShotStill,
  shotDuration,
  stillSegmentArgs,
  targetDimensions,
} from "../animatic.js";
import type { Dimensions } from "../animatic.js";
import { audioReleaseProblem, checkAudioInputs } from "../audio-source.js";
import type { AudioInput } from "../audio-source.js";
import { cardLabel, cardVideoArgs, renderCardPng } from "../cards.js";
import { prepareCutRecord } from "../cut-record.js";
import type { CutShotSource } from "../cut-record.js";
import { VsError } from "../errors.js";
import { assertFfmpeg, probeClip, runFfmpeg } from "../ffmpeg.js";
import type { ClipProbe } from "../ffmpeg.js";
import { isComplete, loadManifest, selectedRevision } from "../manifest.js";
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
import type { StitchClip } from "../stitch.js";
import { DEFAULT_DURATION, isFixedRatio } from "../types.js";
import type {
  Manifest,
  ManifestEntry,
  Shot,
  ShotsFile,
  StillAspectRatio,
  TitleCard,
} from "../types.js";
import {
  assertNewVideoOutput,
  cutRecordPath,
  nextCutPath,
  tempAudioPath,
} from "../versions.js";
import { assertVisualApproval } from "../visual-review.js";
import { resolveFilm } from "./context.js";
import { emit, heading, isJsonMode, line, note, ok, warn } from "./output.js";

/**
 * The frame every generated segment is conformed to. `film.defaults` wins;
 * otherwise fall back to the first shot that states a ratio/duration, so a film
 * that only configures its shots is not silently cut at 16:9. A single concat
 * needs one frame, so a genuinely mixed-ratio film is letterboxed into this one
 * rather than changing shape mid-cut. `adaptive` states no frame, so it is
 * skipped, and a film that says nothing else is framed at 16:9.
 */
export function filmFrame(file: ShotsFile): {
  duration: number;
  ratio: StillAspectRatio;
} {
  const { defaults } = file.film;
  const stated = [defaults?.ratio, ...file.shots.map((shot) => shot.ratio)];
  return {
    duration:
      defaults?.duration ??
      file.shots.find((shot) => shot.duration !== undefined)?.duration ??
      DEFAULT_DURATION,
    ratio: stated.find(isFixedRatio) ?? "16:9",
  };
}

export interface StitchCommandOptions {
  /** Render a final cut with temp or unrecorded audio, named -TEMP-AUDIO. */
  allowTempAudio: boolean;
  draft: boolean;
  dryRun: boolean;
  font: string;
  /** Always-a-reel: fill missing finals with the draft clip, else a held still. */
  latest: boolean;
  music?: string;
  musicGain: number;
  effects?: string;
  effectsGain?: number;
  narration?: string;
  grade: boolean;
  narrationGain: number;
  output?: string;
  sfxGain: number;
  muteClips: boolean;
  /** Why this cut exists; required for a final cut, kept in its cut record. */
  why?: string;
  xfade: number;
}

/**
 * A final cut has to say why it was made: the reason is the one thing a cut
 * record cannot work out for itself. Asked for at a terminal, required in a
 * pipe, and never demanded of a dry run, a draft or a --latest reel.
 */
async function cutReason(
  options: StitchCommandOptions
): Promise<string | undefined> {
  if (options.draft) {
    return options.why;
  }
  if (options.why?.trim()) {
    return options.why.trim();
  }
  if (isJsonMode() || !process.stdin.isTTY) {
    throw new VsError("invalid_input", "a final cut needs --why <text>", {
      hint: 'say what changed since the last cut and why, e.g. --why "swapped s03 to the take without the hand glitch"; it is written to vNNN.cut.json and shown by `vs status`',
    });
  }
  const answer = await text({
    message: "Why this cut? (what changed since the last one)",
    validate: (value) => (value?.trim() ? undefined : "say why, briefly"),
  });
  if (isCancel(answer)) {
    throw new VsError("invalid_input", "cancelled: a final cut needs a reason");
  }
  return answer.trim();
}

function cutFlags(
  options: StitchCommandOptions
): Record<string, boolean | number | string> {
  return {
    allowTempAudio: options.allowTempAudio,
    draft: options.draft,
    font: options.font,
    grade: options.grade,
    latest: options.latest,
    muteClips: options.muteClips,
    sfxGain: options.sfxGain,
    xfade: options.xfade,
  };
}

/**
 * The release gate: a final cut is the file that leaves the machine, so every
 * audio input must say what it is. Returns the path the cut is written to,
 * which carries -TEMP-AUDIO when the gate was waived.
 */
function releaseOutputPath(
  outputPath: string,
  audio: AudioInput[],
  allowTempAudio: boolean
): string {
  const problem = audioReleaseProblem(audio.map((input) => input.check));
  if (!problem) {
    return outputPath;
  }
  if (!allowTempAudio) {
    throw problem;
  }
  warn(`${problem.message}; rendering a -TEMP-AUDIO file, not a release`);
  return tempAudioPath(outputPath);
}

async function assertSelectedApprovals(
  shotsFilePath: string,
  file: ShotsFile,
  manifest: Manifest,
  pass: Pass
): Promise<void> {
  if (!file.film.requireVisualApproval) {
    return;
  }
  for (const shot of file.shots) {
    const revision = selectedRevision(manifest.entries[shot.id]);
    if (!revision?.outputPath) {
      throw new VsError(
        "missing_clip",
        `${shot.id}: no selected clip to verify visual approval`
      );
    }
    await assertVisualApproval({
      mediaPath: revision.outputPath,
      pass,
      shot,
      shotsFile: shotsFilePath,
      version: revision.version,
    });
  }
}

function assertUniformStreams(probes: Map<string, ClipProbe>): ClipProbe {
  const entries = [...probes.entries()];
  const [firstPath, first] = entries[0] ?? [];
  if (!(firstPath && first)) {
    throw new VsError("missing_clip", "no clips to stitch", {
      hint: "generate the film first, or use `vs stitch <shots-file> --latest` to cut whatever exists",
    });
  }
  for (const [path, probe] of entries.slice(1)) {
    if (
      probe.width !== first.width ||
      probe.height !== first.height ||
      Math.abs(probe.fps - first.fps) > 0.01
    ) {
      throw new VsError(
        "stream_mismatch",
        `${path} is ${probe.width}x${probe.height}@${probe.fps.toFixed(2)} but ${firstPath} is ${first.width}x${first.height}@${first.fps.toFixed(2)}`,
        {
          hint: "lossless concat would corrupt the cut; re-encode by passing --xfade 0.4, or regenerate the odd clip at the film's resolution",
        }
      );
    }
  }
  return first;
}

interface ResolvedClips {
  clipPaths: Map<string, string>;
  probes: Map<string, ClipProbe>;
  reference: ClipProbe;
}

async function resolveClips(
  shots: { id: string }[],
  manifest: Awaited<ReturnType<typeof loadManifest>>,
  shotsDir: string
): Promise<ResolvedClips> {
  const missing: string[] = [];
  const clipPaths = new Map<string, string>();
  for (const shot of shots) {
    const entry = manifest.entries[shot.id];
    if (entry?.outputPath && isComplete(entry, shotsDir)) {
      clipPaths.set(shot.id, resolve(shotsDir, entry.outputPath));
    } else {
      missing.push(shot.id);
    }
  }
  if (missing.length > 0) {
    throw new VsError(
      "missing_clip",
      `no downloaded clip for: ${missing.join(", ")}`,
      {
        hint: "generate them first, or pass --latest to cut a reel from whatever exists (final, else draft, else the still)",
      }
    );
  }
  const probes = new Map<string, ClipProbe>();
  for (const [, path] of clipPaths) {
    if (!probes.has(path)) {
      probes.set(path, await probeClip(path));
    }
  }
  return { clipPaths, probes, reference: assertUniformStreams(probes) };
}

interface LatestSegment {
  args: string[];
  clip: StitchClip;
  description: string;
  /** Shot id or card id, so overlays can find this segment. */
  id?: string;
  slate?: { card: TitleCard; imagePath?: string; png: string };
  /** Which take or still this shot was cut from; cards have none. */
  source?: CutShotSource;
  trim?: Shot["trim"];
}

/** A card's `image`, resolved against the shots file like every other path. */
export function cardImagePath(
  card: TitleCard,
  shotsDir: string
): string | undefined {
  return card.image === undefined ? undefined : resolve(shotsDir, card.image);
}

/**
 * Build the reference frame (dims + fps) for a "latest" reel: match the first
 * finished FINAL clip so the cut looks like the real film; fall back to a
 * 720-class frame from the film ratio when no finals exist yet.
 */
async function latestReference(
  shots: Shot[],
  finalManifest: Awaited<ReturnType<typeof loadManifest>>,
  shotsDir: string,
  ratio: Parameters<typeof targetDimensions>[0]
): Promise<{ dim: Dimensions; fps: number }> {
  for (const shot of shots) {
    const entry = finalManifest.entries[shot.id];
    if (entry?.outputPath && isComplete(entry, shotsDir)) {
      const probe = await probeClip(resolve(shotsDir, entry.outputPath));
      return {
        dim: { height: probe.height, width: probe.width },
        fps: probe.fps,
      };
    }
  }
  return { dim: targetDimensions(ratio), fps: ANIMATIC_FPS };
}

interface LatestShotInput {
  defaultDuration: number;
  dim: Dimensions;
  draftEntry?: ManifestEntry;
  finalEntry?: ManifestEntry;
  fps: number;
  lastStill: string | null;
  seg: string;
  shot: Shot;
  shotsDir: string;
  slatePng: string;
}

/** A normalized clip segment from an mp4 source (final or draft). */
async function clipSegment(
  entry: ManifestEntry,
  label: "draft" | "final",
  input: LatestShotInput
): Promise<LatestSegment> {
  const src = resolve(input.shotsDir, entry.outputPath as string);
  const probe = await probeClip(src);
  return {
    args: normalizeClipArgs(src, input.dim, input.fps, input.seg),
    clip: {
      duration: probe.duration,
      path: input.seg,
      transition: input.shot.transition,
    },
    description: `${input.shot.id} (${label})`,
    id: input.shot.id,
    source: {
      id: input.shot.id,
      path: src,
      source: label,
      version: selectedRevision(entry)?.version,
    },
    trim: input.shot.trim,
  };
}

/**
 * Pick the best available source for one shot — FINAL clip, else DRAFT clip,
 * else a held still, else a slate — and return the normalized segment plus the
 * still to carry forward for the next chained/text-only shot.
 */
async function resolveLatestShot(
  input: LatestShotInput
): Promise<{ segment: LatestSegment; still: string | null }> {
  const { shot, shotsDir, finalEntry, draftEntry } = input;
  if (finalEntry?.outputPath && isComplete(finalEntry, shotsDir)) {
    return {
      segment: await clipSegment(finalEntry, "final", input),
      still: input.lastStill,
    };
  }
  if (draftEntry?.outputPath && isComplete(draftEntry, shotsDir)) {
    return {
      segment: await clipSegment(draftEntry, "draft", input),
      still: input.lastStill,
    };
  }
  const duration = shotDuration(shot, input.defaultDuration);
  const still: string | null = pickShotStill(shot, shotsDir) ?? input.lastStill;
  if (still) {
    return {
      segment: {
        args: stillSegmentArgs(
          still,
          duration,
          input.dim,
          input.fps,
          input.seg
        ),
        clip: { duration, path: input.seg, transition: shot.transition },
        description: `${shot.id} (still)`,
        id: shot.id,
        source: { id: shot.id, path: still, source: "still" },
        trim: shot.trim,
      },
      still,
    };
  }
  return {
    segment: {
      args: stillSegmentArgs(
        input.slatePng,
        duration,
        input.dim,
        input.fps,
        input.seg
      ),
      clip: { duration, path: input.seg, transition: shot.transition },
      description: `${shot.id} (slate)`,
      id: shot.id,
      slate: { card: { after: "", text: shot.id }, png: input.slatePng },
      source: { id: shot.id, source: "slate" },
      trim: shot.trim,
    },
    still: input.lastStill,
  };
}

/**
 * Always-a-reel: prefer each shot's FINAL clip, fall back to its DRAFT clip,
 * then to a held still (or a slate) — every source normalized to one frame so a
 * half-finished film still cuts into a complete, watchable reel (the editorial
 * "story reel → color reel" continuity the studios keep at every stage).
 */
async function runLatestStitch(
  shotsFilePath: string,
  options: StitchCommandOptions
): Promise<void> {
  // --draft only moves where the reel is WRITTEN: a latest cut always reads
  // both manifests, since preferring the final and falling back to the draft
  // is the whole point.
  const pass: Pass = options.draft ? "draft" : "final";
  // `--output` names the reel FILE here, so it must not redirect the film's
  // working directory.
  const { file, outputDir, shotsDir, shotsFileSha256 } = await resolveFilm(
    shotsFilePath,
    {
      pass,
    }
  );
  for (const warning of lintShotsFile(file)) {
    warn(warning);
  }
  if (options.sfxGain !== 0) {
    warn(
      "--sfx-gain is ignored by --latest: segments are re-encoded silent so mixed sources cut together; mix the reel with --music/--narration/--effects"
    );
  }
  const finalManifest = await loadManifest(shotsFilePath, "final");
  const draftManifest = await loadManifest(shotsFilePath, "draft");
  if (file.film.requireVisualApproval) {
    for (const shot of file.shots) {
      const finalEntry = finalManifest.entries[shot.id];
      const selectedPass = isComplete(finalEntry, shotsDir) ? "final" : "draft";
      const entry =
        selectedPass === "final" ? finalEntry : draftManifest.entries[shot.id];
      const revision = selectedRevision(entry);
      if (!(revision?.outputPath && isComplete(entry, shotsDir))) {
        throw new VsError(
          "invalid_input",
          `${shot.id}: --latest cannot substitute an unreviewed still or slate when visual approval is required`
        );
      }
      await assertVisualApproval({
        mediaPath: revision.outputPath,
        pass: selectedPass,
        shot,
        shotsFile: shotsFilePath,
        version: revision.version,
      });
    }
  }

  const frame = filmFrame(file);
  const defaultDuration = frame.duration;
  const { dim, fps } = await latestReference(
    file.shots,
    finalManifest,
    shotsDir,
    frame.ratio
  );
  const workDir = join(outputDir, "latest");
  const outputPath = resolveOutput(
    options.output,
    nextCutPath(join(outputDir, "renders", "latest"))
  );

  const segments: LatestSegment[] = [];
  let lastStill: string | null = null;
  let index = 0;
  for (const item of orderTimeline(file.shots, file.cards ?? [])) {
    index += 1;
    const seg = join(workDir, `seg-${index}.mp4`);
    if (item.kind === "card") {
      const duration = item.card.duration ?? 3;
      const png = join(workDir, `card-${index}.png`);
      segments.push({
        args: stillSegmentArgs(
          png,
          duration,
          dim,
          fps,
          seg,
          item.card.fade !== false
        ),
        clip: { duration, path: seg, transition: item.card.transition },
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
    const resolved = await resolveLatestShot({
      defaultDuration,
      dim,
      draftEntry: draftManifest.entries[item.shot.id],
      finalEntry: finalManifest.entries[item.shot.id],
      fps,
      lastStill,
      seg,
      shot: item.shot,
      shotsDir,
      slatePng: join(workDir, `slate-${index}.png`),
    });
    lastStill = resolved.still;
    segments.push(resolved.segment);
  }

  const decorateDir = join(workDir, "overlays");
  const decorated = decorateTimeline(segments, {
    font: options.font,
    frame: { ...dim, fps },
    overlays: file.overlays,
    workDir: decorateDir,
  });
  const concatListPath = join(workDir, "latest-list.txt");
  const plan = buildStitchPlan(decorated.clips, {
    cardPaths: new Map(),
    concatListPath,
    effectsGainDb: options.effectsGain,
    effectsPath: options.effects,
    font: options.font,
    grade: options.grade,
    musicGainDb: options.musicGain,
    musicPath: options.music,
    narrationGainDb: options.narrationGain,
    narrationPath: options.narration,
    outputPath,
    sfxGainDb: 0,
    xfade: options.xfade,
  });

  if (options.dryRun) {
    const commands = [
      ...segments.map((s) => ({
        args: s.args,
        description: `segment: ${s.description}`,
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
    flags: cutFlags(options),
    kind: "latest",
    pass,
    shots: segments.flatMap((s) => (s.source ? [s.source] : [])),
    shotsFile: shotsFilePath,
    shotsFileSha256,
    why: options.why,
  });
  await mkdir(workDir, { recursive: true });
  await mkdir(dirname(outputPath), { recursive: true });
  for (const s of segments) {
    if (s.slate) {
      await renderCardPng(
        s.slate.card,
        dim.width,
        dim.height,
        s.slate.png,
        options.font,
        s.slate.imagePath
      );
    }
    await runFfmpeg(s.args);
    note(s.description);
  }
  await renderDecorations(decorated.decorations, { ...dim, fps }, decorateDir);
  if (plan.concatList) {
    await writeFile(concatListPath, plan.concatList, "utf-8");
  }
  for (const step of plan.steps) {
    await runFfmpeg(step.args);
  }
  const cutRecord = await writeRecord();
  emit(
    {
      cutRecord,
      outputPath,
      pass,
      segments: segments.map((s) => s.description),
    },
    () => {
      ok(outputPath);
    }
  );
}

export async function runStitch(
  shotsFilePath: string,
  options: StitchCommandOptions
): Promise<void> {
  await assertFfmpeg();
  if (options.latest) {
    await runLatestStitch(shotsFilePath, options);
    return;
  }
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
  const manifest = await loadManifest(shotsFilePath, pass);
  await assertSelectedApprovals(shotsFilePath, file, manifest, pass);

  const audio = await checkAudioInputs(options);
  const requestedPath = resolveOutput(
    options.output,
    nextCutPath(join(outputDir, "renders", "final"))
  );
  const outputPath =
    pass === "final"
      ? releaseOutputPath(requestedPath, audio, options.allowTempAudio)
      : requestedPath;

  const { clipPaths, probes, reference } = await resolveClips(
    file.shots,
    manifest,
    shotsDir
  );

  // render title cards as matching segments
  const cardsDir = join(outputDir, "cards");
  const timeline = orderTimeline(file.shots, file.cards ?? []);
  const segments: TimelineSegment[] = [];
  const cardJobs: {
    card: TitleCard;
    fadeIn: boolean;
    fadeOut: boolean;
    mp4: string;
    png: string;
  }[] = [];
  for (const [position, item] of timeline.entries()) {
    if (item.kind === "shot") {
      const path = clipPaths.get(item.shot.id) as string;
      segments.push({
        clip: {
          duration: probes.get(path)?.duration ?? 0,
          hasAudio: probes.get(path)?.hasAudio ?? true,
          path,
          transition: item.shot.transition,
        },
        id: item.shot.id,
        trim: item.shot.trim,
      });
    } else {
      const mp4 = join(cardsDir, `card-${item.index + 1}.mp4`);
      const fades = item.card.fade !== false;
      cardJobs.push({
        card: item.card,
        // The very first frame of the film must not be black, or messaging
        // apps grab a blank poster — open the card fully visible.
        fadeIn: fades && position !== 0,
        fadeOut: fades,
        mp4,
        png: join(cardsDir, `card-${item.index + 1}.png`),
      });
      segments.push({
        clip: {
          duration: item.card.duration ?? 3,
          hasAudio: true,
          path: mp4,
          transition: item.card.transition,
        },
        id: item.card.id,
      });
    }
  }

  const decorateDir = join(outputDir, "overlays");
  const frame = {
    fps: reference.fps,
    height: reference.height,
    width: reference.width,
  };
  const { clips, decorations } = decorateTimeline(segments, {
    font: options.font,
    frame,
    overlays: file.overlays,
    workDir: decorateDir,
  });

  const concatListPath = join(outputDir, "stitch-list.txt");
  const plan = buildStitchPlan(clips, {
    cardPaths: new Map(),
    concatListPath,
    effectsGainDb: options.effectsGain,
    effectsPath: options.effects,
    font: options.font,
    grade: options.grade,
    musicGainDb: options.musicGain,
    musicPath: options.music,
    muteClips: options.muteClips,
    narrationGainDb: options.narrationGain,
    narrationPath: options.narration,
    outputPath,
    sfxGainDb: options.sfxGain,
    xfade: options.xfade,
  });

  if (options.dryRun) {
    const commands = [
      ...cardJobs.map((job) => ({
        args: cardVideoArgs(
          job.png,
          job.card.duration ?? 3,
          reference.fps,
          job.mp4,
          job.fadeIn,
          job.fadeOut
        ),
        description: `render card "${cardLabel(job.card)}" → ${job.mp4}`,
      })),
      ...(await decorationCommands(decorations)),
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
  const why = await cutReason(options);
  const writeRecord = await prepareCutRecord(outputPath, {
    audio,
    flags: cutFlags(options),
    kind: "stitch",
    pass,
    shots: file.shots.map((shot) => ({
      id: shot.id,
      path: clipPaths.get(shot.id),
      source: pass,
      version: selectedRevision(manifest.entries[shot.id])?.version,
    })),
    shotsFile: shotsFilePath,
    shotsFileSha256,
    why,
  });
  if (cardJobs.length > 0) {
    await mkdir(cardsDir, { recursive: true });
    for (const job of cardJobs) {
      await renderCardPng(
        job.card,
        reference.width,
        reference.height,
        job.png,
        options.font,
        cardImagePath(job.card, shotsDir)
      );
      await runFfmpeg(
        cardVideoArgs(
          job.png,
          job.card.duration ?? 3,
          reference.fps,
          job.mp4,
          job.fadeIn,
          job.fadeOut
        )
      );
      note(`rendered ${job.mp4}`);
    }
  }
  await renderDecorations(decorations, frame, decorateDir);
  await mkdir(dirname(outputPath), { recursive: true });
  if (plan.concatList) {
    await mkdir(dirname(concatListPath), { recursive: true });
    await writeFile(concatListPath, plan.concatList, "utf-8");
  }
  for (const step of plan.steps) {
    note(step.description);
    await runFfmpeg(step.args);
  }
  const cutRecord = await writeRecord();
  emit({ clips: clips.length, cutRecord, outputPath, pass }, () => {
    ok(outputPath);
  });
}
