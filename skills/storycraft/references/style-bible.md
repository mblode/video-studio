# Style bible

The film's continuity and tone backbone. It holds the reusable blocks every
prompt draws from, so a good one keeps the look consistent across generations
and makes the audience read the same person, place, and prop every time.

This file is about the craft of those blocks: what makes a good one, and what
makes a coherent look bible. The verbatim-paste mechanism (where the blocks
land in JSON, how `promptPreamble` works) lives in the seedance skill; do not
restate it here.

Write each element once, vivid and tight, then reuse it. A weak block drifts; a
strong block locks.

## Contents

- [STYLE block](#style-block)
- [PALETTE blocks](#palette-blocks)
- [CHARACTER blocks](#character-blocks)
- [PROP blocks](#prop-blocks)
- [Aesthetic north stars](#aesthetic-north-stars)
- [Continuity anchors and secrets](#continuity-anchors-and-secrets)
- [Tone and audio](#tone-and-audio)
- [Checklist](#checklist)

## STYLE block

One paragraph, used in every prompt, fixing the rendering aesthetic for the
whole film. It is the most-reused text you will write, so make it carry weight
without bloat. Cover four things in order:

- **Medium and render style.** "Photorealistic cinematic", "Pixar-style 3D
  animation, stylized proportions, large expressive eyes", "high-contrast
  black-and-white silhouette theatre". Name a family the audience already
  knows.
- **Line and texture.** Real weather, sea mist, shallow depth of field, film
  grain. The tactile qualities that survive every shot.
- **Mood.** One or two words setting the emotional register.
- **Global guards.** The standing exclusions, in the phrasing the model
  actually respects: "keep every frame subtitle-free and free of any watermark
  or on-screen lettering". Plus the motion instruction, because soft vocabulary
  renders literally as slow motion: "realtime speed, brisk natural motion".

Keep it to what is true of every frame. A detail belonging to one location goes
in a palette block.

The demo film's whole style block is its `film.promptPreamble` in
`films/lighthouse/shots.json`, a density reference for shared look language and
not a template for clip duration.

## PALETTE blocks

One block per location, written as emotional language rather than decoration.
Colour and light carry feeling and mark act turns, so choose a palette for what
it makes the audience feel, then describe it concretely.

The lighthouse film is black-and-white, so its palettes are tones: **pearl-grey
dusk** for the guarded arrival, **hard white pools falling to black** for the
tower, **near-black storm** for the crisis, then **silver dawn** for the handover
and **one clean white beam through haze** for the new watch.

Write each block as setting, plus light, plus colour family, plus a few
concrete fixtures.

## CHARACTER blocks

One block per character, per age block if the character ages. The job is a
single vivid sentence carrying silhouette, signature items, and movement
quality, so the model and the audience read the same person every appearance.

- **Silhouette** is the fastest read. Make two characters in a scene contrast
  in shape.
- **Signature items** are the instant identification: a navy wool coat, a red
  knitted scarf, a particular hat. One or two, distinctive.
- **Movement quality** completes the read, and it is character. Keep the verbs
  brisk; "moving slowly and deliberately" is both a description and an
  instruction the video model will obey literally.

Write each block so it drops straight into a `characters.json` `block` field:
one sentence, no leading name (the `name` field supplies it), and **no trailing
full stop** — `vs cast sync` joins it into a longer sentence, and the schema
refuses a block that carries its own terminator. An age block becomes a
`variant`. From there the CLI writes the character into every shot that lists
it and generates its sheet still.

The lighthouse pair:

```text
THE KEEPER
a lean weathered man in his late sixties with grey stubble, near-black wool coat,
thick dark scarf and black boots

THE RELIEF
a woman in her early thirties with cropped dark curls, pale slick oilskin, black
sweater and worn canvas tool roll
```

Matte black wool against pale slick oilskin: the audience reads them apart even
in a storm-lit machinery room, with no colour to help. When a character ages, write the older block as "the
same character as X, grown into...", keep the load-bearing features, and update
only what time changes.

## PROP blocks

A hero prop that must read identically every appearance gets its own block. The
test is thematic, not visual: an object earns a block when the story turns on
it. The lighthouse film pins the dark iron key and grey meter because their
ownership and final coexistence carry the character arc. It also pins the
Fresnel lens and drive because their working, frozen, and restored states carry
the external stakes.

Describe the prop tightly and positively. A prop that is just set dressing does
not need a block.

## Aesthetic north stars

Pick two or three touchstones and name why each is on the list. A film that
"feels like" something is borrowing that work's emotional optics, not its plot.
Each north star should own a different job. For the lighthouse film: Roger
Deakins' hard practical sources in the dark (light), Winslow Homer's late
marine paintings (sea and weather), Pixar's *La Luna* for wordless
craft-as-character (heart).

Three touchstones covering light, place, and heart give the film a centre of
gravity without any one reference dominating. State the job next to each so a
later writer knows what to protect.

## Continuity anchors and secrets

Where story constraints live, not just visual consistency. Anchors are rules
that shape staging across shots; secrets are facts the audience does not yet
know, which dictate what the camera may reveal and when.

The lighthouse film keeps them in two tables in its style bible: where every
object is after each shot, and whether the lamp is lit and the lens turning. **The
lamp is dark until s05. The key stays with the keeper until s09. His left palm is
cut in s07 and wrapped from s08. The boat's reef geography in s06 and s10 mirrors
exactly**, so the corrected course reads without explanation.

Write object states in one place only. The same fact in four documents becomes
four different facts, and the prompt is where you pay for it.

Write anchors as flat rules. A single constraint like that governs staging,
eyelines, and pacing for half the film. When a shot opens on a keyframe still,
that still is ground truth: never write action contradicting what is actually
on screen.

## Tone and audio

State the emotional register in one line. Per-clip generated audio is sound
effects and ambience only, so every shot's audio direction stays diegetic;
score, narration, and the mix are post decisions handled at stitch time.

## Checklist

- [ ] STYLE block: one paragraph, medium plus texture plus mood plus the global
      guards, true of every frame.
- [ ] PALETTE block per location, chosen as emotional storytelling.
- [ ] CHARACTER block per character per age block: silhouette, signature items,
      movement quality, in one vivid sentence with brisk verbs.
- [ ] PROP block for each hero prop, tight and positive.
- [ ] Two or three north stars, each with its stated job.
- [ ] Continuity anchors and secrets written as staging rules.
- [ ] Tone in one line; per-clip audio is sound effects and ambience only.

Scale the bible to the film. A two-character short does not need a location
palette grid, but it still needs the silhouettes, the movement quality, and the
tone line.
