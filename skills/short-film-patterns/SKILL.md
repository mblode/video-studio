---
name: short-film-patterns
description: Finds how award-level shorts solved a story problem, from 383 coded films (Pixar shorts and Oscar-winning animated, live-action and documentary shorts). Picks a story engine, finds comparable films, designs the one object that carries the meaning, and tests the turn and the last image. Use when asked to "find comps for this short", "what does a Pixar short do here", "is this short film idea strong enough", "how do wordless films work", "pick a motif", or when a short's middle or ending feels neat instead of earned.
---

# Short Film Patterns

Decide a short film's story from evidence: what 383 Pixar and Oscar-winning shorts actually do, film by film.

- **IS:** choosing the engine, the carrier object, the turn and the last image of a film under about 20 minutes, with real films to check against.
- **IS NOT:** the general craft of theme and structure or writing the planning documents (`storycraft`), or shot prompts (`seedance`).

## What the films show

Counts are from `data/films.jsonl`. "Stories" leaves out gags, nonfiction and essays.

| Finding | Evidence |
| --- | --- |
| One object usually carries the meaning | 27 of 37 Oscar-winning animated stories since 1980 have an object whose meaning changes |
| Silence leans on the object | 21 of 27 wordless Oscar-winning animated stories have one, against 17 of 36 with words |
| Two or three characters do the work | 43 of 65 Oscar-winning animated stories, 46 of 57 Pixar stories |
| A short can hold a lifetime | 11 of the 37 since 1980 span years or a whole life |
| The hero causes the turn, but often not alone | Protagonist 24, helper 18, chance 16, antagonist 6, of 65 |
| Length | Median 6 minutes for Pixar, 8.5 for all Oscar-winning animated stories, 22 for live action |

These are winners only. They show what strong shorts do, not what makes a film win. Two coders agreed on 72% of engines and turn types, and on 94% of whether a carrier exists, so treat a single label as an informed reading.

## Workflow

1. **Write the last image and the turn in one line each.** If you can't, look at step 2 first, then come back.
2. **Pull comparable films** with the finder. Look for the same problem, not the same subject.
3. **Test the idea against the moves** in [references/moves.md](references/moves.md). Name the one move the film relies on and the film you took it from.
4. **Trace the carrier** as states: what it means at the start, the middle and the end, and who changes it. If its meaning never changes, it is a prop. Cut it or change it.
5. **Run the checks below** and fix the first one that fails before you touch anything later.
6. **Screen it cold.** Give a fresh reader only what is seen and heard, with no names, meanings or intentions. Ask for a retelling, then for the first place they got lost. [references/cold-screening.md](references/cold-screening.md) has the prompt. Hand the surviving story to `storycraft`.

```bash
node scripts/find.mjs --engine life-span,bond --words none --carrier
node scripts/find.mjs --turn gives-something-up --by protagonist --set oscar-animated,pixar
node scripts/find.mjs --grep "teapot|coat|door" --kind any
node scripts/find.mjs --stats --set oscar-animated --since 1980
```

Run it from this skill's folder. `--help` lists every value.

## Checks

- **Does the hero pay in the film's own currency?** Find the gesture the film uses to mean love, courage or greed. The hero has to make that same gesture at the climax. A hero who learns generosity by being given a coat, then shows it by tearing up a contract, can leave a viewer admiring him and feeling nothing.
- **Does one action settle both plots?** In *In the Shadow of the Cypress*, sinking the ship frees the whale and lets the captain leave his past. Two actions in a row read as two endings.
- **Would the ending still work if the hero stayed home?** If yes, the turn belongs to someone else.
- **Is the last image a repeat or a change?** A repeat needs one difference the viewer can see. *Boundin'* shears the lamb again, and he keeps dancing.
- **Could the sound be off?** If the turn needs narration, find the object or the staging that would say it.
- **What does a viewer have to know that isn't on screen?** Shares, dates, kinship, illness and business reasons don't read. Turn them into places, distances and who has what in their hands.
- **Did the pretty rule cost you the climax?** A strict camera or style rule has to help the biggest decision, not hide it.

## Gotchas

- Read the whole row before you borrow a move. `craft` is one coder's sentence; `evidence_url` is where to check it.
- Rows with `confidence: low` rest on one-line synopses. Don't argue from them.
- Don't quote a percentage as a rule. A film with no carrier can be great: *Kitbull* measures trust by distance.
- For a film about real people, check that the turn is theirs. A neat climax that hands one person's decision to another will be the first thing the family sees.
- `data/codebook.md` defines every field. Follow it if you add films, and keep free text in your own words.
