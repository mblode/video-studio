# Screenplay

A `screenplay.fountain` is a traditional, human-readable rendering of the film. You read it to feel the story play before it is broken into generations. It is a review and reference document, NOT a generation input: the CLI never reads it, and nothing in it drives a prompt. The generation input is `shots.json` (defer all JSON and CLI mechanics to the `seedance` skill).

A screenplay is OPTIONAL for very simple films. `films/lighthouse/screenplay.fountain` is the worked example. Write a screenplay when the story has enough scenes, dialogue, or narration that reading it whole catches pacing and tone problems the shot list alone would hide. Skip it for a one-idea piece where the beat sheet already reads cleanly.

## Contents

- [Standard screenplay format](#standard-screenplay-format)
- [Fountain plain-text syntax](#fountain-plain-text-syntax)
- [The repo house format](#the-repo-house-format)
- [Narration discipline](#narration-discipline)
- [Checklist](#checklist)

## Standard screenplay format

The conventions, so the document reads like a script to anyone:

- **Scene headings (sluglines):** `INT.` or `EXT.`, the LOCATION, and the TIME, all caps. Use `INT.` for interiors, `EXT.` for exteriors. Example: `EXT. SNOWY MARKET LANE - 1926`.
- **Action lines:** present tense, describing only what is seen and heard. Keep them concise. Reveal character through action (show, do not tell). Write "The keeper hauls the iron door open and shoulders through it," not "The keeper is determined."
- **Character cues:** the speaker's name in CAPS above their dialogue. Introduce a new character in CAPS on first appearance in an action line (`THE KEEPER (60s, black wool coat)`), then normal case after.
- **Dialogue:** the spoken line, under the cue.
- **Parentheticals:** a short `(beat)` or `(whispering)` between cue and line. Use sparingly.
- **Transitions:** `FADE IN:`, `CUT TO:`, `FADE OUT.` Use sparingly; the cuts are implied by new headings.

One page is roughly one minute of screen time, a useful gut check on length.

## Fountain plain-text syntax

Write it in [Fountain](https://fountain.io/syntax/), in a `.fountain` file. It reads as plain text, and any Fountain app can turn it into a correctly formatted PDF. That only works if the syntax is real Fountain, so add no markdown:

- `INT.` or `EXT.` at the start of a line, with a blank line either side, is a scene heading.
- An all-caps line with a blank line before it and none after it is a character cue; the text under it is dialogue.
- `(parenthetical)` on its own line, inside dialogue.
- `> CENTERED <` centres text. Use it for cards.
- `> DISSOLVE TO:` forces a transition. An all-caps line ending in `TO:` is one already.
- `*italics*`, `**bold**`, `_underline_`.
- `[[a note]]` does not print.
- `Title:` and `Credit:` lines at the very top make the title page.

Two markdown habits break it. `## EXT. HEADLAND` is an outline section, so the heading disappears from the PDF. `> NARRATOR (V.O.)` is a transition, so the line jumps to the right margin.

## The repo house format

Put the shot id in the scene number, `#sNN#`, which Fountain prints in the margin. It ties the scene to `shots.json`, and `npm test` checks it for the demo film. Leave out timestamps: lengths are in `shots.json`, and a copied one goes stale the first time the edit changes.

```
EXT. HEADLAND AND LIGHTHOUSE - DUSK #s01#

Wind flattens the long grass in fast waves. THE KEEPER (60s, black wool coat) hauls the iron door open and swings it shut behind him.

NARRATOR (V.O.)
He has never once been late.
```

## Narration discipline

For these films narration is the dialogue layer; most shots have no spoken on-screen lines, so the narrator carries the story. Keep each narration line timed to the cut it rides over, short enough to land inside the scene's runtime. The per-clip audio is SFX and ambience only; the continuous narration and score are mixed in post (defer the mix mechanics to the `seedance` skill).

## Checklist

- Every scene has a slugline (`INT.`/`EXT.`, location, time, all caps).
- Action lines are present tense and concise.
- Character revealed through action, not stated (show, do not tell).
- Each scene heading ends in its `#sNN#` scene number, tying it to a generation.
- No markdown: no `##` headings, no `>` blockquotes.
- Narration lines are timed to the cut, not overwritten.
- The document reads as a complete story on its own.
