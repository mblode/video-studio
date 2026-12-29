# First principles: what `vs` should do next

Written 24 December 2026 against commit c7371a5. Film evidence is given as ratios only; the films are private.

## Status at c9263bd (29 December 2026)

Most of this plan has shipped. The sections below are kept as the record of why, so "today" and the line numbers in them mean c7371a5.

| Slice | State |
| --- | --- |
| 1. Seedance facts | Done in #14. 2.6 and both Flash models are registered; the default is still 2.5. |
| 2. Refusal or lost answer | Done in #14, including `vs status --refresh` and `--adopt`. |
| 3. Look at every second | Done in #14. |
| 4. Test the story first | The reel warning is done in #15. Planned-versus-bought seconds and naming under-used shots are open. |
| 5. Real Draft mode | Open. `docs/cost-ladder.mdx` still says a shared seed carries the composition over. |
| 6. Remove MiniMax | Done in #16. |

## The job

A person wants a film worth watching, for the least money and time. Clips are a cost of that, not the result.

## The steps that cannot be removed

Prices are Seedance 2.5 and Nano Banana 3 list prices.

| Step | What a mistake costs |
| --- | --- |
| Decide the story | Nothing now. Every take made for a dropped scene later. |
| Time it as a reel | Nothing. `vs animatic` draws a slate where a still is missing. |
| Fix the look in a still | $0.034 at 1K, $0.050 at 2K |
| Generate the take | $0.92 for 4 s at 720p, $6.93 for 30 s. Cannot be undone. |
| Watch the take | Nothing to do. A missed defect costs the take, plus the edit built on it. |
| Cut, mix and export | Time only. Numbered versions make it reversible. |

Only one step is both expensive and irreversible: submitting a video task. Everything before it should try to prove the take wrong. Everything after it should waste none of it.

## What the evidence shows

**Long takes fail more often.** Review receipts cover 18 takes of 12 seconds or more, and 9 were rejected. They cover 138 takes of 6 seconds or less, and 5 were rejected. The groups used different models and films, so length is a likely cause, not a proven one.

**Short takes waste footage.** In the film with the most takes, the current cut uses a median of about one second from each four-second take. Four seconds is the shortest Seedance will make.

**Stories changed after the money was spent.** One film paid for seven drafts of acts its final story dropped. Story lock exists, but a film must opt in (`src/commands/generate.ts:687`); `vs init` sets it only for narrated films or ones over 60 seconds. None of the three films checked had it on.

**A refused request looks like a lost one.** `vs` writes `submitted` before it calls the provider (`src/commands/generate.ts:808`). If the provider answers HTTP 400, that entry is never closed. The next run says a paid task may exist and asks for `--force`. This happened to five acts in one run.

**That refusal came from our own advice.** `src/models.ts:286` says Seedance 2.5 can mix a first frame with reference images. BytePlus says the two are [mutually exclusive](https://docs.byteplus.com/en/docs/ModelArk/1520757). The error text (`src/shots.ts:459`), the skill (`skills/seedance/SKILL.md:96`) and `examples/shots-2-5.json` all repeat the mistake.

## Where money goes before the cheapest test

1. A final can be bought before anyone has watched a reel.
2. `vs review` samples three frames by default (`src/program.ts:561`). On a 30-second take the gaps are 14.7 seconds. One rejected defect lasted 1.75 seconds.
3. `--draft` buys a separate, silent 480p take. The final is then a new roll of the dice. `docs/cost-ladder.mdx` says a shared seed carries the composition over; we have no evidence for that.
4. `--max-cost` trusts our price table. For Seedance 2.6 at 720p it quotes 66% of list price, because the "dearest known" fallback (`src/models.ts:344`) is no longer the dearest.

A draft is not always the cheap choice. It costs about 45% of a 720p final. If the final matches its approved draft, drafting first saves money only when more than about 45% of takes are rejected. That suits long acts, not short shots. At 1080p the break-even falls to about 18%.

## Provider facts

BytePlus pages were last updated 22 December 2026. The rest were read on 24 December 2026.

| Fact | Source |
| --- | --- |
| Seedance 2.6 is `dreamina-seedance-2-6-261215`: 4–30 s; 720p, 1080p and 4K; no 480p | [Models](https://docs.byteplus.com/en/docs/ModelArk/1330310) |
| Per million tokens, no video input. 2.6: $11.70 at 720p, $12.80 at 1080p, $5.20 at 4K. 2.5: $10.70 at 480p and 720p, $11.70 at 1080p, $4.70 at 4K | [Prices](https://docs.byteplus.com/en/docs/ModelArk/model-pricing) |
| 2.6 Flash: $5.20 at 480p, $4.70 at 720p, $4.20 at 1080p, before a temporary 20% discount. 2.5 Flash: $7.00 at 480p and 720p | Same page |
| 2.6 and 2.5 take 30 images, 10 videos and 10 audio clips. Both Flash models take 10, 5 and 5 | [Tutorial](https://ai.byteplus.com/ark/region:ap-southeast-1/docs/seedance-2-5-and-2-6) |
| Below 4K, all four models allow individuals 3 tasks at once and enterprises 10. At 4K, 2.6 and 2.5 allow 1 | [Models](https://docs.byteplus.com/en/docs/ModelArk/1330310) |
| Only 2.5 has Draft mode: a 480p draft whose task ID makes the final. IDs last 14 days | [Tutorial](https://ai.byteplus.com/ark/region:ap-southeast-1/docs/seedance-2-5-and-2-6) |
| BytePlus says 2.6 improves fast motion, looks and instruction following | [Releases](https://docs.byteplus.com/en/docs/ModelArk/model-release-announcement) |
| Ark can list an account's tasks, with creation times | [List tasks](https://docs.byteplus.com/en/docs/ModelArk/list-video-generation-tasks-api) |
| AI Gateway sells 2.6 from $11.70 per million tokens | [Vercel](https://vercel.com/ai-gateway/models/bytedance/seedance-2.6) |
| `gemini-nano-banana-3`: 1K to 8K, $0.034 to $0.340 an image | [Google](https://aistudio.google.com/docs/models/gemini-nano-banana-3) |
| It takes 14 references: up to 10 objects and 4 characters | [Google](https://aistudio.google.com/docs/image-generation) |
| Higgsfield lists 2.5 and 2.6 at $0.265 a second at 720p, with 30% off until 1 January | [Prices](https://open.higgsfield.ai/pricing) |
| Higgsfield can price a job first, and keeps files for seven days | [Billing](https://docs.higgsfield.ai/docs/concepts/billing-and-retention) |
| Its idempotency key makes a retry safe | [Idempotency](https://docs.higgsfield.ai/docs/concepts/idempotency) |
| Its documented status reply has no cost field | [Status](https://docs.higgsfield.ai/docs/api-reference/requests/get-request-status) |

Unconfirmed: [one blog](https://en.kocpc.com.tw/archives/29397) claims 45 seconds and 70 references for 2.6. BytePlus says 30 and 50.

## Two decisions

**Is the Seedance 2.5 default stale?** It is no longer the newest model, and our notes on it are out of date. It is still the right default. It has 480p and Draft mode; 2.6 has neither, and costs about 9% more at 720p. Register 2.6 so people can name it. Change the default only after a blind comparison. Three prompts at 4 seconds on both models would cost about $6 and needs the owner's approval.

**Should we build a Higgsfield adapter?** No. The API is sound: it can price a job, retry safely and find a job again by ID. It also offers things Ark does not, including [Kling motion control](https://docs.higgsfield.ai/docs/models/kling-3-motion-control) and trained Soul characters. But no film reviewed here needed either. For Seedance it lists about 15% above Ark on 2.5 and 5% on 2.6. The current sale is cheaper than Ark, but it ends in a week. Without a billed cost on each job, `vs` could not check its quotes. If a shot needs motion transfer, make it by hand with the [Higgsfield CLI](https://github.com/higgsfield-ai/cli). Reconsider after two films need that.

## Keep, change, delete

**Keep** the manifest, re-attaching by task ID, numbered takes, dry runs, `--max-cost`, visual verdicts tied to file hashes, and free local stitching. They protect the irreversible step.

**Change** the model facts, the handling of refused submits, review sampling, drafts, and when the story is tested.

**Delete** the MiniMax adapter. It is 286 lines plus 217 of tests, and no film reviewed here used it. Its case was price: $0.08 a second at 768P. Seedance 2.6 Flash now lists about $0.10 at 720p, on a provider that returns billed usage.

## Slices, in order

Slices 1, 2, 3 and 6 are done, and slice 4 is partly done. See Status above.

### 1. Make the Seedance facts true

- **Outcome:** mixing a first frame with references fails before submission. Quotes match list prices for 2.5, 2.6 and both Flash models. 2.5 runs three tasks at once below 4K.
- **Files:** `src/models.ts`, `src/shots.ts`, `src/cast.ts`, their tests, `examples/shots-2-5.json`, `AGENTS.md`, `docs/`, `skills/seedance/`, `skills/vs/`. Three tests assert the old facts and must change: `src/models.test.ts:180`, `src/models.test.ts:275` and `src/shots.test.ts:213`.
- **Check:** `npm run verify`, then `node dist/cli.js generate examples/shots-2-5.json --dry-run`.
- **Not if:** Ark accepts the mix again. Its documentation and its replies both say no today.

### 2. Tell a refusal from a lost answer

- **Outcome:** a definite 4xx is saved as `failed`, so the next run needs no `--force`. For a lost answer, `vs status --refresh` lists recent Ark tasks that could match. A person picks; `vs` never guesses.
- **Files:** `src/commands/generate.ts`, `src/commands/status.ts`, `src/ark.ts`, `src/manifest.ts`, tests.
- **Check:** `npx vitest run src/commands/generate.test.ts src/commands/status.test.ts src/ark.test.ts`, with cases for a 400, a timeout and two possible matches.
- **Not if:** the list reply cannot narrow the matches. Then ship only the 4xx half.

### 3. Look at every second

- **Outcome:** `vs review` samples one frame a second unless told otherwise.
- **Files:** `src/review.ts`, `src/commands/review.ts`, `src/program.ts`, `skills/vs/references/assembly.md`, tests.
- **Check:** `npx vitest run src/review.test.ts`, asserting that a 30-second clip has no gap above one second.
- **Not if:** reviewers skip the longer sheet. Test it first on takes already rejected, which is free.

### 4. Test the story before the first final

- **Outcome:** a final run with no approved reel says so beside its price. The dry run also shows seconds bought against seconds planned for the screen, and names shots that use under half a take. Several short beats can then share one take.
- **Files:** `src/commands/generate.ts`, `src/story-lock.ts`, `src/cost.ts`, `docs/cost-ladder.mdx`, tests.
- **Check:** `npm run verify`, then a dry run on a fixture with a one-second trim.
- **Not if:** cuts are still planned outside `shots.json`. Then `vs` cannot know the planned seconds; ship only the reel warning.

### 5. Use the real Draft mode on Seedance 2.5

- **Outcome:** `--draft` sends Ark's `draft` flag with the final's audio setting. The final is made from the approved draft's task ID. Expired IDs are refused before spending.
- **Files:** `src/types.ts`, `src/payload.ts`, `src/providers/ark.ts`, `src/commands/generate.ts`, `docs/cost-ladder.mdx`, tests.
- **Check:** `npx vitest run src/payload.test.ts src/commands/generate.test.ts`, then one approved paid pair, about $1.35 for 4 seconds.
- **Not if:** that final does not match its draft, or fewer than about 45% of long 720p takes are being rejected.

### 6. Remove MiniMax

- **Outcome:** one fewer paid path to keep correct.
- **Files:** `src/providers/minimax.ts` and its test, the registry, `src/models.ts`, `src/commands/doctor.ts`, `examples/shots-h3.json`, `AGENTS.md`, the ADR, docs and skills.
- **Check:** `npm run verify`, then `rg -i minimax src examples skills` finds nothing.
- **Not if:** a user reports relying on it. This is a public package, so announce the removal and release it as a breaking change.

## Not doing

- Everything [CONTRIBUTING.md](../../CONTRIBUTING.md) rules out: a GUI, a timeline editor, hosting models, proxying keys, general video editing.
- A Higgsfield adapter, or any new provider.
- Automatic approval of takes. A person watches.
- Automatic retakes. Each one spends money.
- Generating at 4K.
