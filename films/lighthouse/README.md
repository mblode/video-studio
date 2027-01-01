# The Last Watch

The public example film: twelve shots, about 1:35, wordless, black-and-white,
square. Made for Seedance **2.0**. Copy how it is planned, not its shot lengths.

On his last night at a lighthouse, a keeper ignores his replacement's warning
and breaks the drive that turns the light. With a boat nearing the reef, he has
to give her the one thing he has kept from her: the key.

The story is fictional. It contains no real people, companies, places or dates.

## Where each fact lives

Each file owns one kind of fact. Change it there first, then work down the list.

| File | Owns |
| --- | --- |
| [treatment.md](treatment.md) | The story, and the final image it is built to reach |
| [style-bible.md](style-bible.md) | Look, sound, and where every object is after each shot |
| [beat-sheet.md](beat-sheet.md) | Why each shot follows the last, and how long it gets |
| [screenplay.fountain](screenplay.fountain) | The whole film as one short read, in [Fountain](https://fountain.io/syntax/) |
| [shot-list.md](shot-list.md) | What each shot must make clear, and when to reject a take |
| [characters.json](characters.json) | How each person is described |
| [stills.json](stills.json) | The opening frame of each shot |
| [shots.json](shots.json) | What is sent to the video model |

The CLI reads only the JSON. `npm test` fails if the shot ids, order or lengths
in the documents stop matching `shots.json`, or if the cast is out of sync.

## Make it

Run from the repository root, after `vs doctor` is clean. Each step has to pass
before the next one is worth paying for.

```bash
# 1. Free: check every request and see the price.
vs cast sync films/lighthouse/shots.json --check
vs generate films/lighthouse/shots.json --dry-run

# 2. Free: watch the story as timed text, before any image exists.
vs animatic films/lighthouse/shots.json

# 3. Cents: make the twelve opening frames, then watch again with pictures.
vs stills films/lighthouse/stills.json
vs animatic films/lighthouse/shots.json

# 4. Free: record what someone who does not know the story understood.
vs screen films/lighthouse/shots.json --animatic 2 --viewer Alex \
  --verdict locked --note "He gave up the key to save the boat."

# 5. About $1.81: buy the climax first. If it fails, stop and fix it.
vs generate films/lighthouse/shots.json --shot s09-trust-turns-light --max-cost 2
vs review films/lighthouse/shots.json

# 6. About $12.71: buy the other eleven (s09 is skipped), and watch every one.
vs generate films/lighthouse/shots.json --max-cost 14
vs review films/lighthouse/shots.json

# 7. Free: cut it.
vs stitch films/lighthouse/shots.json --xfade 0.4
```

All twelve clips are estimated at $14.52. There is no 480p draft pass here: it
would add about $6.45, and a draft does not guarantee the same shot at full
quality. Clips this short are cheaper to retake.

## Judge it

Look at each take against its "reject if" line in [shot-list.md](shot-list.md),
and against the object table in [style-bible.md](style-bible.md). Then ask
someone who has not read any of this what happened. They should be able to say,
without help:

1. He was warned, and ignored it.
2. He chose to give her the key.
3. The light will go on without him.

If they cannot, fix the earliest shot where they got lost, not the last one.

## Retake a shot

```bash
vs generate films/lighthouse/shots.json \
  --shot s05-pride-breaks-drive --force --max-cost 2
vs status films/lighthouse/shots.json
vs use films/lighthouse/shots.json s05-pride-breaks-drive v001
```

`--force` makes a new version and never replaces a file. `vs use` goes back to
an earlier one. Every shot has its own opening frame, so a retake cannot affect
its neighbours.

## Add a score

```bash
vs score "Sparse coastal underscore, low strings, silent under the second horn" \
  --shots films/lighthouse/shots.json
vs stitch films/lighthouse/shots.json --xfade 0.4 \
  --music films/lighthouse/score-v001.mp3
```
