# Models, resolutions, and limits

What to put in `film.model`, `film.draftModel`, and a stills file's `model`,
and what the provider will let you do with each.

`src/models.ts` is the authority in code: capabilities are data, so adding a
model is a registry entry rather than a code change. The registry is advisory
and never a gate. An id it has never seen falls back to a permissive guess and
the API stays the arbiter, so a model released after that file was written
produces a warning at worst.

## Contents

- [Video model ids](#video-model-ids)
- [Never hardcode a vendor prefix](#never-hardcode-a-vendor-prefix)
- [Resolution](#resolution)
- [Rate limits](#rate-limits)
- [Reference limits](#reference-limits)
- [Stills models](#stills-models)
- [Cost](#cost)
- [Seedance 2.5](#seedance-25)

## Video model ids

Confirmed on BytePlus ModelArk:

| Model            | Id                                | Notes                                          |
| ---------------- | --------------------------------- | ---------------------------------------------- |
| Seedance 2.5     | `dreamina-seedance-2-5-260628`    | **The default.** 4-30s, 480p/720p/1080p/4K |
| Seedance 2.5 Flash | `dreamina-seedance-2-5-flash-261115` | 4-30s, 480p/720p only |
| Seedance 2.6     | `dreamina-seedance-2-6-261215`    | The newest. 4-30s, 720p/1080p/4K, **no 480p** |
| Seedance 2.6 Flash | `dreamina-seedance-2-6-flash-261215` | 4-30s, 480p/720p/1080p. The cheapest 30s Seedance |
| Seedance 2.0     | `dreamina-seedance-2-0-260128`    | 4-15s, 480p/720p/1080p/4K |
| Seedance 2.0 fast | `dreamina-seedance-2-0-fast-260128` | 4-15s, 480p/720p only |
| Seedance 2.0 mini | `dreamina-seedance-2-0-mini-260615` | 4-15s, 480p/720p only. The cheapest at 720p |

All need `ARK_API_KEY` and accept `-1` for an automatic duration. Prices are
under [Cost](#cost).

2.5 is still the default although 2.6 is newer: it has 480p, which `--draft`
needs, and costs about 9% less at 720p. Because 2.6 has no 480p, `--draft` on a
2.6 film is refused unless `film.draftModel` names a model that does.

4K, and 1080p on 2.5, 2.6 and 2.6 Flash, arrive as 10-bit H.265, which some
players cannot open.

On Vercel AI Gateway (`generateVideo`):

| Model | Id | Notes |
| --- | --- | --- |
| Seedance 2.5 | `bytedance/seedance-2.5` | The same model, routed through the Gateway. Needs `AI_GATEWAY_API_KEY` |

Name the Gateway id only when you want that backend. Ark is the default because
it is the one route that returns `usage.completion_tokens`, so a run reconciles
its quote against the real bill; the Gateway returns no usage block, which makes
`--max-cost` a quote nothing verifies.

And on MiniMax, a different provider entirely:

| Model | Id | Notes |
| --- | --- | --- |
| MiniMax H3 | `MiniMax-H3` | 4-15s, 768P/2K, **billed per second** ($0.08 / $0.13). Native stereo audio always. 5 RPM |

And through the AI SDK bridge, which reaches any model with an `@ai-sdk/*`
provider without a hand-written adapter here:

| Model | Id | Notes |
| --- | --- | --- |
| Veo 3.1 | `aisdk:google/veo-3.1-generate` | **4/6/8s only**, 720p/1080p, $0.40/sec, audio always on |
| Veo 3.1 Fast | `aisdk:google/veo-3.1-fast-generate-preview` | Same envelope, $0.10/sec |
| Veo 3.1 Lite | `aisdk:google/veo-3.1-lite-generate-preview` | Same envelope, $0.05/sec |

Veo on `aisdk:google/...` is Gemini BYOK (`GEMINI_API_KEY`, the same key
stills and `vs score` already need). A bare `google/veo-...` is the Gateway
catalog spelling and needs `AI_GATEWAY_API_KEY` instead, same as
`bytedance/seedance-2.5`. The catch is the duration enum: a film written in
8s beats fits, one written in 30s acts does not.

`film.model` also accepts an explicit `provider:id` form (`minimax:MiniMax-H3`,
`aisdk:google/...` for Gemini BYOK). A `vendor/model` id with a slash and no
colon (`bytedance/seedance-2.5`, `google/veo-...`) is the AI Gateway /
`generateVideo` spelling and routes to the aisdk bridge without an `aisdk:`
prefix. A bare id is resolved through the registry, so the prefix is only
needed for a model this repo has not learned yet: without it an unknown id
falls back to Ark and gets POSTed to BytePlus.

A bridged model is weaker in two ways worth knowing before you pick one. Its
`payloadHash` records the public `generateVideo({ model, prompt, ... })`
arguments rather than the literal wire body, because the AI SDK offers no way
to render a body without sending it; and its cost comes from the registry
alone, since the SDK carries no billing data. The wait path is
`doStart`/`doStatus` so a later run can re-attach; `generateVideo` polls
inside one call.

The Seedance 2.0 models also ship on Volcengine with a `doubao-` prefix. Pre-2.0 releases
(`seedance-1-0-pro-250528`, `seedance-1-5-pro-251215`) are in the registry with
`confidence: "inferred"`, so their capability checks report warnings only.

On a 2.0 film the `fast` variant is the one to set as `film.draftModel`: it
stacks a model discount on top of the 480p resolution drop. It has to be
activated in the BytePlus console before the id resolves. **On a 2.5 film,
leave `film.draftModel` unset.** 2.0-fast tops out at 15s, so pointing a 30s
film at it does not buy a cheap proxy, it buys a refused run. See `workflow.md`.

## Never hardcode a vendor prefix

Four prefixes have been observed for the same underlying models: `seedance-`,
`dreamina-`, `doubao-`, `dola-`. `normalizeModelId` strips the vendor prefix
and the trailing release stamp before lookup, so one registry entry covers all
of them. Any new code that branches on a model id normalises first.

## Resolution

`480p`, `720p`, `1080p`, `4k`. At 16:9 the name is the short side, but a tier
is really a pixel budget: 720p at 1:1 renders 960x960, not 720x720. The
published sizes are `frameSizes` in `src/models.ts`, and quotes use them.

**Generate at 720p.** 1080p costs about 2.5x as much per shot. `vs init` sets
`film.defaults.resolution: "720p"` for that reason. Deliver at 1080p by running
`vs upscale` on the shots that survive the edit, which costs nothing.

This is not a theory. A prior 2.0 run in this repo requested 1080p, was
**delivered 720p**, and was **billed at the 1080p rate**: 2.25x the tokens for
the same pixels that came back.

`DEFAULT_RESOLUTION` in `src/types.ts` is `720p` on purpose: it models what
the API does when `resolution` is omitted, which is what keeps a cost estimate
for an unconfigured film honest. The field itself is only emitted when
explicitly set.

**The 4K trap.** 4K's per-token rate is *lower* than 1080p's, which reads like
a discount. It is not: 4K burns about four times the tokens. That, plus the
rate limits below, is why a flat dollars-per-second estimate is wrong by up to
5x across the range.

## Rate limits

Individual account tier:

| Scope             | RPM | Concurrent tasks |
| ----------------- | --- | ---------------- |
| Seedance 2.x, below 4K | 180 | 3           |
| Seedance 2.x, **4K** | 15 | **1**          |
| **MiniMax H3**    | 5   | 3 (unpublished)  |

Enterprise is 600 RPM and 10 concurrent below 4K. The 4K limit is the same for
everyone.

H3's concurrency is **not published**, and "not specified" is not "unlimited",
so the registry sets a conservative 3: at that width the opening burst cannot
breach 5 RPM on the create route, and multi-minute tasks then trickle well
under it. The poll route is the real risk, so the MiniMax adapter floors
`--poll-interval` at the 10s MiniMax itself recommends.

`--concurrency` defaults to 3 for `generate`, matching the individual tier. A
**4K film is strictly serial**: passing `--concurrency 3` to a 4K run just
queues, so plan the wall-clock time accordingly.

A 30s 720p generation on 2.5 takes 10 to 15 minutes, so a six-act film is two
waves of three: about 20 to 30 minutes.

## Reference limits

Limits are model-specific. `src/models.ts` is the authority.

**Seedance 2.5 (default) and 2.6.** Product/console ceiling: **30 images, 10
video, 10 audio** per generation, 50 total. Both Flash models take **10, 5 and
5**. `lintShotsFile` soft-warns above **~16
references total**, still well below the ceiling but higher than 2.0's ~5,
because a 30s act legitimately binds a pack: characters, plates, and a staging
still per timestamp span. Per-asset caps from ModelArk doc 1520757: images
300-6000px a side and under 30 MB; videos 480p/720p, 24-60fps, 2-30s each and
**30s total across all of them**; audio 2-30s each, 30s total, under 15 MB.

**Seedance 2.0.** Platform / registry hard ceiling per generation:
**9 images, 3 videos, 3 audio** (`validateShotAgainstModel` errors above that).
`lintShotsFile` soft-warns above **~5 references total**, because quality degrades
well before the ceiling.

The soft limits are warnings, not errors.

Frame mode and reference mode are mutually exclusive on every Seedance and on
H3, which the schema does enforce. See `../../seedance/references/shots-schema.md`.

## Stills models

Stills run on **Google's Nano Banana** through the AI SDK's `generateImage`.
The stills file's top-level `model` names the Gemini image model, and
`GEMINI_API_KEY` is the only key involved. `gemini-nano-banana-3` (Nano Banana 3) is the default.

OpenAI's GPT Image also works: name a `gpt-image-*` model (for example
`gpt-image-2.5-sunburst`) and set `OPENAI_API_KEY`. It takes a pixel size, so
the `ratio` maps to 1536x1024, 1024x1536, or 1024x1024, and `seed` is dropped.

Nano Banana takes an aspect **`ratio`**, not pixels, and rolls its own seed, so
a per-still `size` or `seed` is ignored and `vs stills` says so once. Both stay
in the schema only so a stills file from the Seedream era still loads.

**Seedream is gone.** The hand-rolled Ark image client went with it: an image
backend is worth a dependency, not a wire format to maintain. To bring it back,
`npm i @ai-sdk/fal` and name a `fal-ai/bytedance/seedream/*` model in
`src/images.ts` — that is a broker's markup against the direct BytePlus key,
which is the trade.

| Nano Banana model | Id                       | Good for                                        |
| ----------------- | ------------------------ | ------------------------------------------------ |
| Nano Banana 3     | `gemini-nano-banana-3`   | Default: keyframes, plates, transparent assets  |
| Nano Banana Pro   | `gemini-3-pro-image`     | Keyframes with legible in-frame text or signage |
| Nano Banana 2     | `gemini-3.1-flash-image` | High-volume storyboard batches                  |

Nano Banana 3 adds native alpha transparency, layer decomposition, object
segmentation, and output up to 8K. Pro handles 6 objects, 5 characters, and 3 style references, and is the best
available for text a viewer can actually read, which is why any shot with
signage gets its keyframe from Pro. Nano Banana 2 handles 10 objects and 4
characters with no style references.

All three bill thinking tokens by default. Set `thinking_level: "minimal"` for
storyboard batches where you want throughput rather than reasoning depth. Prompt
craft for these is in `../../nano-banana-2/`.

The Gemini stills path is built but has never been exercised against a live
key. Confirm with `vs stills --dry-run` and one real still before trusting it
for a batch.

## Cost

BytePlus bills per output token. The estimate uses the official formula rather
than a per-second rate:

```
tokens = (input_seconds + output_seconds) × width × height × fps / 1024
```

Width and height come from the published frame table, fps is 24
on every Seedance model. Dollar rates per model and resolution live in
`src/models.ts`; an unlisted combination quotes the dearest known rate, so an
unpriced pairing over-quotes rather than silently costing nothing.

The rate varies by resolution. List prices per 1M tokens without video input,
from the [pricing page](https://docs.byteplus.com/en/docs/ModelArk/model-pricing)
on 24 December 2026:

| Model     | 480p  | 720p  | 1080p | 4K   |
| --------- | ----- | ----- | ----- | ---- |
| 2.5       | $10.7 | $10.7 | $11.7 | $4.7 |
| 2.5 Flash | $7.0  | $7.0  | -     | -    |
| 2.6       | -     | $11.7 | $12.8 | $5.2 |
| 2.6 Flash | $5.2  | $4.7  | $4.2  | -    |
| 2.0       | $7.0  | $7.0  | $7.7  | $4.0 |
| 2.0 fast  | $5.6  | $5.6  | -     | -    |
| 2.0 mini  | $3.5  | $3.5  | -     | -    |

2.6 Flash is on sale at 20% off until January 2027. `vs` quotes the list price,
so the estimate does not go stale when the sale ends.

4K has the lowest rate and is still the dearest option, because it burns four
times the tokens of 1080p. One 30s clip at 16:9 on Seedance 2.5:

| Resolution      | Tokens    | USD    |
| --------------- | --------- | ------ |
| 480p (854x480)  | 288,225   | $3.08  |
| 720p (1280x720) | 648,000   | $6.93  |
| 1080p (1920x1080) | 1,458,000 | $17.06 |
| 4K (3840x2160)  | 5,832,000 | $27.41 |

### Per-second billing changes the arithmetic entirely

Everything below this heading is about TOKEN billing. MiniMax H3 bills a flat
rate per second of output, which does not scale with frame area at all, and
that breaks the intuition the rest of this file builds:

| | $/sec of output |
| --- | --- |
| H3, 768P | **$0.080** |
| H3, 2K | **$0.130** |
| Seedance 2.6 Flash, 720p | $0.102 |
| Seedance 2.5, 480p | $0.103 |
| Seedance 2.5, 720p | **$0.231** |
| Seedance 2.0, 720p | $0.151 |

So H3 at 2K — four times the pixels of 720p — is still **44% cheaper** than
2.5 at 720p. There is no 4K trap on a per-second model because there is no
pixel term. Extras: reference **video** is billed for its own duration at the
output rate, reference images past the first five are $0.04 each, and a task
has a floor equal to the cheapest valid request.

The 120s film, three ways:

| | Shape | USD | Concurrency | Native audio |
| --- | --- | --- | --- | --- |
| Seedance 2.0, 720p | 15 x 8s | $18.14 | 3 | SFX only |
| Seedance 2.5, 720p | 4 x 30s | $27.73 | 3 | SFX only |
| MiniMax H3, 768P | 8 x 15s | **$9.60** | 3 | full mix |
| MiniMax H3, 2K | 8 x 15s | $15.60 | 3 | full mix |

What you give up for the saving is **act length**: 15s against 2.5's 30s, so
every 30s act becomes two clips and a continuity seam. Decide on that, not on
the price.

`vs generate` prints no token count for a per-second model, because there is
none, and it does not reconcile afterwards either: H3 returns no `usage` block
at all, so the run reports the quote and says explicitly that nothing checked
it. That is honest; a fabricated reconciliation would make the ±15% tolerance
warning meaningless for every other model.

### Longer clips are not cheaper clips

True of TOKEN-billed models only (see above). **120 seconds at 720p costs exactly
2,592,000 tokens whether you spend it as 15 clips of 8s on 2.0 or 4 acts of 30s
on 2.5.** Identical pixels, identical token count. Only the rate differs:

| Same 120s at 720p | Tokens    | Rate     | USD    |
| ----------------- | --------- | -------- | ------ |
| 2.0, 15 x 8s      | 2,592,000 | $7.0/M   | $18.14 |
| 2.5, 4 x 30s      | 2,592,000 | $10.7/M  | $27.73 |

So 2.5 is about **53% dearer** for the same runtime. What you buy for that is
coherence inside a 30s act, not price. Decide on that basis.

### The dual rate

Most models also have a cheaper rate when the request carries video input: on
2.5 at 720p, **$6.4/M** instead of $10.7/M. Both are in the registry
(`usdPerMTokenWithVideoInput`). The cheaper rate is applied in **reconciliation only, never in the pre-flight estimate**. The
conditioned input seconds are unknowable for a remote URL, so discounting an
under-counted token base would under-quote twice over. The repo's rule
throughout: an over-quote is a surprise, an under-quote is a bill.

It also does **not** make a region edit cheaper. The formula bills
`(input + output)` seconds, so a 30s edit on a 30s source is 60s of tokens at
the lower rate, about **20% more** than a fresh 30s pass. Region edit buys
quality, not savings.

Conditioned input on 2.0 (a `first_frame` keyframe or a reference still) is
billed cheaper than pure text-to-video, so a keyframe-anchored shot is both more
consistent and cheaper. A still image has no duration, so it adds no input
seconds; a reference *video* does.

Real `usage.completion_tokens` is written back to the manifest after every run,
and `reconcileTokens` flags a run that lands outside a 15% tolerance so the
rates can be recalibrated from the console's usage breakdown. The original
calibration was 22,446,900 tokens over 101 calls.

## Seedance 2.5

The model these docs are written around. A generation is a 30s act, not an 8s
beat, and every number below follows from that.

| Field | Value |
| --- | --- |
| Id | `dreamina-seedance-2-5-260628` (Ark, the default). Gateway: `bytedance/seedance-2.5` |
| Duration | 4-30s integer, or `-1` for auto (the API's own default) |
| Resolutions | 480p, 720p, 1080p, 4K |
| Aspect ratios | 16:9, 4:3, 1:1, 3:4, 9:16, 21:9, adaptive. 2.5 also reaches any ratio in [0.4, 2.5] via the input assets |
| fps | 24 |
| Refs (product ceiling) | 30 images / 10 video / 10 audio, 50 total |
| Refs (soft warn) | ~16 total |
| Rates and limits | Under [Cost](#cost) and [Rate limits](#rate-limits) |
| Confidence | `inferred`, so a capability mismatch is a warning (below) |

**Frame shots need `ratio: "adaptive"`** on 2.5 and 2.6, and the output takes the
shape of the `first_frame` image. Any other ratio is accepted at submit, then
fails the task with `InvalidParameter.TaskTypeConstraint`. `vs` warns on 2.5 and
refuses on 2.6.

**BytePlus rejects reference images and videos containing real human faces.**
That is a platform rule on the Ark route, which is the default, so a film that
wants to bind a photograph of a real person has to go through their
digital-character flow or not bind it at all. Generating a stylised still *from*
a photograph and binding the still is unaffected.

**What `inferred` buys you.** `validateShotAgainstModel` downgrades every
capability problem on an `inferred` model from error to warning, because
refusing a shot on a hunch is worse than letting the API arbitrate. 2.5's
envelope now matches the published docs, but the default model keeps `inferred`
so a stale entry here cannot block a run. 2.6 and both Flash models are
`documented`, so the same mismatch is refused there.

Other 2.5 notes:

- Schema duration envelope is 4-30. `validateShotAgainstModel` still caps 2.0
  films at 15s, and 2.0 is `documented`, so there the cap is a hard error.
- Do not set `film.draftModel` on a 2.5 film. Draft on its own model at 480p;
  `workflow.md` has the ladder and the trap.
- Clay, green-screen, and region edit are prompt conventions only. No new wire
  roles until ModelArk documents them.
- **Multi-round extend** for films longer than 30s is product-only, and out of
  CLI scope until the API ships. Cut across an act boundary instead.
