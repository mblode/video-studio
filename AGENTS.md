# video-studio

A CLI (`vs`) that turns a JSON shot list into AI-generated video clips and cuts
them together. Each film is a self-contained directory under `films/`.

Setup is `npm install` (Node >= 24, and ffmpeg on the PATH); it builds and
installs the git hooks. `vs doctor` diagnoses a broken environment. `README.md`
has the command surface and `--help` is accurate, so don't restate either here.

Run `npm run verify` (lint, typecheck, knip, tests) before a commit. Narrower
tiers: `npm run lint`, `npm run typecheck`, `npm run knip`, `npm run test`,
`npm run check`.

`knip` is the one that will surprise you: it fails the build on an export
nothing imports. That is deliberate. There is no library entry point, so an
export exists to be used by another module or not at all, and the alternative is
the 135-name surface that used to make every internal rename a breaking change.
If a symbol is only used inside its own file, drop the `export`; if nothing uses
it, delete it.

## Where the knowledge lives

| Consult when | File |
| --- | --- |
| Writing or fixing a shot prompt, or touching the shots schema | `skills/seedance/` |
| Writing a treatment, beat sheet, or shot list | `skills/storycraft/` |
| Generating stills or keyframe boards | `skills/nano-banana-2/` |
| Driving the CLI through a film, end to end | `skills/vs/` |
| Setting type, pacing, loudness or export for an Amtec brand film | `skills/brand-film-craft/` |
| A worked, runnable example of every feature | `films/lighthouse/` |
| Scope, non-goals, verification tiers | `CONTRIBUTING.md` |
| Key handling, what lands in a manifest | `SECURITY.md` |

## Gotchas

- **Downloaded is not visually approved.** Films with
  `film.requireVisualApproval: true` cannot select or stitch an unreviewed,
  rejected, or stale take, including `--latest` and dry runs. Inspect moving
  footage against the canonical cast sheets before using
  `vs review <shots> --shot <id> --version <n> --verdict approved|rejected
  --note <specific findings>`. Frame extraction does not record approval.
  Receipts bind the clip bytes and cast-reference bytes; changing either
  requires a fresh review. Do not disable the flag to assemble rejected takes.

- **A final cut refuses audio that does not say what it is.** `vs stitch`
  without `--draft` or `--latest` reads `<file>.source.json` beside every
  `--music`, `--effects` and `--narration` input and fails with
  `audio_unrecorded` (missing or invalid record, or changed bytes) or `audio_temp`.
  `vs score` and `vs narrate --text-file` record generated audio. Record
  assembled narration manually after checking the rights to its inputs. Do not
  record a third-party track as `owned` or `licensed` to get a render through:
  record it as `temp` and pass
  `--allow-temp-audio`, which names the file `-TEMP-AUDIO`.

- **ESM only.** Relative imports need a `.js` extension or the NodeNext
  typecheck fails.
- **One build, one entry point.** `tsdown.config.ts` emits `cli.js` only, with
  the shebang injected via `banner` rather than written into `src/cli.ts`.
  `fixedExtension: false` is what keeps the emitted extension `.js` so `bin` in
  package.json resolves. There is deliberately no library entry: `vs` is a
  binary, and the `src/index.ts` that re-exported 135 internals had no importer
  while making every internal rename a public break.
- **`resolution` is only emitted when explicitly set.** The API's own example
  omits it, so an unconfigured final sends the original body and can't trip an
  unknown-field reject. `DEFAULT_RESOLUTION` is `720p` because it models what
  the API does when the field is absent, which is what keeps a cost estimate
  for an unconfigured film honest.
- **Cost estimates come from the official token formula**
  (`duration × w × h × fps / 1024`), not a per-second rate. A tier is a pixel
  budget, not a short side (720p at 1:1 is 960x960), so width and height come
  from BytePlus's published table, `frameSizes` in `src/models.ts`. Watch the 4K trap:
  its per-token rate is *lower* than 1080p, but it burns about 4x the tokens, so
  a flat $/sec estimate is wrong by up to 5x across the range. Real
  `usage.completion_tokens` is written back to the manifest so estimates
  self-correct; the original calibration was 22,446,900 tokens over 101 calls.
- **The Seedance rates in `src/models.ts` are per resolution, not one number.**
  They are BytePlus list prices, tabled in the vs skill's
  `references/models.md`. A flat rate over-quotes 4K by more than double, which
  is safe but makes `--max-cost` refuse runs that are affordable. A ratchet test
  asserts every rate table prices exactly the resolutions its model accepts.
- **A shot binding a reference video is quoted as a RANGE.** The provider bills
  the input's duration too and a remote clip's length is unknowable up front, so
  `estimateClip` returns `usd` (low) and `usdMax` (the model's
  `maxInputVideoSeconds` worst case, at the cheaper with-video rate).
  `--max-cost` is checked against `usdMax`; a ceiling enforced on the low end is
  not a ceiling.
- **Never re-submit a task that can be collected.** `canReattach` in
  `src/commands/generate.ts` re-attaches by task id while a take is running, and
  also when it succeeded but its file never reached the disk. Result URLs expire in about 24 hours, so `generate`
  downloads immediately, and the URL is dropped from the manifest once the file
  is on disk (it is presigned and carries the provider's access key id).
- **A POST is never replayed after an ambiguous failure.** Every POST this CLI
  sends spends money, so `requestWithRetry` splits its retry predicate by
  method: a 5xx or a dropped socket on a create-task POST throws
  `task_uncertain` instead of retrying, because the provider may already have
  taken the job. Only 429 (rejected at the gate) and connect-phase errors
  (`ECONNREFUSED`, `ENOTFOUND`, ...) are replayed. `vs generate` also writes the
  manifest entry BEFORE it spends, and refuses to resubmit a shot whose id never
  came back (`isUnresolved`) unless you pass `--force`. There is no id to
  re-attach to, so `vs status --refresh` lists the Ark tasks that could match
  and `--adopt <shot>=<task-id>` attaches the one a person picks. The list reply
  carries no prompt, so `src/lost-task.ts` narrows and must never choose.
- **A refused POST is an answer, not an ambiguity.** `isRefusal` closes a 4xx
  from our own client as `failed`, so the next run needs no `--force`. 408, 409
  and 499 stay ambiguous, and so does any 4xx relayed by a bridged SDK, because
  a gateway in the middle can report one after it has submitted.
  New attempts clear the old task id and record provider/model before the
  POST. Check unresolved latest attempts before skipping a selected completed
  take. Recovery reads the latest revision's identity, not the film's current
  model; missing legacy identity must fail closed.
- **A long `Retry-After` is a spent quota, not a backoff.** Gemini TTS at its
  daily cap answers 429 with `retry-after: 26782` (7.4 hours), which the CLI
  used to sleep through in silence. `requestWithRetry` now throws
  `quota_exhausted` with the provider's body and the reset time when a 429 asks
  for more than `MAX_RETRY_AFTER_SECONDS` (60); shorter waits still replay.
- **One manifest writer at a time.** Two `vs generate` runs on one film each
  save their own in-memory `tasks.json` whole, so the later save erased the
  other's freshly succeeded task id, a paid take. `generate`, `download`, `use`
  and `status --refresh`/`--adopt` now hold `<manifest>.lock` (created `wx`, per pass)
  from load to save and refuse with `film_locked` while a live pid holds it; a
  dead holder's lock is taken over with a warning. `--dry-run`, plain `status`,
  `stitch` and `review` (which writes `visual-reviews.json`, not the manifest)
  stay lock-free. Take the lock before the load, never after.
- **Generated video is immutable.** Clips live under
  `output/clips/<shot>/vNNN.mp4`; renders and exports also allocate `vNNN`.
  `ManifestEntry.status` describes the latest attempt, while `selectedVersion`
  is what stitch and review use. A failed retake must never move the
  selection. `vs use` is the rollback path.
- **The opening title card renders with `fadeIn: false`** so frame 0 is the
  visible card rather than black. Otherwise WhatsApp and friends grab a black
  poster frame. Keep any shareable cut opening on a non-black frame.
- **Whether a plain `vs stitch` sounds finished depends on the model.** On
  Seedance a per-shot prompt only ever asks for SFX and ambience, so a cut with
  no `--music`/`--narration` sounds empty; the score and voiceover are mixed at
  stitch time (`vs score` / `vs narrate` / `vs narrate assemble`, then pass the
  files), and you re-stitch with both whenever a shot is regenerated. On
  MiniMax H3 every clip already carries a full mix (score, dialogue, foley)
  that cannot be switched off, so the plain lossless cut is the *good* path —
  but each clip was scored independently, so N clips means N unrelated beds
  colliding at every junction. `vs stitch --mute-clips` drops them so one
  `vs score` bed runs across the whole timeline.
- **Narration filenames are not script provenance.** In Smorgon, splitting one
  line changed a 16-line script to 17 lines while the old numbered MP3s stayed
  in place. `narrate` now checks complete request and audio hashes before any
  paid call; assembly checks colocated script IDs and audited text/audio hashes.
  Keep a separate directory for a revised or manually conformed performance.
- **Nested command options must stay on their command.** Commander previously
  consumed `narrate assemble --dry-run --output ...` as parent narration options,
  causing a real write to the default file. Positional option parsing and the
  executable routing regression protect both flags; don't remove them.
- **`vs narrate assemble --xfade` must match `vs stitch --xfade`.** Both default
  to `0`; if you crossfade the cut, use the same value (and per-shot
  `transition` overrides) on assemble so narration lands on the right timeline.
- **Seedance 2.5 is the default, and two things about it bite.** A film that
  sets no `film.model` generates on the BytePlus ModelArk id
  `dreamina-seedance-2-5-260628`, **not** the Gateway, because Ark is the only
  route that returns `usage.completion_tokens` and so the only one whose cost
  estimate reconciles against the real bill. Name `bytedance/seedance-2.5` to
  opt into Vercel AI Gateway instead, or pin `dreamina-seedance-2-0-260128` for
  2.0 (`films/lighthouse` does, so the worked example stays cheap and
  reproducible). (1) **A `first_frame`/`last_frame` shot needs
  `ratio: "adaptive"`** on 2.5 and 2.6. Ark accepts any other ratio at submit,
  then fails the task with `InvalidParameter.TaskTypeConstraint`; the output
  takes the keyframe's shape, so author the still at the film's ratio.
  (2) **Never set
  `film.draftModel` on a 2.5 film.** `--draft` validates against `draftModel`,
  not `model`, and 2.0-fast is documented at 4-15s, so a 30s film hard-fails
  with `invalid_input` instead of drafting — and since 2.5 is now the default,
  this trap reaches films that never named a model at all. Unset, `--draft` runs
  the film's own model at 480p (45% of final). `lintDraftModelEnvelope` catches it at
  `--dry-run`. See `references/models.md` in the vs skill.
- **The provider spec is `VideoModelV4`, numbered to match the AI SDK.**
  `@ai-sdk/provider` ships `VideoModelV4` beside the `ImageModelV4` that
  `src/images.ts` already uses, and the vocabulary matches (`duration`,
  `frameImages`/`inputReferences`, `doStart`/`doStatus`, the literal
  `first_frame`/`last_frame`). `src/providers/aisdk.ts` bridges ANY upstream
  video model behind the port, so `film.model: "bytedance/seedance-2.5"` (AI
  Gateway) and `film.model: "aisdk:google/veo-3.1-fast-generate-preview"`
  (Gemini BYOK) both work. Two things are
  weaker on a bridged model, both documented in that file: `toRequestBody`
  renders the public `generateVideo({ model, prompt, duration, ... })`
  arguments rather than the HTTP body (upstream cannot render a body without
  sending it), so `payloadHash` audits the request, not the wire; and cost
  comes from the registry only. Ark and MiniMax stay hand-written because
  their `payloadHash` is a pinned literal-wire audit record. The wait path is
  `doStart`/`doStatus` so `tasks.json` can re-attach; `generateVideo` itself
  is not the spend path.
- **Adding a provider is a registry entry plus one adapter, never a branch in a
  command.** `docs/adr/0001-video-provider-spec.md` is the contract:
  `src/spec/video-model.ts` defines `VideoModelV4`, `src/providers/*` implement
  it, and `src/models.ts` carries capabilities and billing as data so
  `--dry-run` and cost estimation work with no key. Commands depend on the spec
  and never on a client class. The one rule that bites: `payloadHash` is an
  audit record of a paid generation, so an adapter's `toRequestBody` must stay
  byte-stable — a pinned-hash test in `src/payload.test.ts` enforces it.
- **`@Image N` counts per media type, in authored order.** Ordinals are scoped
  to the media type, not to the `references` array, so `@Image 2` is the second
  *image*, whatever videos or audio sit between them. A `first_frame` or
  `last_frame` reference is still an image and **consumes an image ordinal**,
  so a shot with both has its closing frame at `@Image 2`.
  `lintOrdinalBinding` warns when a binding points past the end, but a binding
  that lands on the wrong image is a silent, paid-for miss. The contract is
  identical on Seedance 2.5 and MiniMax H3.
- **MiniMax H3 is a different provider, not another Seedance.** Set
  `film.model` to `MiniMax-H3` (or `minimax:MiniMax-H3`) and `MINIMAX_API_KEY`.
  It bills **per second** ($0.08 at 768P, $0.13 at 2K), which is 2 to 3x
  cheaper than 2.5, and returns **no usage block at all**, so a run reports its
  quote and states that nothing reconciled it. Two things bite: clips cap at
  **15s** against 2.5's 30s, so a 30s act becomes two clips and a seam; and H3
  is **unavailable in the UK, EU, US, and South Korea**, where a wrong-region
  key fails as `1004 not authorized` and reads exactly like a bad key.
- **Title cards are macOS-only.** This machine's ffmpeg lacks `drawtext`, so
  cards are rasterised through `qlmanage` and `sips`. `--font` fails loudly for
  a family that is not installed, because qlmanage substitutes a default face
  and exits 0.
- **Overlays and trims are stitch-time, and they never touch a clip.**
  `overlays` (text over a shot or card) and a shot's `trim` are applied by
  `vs stitch` and `vs animatic` to a derived copy under `<outputDir>/overlays/`;
  the take under `output/clips/` stays immutable, so its approval receipt and
  `payloadHash` are unaffected. qlmanage cannot render transparency (it always
  paints an opaque ground), so overlay text is a white-on-black matte that
  ffmpeg `alphamerge`s onto a flat colour: do not "simplify" it to a
  transparent PNG. A film with no overlays or trims must keep producing the
  same `StitchPlan`, lossless path included; a test pins that. Overlay
  `fontSize` is authored at a 1080-high frame and scaled, unlike a card's,
  which is raw pixels. A card image travels inside the svg as a data URI
  because the renderer will not follow a file path out of it.
- **`vs cast sync` is authoring-time codegen, and it is the only command that
  writes a film's JSON back.** `characters.json` is read by nothing at generate
  time: sync expands it into literal `castPrompt` text and literal sheet
  references in `shots.json`, plus sheet stills in `stills.json`, so
  `payloadHash` stays an audit record of a body you can read. Three things
  bite. (1) It mutates the RAW `JSON.parse` object, never zod's `parsed.data`,
  which comes back in schema key order and would reorder every shot in the film
  on the first sync. (2) `--check` compares semantically, not by bytes, because
  oxfmt collapses short arrays and a byte diff would fight the formatter
  forever in CI. (3) Cast references are APPENDED after every hand-authored
  reference, never inserted, and a reference that ALREADY points at the sheet
  path is adopted in place rather than duplicated — that is what guarantees a
  hand-typed `@Image 2` still means the same reference after a sync, and that
  pointing an existing reference at the sheet is all it takes to migrate a
  hand-authored film. On a model where `framesExcludeReferences` is true (every
  Seedance, and H3) a keyframed shot cannot carry both, so it degrades to a text-only block per shot rather than writing a file
  that no longer loads; `films/lighthouse` is entirely that case.
- **A stills file is a DAG, and `vs stills` now generates it in waves.** A
  keyframe that references the character sheet the same file produces is an
  edge, and `films/lighthouse` already chained nine stills off one plate; the
  old flat `Promise.allSettled` raced its own inputs on a first run. The edge is
  inferred by matching a reference's resolved path against `join(outputDir,
  id + ".png")` — no schema change — and a cycle is a hard error. `lintStillsFile`
  is finally wired in, and takes `outputDir` so it does not warn about a png this
  same run is about to write.
- **`films/` is a gitignored workspace.** Only `films/lighthouse` is public, and
  a media backstop blocks every video, audio, and image file under `films/`.
  Your own films stay local. A film's `tasks.json` is committable on purpose so
  a generation resumes anywhere.
- **The Gemini stills path is built but has never run against a live key.**
  Confirm with `--dry-run` and one real still before trusting it.
- **The pre-commit hook is scoped to `{staged_files}`.** Removing that makes
  `ultracite fix` walk the repo and sweep unrelated files into the commit.
