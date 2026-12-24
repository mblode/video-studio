import {
  ASPECT_RATIOS,
  DEFAULT_FPS,
  DURATION_AUTO,
  RESOLUTIONS,
} from "./types.js";
import type {
  AspectRatio,
  ReferenceRole,
  ReferenceSlots,
  Resolution,
} from "./types.js";

/**
 * Model capabilities as DATA, so a new model (a Seedance release, 4K, another
 * provider entirely) is a registry entry rather than a code change. Nothing
 * here hardcodes a vendor prefix: the same three Seedance 2.0 models ship as
 * `dreamina-*` on BytePlus, `doubao-*` on Volcengine, and bare `seedance-*`
 * for the older releases, so ids are normalised to a family before lookup.
 *
 * The registry is advisory, never a gate. An id it has never seen resolves to
 * a permissive fallback and the API stays the authority (same philosophy as
 * the assumed limits in src/types.ts): a user configuring a model released
 * after this file was written should get a warning at worst, not a refusal.
 */

/** Roles that pin a literal frame, as opposed to an omni reference. */
export const FRAME_ROLES: ReadonlySet<string> = new Set([
  "first_frame",
  "last_frame",
]);

type DurationSupport =
  | { kind: "range"; min: number; max: number; auto: boolean }
  | { kind: "enum"; values: readonly number[] };

export interface RateLimits {
  /** Requests per minute. Overage returns an error. */
  rpm: number;
  /** Simultaneous in-flight tasks. Overage queues rather than erroring. */
  concurrency: number;
}

export interface FrameSize {
  width: number;
  height: number;
}

type FrameSizes = Partial<
  Record<Resolution, Partial<Record<AspectRatio, FrameSize>>>
>;

type Billing =
  | {
      kind: "tokens";
      /** USD per 1M output tokens. Missing entries fall back to the dearest listed rate. */
      usdPerMTokenByResolution: Partial<Record<Resolution, number>>;
      /**
       * Cheaper rate when the request carries video input (region edit, extend).
       * Absent means the same rate applies either way. Deliberately NOT used by
       * the pre-flight estimate: the conditioned input seconds are unknowable
       * for a remote URL, so discounting an under-counted token base would
       * under-quote twice. An over-quote is a surprise; an under-quote is a bill.
       */
      usdPerMTokenWithVideoInput?: Partial<Record<Resolution, number>>;
    }
  | {
      kind: "perSecond";
      /**
       * USD per second of OUTPUT video, by resolution. Flat: unlike token
       * billing it does not scale with frame area, which is why a 2K
       * per-second model can undercut a 720p token-billed one.
       */
      usdPerSecondByResolution: Partial<Record<Resolution, number>>;
      /** Reference images past this many are charged. Absent = all free. */
      freeReferenceImages?: number;
      /** USD per reference image beyond `freeReferenceImages`. */
      usdPerExtraReferenceImage?: number;
      /**
       * Floor on a single task's charge, whatever was requested. Providers
       * that publish one bill the cheapest valid request as a minimum, so a
       * short cheap clip does not actually cost less than it.
       */
      minimumTaskUsd?: number;
    };

/**
 * Which backend a model id is generated on. This is registry DATA rather than a
 * branch in the commands, for the same reason everything else here is: a model
 * moving to a new backend, or a new backend arriving, should be an entry in this
 * file and nothing more.
 */
export type ProviderId = "aisdk" | "ark" | "minimax";

/**
 * What an authoring surface is allowed to do on a model.
 *
 * These describe CAPABILITIES, never models. The version this replaced was an
 * `isSeedance25()` family-string predicate driving four unrelated behaviours,
 * which meant every new model with any of those behaviours had to be added to
 * the same four `if`s. A flag that says what a model can do composes; a
 * predicate that says which model it is does not.
 */
export interface AuthoringLimits {
  /**
   * True when `first_frame`/`last_frame` and `reference_*` are mutually
   * exclusive modes. Every Seedance and MiniMax H3 reject the mix: ModelArk doc
   * 1520757 says they "are mutually exclusive and cannot be combined", and
   * Seedance 2.5 answers it with HTTP 400.
   */
  framesExcludeReferences: boolean;
  /**
   * True when a shot with a frame role must send `ratio: "adaptive"`. ModelArk
   * accepts any other ratio at submit on Seedance 2.5 and 2.6, then fails the
   * task once it starts (`InvalidParameter.TaskTypeConstraint`).
   */
  framesRequireAdaptiveRatio: boolean;
  /**
   * True when a local AUDIO reference may go on the wire as a base64 data URL.
   *
   * Deliberately not "non-image": images inline everywhere (Ark documents base64
   * for the `image_url` content type), and video never inlines on any model. Ark
   * publishes no base64 form for `video_url`, so inlining a clip spent a ~27 MB
   * upload to discover the rejection after submit; `shots.ts` refuses a local
   * video path at load instead.
   */
  inlineAudioRefs: boolean;
  /**
   * True when prompts on this model are expected to bind each reference by
   * ordinal (`@Image 1`, `@Video 2`). Seedance 2.5 and MiniMax H3 both resolve
   * ordinals per media type in authored order; on 2.0-era models the idiom is
   * not used, so nagging about it would be noise on every existing film.
   */
  ordinalBindingIdiom: boolean;
  /** Soft quality warning threshold for total references. Not a platform cap. */
  softReferenceLimit: number;
  /** Soft prompt-length warning, in words. Longer clips legitimately need more. */
  promptWordLimit: number;
  /**
   * Hard platform ceiling on prompt length, in characters, where one is
   * published. Undefined means no documented cap, so nothing is enforced.
   */
  promptCharLimit?: number;
}

export interface ModelCapabilities extends AuthoringLimits {
  /** The id as supplied by the caller (registry entries are keyed by family). */
  id: string;
  provider: ProviderId;
  /** Normalised family key, e.g. "seedance-2-0-fast". */
  family: string;
  /**
   * `documented` = taken from the provider's published docs. `inferred` = a
   * best guess, so `validateShotAgainstModel` downgrades everything it finds
   * to a warning rather than telling a user their shot is invalid on a hunch.
   */
  confidence: "documented" | "inferred";
  /** False for the fallback synthesised for an unrecognised id. */
  known: boolean;
  durations: DurationSupport;
  fps: number;
  resolutions: readonly Resolution[];
  aspectRatios: readonly AspectRatio[];
  /** `always` = audio regardless of generate_audio; `none` = silent output. */
  audio: "always" | "optional" | "none";
  /** Empty = no published per-role maximum, so references go unpoliced. */
  referenceSlots: ReferenceSlots;
  /**
   * Longest reference video the model will accept, in seconds.
   *
   * Both billing schemes bill input duration alongside output, so a shot that
   * binds a reference video costs more than its own length and the excess is
   * unknowable up front (a remote URL has no probeable duration). This is the
   * WORST CASE, which is what lets `usdCeilingForClip` quote a range with a
   * real upper bound instead of excluding the input entirely.
   *
   * Undefined where the ceiling is not published: the estimate then falls back
   * to output-only, which is the pre-existing under-quote, and
   * `warnUnpricedInput` still says so out loud.
   */
  maxInputVideoSeconds?: number;
  billing: Billing;
  /**
   * Published pixel dimensions. A tier is a pixel budget, not a short side, so
   * deriving 720p at 1:1 as 720x720 under-quotes the real 960x960 by 44%.
   */
  frameSizes?: FrameSizes;
  limits: RateLimits & {
    /** Per-resolution overrides, e.g. 4K is throttled far harder than 1080p. */
    byResolution?: Partial<Record<Resolution, RateLimits>>;
  };
  notes?: string;
}

/** Model ids observed in the wild, for docs/scaffolding. Lookup does not need them. */
export const MODEL_IDS = {
  /** MiniMax H3, released 2026-07-31. Direct v2 API id, not a broker's. */
  minimaxH3: "MiniMax-H3",
  seedance10Pro: "seedance-1-0-pro-250528",
  seedance15Pro: "seedance-1-5-pro-251215",
  seedance20: "dreamina-seedance-2-0-260128",
  seedance20Fast: "dreamina-seedance-2-0-fast-260128",
  seedance20Mini: "dreamina-seedance-2-0-mini-260615",
  /**
   * AI Gateway / `generateVideo` id, for films that opt into that backend:
   * `generateVideo({ model: 'bytedance/seedance-2.5', prompt })`.
   */
  seedance25: "bytedance/seedance-2.5",
  /** BytePlus ModelArk id. The CLI default, see DEFAULT_VIDEO_MODEL below. */
  seedance25Ark: "dreamina-seedance-2-5-260628",
  seedance25Flash: "dreamina-seedance-2-5-flash-261115",
  seedance26: "dreamina-seedance-2-6-261215",
  seedance26Flash: "dreamina-seedance-2-6-flash-261215",
} as const;

/**
 * The model a film generates on when `film.model` is unset.
 *
 * It lives HERE, beside the registry, rather than in src/payload.ts, because
 * two unrelated places have to agree on it: `effectiveShotParams` decides what
 * goes on the wire, and `lintShotsFile` decides what to validate against. When
 * those disagree the linter checks a film against a model it will never be
 * generated on, which is the quietest possible way to waste a paid run. Same
 * reasoning as the single-ladder rule over `effectiveShotParams` itself.
 */
/**
 * BytePlus ModelArk, NOT the Gateway id, and the reason is cost correctness.
 *
 * Ark returns `usage.completion_tokens`, which is what lets a run reconcile its
 * quote against the real bill and self-correct the registry (measured twice at
 * 0% drift: 648,900 billed against 648,000 estimated for a 30s 720p act). The
 * Gateway returns no usage block, so `--max-cost` becomes a quote nothing
 * verifies, exactly as documented for MiniMax H3. Ark is also the one route
 * whose `payloadHash` is a literal record of the wire body for a paid
 * generation. `bytedance/seedance-2.5` remains available by naming it.
 */
export const DEFAULT_VIDEO_MODEL: string = MODEL_IDS.seedance25Ark;

/**
 * List prices per 1M tokens for the 2.5 and 2.6 series, from the ModelArk
 * pricing page (docs.byteplus.com/en/docs/ModelArk/model-pricing, read
 * 24 December 2026). 2.6 Flash is on sale at 20% off until January 2027; the
 * list price is quoted so the estimate does not go stale when the sale ends.
 *
 * The cheaper with-video rate does not make a region edit cheaper than a fresh
 * pass: the formula bills (input + output) seconds, so a 30s edit on a 30s
 * source is 60s of tokens at the lower rate, about 20% MORE than generating
 * 30s fresh. Region edit buys quality, not savings.
 */
const SEEDANCE_25_BILLING: Billing = {
  kind: "tokens",
  usdPerMTokenByResolution: {
    "1080p": 11.7,
    "480p": 10.7,
    "4k": 4.7,
    "720p": 10.7,
  },
  usdPerMTokenWithVideoInput: {
    "1080p": 7,
    "480p": 6.4,
    "4k": 2.9,
    "720p": 6.4,
  },
};
const SEEDANCE_25_FLASH_BILLING: Billing = {
  kind: "tokens",
  usdPerMTokenByResolution: { "480p": 7, "720p": 7 },
  usdPerMTokenWithVideoInput: { "480p": 4.3, "720p": 4.3 },
};
const SEEDANCE_26_BILLING: Billing = {
  kind: "tokens",
  usdPerMTokenByResolution: { "1080p": 12.8, "4k": 5.2, "720p": 11.7 },
  usdPerMTokenWithVideoInput: { "1080p": 7.7, "4k": 3.2, "720p": 7 },
};
const SEEDANCE_26_FLASH_BILLING: Billing = {
  kind: "tokens",
  usdPerMTokenByResolution: { "1080p": 4.2, "480p": 5.2, "720p": 4.7 },
  usdPerMTokenWithVideoInput: { "1080p": 2.5, "480p": 3.2, "720p": 2.8 },
};

/**
 * CONFIRMED in ModelArk doc 1520757: integer 4-30s, and `-1` is the API's own
 * default, where "the model automatically adapts the video duration based on
 * the input prompt and reference asset" and picks an integer length inside the
 * same range. The console card omits auto; the API reference does not.
 */
const SEEDANCE_25_DURATIONS: DurationSupport = {
  auto: true,
  kind: "range",
  max: 30,
  min: 4,
};

/**
 * CONFIRMED in ModelArk doc 1520757: a bound video reference is 2-30s, and all
 * of them together may not exceed 30s. So 30 is the real worst case for one
 * shot, not a guess. It has to be set, because with the field undefined
 * `usdCeilingForClip` returns the LOW estimate and `--max-cost` would enforce a
 * ceiling against the bottom of its own range on the DEFAULT model.
 */
const SEEDANCE_25_MAX_INPUT_VIDEO_SECONDS = 30;

/** CONFIRMED in ModelArk doc 1520757 for Seedance 2.5 and 2.6. */
const SEEDANCE_25_REFERENCE_SLOTS: ReferenceSlots = {
  first_frame: 1,
  last_frame: 1,
  reference_audio: 10,
  reference_image: 30,
  reference_video: 10,
};

/** CONFIRMED in ModelArk doc 1520757 for both Flash models. */
const SEEDANCE_FLASH_REFERENCE_SLOTS: ReferenceSlots = {
  first_frame: 1,
  last_frame: 1,
  reference_audio: 5,
  reference_image: 10,
  reference_video: 5,
};

/**
 * Seedance 2.0-era authoring envelope. Frame mode and omni-reference mode are
 * mutually exclusive, references must be https URLs unless they are images, and
 * quality degrades past ~5 references.
 */
const SEEDANCE_20_AUTHORING: AuthoringLimits = {
  framesExcludeReferences: true,
  framesRequireAdaptiveRatio: false,
  inlineAudioRefs: false,
  ordinalBindingIdiom: false,
  // Multi-beat timed-segment shots legitimately need more words than a
  // single-action shot; this warns on real bloat, not on density.
  promptWordLimit: 400,
  softReferenceLimit: 5,
};

/**
 * Seedance 2.5 and 2.6 authoring envelope. Local audio may be inlined, and an
 * 8-14 reference ordinal pack is the design idiom rather than a smell — so both
 * soft limits are much higher. A 30s act
 * carries roughly twice the beats of a 15s shot AND an ordinal binding block
 * naming each reference's single job. Do NOT compress ordinal bindings to fit
 * a cap.
 *
 * The word limit was 700, measured on acts that landed at 380-430 words plus
 * preamble. That measurement is stale, and in the same way the durations and
 * resolutions here were: it predates three things `sd25-pe` (ByteDance's own
 * optimiser skill) turns out to require on every act. An observable end state
 * per timestamp segment, an explicit ownership transfer wherever a prop
 * changes hands, and a negation clause scoping each reference ("do not use the
 * image background") together cost about 150 words on a 30s act. A fully
 * compliant six-act film measures 732-865 words including preamble.
 *
 * So 700 could no longer express a correct act, which is the worst thing a
 * soft cap can do: it pushed you toward cutting the bindings, the one thing
 * both the docs and this comment say never to cut. 900 sits above a compliant
 * act and 100 short of the provider's documented 1,000-word ceiling, where
 * over-long prompts do not error but silently drop elements
 * (ModelArk doc 1520757). That 100 is the runway to fix a prompt in before it
 * starts losing beats you paid for.
 */
const SEEDANCE_25_AUTHORING: AuthoringLimits = {
  framesExcludeReferences: true,
  framesRequireAdaptiveRatio: true,
  inlineAudioRefs: true,
  ordinalBindingIdiom: true,
  promptWordLimit: 900,
  softReferenceLimit: 16,
};

/**
 * MiniMax H3 authoring envelope. It binds references by ordinal exactly as 2.5
 * does (`@Image N` counted per media type, in authored order), but its frame
 * and reference modes are mutually exclusive like 2.0's, and the docs recommend
 * URL input with a 64 MB body ceiling rather than inlined media. The 7000 is a
 * hard platform cap in CHARACTERS, unlike every other limit here.
 */
const MINIMAX_H3_AUTHORING: AuthoringLimits = {
  framesExcludeReferences: true,
  framesRequireAdaptiveRatio: false,
  inlineAudioRefs: false,
  ordinalBindingIdiom: true,
  promptCharLimit: 7000,
  promptWordLimit: 400,
  softReferenceLimit: 9,
};

/** CONFIRMED from the v2 docs: integer 4-15s. No auto. */
const MINIMAX_H3_DURATIONS: DurationSupport = {
  auto: false,
  kind: "range",
  max: 15,
  min: 4,
};

/**
 * CONFIRMED per-file caps from the v2 docs, with a documented 12-file total
 * across all types that this per-role table cannot express (see
 * `validateShotAgainstModel`, which checks roles independently).
 */
const MINIMAX_H3_REFERENCE_SLOTS: ReferenceSlots = {
  first_frame: 1,
  last_frame: 1,
  reference_audio: 3,
  reference_image: 9,
  reference_video: 3,
};

/**
 * Video generation is documented at 5 RPM. Concurrency is NOT published, and
 * "not specified" is not "unlimited", so this is a deliberately conservative
 * 3: at that width the initial burst cannot breach 5 RPM on the create route,
 * and multi-minute tasks then trickle well under it.
 */
const MINIMAX_H3_LIMITS: RateLimits = { concurrency: 3, rpm: 5 };

/**
 * Last-resort per-token rate for a Seedance model whose breakdown we do not
 * have. It is the DEAREST published rate, because the only safe way to be wrong
 * about a bill is expensively. Same reasoning as
 * `DEAREST_KNOWN_USD_PER_SECOND` below.
 */
const DEAREST_KNOWN_USD_PER_MTOKEN = 12.8;

/**
 * USD per 1M output tokens for Seedance 2.0, by resolution.
 *
 * CONFIRMED on the ModelArk pricing page, which now publishes the breakdown.
 *
 * Note the 4K trap: 4K's per-token rate is LOWER than 1080p's, which reads
 * like a discount and is not, because 4K burns ~4x the tokens.
 */
const SEEDANCE_20_USD_PER_MTOKEN: Partial<Record<Resolution, number>> = {
  "1080p": 7.7,
  "480p": 7,
  "4k": 4,
  "720p": 7,
};
const SEEDANCE_20_USD_PER_MTOKEN_WITH_VIDEO: Partial<
  Record<Resolution, number>
> = { "1080p": 4.7, "480p": 4.3, "4k": 2.4, "720p": 4.3 };

/** The `fast` variant is ~20% cheaper per token than standard, 480p/720p only. */
const FAST_USD_PER_MTOKEN = 5.6;
/** The `mini` variant, the cheapest Seedance there is. */
const MINI_USD_PER_MTOKEN = 3.5;
const MINI_USD_PER_MTOKEN_WITH_VIDEO = 2.1;
/**
 * Last-resort per-second rate for a per-second model whose registry entry
 * prices no resolution at all. That is a bug in this file, and the only safe
 * way to be wrong about it is expensively.
 */
const DEAREST_KNOWN_USD_PER_SECOND = 0.13;

/** CONFIRMED for the individual account tier. Enterprise gets 600 rpm / 10 concurrent. */
const INDIVIDUAL_LIMITS: RateLimits = { concurrency: 3, rpm: 180 };
/** CONFIRMED: 4K is throttled to a single task at a time. Plan runs accordingly. */
const FOUR_K_LIMITS: RateLimits = { concurrency: 1, rpm: 15 };

/** CONFIRMED for Seedance 2.0: 4-15s, or -1 to let the model choose. */
const SEEDANCE_DURATIONS: DurationSupport = {
  auto: true,
  kind: "range",
  max: 15,
  min: 4,
};

/**
 * CONFIRMED in ModelArk doc 1520757, and shared by the whole 2.x line apart
 * from 480p, where 2.0 renders 16:9 and 9:16 on a slightly larger frame. The
 * 2.0 figures also match the frames measured in `OBSERVED_FRAME_SIZE`.
 */
const SEEDANCE_25_FRAME_SIZES: FrameSizes = {
  "1080p": {
    "16:9": { height: 1080, width: 1920 },
    "1:1": { height: 1440, width: 1440 },
    "21:9": { height: 946, width: 2206 },
    "3:4": { height: 1664, width: 1248 },
    "4:3": { height: 1248, width: 1664 },
    "9:16": { height: 1920, width: 1080 },
  },
  "480p": {
    "16:9": { height: 480, width: 854 },
    "1:1": { height: 640, width: 640 },
    "21:9": { height: 432, width: 992 },
    "3:4": { height: 752, width: 560 },
    "4:3": { height: 560, width: 752 },
    "9:16": { height: 854, width: 480 },
  },
  "4k": {
    "16:9": { height: 2160, width: 3840 },
    "1:1": { height: 2880, width: 2880 },
    "21:9": { height: 1886, width: 4398 },
    "3:4": { height: 3326, width: 2494 },
    "4:3": { height: 2494, width: 3326 },
    "9:16": { height: 3840, width: 2160 },
  },
  "720p": {
    "16:9": { height: 720, width: 1280 },
    "1:1": { height: 960, width: 960 },
    "21:9": { height: 630, width: 1470 },
    "3:4": { height: 1112, width: 834 },
    "4:3": { height: 834, width: 1112 },
    "9:16": { height: 1280, width: 720 },
  },
};
const SEEDANCE_20_FRAME_SIZES: FrameSizes = {
  ...SEEDANCE_25_FRAME_SIZES,
  "480p": {
    ...SEEDANCE_25_FRAME_SIZES["480p"],
    "16:9": { height: 496, width: 864 },
    "9:16": { height: 864, width: 496 },
  },
};

/**
 * Seedance 2.0 platform ceilings per role (hard errors in validateShotAgainstModel).
 * Soft quality guidance (~5 total refs) lives in lintShotsFile, not here.
 * Frame roles: one opening / one closing; frame mode cannot mix with
 * reference_* (enforced in src/shots.ts).
 */
const SEEDANCE_REFERENCE_SLOTS: ReferenceSlots = {
  first_frame: 1,
  last_frame: 1,
  reference_audio: 3,
  reference_image: 9,
  reference_video: 3,
};

type RegistryEntry = Omit<ModelCapabilities, "family" | "id" | "known">;

/**
 * Google Veo 3.1, reached through the AI SDK bridge rather than a hand-written
 * adapter (`aisdk:google/veo-3.1-fast-generate-preview`). Billed per second of
 * output with audio included at every tier, so there is no `generate_audio` to
 * turn off and `audio: "always"` says so.
 *
 * The catch worth reading before choosing it: Veo emits 4, 6 or 8 second clips
 * only. That is an awkward fit for a film written in 30s acts, and
 * `validateShotAgainstModel` will warn on anything else rather than refuse,
 * because `confidence` is `inferred` until a live generation succeeds here.
 */
const VEO_31_DURATIONS: DurationSupport = { kind: "enum", values: [4, 6, 8] };
const VEO_31_RATIOS: readonly AspectRatio[] = ["16:9", "9:16"];

function veoEntry(usdPerSecondOfOutput: number, notes: string): RegistryEntry {
  return {
    ...SEEDANCE_20_AUTHORING,
    aspectRatios: VEO_31_RATIOS,
    audio: "always",
    billing: {
      kind: "perSecond",
      usdPerSecondByResolution: {
        "1080p": usdPerSecondOfOutput,
        "720p": usdPerSecondOfOutput,
      },
    },
    confidence: "inferred",
    durations: VEO_31_DURATIONS,
    fps: DEFAULT_FPS,
    limits: INDIVIDUAL_LIMITS,
    notes,
    provider: "aisdk",
    referenceSlots: { first_frame: 1, last_frame: 1 },
    resolutions: ["720p", "1080p"],
  };
}

const VEO_31_ENTRIES: Record<string, RegistryEntry> = {
  "veo-3-1": veoEntry(
    0.4,
    "Google Veo 3.1 via the AI SDK bridge. 4/6/8s clips only, audio always on. Needs GEMINI_API_KEY."
  ),
  "veo-3-1-fast": veoEntry(
    0.1,
    "Veo 3.1 Fast: a quarter the price of standard at 720p, and the cheapest audio-native option here. 4/6/8s clips only."
  ),
  "veo-3-1-lite": veoEntry(
    0.05,
    "Veo 3.1 Lite: cheapest Veo tier, still audio-native. 4/6/8s clips only."
  ),
};

/**
 * Keyed by normalised family id. Add a model by adding an entry: no lookup,
 * validation, or cost code needs to change.
 */
export const MODEL_REGISTRY: Readonly<Record<string, RegistryEntry>> = {
  "minimax-h3": {
    ...MINIMAX_H3_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    // Native stereo audio (score, dialogue, foley) is generated jointly with
    // the picture and cannot be switched off, so `generate_audio: false` is
    // meaningless here and `validateShotAgainstModel` warns that it is ignored.
    audio: "always",
    billing: {
      // First 5 reference images free, then $0.04 each.
      freeReferenceImages: 5,
      // Flat per SECOND of output, not per token: unlike Seedance this does
      // not scale with frame area, which is how 2K here undercuts 720p there.
      kind: "perSecond",
      // The docs give the per-task minimum as "the cheapest valid request",
      // which is ambiguous: 768P x 4s is $0.32, but 768P is reportedly closed
      // beta, so on most accounts the cheapest REACHABLE request is 2K x 4s at
      // $0.52. Quote the higher one. Over-quoting a floor is survivable;
      // under-quoting it is a bill, and this is the guard `--max-cost` leans on.
      minimumTaskUsd: 0.52,
      usdPerExtraReferenceImage: 0.04,
      // Official paygo page. Several third-party trackers list 768P at $0.09;
      // if a bill ever disagrees, that discrepancy is the first thing to check.
      usdPerSecondByResolution: { "2k": 0.13, "768p": 0.08 },
    },
    confidence: "inferred",
    durations: MINIMAX_H3_DURATIONS,
    fps: DEFAULT_FPS,
    limits: MINIMAX_H3_LIMITS,
    notes:
      "Direct MiniMax v2 API. 768P is reportedly closed beta, so budget on 2K. H3 is unavailable in the UK, EU, US, and South Korea, and a wrong-region key fails as a confusing `1004 not authorized`. Confidence stays `inferred` until a live create-task succeeds.",
    provider: "minimax",
    referenceSlots: MINIMAX_H3_REFERENCE_SLOTS,
    resolutions: ["768p", "2k"],
  },
  ...VEO_31_ENTRIES,
  "seedance-1-0-pro": {
    ...SEEDANCE_20_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    audio: "optional",
    billing: {
      kind: "tokens",
      usdPerMTokenByResolution: {
        "1080p": DEAREST_KNOWN_USD_PER_MTOKEN,
        "480p": DEAREST_KNOWN_USD_PER_MTOKEN,
        "720p": DEAREST_KNOWN_USD_PER_MTOKEN,
      },
    },
    confidence: "inferred",
    durations: SEEDANCE_DURATIONS,
    fps: DEFAULT_FPS,
    limits: INDIVIDUAL_LIMITS,
    notes:
      "Pre-2.0 release. Capabilities carried over from the 2.0 envelope and NOT confirmed against 1.x docs, so problems are reported as warnings.",
    provider: "ark",
    referenceSlots: {},
    resolutions: ["480p", "720p", "1080p"],
  },
  "seedance-1-5-pro": {
    ...SEEDANCE_20_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    audio: "optional",
    billing: {
      kind: "tokens",
      usdPerMTokenByResolution: {
        "1080p": DEAREST_KNOWN_USD_PER_MTOKEN,
        "480p": DEAREST_KNOWN_USD_PER_MTOKEN,
        "720p": DEAREST_KNOWN_USD_PER_MTOKEN,
      },
    },
    confidence: "inferred",
    durations: SEEDANCE_DURATIONS,
    fps: DEFAULT_FPS,
    limits: INDIVIDUAL_LIMITS,
    notes:
      "Pre-2.0 release. Capabilities carried over from the 2.0 envelope and NOT confirmed against 1.x docs, so problems are reported as warnings.",
    provider: "ark",
    referenceSlots: {},
    resolutions: ["480p", "720p", "1080p"],
  },
  "seedance-2-0": {
    ...SEEDANCE_20_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    audio: "optional",
    billing: {
      kind: "tokens",
      usdPerMTokenByResolution: SEEDANCE_20_USD_PER_MTOKEN,
      usdPerMTokenWithVideoInput: SEEDANCE_20_USD_PER_MTOKEN_WITH_VIDEO,
    },
    confidence: "documented",
    durations: SEEDANCE_DURATIONS,
    fps: DEFAULT_FPS,
    frameSizes: SEEDANCE_20_FRAME_SIZES,
    limits: { ...INDIVIDUAL_LIMITS, byResolution: { "4k": FOUR_K_LIMITS } },
    // Matches the `(15 + $dur)` worst case ComfyUI's ByteDance node uses to
    // quote a range for the reference and first-last-frame variants, and equals
    // 2.0's own maximum clip length.
    maxInputVideoSeconds: 15,
    provider: "ark",
    referenceSlots: SEEDANCE_REFERENCE_SLOTS,
    // NOT `RESOLUTIONS`: 768p and 2k belong to MiniMax H3, and advertising them
    // here let a film author a resolution Seedance rejects, which costs a run
    // to find out.
    resolutions: ["480p", "720p", "1080p", "4k"],
  },
  "seedance-2-0-fast": {
    ...SEEDANCE_20_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    audio: "optional",
    billing: {
      kind: "tokens",
      usdPerMTokenByResolution: {
        "480p": FAST_USD_PER_MTOKEN,
        "720p": FAST_USD_PER_MTOKEN,
      },
    },
    confidence: "documented",
    durations: SEEDANCE_DURATIONS,
    fps: DEFAULT_FPS,
    frameSizes: SEEDANCE_20_FRAME_SIZES,
    limits: INDIVIDUAL_LIMITS,
    notes: "480p/720p only, the draft-pass model. ~27% cheaper than standard.",
    provider: "ark",
    referenceSlots: SEEDANCE_REFERENCE_SLOTS,
    resolutions: ["480p", "720p"],
  },
  "seedance-2-0-mini": {
    ...SEEDANCE_20_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    audio: "optional",
    billing: {
      kind: "tokens",
      usdPerMTokenByResolution: {
        "480p": MINI_USD_PER_MTOKEN,
        "720p": MINI_USD_PER_MTOKEN,
      },
      usdPerMTokenWithVideoInput: {
        "480p": MINI_USD_PER_MTOKEN_WITH_VIDEO,
        "720p": MINI_USD_PER_MTOKEN_WITH_VIDEO,
      },
    },
    confidence: "documented",
    durations: SEEDANCE_DURATIONS,
    fps: DEFAULT_FPS,
    frameSizes: SEEDANCE_20_FRAME_SIZES,
    limits: INDIVIDUAL_LIMITS,
    notes:
      "480p/720p only, and the cheapest Seedance there is: $3.5/M against standard's $7.0 at the same resolution.",
    provider: "ark",
    referenceSlots: SEEDANCE_REFERENCE_SLOTS,
    resolutions: ["480p", "720p"],
  },
  "seedance-2-5": {
    ...SEEDANCE_25_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    audio: "optional",
    billing: SEEDANCE_25_BILLING,
    confidence: "inferred",
    durations: SEEDANCE_25_DURATIONS,
    fps: DEFAULT_FPS,
    frameSizes: SEEDANCE_25_FRAME_SIZES,
    limits: { ...INDIVIDUAL_LIMITS, byResolution: { "4k": FOUR_K_LIMITS } },
    maxInputVideoSeconds: SEEDANCE_25_MAX_INPUT_VIDEO_SECONDS,
    notes:
      "Default id is the BytePlus ModelArk `dreamina-seedance-2-5-260628`, which is the only route that returns a usage block and so the only one whose cost estimate reconciles. `bytedance/seedance-2.5` routes through the Vercel AI Gateway instead, priced from this registry with nothing to check it against. Generate at 720p and upscale for delivery: 1080p costs about 2.5x as much and is widely reported to weaken prompt adherence. Confidence stays `inferred`, which keeps a capability mismatch on the default model a warning rather than a refusal.",
    provider: "aisdk",
    referenceSlots: SEEDANCE_25_REFERENCE_SLOTS,
    resolutions: ["480p", "720p", "1080p", "4k"],
  },
  "seedance-2-5-flash": {
    ...SEEDANCE_25_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    audio: "optional",
    billing: SEEDANCE_25_FLASH_BILLING,
    confidence: "documented",
    durations: SEEDANCE_25_DURATIONS,
    fps: DEFAULT_FPS,
    frameSizes: SEEDANCE_25_FRAME_SIZES,
    limits: INDIVIDUAL_LIMITS,
    maxInputVideoSeconds: SEEDANCE_25_MAX_INPUT_VIDEO_SECONDS,
    notes: "480p/720p only, about 35% cheaper than 2.5 at the same length.",
    provider: "aisdk",
    referenceSlots: SEEDANCE_FLASH_REFERENCE_SLOTS,
    resolutions: ["480p", "720p"],
  },
  "seedance-2-6": {
    ...SEEDANCE_25_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    audio: "optional",
    billing: SEEDANCE_26_BILLING,
    confidence: "documented",
    durations: SEEDANCE_25_DURATIONS,
    fps: DEFAULT_FPS,
    frameSizes: SEEDANCE_25_FRAME_SIZES,
    limits: { ...INDIVIDUAL_LIMITS, byResolution: { "4k": FOUR_K_LIMITS } },
    maxInputVideoSeconds: SEEDANCE_25_MAX_INPUT_VIDEO_SECONDS,
    notes:
      "No 480p, so `--draft` is refused unless `film.draftModel` names a model that has it; `dreamina-seedance-2-6-flash-261215` does, at the same 4-30s.",
    provider: "aisdk",
    referenceSlots: SEEDANCE_25_REFERENCE_SLOTS,
    resolutions: ["720p", "1080p", "4k"],
  },
  "seedance-2-6-flash": {
    ...SEEDANCE_25_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    audio: "optional",
    billing: SEEDANCE_26_FLASH_BILLING,
    confidence: "documented",
    durations: SEEDANCE_25_DURATIONS,
    fps: DEFAULT_FPS,
    frameSizes: SEEDANCE_25_FRAME_SIZES,
    limits: INDIVIDUAL_LIMITS,
    maxInputVideoSeconds: SEEDANCE_25_MAX_INPUT_VIDEO_SECONDS,
    notes:
      "The cheapest 30s Seedance. Its per-token rate falls as resolution rises.",
    provider: "aisdk",
    referenceSlots: SEEDANCE_FLASH_REFERENCE_SLOTS,
    resolutions: ["480p", "720p", "1080p"],
  },
};

/**
 * Vendor prefixes seen on the same underlying models. Stripped before lookup
 * so one registry entry covers BytePlus, Volcengine, and bare ids.
 */
/** Explicit `provider:` prefixes, stripped before anything else so that
 * `minimax:MiniMax-H3` and a bare `MiniMax-H3` resolve to the same registry
 * entry. Without this a prefixed id would miss the registry entirely and fall
 * through to the permissive fallback, which for a per-second model means a
 * $0.00 quote. */
const PROVIDER_PREFIX = /^(?:aisdk|ark|minimax):/u;
/**
 * The `<vendor>/` segment of a bridged id. Stripped so a family key stays a
 * plain model name, the same way the Seedance vendor prefixes are stripped:
 * `aisdk:google/veo-3.1-fast-generate-preview` -> `veo-3-1-fast`.
 */
const AISDK_VENDOR = /^[a-z0-9-]+\//u;
/** Upstream decorates ids with a lifecycle stage that is not part of the model. */
const AISDK_STAGE_SUFFIX = /-(?:generate|generate-preview|preview)$/u;
const VENDOR_PREFIXES = ["dreamina-", "doubao-", "dola-"] as const;
/** Trailing release stamp, e.g. `-260128`. */
const RELEASE_SUFFIX = /-\d{6,}$/u;

/** `Dreamina-Seedance-2.0-fast-260128` -> `seedance-2-0-fast`. */
export function normalizeModelId(modelId: string): string {
  const bare = modelId.trim().toLowerCase().replace(PROVIDER_PREFIX, "");
  // The stage suffix is stripped only from a BRIDGED id (one carrying a
  // `<vendor>/` segment). Applying it to every id would also eat the `-preview`
  // that is a genuine part of ids elsewhere in this repo, e.g. `lyria-3-pro-preview`.
  const bridged = AISDK_VENDOR.test(bare);
  let id = bare.replace(AISDK_VENDOR, "").replaceAll(".", "-");
  if (bridged) {
    id = id.replace(AISDK_STAGE_SUFFIX, "");
  }
  for (const prefix of VENDOR_PREFIXES) {
    if (id.startsWith(prefix)) {
      id = id.slice(prefix.length);
      break;
    }
  }
  return id.replace(RELEASE_SUFFIX, "");
}

/**
 * Permissive stand-in for an id the registry has never seen. Wide enough that
 * nothing it describes will reject a legitimate shot, and `known: false` makes
 * `validateShotAgainstModel` skip capability checks entirely.
 */
function fallbackCapabilities(modelId: string): ModelCapabilities {
  return {
    // The narrower authoring envelope of the two, deliberately. An unknown model
    // gets a PERMISSIVE capability envelope (`known: false` skips the checks
    // outright) but the CONSERVATIVE authoring one, because these two flags fail
    // in opposite directions: guessing `framesExcludeReferences: false` lets a
    // payload the API will reject go out and be billed, while guessing `true`
    // only produces a warning the author can read and ignore.
    ...SEEDANCE_20_AUTHORING,
    aspectRatios: ASPECT_RATIOS,
    audio: "optional",
    billing: {
      kind: "tokens",
      usdPerMTokenByResolution: {
        "1080p": DEAREST_KNOWN_USD_PER_MTOKEN,
        "480p": DEAREST_KNOWN_USD_PER_MTOKEN,
        "4k": DEAREST_KNOWN_USD_PER_MTOKEN,
        "720p": DEAREST_KNOWN_USD_PER_MTOKEN,
      },
    },
    confidence: "inferred",
    durations: {
      auto: true,
      kind: "range",
      max: Number.POSITIVE_INFINITY,
      min: 1,
    },
    family: normalizeModelId(modelId),
    fps: DEFAULT_FPS,
    id: modelId,
    known: false,
    limits: INDIVIDUAL_LIMITS,
    notes:
      "Unknown model id: capabilities are a permissive guess and the API is the authority. Cost is quoted at the dearest known rate.",
    provider: "ark",
    referenceSlots: {},
    resolutions: RESOLUTIONS,
  };
}

/** BytePlus ModelArk / Volcengine ids, regardless of family. */
function bytePlusVendorId(modelId: string): boolean {
  const bare = modelId.trim().toLowerCase().replace(PROVIDER_PREFIX, "");
  return VENDOR_PREFIXES.some((prefix) => bare.startsWith(prefix));
}

/** Capabilities for a model id. Never throws: an unknown id gets the fallback. */
export function lookupModel(modelId?: string): ModelCapabilities {
  if (!modelId) {
    return fallbackCapabilities("");
  }
  const family = normalizeModelId(modelId);
  const entry = MODEL_REGISTRY[family];
  if (!entry) {
    return fallbackCapabilities(modelId);
  }
  // The 2.5 and 2.6 families' canonical transport is Gateway (`provider: "aisdk"`), but
  // a dreamina-/doubao-/dola- id is still BytePlus ModelArk. Routing and
  // capabilities.provider have to agree, or `--dry-run` would quote a Gateway
  // film and `vs generate` would POST it to Ark.
  return {
    ...entry,
    family,
    id: modelId,
    known: true,
    ...(bytePlusVendorId(modelId) ? { provider: "ark" as const } : {}),
  };
}

export function isKnownModel(modelId: string): boolean {
  return normalizeModelId(modelId) in MODEL_REGISTRY;
}

/**
 * Rate limits for a model at a resolution. 4K's single-slot concurrency is the
 * one that bites: a `--concurrency 3` run of 4K shots just queues.
 */
export function modelRateLimits(
  modelId?: string,
  resolution?: Resolution
): RateLimits {
  const { limits } = lookupModel(modelId);
  const override = resolution ? limits.byResolution?.[resolution] : undefined;
  return override ?? { concurrency: limits.concurrency, rpm: limits.rpm };
}

/**
 * A rate for a resolution, falling back to the DEAREST listed rate rather than
 * to zero. Shared by both billing kinds, because both fail the same way: a
 * resolution nobody priced must over-quote, never silently cost nothing.
 */
function rateFor(
  table: Partial<Record<Resolution, number>>,
  resolution: Resolution,
  fallback: number
): number {
  const listed = table[resolution];
  if (listed !== undefined) {
    return listed;
  }
  const rates = Object.values(table).filter(
    (rate): rate is number => rate !== undefined
  );
  return rates.length > 0 ? Math.max(...rates) : fallback;
}

/**
 * USD per second of output for a per-second-billed model. Returns 0 for a
 * token-billed one, so callers must check `billing.kind` first — see
 * `usdForClip` in src/cost.ts, which is the only intended caller.
 */
export function usdPerSecond(
  capabilities: ModelCapabilities,
  resolution: Resolution
): number {
  if (capabilities.billing.kind !== "perSecond") {
    return 0;
  }
  return rateFor(
    capabilities.billing.usdPerSecondByResolution,
    resolution,
    // No published rate at any resolution is a registry bug, not a free clip.
    // Quote the dearest per-second rate this file knows about.
    DEAREST_KNOWN_USD_PER_SECOND
  );
}

/**
 * USD per 1M output tokens at a resolution. An unlisted resolution falls back
 * to the dearest listed rate rather than to zero, so an unpriced combination
 * over-quotes instead of silently costing nothing.
 */
export function usdPerMToken(
  capabilities: ModelCapabilities,
  resolution: Resolution,
  options?: { videoInput?: boolean }
): number {
  if (capabilities.billing.kind !== "tokens") {
    return 0;
  }
  const base = capabilities.billing.usdPerMTokenByResolution;
  const withVideo = options?.videoInput
    ? capabilities.billing.usdPerMTokenWithVideoInput
    : undefined;
  // Fall through PER RESOLUTION, not per table. Selecting the whole with-video
  // table first means a partial one (say 480p only) quotes the 480p rate for a
  // 1080p run, and an empty one `{}` survives `??` and collapses to the global
  // rate rather than this model's dearest. Both under-quote, in a function
  // whose whole job is to never do that.
  const listed = withVideo?.[resolution];
  if (listed !== undefined) {
    return listed;
  }
  return rateFor(base, resolution, DEAREST_KNOWN_USD_PER_MTOKEN);
}

export interface CapabilityProblem {
  field: "duration" | "resolution" | "ratio" | "audio" | "references";
  message: string;
  /** `warning` where the capability itself is a guess: report, do not block. */
  severity: "error" | "warning";
}

/** The subset of a Shot that capability checks look at. A `Shot` satisfies it. */
export interface ShotCapabilityInput {
  duration?: number;
  ratio?: AspectRatio;
  resolution?: Resolution;
  generateAudio?: boolean;
  references?: readonly { role: ReferenceRole }[];
}

function describeDurations(support: DurationSupport): string {
  return support.kind === "range"
    ? `${support.min}-${support.max}s${support.auto ? " (or -1 for auto)" : ""}`
    : `${support.values.join("s, ")}s`;
}

function durationProblem(
  duration: number,
  support: DurationSupport
): string | undefined {
  if (duration === DURATION_AUTO) {
    const autoOk =
      support.kind === "range"
        ? support.auto
        : support.values.includes(DURATION_AUTO);
    return autoOk
      ? undefined
      : "auto duration (-1) is not supported; set an explicit duration";
  }
  if (support.kind === "enum") {
    return support.values.includes(duration)
      ? undefined
      : `duration ${duration}s is not one of ${describeDurations(support)}`;
  }
  if (duration < support.min || duration > support.max) {
    return `duration ${duration}s is outside ${describeDurations(support)}`;
  }
  return undefined;
}

function ratioProblem(
  { ratio, references }: ShotCapabilityInput,
  capabilities: ModelCapabilities
): string | undefined {
  if (ratio === undefined) {
    return undefined;
  }
  if (!capabilities.aspectRatios.includes(ratio)) {
    return `ratio ${ratio} is not supported (supports ${capabilities.aspectRatios.join(", ")})`;
  }
  // ModelArk only: the AI SDK bridge omits an `adaptive` ratio from its request.
  if (
    ratio !== "adaptive" &&
    capabilities.framesRequireAdaptiveRatio &&
    capabilities.provider === "ark" &&
    references?.some(({ role }) => FRAME_ROLES.has(role))
  ) {
    return `a first_frame/last_frame shot must set ratio "adaptive", not ${ratio}; the output takes the frame's own shape`;
  }
  return undefined;
}

function referenceProblems(
  references: readonly { role: ReferenceRole }[],
  slots: ReferenceSlots
): string[] {
  const counts = new Map<string, number>();
  for (const reference of references) {
    counts.set(reference.role, (counts.get(reference.role) ?? 0) + 1);
  }
  const problems: string[] = [];
  for (const [role, count] of counts) {
    const allowed = slots[role];
    if (allowed === undefined) {
      problems.push(`does not accept \`${role}\` references`);
    } else if (count > allowed) {
      problems.push(
        `${count} \`${role}\` references, but at most ${allowed} is supported`
      );
    }
  }
  return problems;
}

/**
 * Pure capability check of a shot against its model. Returns problems, never
 * throws, and returns NOTHING for an unrecognised model: the alternative is
 * refusing to generate because this file has not been updated yet. The
 * hardcoded 4-30s envelope in src/types.ts is a schema-level ceiling; per-model
 * caps (e.g. 2.0's 4-15s, 2.5's 4-30s) are enforced here.
 */
export function validateShotAgainstModel(
  modelId: string | undefined,
  shot: ShotCapabilityInput
): CapabilityProblem[] {
  const capabilities = lookupModel(modelId);
  if (!capabilities.known) {
    return [];
  }
  const severity =
    capabilities.confidence === "documented" ? "error" : "warning";
  const label = capabilities.id || capabilities.family;
  const problems: CapabilityProblem[] = [];

  if (shot.duration !== undefined) {
    const message = durationProblem(shot.duration, capabilities.durations);
    if (message) {
      problems.push({
        field: "duration",
        message: `${label}: ${message}`,
        severity,
      });
    }
  }
  if (
    shot.resolution !== undefined &&
    !capabilities.resolutions.includes(shot.resolution)
  ) {
    problems.push({
      field: "resolution",
      message: `${label}: ${shot.resolution} is not supported (supports ${capabilities.resolutions.join(", ")})`,
      severity,
    });
  }
  const ratioMessage = ratioProblem(shot, capabilities);
  if (ratioMessage) {
    problems.push({
      field: "ratio",
      message: `${label}: ${ratioMessage}`,
      severity,
    });
  }
  if (shot.generateAudio === true && capabilities.audio === "none") {
    problems.push({
      field: "audio",
      message: `${label}: generates silent video; score the cut at stitch time instead`,
      severity,
    });
  }
  if (shot.generateAudio === false && capabilities.audio === "always") {
    problems.push({
      field: "audio",
      message: `${label}: always generates audio, so generate_audio: false is ignored`,
      severity: "warning",
    });
  }
  const slots = capabilities.referenceSlots;
  if (shot.references?.length && Object.keys(slots).length > 0) {
    for (const message of referenceProblems(shot.references, slots)) {
      problems.push({
        field: "references",
        message: `${label}: ${message}`,
        severity,
      });
    }
  }
  return problems;
}
