<div align="center">

# [Video Studio](https://video-studio.blode.md)

**Turn a list of shots into a finished film, without wasting money on bad takes**

Describe each shot in JSON. `vs` makes the AI clips, then cuts them into one video.

</div>

## Demo

Setup, costs, commands, and a sample film you can run.

<p>
<a href="https://video-studio.blode.md">
<img alt="Read the docs" src=".github/assets/documentation.svg" width="200" />
</a>
</p>

## Install

You need [Node 24+](https://nodejs.org) and ffmpeg (`brew install ffmpeg`).

```bash
git clone https://github.com/mblode/video-studio.git
cd video-studio
npm install
npm link
```

Copy `.env.example` to `.env`, add your `ARK_API_KEY` from the [BytePlus console](https://console.byteplus.com) (the default Seedance 2.6, and lighthouse) or `AI_GATEWAY_API_KEY` from [Vercel AI Gateway](https://vercel.com/docs/ai-gateway) (films that name a Gateway model), then run `vs doctor`.

## Quickstart

Try the sample film in [`films/lighthouse/`](films/lighthouse/):

```bash
vs cast sync films/lighthouse/shots.json
vs generate  films/lighthouse/shots.json --dry-run
vs stills    films/lighthouse/stills.json
vs animatic  films/lighthouse/shots.json
vs generate  films/lighthouse/shots.json --shot s09-trust-turns-light --max-cost 2
vs generate  films/lighthouse/shots.json --max-cost 14
vs stitch    films/lighthouse/shots.json --xfade 0.4
```

Start your own with `vs init films/my-film`.

## Preview costs

Finals default to Seedance 2.6 on Ark at 720p. Existing `film.model` pins take precedence. For an unpinned film with 480p finals, choose 720p or higher or pin a model that supports 480p.

Start with `vs animatic` for a story reel from existing stills. It spends nothing on video. Generate motion only for shots that need it.

For a motion test, run `vs generate <shots-file> --draft --dry-run` first. With the default Ark model, simple 4–15 second shots use Seedance 2.0 Mini. Longer shots, ordinal bindings and reference packs use 2.5 Flash. The whole selection uses one model, so use `--shot` to isolate short shots. Drafts are silent at 480p. Set `film.draftModel` to pin a compatible model. Check access before spending. Gateway and custom IDs stay on their configured route.

Every new Seedance 2.6 or 2.6 Flash submission requires a fresh interactive confirmation, even with `--yes`, `--force` or `--max-cost`. Dry runs and collecting an existing task need no approval.

## Characters

Describe each character once in `characters.json`, list them in a shot's
`cast`, and `vs cast sync` writes the rest: a multi-view character sheet into
`stills.json`, the reference into the shot, and the binding sentence that tells
the model which `@Image` is whose face. It counts the ordinals for you, which
is the part that is easy to get wrong and expensive to discover.

Sync writes literal text into `shots.json` and `stills.json` — nothing at
generate time reads `characters.json` — so you review the diff before you spend,
and `vs cast sync --check` fails a build that has drifted.

## Spend less

- **Preview for free:** see the whole edit from stills before you pay for video.
- **Set a budget:** `--max-cost` stops a run that would go over.
- **Never pay twice:** finished or in-progress shots are not sent again.
- **Keep every take:** old versions stay on disk; `vs use` picks which one to use.

## Agent skills

```bash
npx skills add mblode/video-studio -g --agent codex claude-code -y
```

Works with Claude Code, Codex, Cursor, and other [skills.sh](https://skills.sh) agents. From a clone, they are already available.

## License

MIT

---

Crafted by [<img src="https://blode.co/avatar-circle.png" width="20" align="top" />](https://blode.co) [Matthew Blode](https://blode.co)
