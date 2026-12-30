---
name: vs
description: Runs the video-studio `vs` CLI that turns a shot list into AI-generated video clips via BytePlus Seedance 2.x, with reference stills from Nano Banana, Lyria score beds, and Gemini TTS narration. Covers every command (init, doctor, stills, generate, score, narrate, status, use, download, animatic, review, stitch, upscale, share), immutable clip revisions, the draft-to-final cost ladder, the audio mix, and model ids and rate limits. Use when the user wants to "run vs", "generate the film", "generate stills", "make the animatic", "stitch the cut", "score the film", "narrate", "check task status", "roll back a take", "share the film", "upscale for delivery", "do a draft pass", "the mix sounds wrong", "which model should I use", or asks what a vs command or flag does. For authoring the shots.json/stills.json content itself, use seedance.
---

# vs

Operate the `vs` CLI: submit a film's `shots.json` to Seedance, poll and
download the clips, and assemble them into a finished cut. Each film is a
self-contained `films/<slug>/` directory holding `shots.json`, `stills.json`,
and a `tasks.json` manifest the CLI maintains.

- **IS:** running the commands, picking flags, and staging a film through the
  cost ladder.
- **IS NOT:** writing the `shots.json` / `stills.json` content (use `seedance`)
  or the story documents (use `storycraft`).

Run `npm run build` first if `dist/` is stale, then `node dist/cli.js <cmd>`
(or `vs` after `npm link`). **`--help` is accurate and is the authority on
flags.** Generation is paid: `vs doctor` checks keys and ffmpeg before you
spend, and `--dry-run` costs nothing.

## Commands

| Command                        | What it does                                                            |
| ------------------------------ | ------------------------------------------------------------------------ |
| `vs init <dir>`                | Scaffold a film (shots.json, stills.json, README) with 720p defaults    |
| `vs doctor [task-id]`          | Check Node, `.env`, keys, ffmpeg, card tools; with an id, the endpoint shape |
| `vs cast sync <shots-file>`    | Expand `characters.json` into cast blocks, sheet references and sheet stills |
| `vs stills <stills-file>`      | Generate reference stills into `stills/`                                |
| `vs generate <shots-file>`     | Submit, poll, download immutable clips to `output/clips/<shot>/vNNN.mp4` |
| `vs score <prompt>`            | Lyria 3 Pro instrumental bed → `score-vNNN.mp3` at the film root        |
| `vs audio record <file> --kind <kind>` | Write `<file>.source.json`: licensed, owned or temp  |
| `vs audio check <files...>`    | Fail unless every file is recorded, unchanged and not temp              |
| `vs narrate <lines.tsv>`       | Gemini TTS per-line VO → `line-NN.mp3` (`NN\\ttext` TSV)                |
| `vs narrate assemble <shots>`  | Place lines on the stitch timeline → `narration.mp3`. `--xfade` must match stitch |
| `vs status [shots-file-or-task-id]` | Show the manifest and recorded cuts, or fetch one task from the API. `--refresh` and `--adopt` recover a lost submit |
| `vs use <shots-file> <shot> <version>` | Select or roll back a downloaded clip revision                |
| `vs download [shots-file]`     | Fetch succeeded clips not yet on disk                                   |
| `vs animatic <shots-file>`     | Story reel cut from the stills. $0 of video                             |
| `vs screen <shots-file>`       | Record viewers, verdict and note for a watched, numbered story reel     |
| `vs review <shots-file>`       | Contact sheet, one frame a second, plus delivered-vs-requested flags    |
| `vs stitch <shots-file>`       | Assemble a cut; pass `--why <text>` for a noninteractive final                            |
| `vs upscale <shots-file>`      | Lanczos-upscale final clips for delivery. Free                          |
| `vs share <video>`             | Two-pass compress under a size ceiling                                  |

Cross-cutting: `--dry-run` on anything that spends money or shells out to
ffmpeg, `--json` everywhere (automatic when stdout is not a TTY), `--verbose`
for the underlying cause of an error, `--draft` on the generation and assembly
commands.

## Read for detail

| Reference                 | Read when                                                                 |
| ------------------------- | ------------------------------------------------------------------------- |
| `references/workflow.md`  | Running a film end to end. The ladder, draft/final, cost ceilings, retakes, resumption |
| `references/assembly.md`  | `animatic`, `review`, `stitch`, `upscale`, `share`. Title cards, overlays |
| `references/audio-mix.md` | Anything about how the cut sounds                                         |
| `references/models.md`    | Choosing a model or resolution. Ids, rate limits, reference limits, cost  |

## The things that bite

- **`vs cast sync` is authoring-time codegen, and it runs BEFORE `vs stills`.**
  Nothing at generate time reads `characters.json`: sync writes literal
  `castPrompt` text and literal sheet references into `shots.json`, and the
  sheet stills into `stills.json`, which stay the only source of truth for what
  gets sent. So review the diff, then generate the new sheets. `castPrompt` is
  rewritten wholesale on every run — hand-edit `characters.json`, never the
  block. `vs cast sync --check` writes nothing and exits non-zero on drift.
- **A keyframed shot gets the cast block as text only.** Every Seedance
  refuses a `first_frame` mixed with reference images, so sync does not bind
  the sheet there — it is per shot, so the same character can bind by ordinal in a reference-mode shot and by text in the keyframed one
  beside it. A character bound nowhere gets no sheet generated, and sync
  says so rather than billing you for an image nothing references.
- **A plain `vs stitch` with no `--music`/`--narration` is an SFX-only cut and
  will sound empty.** Per-shot prompts only ask for sound effects. Happy path:
  `vs score` → `vs narrate` → `vs narrate assemble --xfade …` →
  `vs stitch --xfade … --music score-vNNN.mp3 --narration narration.mp3` (same
  `--xfade` on both). Re-stitch after regenerating a shot.
- **720p is the generation target, not 1080p.** Generate at 720p, then
  `vs upscale --shot <final-edit ids>` for delivery, which is free. A prior 2.0
  run here asked for 1080p, was delivered 720p, and was billed at the 1080p
  rate.
- **Seedance 2.5 is about 53% dearer than 2.0 for the same runtime.** What it
  buys is coherence, not price. Three tasks run at once below 4K and one at 4K,
  and a 30s generation takes 10 to 15 minutes.
- **Start with `vs animatic` from existing stills.** For motion, preview `--draft --dry-run`. Default Ark drafts use 2.0 Mini for simple short shots and 2.5 Flash for longer or reference-heavy work.
- **Ask the user before every paid 2.6 or 2.6 Flash run.** Show the model, shots and upper estimate. Leave the terminal confirmation to the user. Never automate the answer or retry on a pricier model.
- **Non-interactive runs need `--yes`**, or the command fails fast rather than
  hanging. Pair it with `--max-cost <usd>`, which is a hard refusal that
  applies even with `--yes`.
- **Never resubmit an in-flight task.** The manifest re-attaches by id. Result
  URLs expire in about 24 hours, so `generate` downloads immediately.
- **`task_uncertain` means a paid task may exist without its id.** Run
  `vs status <shots> --refresh` before you consider `--force`; the steps are in
  `references/workflow.md`. A shot marked `failed` with an HTTP 4xx was refused
  and never billed: fix the shot and run it again.
- **`--force` creates a new revision.** It never replaces a clip. A failed
  retake leaves the previous downloaded revision selected.
- **Overlays and trims are stitch-time.** On-screen text (`overlays`) and a
  shot's `trim` are applied by `stitch` and `animatic`, never by a model, and
  never to the clip on disk. See `references/assembly.md`.
- **Title cards and overlays are macOS-only** (rasterised via `qlmanage` and `sips`), and
  ffmpeg is required for `animatic`, `review`, `stitch`, and `upscale`.
- **`--output` resolves against the cwd** and refuses to replace an existing
  video. Omit it for an automatically numbered render.

## Requirements

`ARK_API_KEY` in `.env` for the default Seedance 2.6, every other `dreamina-*`
id and `vs status <task-id>`; `AI_GATEWAY_API_KEY` (or `VERCEL_OIDC_TOKEN`) for
Gateway ids such as `bytedance/seedance-2.5`; `GEMINI_API_KEY` for Nano Banana stills, `vs score` (Lyria), and `vs narrate`
(Gemini 3.8 TTS; `--voice`/`GEMINI_TTS_VOICE`, default `Charon`).
See `.env.example`.

## Related skills

- `seedance` to author the `shots.json` / `stills.json` a film runs on.
- `storycraft` for the treatment, beat sheet, and shot list behind it.
- `nano-banana-2` to write still prompts when a film's stills model is
  `gemini-*`.

## Explicit visual approval

For a film with `film.requireVisualApproval: true`, download status never
substitutes for picture review. `vs use` and every `vs stitch` path, including
`--latest`, require an approved receipt for the exact selected clip and current
cast sheets. Review stills alone cannot establish stable motion, eyes, anatomy
or cash handling. Inspect moving footage and record a specific verdict:

```bash
vs review films/example/shots.json --shot shot-id --version 1 \
  --verdict rejected --note "At 12–14s the cash changes from a tied bundle into a loose note."
```

Use `--draft` for a draft revision. `--dry-run` writes no receipt. An explicit
`approved` verdict permits use only while clip bytes and canonical references
remain unchanged. The film-local `visual-reviews.json` keeps rejection separate
from provider status. A review gate prevents unnoticed reuse; it does not
magically correct bad generated pixels or certify a film's artistic quality.
