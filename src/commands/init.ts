import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import { cancel, intro, isCancel, outro, select, text } from "@clack/prompts";

import { VsError } from "../errors.js";
import { lintShotsFile, loadShotsFile, loadStillsFile } from "../shots.js";
import { ASPECT_RATIOS, DEFAULT_DURATION } from "../types.js";
import type { AspectRatio } from "../types.js";
import { assertInteractive } from "./context.js";
import { ok, warn } from "./output.js";

export interface InitOptions {
  plannedDuration?: number;
  narrated?: boolean;
  duration?: number;
  force: boolean;
  /** Shared style/continuity block prepended to every shot prompt. */
  preamble?: string;
  ratio?: AspectRatio;
  title?: string;
  yes: boolean;
}

interface FilmConfigInput {
  duration: number;
  preamble?: string;
  ratio: AspectRatio;
  title: string;
}

const [DEFAULT_RATIO] = ASPECT_RATIOS;

/**
 * Files replaced when the operator explicitly re-scaffolds with --force.
 */
const SCAFFOLDED_FILES = ["shots.json", "stills.json", "README.md"] as const;

const REGISTERS = {
  "AUDIO.md":
    "# Audio register\n\n| File or cut | Source and owner | Terms and proof | Cleared for release? |\n| --- | --- | --- | --- |\n",
  "LESSONS.md":
    "# Screening lessons\n\n| What we believed | What we showed (cut or evidence) | Verdict | Note behind the note | Fix | Lesson and cost |\n| --- | --- | --- | --- | --- | --- |\n",
};

const PREAMBLE_PLACEHOLDER =
  "Consistent look across the film: describe the palette, lighting, film stock, and character continuity here once. Realtime speed, lively, not slow motion.";

/**
 * Declining is a decision, not a success: nothing was scaffolded, so the exit
 * code has to say so. Exiting 0 here made `vs init films/x && vs stills
 * films/x/stills.json` run the second command against a film that was never
 * written. Setting `process.exitCode` and unwinding (rather than
 * `process.exit`) is also what lets in-flight stdout writes drain on a pipe.
 */
function abort(): void {
  cancel("Aborted.");
  process.exitCode = 1;
}

/** `undefined` means the operator cancelled a prompt; the caller must bail. */
async function collectConfig(
  options: InitOptions,
  defaultTitle: string
): Promise<FilmConfigInput | undefined> {
  if (options.yes) {
    return {
      duration: options.duration ?? DEFAULT_DURATION,
      preamble: options.preamble ?? PREAMBLE_PLACEHOLDER,
      ratio: options.ratio ?? DEFAULT_RATIO,
      title: options.title ?? defaultTitle,
    };
  }

  assertInteractive("--yes");
  intro("New film");
  const title = await text({
    initialValue: options.title ?? defaultTitle,
    message: "Film title",
  });
  if (isCancel(title)) {
    abort();
    return;
  }
  const ratio = await select({
    initialValue: options.ratio ?? DEFAULT_RATIO,
    message: "Default aspect ratio",
    options: ASPECT_RATIOS.map((value) => ({ value })),
  });
  if (isCancel(ratio)) {
    abort();
    return;
  }
  const duration = await text({
    initialValue: String(options.duration ?? DEFAULT_DURATION),
    message: "Default shot duration (seconds)",
  });
  if (isCancel(duration)) {
    abort();
    return;
  }
  // The colour script: one style block every shot inherits, so per-shot prompts
  // stay short enough to keep their timed beats inside the length lint.
  const preamble = await text({
    initialValue: options.preamble ?? PREAMBLE_PLACEHOLDER,
    message: "Style preamble prepended to every shot prompt (blank to skip)",
  });
  if (isCancel(preamble)) {
    abort();
    return;
  }

  return {
    duration: Number(duration) || DEFAULT_DURATION,
    preamble: preamble.trim() || undefined,
    ratio: ratio as AspectRatio,
    title,
  };
}

function shotsTemplate(
  config: FilmConfigInput,
  requireStoryLock: boolean
): unknown {
  return {
    cards: [{ after: "start", duration: 3, text: config.title }],
    film: {
      // 720p is Seedance's native ceiling — generate there and upscale only the
      // shots that make the final edit. 1080p generation is just a pricier
      // upscale locked in per shot.
      defaults: {
        duration: config.duration,
        ratio: config.ratio,
        resolution: "720p",
      },
      ...(config.preamble ? { promptPreamble: config.preamble } : {}),
      ...(requireStoryLock ? { requireStoryLock } : {}),
      title: config.title,
    },
    shots: [
      {
        id: "s01-establishing",
        prompt:
          "An establishing wide shot. Replace with your own prompt; describe the exact action and anchor it to the literal keyframe you make for this shot.",
        references: [
          {
            role: "reference_image",
            type: "image",
            url: "./stills/s01-key.png",
          },
        ],
        // A fixed seed keeps a draft, its final, and any retake in the same
        // composition family instead of re-rolling a new one every run.
        seed: 101,
      },
      {
        // Standalone, not chained: a self-contained beat anchored to its OWN
        // literal keyframe, so it regenerates independently and the cut lands
        // on the generation length.
        id: "s02-continuation",
        prompt:
          "A self-contained beat that cuts cleanly after the first shot. Replace with your own prompt; anchor it to its own literal keyframe.",
        // Seedance 2.5 takes a frame shot's shape from the frame itself, so the
        // film ratio goes on the still instead (see `stillsTemplate`).
        ratio: "adaptive",
        references: [
          {
            role: "first_frame",
            type: "image",
            url: "./stills/s02-key.png",
          },
        ],
        seed: 102,
      },
    ],
  };
}

function stillsTemplate(config: FilmConfigInput): unknown {
  return {
    ...(config.ratio === "adaptive" ? {} : { ratio: config.ratio }),
    stills: [
      {
        id: "s01-key",
        prompt:
          "A literal keyframe of the exact opening of shot 1 — the composition you want on screen, not an abstract mood board. Replace with your own prompt.",
      },
      {
        id: "s02-key",
        prompt:
          "A literal keyframe of the exact opening of shot 2. Replace with your own prompt.",
      },
    ],
  };
}

function readmeTemplate(config: FilmConfigInput, slug: string): string {
  return `# ${config.title}

A film for the \`vs\` CLI. Edit \`shots.json\` and \`stills.json\`, then run the
pipeline from the repo root:

\`\`\`bash
vs doctor                          # confirm setup before any paid call
vs stills ${slug}/stills.json      # 1. generate reference stills (Nano Banana)
vs animatic ${slug}/shots.json     # 2. story reel from the stills, $0 of video
# Watch the numbered reel. If film.requireStoryLock is true, record the verdict
# with vs screen before generating finals; use --help for its required flags.
vs generate ${slug}/shots.json     # 3. submit, poll, download clips (Seedance)
vs score "…instrumental bed…" --shots ${slug}/shots.json
vs narrate ${slug}/narration/lines.tsv
vs narrate assemble ${slug}/shots.json --placement narration/placement.tsv --xfade 0.4
# Assembled narration has no provenance yet: record it after checking the rights
# to its inputs (a final cut refuses audio without a source record).
vs audio record ${slug}/narration.mp3 --kind owned --note "what it is and where it came from"
vs stitch ${slug}/shots.json --xfade 0.4 \\
  --why "what changed since the last cut and why" \\
  --music ${slug}/score-v001.mp3 --narration ${slug}/narration.mp3
\`\`\`

Scripting it (no prompts): add \`--yes\` to \`vs generate\`; every command exits
non-zero when something failed, and \`--json\` prints machine-readable results.

Tips:
- Make a literal keyframe of the exact shot you want (nano banana 3, gpt image,
  or \`vs stills\`) and anchor every shot to it — video generates tighter and
  glitches less with an image to follow. Hand-made boards drop straight into
  \`stills/\` and get referenced; you do not have to generate them with \`vs stills\`.
- Keep each shot a self-contained beat and let the cut land on the generation
  length — standalone shots regenerate independently and never cascade a retake.
- \`--dry-run\` on \`stills\`/\`generate\` prints payloads without spending anything.
- Video takes and finished renders are numbered \`v001\`, \`v002\`, and so on;
  \`--force\` creates a new take, \`vs status\` shows latest vs selected, and
  \`vs use <shots-file> <shot-id> <version>\` rolls back without deleting media.
- Default duration ${config.duration}s, ratio ${config.ratio}, and 720p generation
  live in \`shots.json\` under \`film.defaults\`. 720p is Seedance's native ceiling —
  upscale only the shots that make the final edit if you need 1080p delivery.
- \`film.promptPreamble\` is the colour script: the style block every shot prompt
  inherits. Keep per-shot prompts to what is unique to the shot.
`;
}

export async function runInit(
  dir: string,
  options: InitOptions
): Promise<void> {
  const filmDir = resolve(process.cwd(), dir);
  const shotsPath = join(filmDir, "shots.json");
  const stillsPath = join(filmDir, "stills.json");
  // Every file the scaffold writes, not just shots.json: hand-written keyframe
  // prompts are real work and a template over the top of them has no undo.
  const existing = SCAFFOLDED_FILES.filter((name) =>
    existsSync(join(filmDir, name))
  );
  if (existing.length > 0 && !options.force) {
    throw new VsError(
      "already_exists",
      `${dir} already has ${existing.join(", ")}`,
      {
        hint: "pass --force to overwrite it, or pick a new directory",
      }
    );
  }

  const config = await collectConfig(options, basename(filmDir));
  if (!config) {
    // Cancelled at a prompt. `abort()` already set the exit code; unwind before
    // anything is written so a partial film never lands on disk.
    return;
  }

  await mkdir(filmDir, { recursive: true });
  await writeFile(
    shotsPath,
    `${JSON.stringify(shotsTemplate(config, Boolean(options.narrated) || (options.plannedDuration ?? 0) > 60), null, 2)}\n`
  );
  await writeFile(
    stillsPath,
    `${JSON.stringify(stillsTemplate(config), null, 2)}\n`
  );
  await writeFile(join(filmDir, "README.md"), readmeTemplate(config, dir));
  for (const [name, template] of Object.entries(REGISTERS)) {
    try {
      await writeFile(join(filmDir, name), template, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
    }
  }

  // Guarantee the template never drifts out of schema or past the linter.
  const scaffolded = await loadShotsFile(shotsPath);
  await loadStillsFile(stillsPath);
  for (const warning of lintShotsFile(scaffolded)) {
    warn(warning);
  }

  const done = `scaffolded ${dir} (${[...SCAFFOLDED_FILES, ...Object.keys(REGISTERS)].join(", ")})`;
  if (options.yes) {
    ok(done);
  } else {
    outro(`✓ ${done}`);
  }
}
