import { Command, InvalidArgumentError } from "commander";

import { runAnimatic } from "./commands/animatic.js";
import { runAudioCheck, runAudioRecord } from "./commands/audio.js";
import { runCastSync } from "./commands/cast.js";
import { packageInfo } from "./commands/context.js";
import { runDoctor } from "./commands/doctor.js";
import { runDownload } from "./commands/download.js";
import { runGenerate } from "./commands/generate.js";
import { runInit } from "./commands/init.js";
import { runNarrate, runNarrateAssemble } from "./commands/narrate.js";
import { setJsonMode, setVerbose } from "./commands/output.js";
import { runReview } from "./commands/review.js";
import { runScore } from "./commands/score.js";
import { runScreen } from "./commands/screen.js";
import { runShare } from "./commands/share.js";
import { runStatus } from "./commands/status.js";
import { runStills } from "./commands/stills.js";
import { runStitch } from "./commands/stitch.js";
import { runUpscale } from "./commands/upscale.js";
import { runUse } from "./commands/use.js";
import { VsError } from "./errors.js";
import { GEMINI_TTS_MODEL } from "./tts.js";

// Title cards are rasterised by family name, so the default has to be a face
// every machine already has. Pass --font to use your own (it must be installed;
// `vs` checks and fails rather than letting qlmanage fall back silently).
const DEFAULT_FONT = "Helvetica";

interface NumberArgumentOptions {
  /** Reject fractions (counts, pixels, kbps). */
  integer?: boolean;
  max?: number;
  min?: number;
}

/**
 * Every other numeric flag goes through this, because an unchecked
 * `Number("10s")` is NaN and NaN fails silently rather than loudly: it collapses
 * `--poll-interval` into a 1ms hot loop against the rate limit, disables
 * `--timeout` outright (`Date.now() > NaN` is never true, so the run never gives
 * up), and reaches `pLimit` as a bare TypeError with no code. Reject the value
 * at the boundary instead, naming the flag and what actually arrived.
 *
 * `VsError` rather than commander's `InvalidArgumentError` so `--json` callers
 * get `"code": "invalid_input"` to branch on.
 */
function numberArgument(
  flag: string,
  options: NumberArgumentOptions = {}
): (value: string) => number {
  const { integer = false, max, min } = options;
  const bounds = [
    min === undefined ? undefined : `at least ${min}`,
    max === undefined ? undefined : `at most ${max}`,
  ]
    .filter(Boolean)
    .join(" and ");
  const expected = `expected ${integer ? "a whole number" : "a number"}${
    bounds ? ` ${bounds}` : ""
  }`;
  return (value: string): number => {
    const parsed = Number(value);
    const outOfRange =
      (min !== undefined && parsed < min) ||
      (max !== undefined && parsed > max);
    if (
      !Number.isFinite(parsed) ||
      (integer && !Number.isInteger(parsed)) ||
      outOfRange
    ) {
      throw new VsError(
        "invalid_input",
        `${flag} got "${value}": ${expected}`,
        {
          hint: "pass a bare number: the unit is implied by the flag, so drop any suffix (s, m, MB, dB)",
        }
      );
    }
    return parsed;
  };
}

function versionArgument(value: string): number {
  const version = Number(value.replace(/^v/iu, ""));
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new InvalidArgumentError("expected a revision such as 1 or v003");
  }
  return version;
}

/**
 * Build the command tree. Pure construction: nothing here parses argv, reads
 * stdin, or touches the network, so tests (and `--help` tooling) can inspect
 * the commands and flags without running the CLI.
 */
export function buildProgram(): Command {
  const program = new Command().enablePositionalOptions();

  program
    .name("vs")
    .description(
      "CLI that turns a shot list into AI-generated video clips via BytePlus ModelArk Seedance 2.x"
    )
    .version(packageInfo().version);

  program
    .command("init")
    .description(
      "Scaffold a new film directory (shots.json, stills.json, README)"
    )
    .argument("<dir>", "film directory to create, e.g. films/my-film")
    .option("--title <title>", "film title (skips the prompt)")
    .option("--ratio <ratio>", "default aspect ratio")
    .option(
      "--planned-duration <seconds>",
      "planned total runtime (over 60s enables story lock)",
      numberArgument("--planned-duration", { min: 0 })
    )
    .option("--narrated", "plan for narration (enables story lock)")
    .option(
      "--duration <seconds>",
      "default shot duration",
      numberArgument("--duration", { integer: true })
    )
    .option(
      "--preamble <text>",
      "film.promptPreamble: the style block prepended to every shot prompt"
    )
    .option("--force", "overwrite an existing film", false)
    .option("--yes", "accept defaults without prompting", false)
    .action(async (dir: string, options) => {
      await runInit(dir, {
        duration: options.duration ? Number(options.duration) : undefined,
        force: options.force,
        narrated: options.narrated,
        plannedDuration: options.plannedDuration,
        preamble: options.preamble,
        ratio: options.ratio,
        title: options.title,
        yes: options.yes,
      });
    });

  program
    .command("generate")
    .description("Submit shots, poll to completion, and download the clips")
    .argument("<shots-file>", "path to shots.json")
    .option("--shot <id...>", "only generate these shot ids")
    .option(
      "--concurrency <n>",
      "max in-flight tasks",
      numberArgument("--concurrency", { integer: true, min: 1 }),
      3
    )
    .option(
      "--draft",
      "480p silent pass into tasks.draft.json / output-draft/ (automatic budget model or film.draftModel)",
      false
    )
    .option(
      "--dry-run",
      "print request payloads without calling the API",
      false
    )
    .option("--no-wait", "submit only; do not poll")
    .option(
      "--force",
      "submit a new numbered revision for shots that already succeeded; also resubmits a shot whose last submit never returned a task id, which may pay for it twice",
      false
    )
    .option(
      "--poll-interval <seconds>",
      "poll interval",
      numberArgument("--poll-interval", { min: 1 }),
      10
    )
    .option(
      "--timeout <minutes>",
      "per-task poll timeout",
      numberArgument("--timeout", { min: 1 }),
      20
    )
    .option(
      "--max-cost <usd>",
      "refuse the run if the estimate exceeds this many USD (enforced under --yes and --dry-run too)",
      numberArgument("--max-cost", { min: 0.01 })
    )
    .option(
      "--yes",
      "skip the cost prompt except for Seedance 2.6 and 2.6 Flash, which always require interactive confirmation",
      false
    )
    .action(async (shotsFile: string, options) => {
      await runGenerate(shotsFile, {
        concurrency: Number(options.concurrency),
        download: true,
        draft: options.draft,
        dryRun: options.dryRun,
        force: options.force,
        maxCost: options.maxCost,
        pollInterval: Number(options.pollInterval),
        shot: options.shot,
        timeout: Number(options.timeout),
        wait: options.wait,
        yes: options.yes,
      });
    });

  program
    .command("stills")
    .description(
      "Generate reference stills with Nano Banana (Gemini); set the stills file's top-level `model` to pick the variant"
    )
    .argument("<stills-file>", "path to stills.json")
    .option("--still <id...>", "only generate these still ids")
    .option(
      "--concurrency <n>",
      "max in-flight requests",
      numberArgument("--concurrency", { integer: true, min: 1 }),
      2
    )
    .option(
      "--dry-run",
      "print request payloads without calling the API",
      false
    )
    .option("--force", "regenerate stills whose files already exist", false)
    .option("--output <dir>", "output directory, relative to the cwd")
    .action(async (stillsFile: string, options) => {
      await runStills(stillsFile, {
        concurrency: Number(options.concurrency),
        dryRun: options.dryRun,
        force: options.force,
        output: options.output,
        still: options.still,
      });
    });

  const cast = program
    .command("cast")
    .description(
      "Character sheets: expand characters.json into shots.json and stills.json"
    );

  cast
    .command("sync")
    .description(
      "Write each shot's cast block and sheet references into shots.json, and its sheets into stills.json"
    )
    .argument("<shots-file>", "path to shots.json")
    .option(
      "--characters <file>",
      "path to characters.json (default: beside the shots file)"
    )
    .option(
      "--stills <file>",
      "path to stills.json (default: beside the shots file)"
    )
    .option(
      "--check",
      "report drift and write nothing; exits non-zero when out of sync",
      false
    )
    .action(async (shotsFile: string, options) => {
      await runCastSync(shotsFile, {
        characters: options.characters,
        check: options.check,
        stills: options.stills,
      });
    });

  program
    .command("status")
    .description("Show the task manifest, or fetch one task by id")
    .argument(
      "[shots-file-or-task-id]",
      "a *.json shots file whose manifest to read, or a task id to fetch from the API"
    )
    .option(
      "--shots <file>",
      "shots file whose manifest to read",
      "./shots.json"
    )
    .option("--draft", "read the draft manifest (tasks.draft.json)", false)
    .option(
      "--refresh",
      "re-query the API for non-terminal tasks, and list the Ark tasks that could match a submit with no task id",
      false
    )
    .option(
      "--adopt <shot=task-id>",
      "attach an Ark task to a shot whose submit never returned its id"
    )
    .action(async (positional: string | undefined, options) => {
      await runStatus(positional, {
        adopt: options.adopt,
        draft: options.draft,
        refresh: options.refresh,
        shots: options.shots,
      });
    });

  program
    .command("use")
    .description("Select which downloaded clip revision a shot uses")
    .argument("<shots-file>", "path to shots.json")
    .argument("<shot-id>", "shot whose selected revision should change")
    .argument("<version>", "revision number, e.g. 1 or v003", versionArgument)
    .option("--draft", "select from the draft manifest", false)
    .action(
      async (shotsFile: string, shotId: string, version: number, options) => {
        await runUse(shotsFile, shotId, version, {
          draft: options.draft,
        });
      }
    );

  program
    .command("stitch")
    .description("Assemble downloaded clips (and title cards) into one film")
    .argument("<shots-file>", "path to shots.json")
    .option(
      "--output <file>",
      "exact output file, relative to the cwd (default <outputDir>/renders/final/vNNN.mp4)"
    )
    .option(
      "--xfade <seconds>",
      "crossfade duration between clips",
      numberArgument("--xfade", { min: 0 }),
      0
    )
    .option("--music <file>", "continuous music bed mixed under clip audio")
    .option(
      "--music-gain <dB>",
      "music level in dB",
      numberArgument("--music-gain"),
      -12
    )
    .option("--narration <file>", "narration track mixed at full level")
    .option(
      "--effects <file>",
      "timeline-aligned effects and ambience stem, starting at film time zero"
    )
    .option(
      "--effects-gain <dB>",
      "effects stem level in dB",
      numberArgument("--effects-gain"),
      0
    )
    .option(
      "--narration-gain <dB>",
      "narration level in dB",
      numberArgument("--narration-gain"),
      0
    )
    .option(
      "--sfx-gain <dB>",
      "clip SFX level in dB (ignored by --latest)",
      numberArgument("--sfx-gain"),
      0
    )
    .option(
      "--mute-clips",
      "drop the clips' own audio (use on a model that bakes a full mix into every clip, so one score from `vs score` plays across the cut instead of N)",
      false
    )
    .option("--font <family>", "font family for title cards", DEFAULT_FONT)
    .option("--grade", "apply a subtle filmic grade", false)
    .option(
      "--draft",
      "stitch the draft cut (output-draft/, tasks.draft.json)",
      false
    )
    .option(
      "--latest",
      "always-a-reel: fill missing final clips with the draft clip, else a held still",
      false
    )
    .option(
      "--why <text>",
      "reason for this cut; required for a final stitch in JSON mode or without a terminal"
    )
    .option(
      "--allow-temp-audio",
      "render a final cut whose audio is temp or has no source record; the file is named vNNN-TEMP-AUDIO.mp4",
      false
    )
    .option("--dry-run", "print ffmpeg commands without running them", false)
    .action(async (shotsFile: string, options) => {
      await runStitch(shotsFile, {
        allowTempAudio: options.allowTempAudio,
        draft: options.draft,
        dryRun: options.dryRun,
        effects: options.effects,
        effectsGain: Number(options.effectsGain),
        font: options.font,
        grade: options.grade,
        latest: options.latest,
        music: options.music,
        musicGain: Number(options.musicGain),
        muteClips: options.muteClips,
        narration: options.narration,
        narrationGain: Number(options.narrationGain),
        output: options.output,
        sfxGain: Number(options.sfxGain),
        why: options.why,
        xfade: Number(options.xfade),
      });
    });

  program
    .command("share")
    .description(
      "Compress a finished film under a size ceiling for messaging apps (two-pass)"
    )
    .argument("<video>", "path to the finished mp4")
    .option(
      "--output <file>",
      "exact output file, relative to the cwd (default exports/<name>-whatsapp/vNNN.mp4)"
    )
    .option(
      "--max-mb <n>",
      "hard size ceiling in MB",
      numberArgument("--max-mb", { min: 1 }),
      49
    )
    .option(
      "--height <n>",
      "cap output height (only downscales)",
      numberArgument("--height", { integer: true, min: 1 }),
      720
    )
    .option(
      "--audio-kbps <n>",
      "audio bitrate in kbps",
      numberArgument("--audio-kbps", { integer: true, min: 1 }),
      160
    )
    .option("--dry-run", "print ffmpeg commands without running them", false)
    .action(async (video: string, options) => {
      await runShare(video, {
        audioKbps: Number(options.audioKbps),
        dryRun: options.dryRun,
        height: Number(options.height),
        maxMb: Number(options.maxMb),
        output: options.output,
      });
    });

  program
    .command("upscale")
    .description(
      "Lanczos-upscale final clips to a delivery resolution (720p masters → output-1080/)"
    )
    .argument("<shots-file>", "path to shots.json")
    .option(
      "--shot <id...>",
      "only upscale these shot ids (the final-edit shots)"
    )
    .option(
      "--height <n>",
      "target height in pixels",
      numberArgument("--height", { integer: true, min: 1 }),
      1080
    )
    .option(
      "--crf <n>",
      "x264 quality (lower = higher quality)",
      numberArgument("--crf", { integer: true, max: 51, min: 0 }),
      18
    )
    .option("--draft", "upscale the draft pass instead of the final", false)
    .option(
      "--output <dir>",
      "output directory, relative to the cwd (default <outputDir>-<height>)"
    )
    .option("--dry-run", "print ffmpeg commands without running them", false)
    .action(async (shotsFile: string, options) => {
      await runUpscale(shotsFile, {
        crf: Number(options.crf),
        draft: options.draft,
        dryRun: options.dryRun,
        height: Number(options.height),
        output: options.output,
        shot: options.shot,
      });
    });

  program
    .command("animatic")
    .description(
      "Story reel: cut the whole film from stills (held to each shot's duration) with scratch audio — $0 of video"
    )
    .argument("<shots-file>", "path to shots.json")
    .option(
      "--output <file>",
      "exact output file, relative to the cwd (default <outputDir>/animatics/vNNN.mp4)"
    )
    .option("--music <file>", "temp music bed mixed under the reel")
    .option(
      "--music-gain <dB>",
      "music level in dB",
      numberArgument("--music-gain"),
      -18
    )
    .option("--narration <file>", "scratch narration mixed at full level")
    .option(
      "--narration-gain <dB>",
      "narration level in dB",
      numberArgument("--narration-gain"),
      0
    )
    .option("--font <family>", "font family for slates/cards", DEFAULT_FONT)
    .option("--why <text>", "why this reel was cut, written to vNNN.cut.json")
    .option("--burn-beats", "show each beat over its still")
    .option("--draft", "write into the draft output dir (output-draft/)", false)
    .option("--dry-run", "print ffmpeg commands without running them", false)
    .action(async (shotsFile: string, options) => {
      await runAnimatic(shotsFile, {
        burnBeats: options.burnBeats,
        draft: options.draft,
        dryRun: options.dryRun,
        font: options.font,
        music: options.music,
        musicGain: Number(options.musicGain),
        narration: options.narration,
        narrationGain: Number(options.narrationGain),
        output: options.output,
        why: options.why,
      });
    });

  program
    .command("screen")
    .description("Record the verdict after watching a numbered story reel")
    .argument("<shots-file>", "path to shots.json")
    .requiredOption(
      "--animatic <n>",
      "animatic version watched",
      versionArgument
    )
    .requiredOption("--viewer <names...>", "names of the people who watched")
    .requiredOption("--verdict <verdict>", "locked or rework")
    .requiredOption("--note <text>", "what worked or did not, and why")
    .option(
      "--note-behind <text>",
      "the underlying story issue behind the viewer's note"
    )
    .option("--draft", "screen a reel from the draft output directory")
    .action(async (shotsFile: string, options) => {
      await runScreen(shotsFile, {
        animatic: options.animatic,
        draft: options.draft,
        note: options.note,
        noteBehind: options.noteBehind,
        verdict: options.verdict,
        viewers: options.viewer,
      });
    });

  program
    .command("review")
    .description("Extract review frames or record an explicit visual verdict")
    .argument("<shots-file>", "path to shots.json")
    .option(
      "--frames <n>",
      "frames per clip (default: one a second)",
      numberArgument("--frames", { integer: true, min: 1 })
    )
    .option(
      "--draft",
      "review the draft pass (output-draft/ → review-draft/)",
      false
    )
    .option(
      "--output <dir>",
      "review directory, relative to the cwd (default <filmDir>/review)"
    )
    .option("--shot <id>", "shot to record a visual verdict for")
    .option(
      "--version <n>",
      "downloaded revision to review",
      numberArgument("--version", { integer: true, min: 1 })
    )
    .option(
      "--verdict <verdict>",
      "approved or rejected after inspecting moving footage"
    )
    .option("--note <text>", "specific visual findings supporting the verdict")
    .option("--dry-run", "print ffmpeg commands without running them", false)
    .action(async (shotsFile: string, options) => {
      await runReview(shotsFile, {
        draft: options.draft,
        dryRun: options.dryRun,
        frames: options.frames,
        note: options.note,
        output: options.output,
        shot: options.shot,
        verdict: options.verdict,
        version: options.version,
      });
    });

  program
    .command("score")
    .description(
      "Generate a continuous instrumental score bed via Google Lyria 3 Pro (GEMINI_API_KEY)"
    )
    .argument("<prompt>", "score prompt (instrumental cinematic bed)")
    .option(
      "--shots <file>",
      "shots.json used to estimate program length and place score-vNNN.mp3 at the film root"
    )
    .option(
      "--duration <seconds>",
      "target bed length in seconds (overrides the shots.json estimate)",
      numberArgument("--duration", { min: 1 })
    )
    .option(
      "--clip",
      "use Lyria 3 Clip (~30s, cheaper) to iterate the prompt",
      false
    )
    .option(
      "--output <file>",
      "exact output file, relative to the cwd (default score-vNNN.mp3 at the film root)"
    )
    .option(
      "--dry-run",
      "print the Lyria request without calling the API",
      false
    )
    .action(async (prompt: string, options) => {
      await runScore({
        clip: options.clip,
        dryRun: options.dryRun,
        duration: options.duration ? Number(options.duration) : undefined,
        output: options.output,
        prompt,
        shots: options.shots,
      });
    });

  const audio = program
    .command("audio")
    .description(
      "Audio source records: say what a music, effects or narration file is, and check it may be released"
    );

  audio
    .command("record")
    .description("Write <file>.source.json for licensed, owned or temp audio")
    .argument("<file>", "audio file to record")
    .requiredOption(
      "--kind <kind>",
      "licensed, owned, or temp (a cutting reference that must never ship)"
    )
    .option("--title <text>", "what the track is called")
    .option("--licensor <name>", "licensed: who granted the licence")
    .option(
      "--licence <text>",
      "licensed: the licence or terms it is used under"
    )
    .option("--proof <where>", "licensed: where the proof lives")
    .option(
      "--note <text>",
      "what the file is and where it came from (required for owned and temp)"
    )
    .action(async (file: string, options) => {
      await runAudioRecord(file, options);
    });

  audio
    .command("check")
    .description(
      "Exit non-zero unless every file has a source record that matches its bytes and is not temp"
    )
    .argument("<files...>", "audio files headed for a release")
    .action(async (files: string[]) => {
      await runAudioCheck(files);
    });

  const narrate = program
    .command("narrate")
    .enablePositionalOptions()
    .description(
      "Generate Gemini or ElevenLabs TTS narration from a TSV (NN\\ttext) or --text-file scratch VO"
    )
    .argument("[lines-file]", "path to lines.tsv (omit with --text-file)")
    .option(
      "--text-file <path>",
      "monolith scratch VO from a plain text file (ignores lines TSV)"
    )
    .option(
      "--voice <name>",
      "Gemini voice name (or GEMINI_TTS_VOICE; default Charon), or an ElevenLabs voice_id (required for eleven_* models, or ELEVENLABS_VOICE_ID)"
    )
    .option(
      "--style <text>",
      "delivery direction for every line, e.g. 'hushed, tense, slow' (sent as a leading [audio tag] on ElevenLabs)"
    )
    .option(
      "--model <id>",
      "TTS model id: gemini-* runs on Google, eleven_* (e.g. eleven_v4) or elevenlabs:<id> on ElevenLabs",
      GEMINI_TTS_MODEL
    )
    .option(
      "--output <path>",
      "output dir for line-NN.mp3, or scratch mp3 path with --text-file"
    )
    .option("--force", "regenerate lines that already exist on disk", false)
    .option(
      "--dry-run",
      "print the TTS requests without calling the API",
      false
    )
    .action(async (linesFile: string | undefined, options) => {
      await runNarrate(linesFile, {
        dryRun: options.dryRun,
        force: options.force,
        model: options.model,
        outputDir: options.textFile ? undefined : options.output,
        outputFile: options.textFile ? options.output : undefined,
        style: options.style,
        textFile: options.textFile,
        voice: options.voice,
      });
    });

  narrate
    .command("assemble")
    .description(
      "Lay line-NN.mp3 files onto the stitch timeline into narration.mp3"
    )
    .argument("<shots-file>", "path to shots.json")
    .option(
      "--placement <file>",
      "placement TSV (line\\tshotId\\toffset), relative to the film dir",
      "narration/placement.tsv"
    )
    .option(
      "--output <file>",
      "exact output file, relative to the cwd (default narration.mp3 at the film root)"
    )
    .option(
      "--fade-shot <id>",
      "fail if the last line overlaps this shot's end fade"
    )
    .option(
      "--fade-lead <seconds>",
      "seconds before fade-shot end that must stay clear",
      numberArgument("--fade-lead", { min: 0 }),
      1.5
    )
    .option(
      "--draft",
      "probe draft clips (output-draft / tasks.draft.json)",
      false
    )
    .option(
      "--xfade <seconds>",
      "default crossfade INTO each segment when transition is unset (must match vs stitch --xfade)",
      numberArgument("--xfade", { min: 0 }),
      0
    )
    .option(
      "--dry-run",
      "print the timeline and ffmpeg plan without writing audio",
      false
    )
    .action(async (shotsFile: string, options) => {
      await runNarrateAssemble(shotsFile, {
        draft: options.draft,
        dryRun: options.dryRun,
        fadeLead: Number(options.fadeLead),
        fadeShot: options.fadeShot,
        output: options.output,
        placement: options.placement,
        xfade: Number(options.xfade),
      });
    });

  program
    .command("doctor")
    .description(
      "Check setup: Node, .env, API keys, ffmpeg/ffprobe, title-card tools, and optionally the Ark endpoint shape"
    )
    .argument(
      "[task-id]",
      "confirm the endpoint shape against an existing task (no paid generation)"
    )
    .option("--ffmpeg", "deprecated: ffmpeg is always checked", false)
    .action(async (taskId: string | undefined) => {
      await runDoctor(taskId);
    });

  program
    .command("download")
    .description("Download succeeded clips that are not yet on disk")
    .argument("[shots-file]", "path to shots.json", "./shots.json")
    .option(
      "--shots <file>",
      "alias for the positional shots file (kept for older scripts)"
    )
    .option(
      "--draft",
      "download from the draft manifest (tasks.draft.json)",
      false
    )
    .option("--output <dir>", "output directory, relative to the cwd")
    .action(async (shotsFile: string, options) => {
      const shots = options.shots ?? shotsFile;
      await runDownload(shots, {
        draft: options.draft,
        output: options.output,
        shots,
      });
    });

  // Every subcommand carries these, so `vs generate x --json` parses the same way
  // `vs --json generate x` does.
  const outputCommands = [...program.commands];
  for (const command of outputCommands) {
    outputCommands.push(...command.commands);
    command
      .option(
        "--json",
        "emit machine-readable JSON on stdout (default when stdout is not a terminal)"
      )
      .option("--verbose", "print stack traces and the underlying error cause");
  }
  program
    .option("--json", "emit machine-readable JSON on stdout")
    .option("--verbose", "print stack traces and the underlying error cause");

  program.hook("preAction", (_program, action) => {
    const options = action.optsWithGlobals();
    if (options.json) {
      setJsonMode(true);
    }
    setVerbose(Boolean(options.verbose));
  });

  return program;
}
