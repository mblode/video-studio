import { describe, expect, it } from "vitest";

import {
  isKnownModel,
  lookupModel,
  MODEL_IDS,
  MODEL_REGISTRY,
  modelRateLimits,
  normalizeModelId,
  usdPerMToken,
  validateShotAgainstModel,
} from "./models.js";

describe("normalizeModelId", () => {
  it("strips every observed vendor prefix and the release stamp", () => {
    // The same three models ship under four different prefixes, so nothing
    // downstream may key off one.
    expect(normalizeModelId("dreamina-seedance-2-0-260128")).toBe(
      "seedance-2-0"
    );
    expect(normalizeModelId("doubao-seedance-2-0-260128")).toBe("seedance-2-0");
    expect(normalizeModelId("seedance-1-5-pro-251215")).toBe(
      "seedance-1-5-pro"
    );
    expect(normalizeModelId("dreamina-seedance-2-0-fast-260128")).toBe(
      "seedance-2-0-fast"
    );
  });

  it("accepts the console's dotted, capitalised spelling", () => {
    expect(normalizeModelId("Dreamina-Seedance-2.0-fast")).toBe(
      "seedance-2-0-fast"
    );
  });

  it("normalises the AI Gateway Seedance 2.5 id onto the same family", () => {
    expect(normalizeModelId("bytedance/seedance-2.5")).toBe("seedance-2-5");
    expect(normalizeModelId("aisdk:bytedance/seedance-2.5")).toBe(
      "seedance-2-5"
    );
  });
});

describe("lookupModel", () => {
  it("resolves the same entry for the BytePlus and Volcengine ids", () => {
    const byteplus = lookupModel("dreamina-seedance-2-0-260128");
    const volcengine = lookupModel("doubao-seedance-2-0-260128");
    expect(byteplus.family).toBe(volcengine.family);
    expect(byteplus.known).toBe(true);
    expect(byteplus.resolutions).toContain("4k");
  });

  it("caps fast and mini at 720p", () => {
    expect(
      lookupModel("dreamina-seedance-2-0-fast-260128").resolutions
    ).toEqual(["480p", "720p"]);
    expect(
      lookupModel("dreamina-seedance-2-0-mini-260615").resolutions
    ).toEqual(["480p", "720p"]);
  });

  it("falls back permissively for an unknown id instead of throwing", () => {
    const unknown = lookupModel("seedance-9-9-ultra-991231");
    expect(unknown.known).toBe(false);
    expect(unknown.resolutions).toContain("4k");
    expect(unknown.durations).toMatchObject({ kind: "range", min: 1 });
    expect(isKnownModel("seedance-9-9-ultra-991231")).toBe(false);
  });

  it("falls back for an undefined id (no model configured)", () => {
    expect(lookupModel().known).toBe(false);
  });
});

describe("modelRateLimits", () => {
  it("applies the 4K throttle, which is a single concurrent task", () => {
    const model = "dreamina-seedance-2-0-260128";
    expect(modelRateLimits(model, "1080p")).toEqual({
      concurrency: 3,
      rpm: 180,
    });
    expect(modelRateLimits(model, "4k")).toEqual({ concurrency: 1, rpm: 15 });
  });
});

describe("usdPerMToken", () => {
  it("quotes the dearest known rate for an unpriced resolution", () => {
    // fast publishes no 4K rate because it cannot render 4K; quoting 0 would
    // make an impossible request look free.
    const fast = lookupModel("dreamina-seedance-2-0-fast-260128");
    expect(usdPerMToken(fast, "4k")).toBe(usdPerMToken(fast, "720p"));
  });

  it("prices fast below standard", () => {
    expect(
      usdPerMToken(lookupModel("dreamina-seedance-2-0-fast-260128"), "720p")
    ).toBeLessThan(
      usdPerMToken(lookupModel("dreamina-seedance-2-0-260128"), "720p")
    );
  });
});

describe("validateShotAgainstModel", () => {
  const standard = "dreamina-seedance-2-0-260128";

  it("passes a shot inside the model's envelope", () => {
    expect(
      validateShotAgainstModel(standard, {
        duration: 10,
        ratio: "16:9",
        references: [{ role: "first_frame" }],
        resolution: "720p",
      })
    ).toEqual([]);
  });

  it("rejects 1080p on the fast model and names what is supported", () => {
    const problems = validateShotAgainstModel(
      "dreamina-seedance-2-0-fast-260128",
      { resolution: "1080p" }
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]?.field).toBe("resolution");
    expect(problems[0]?.severity).toBe("error");
    expect(problems[0]?.message).toContain("480p, 720p");
  });

  it("flags a duration outside the model's range but allows -1 auto", () => {
    expect(validateShotAgainstModel(standard, { duration: 30 })).toMatchObject([
      { field: "duration" },
    ]);
    expect(validateShotAgainstModel(standard, { duration: 2 })).toHaveLength(1);
    expect(validateShotAgainstModel(standard, { duration: -1 })).toEqual([]);
  });

  it("flags too many references of one role", () => {
    const problems = validateShotAgainstModel(standard, {
      references: [{ role: "first_frame" }, { role: "first_frame" }],
    });
    expect(problems).toMatchObject([{ field: "references" }]);
  });

  it("flags a reference role the model does not publish", () => {
    const problems = validateShotAgainstModel(standard, {
      references: [{ role: "not_a_real_wire_role" }],
    });
    expect(problems[0]?.message).toContain("not_a_real_wire_role");
  });

  it("says nothing about an unknown model: the API is the authority", () => {
    // A user may configure a model released after this registry was written.
    // Refusing to generate because a config file is stale is the wrong answer.
    expect(
      validateShotAgainstModel("some-model-nobody-has-seen", {
        duration: 30,
        resolution: "4k",
      })
    ).toEqual([]);
  });

  it("downgrades problems to warnings where the capability is inferred", () => {
    const problems = validateShotAgainstModel("seedance-1-0-pro-250528", {
      resolution: "4k",
    });
    expect(problems).toMatchObject([
      { field: "resolution", severity: "warning" },
    ]);
  });

  it("publishes Seedance 2.5 reference slot ceilings", () => {
    expect(lookupModel("dreamina-seedance-2-5-260628").referenceSlots).toEqual({
      first_frame: 1,
      last_frame: 1,
      reference_audio: 10,
      reference_image: 30,
      reference_video: 10,
    });
  });

  it("resolves Seedance 2.5 with 4-30s, up to 4K, and three tasks below 4K", () => {
    const model = lookupModel("dreamina-seedance-2-5-260628");
    expect(model.known).toBe(true);
    expect(model.family).toBe("seedance-2-5");
    expect(model.provider).toBe("ark");
    expect(lookupModel(MODEL_IDS.seedance25).provider).toBe("aisdk");
    expect(model.confidence).toBe("inferred");
    expect(model.durations).toMatchObject({ auto: true, max: 30, min: 4 });
    expect(model.resolutions).toEqual(["480p", "720p", "1080p", "4k"]);
    expect(modelRateLimits(model.id, "720p")).toEqual({
      concurrency: 3,
      rpm: 180,
    });
    expect(modelRateLimits(model.id, "4k")).toEqual({
      concurrency: 1,
      rpm: 15,
    });
    expect(usdPerMToken(model, "720p")).toBe(10.7);
    expect(
      validateShotAgainstModel(model.id, { duration: 24, resolution: "720p" })
    ).toEqual([]);
    // 1080p, 4K and auto are all in 2.5's documented envelope (ModelArk
    // 1330310 and 1520757), so none is a capability problem. 2K is not.
    for (const resolution of ["1080p", "4k"] as const) {
      expect(validateShotAgainstModel(model.id, { resolution })).toEqual([]);
    }
    expect(validateShotAgainstModel(model.id, { duration: -1 })).toEqual([]);
    expect(
      validateShotAgainstModel(model.id, { resolution: "2k" })
    ).toMatchObject([{ field: "resolution", severity: "warning" }]);
  });

  it("refuses 480p on Seedance 2.6, which has none, and takes it on 2.6 Flash", () => {
    expect(
      validateShotAgainstModel(MODEL_IDS.seedance26, { resolution: "480p" })
    ).toMatchObject([{ field: "resolution", severity: "error" }]);
    expect(
      validateShotAgainstModel(MODEL_IDS.seedance26Flash, {
        duration: 30,
        resolution: "480p",
      })
    ).toEqual([]);
  });

  it("caps both Flash models at 10 images where 2.6 takes 30", () => {
    const references = Array.from({ length: 11 }, () => ({
      role: "reference_image",
    }));
    for (const id of [MODEL_IDS.seedance25Flash, MODEL_IDS.seedance26Flash]) {
      expect(validateShotAgainstModel(id, { references })).toMatchObject([
        { field: "references", severity: "error" },
      ]);
    }
    expect(
      validateShotAgainstModel(MODEL_IDS.seedance26, { references })
    ).toEqual([]);
  });

  it("wants an adaptive ratio on a 2.5 or 2.6 frame shot, and only there", () => {
    const frame = { references: [{ role: "first_frame" }] };
    expect(
      validateShotAgainstModel(MODEL_IDS.seedance26, {
        ...frame,
        ratio: "16:9",
      })
    ).toMatchObject([{ field: "ratio", severity: "error" }]);
    expect(
      validateShotAgainstModel(MODEL_IDS.seedance25Ark, {
        ...frame,
        ratio: "16:9",
      })
    ).toMatchObject([{ field: "ratio", severity: "warning" }]);
    expect(
      validateShotAgainstModel(MODEL_IDS.seedance26, {
        ...frame,
        ratio: "adaptive",
      })
    ).toEqual([]);
    expect(
      validateShotAgainstModel(MODEL_IDS.seedance26, {
        ratio: "16:9",
        references: [{ role: "reference_image" }],
      })
    ).toEqual([]);
    expect(
      validateShotAgainstModel(standard, { ...frame, ratio: "16:9" })
    ).toEqual([]);
  });
});

describe("Seedance 2.5 dual billing rate", () => {
  const model = lookupModel("dreamina-seedance-2-5-260628");

  it("quotes the without-video rate by default", () => {
    expect(usdPerMToken(model, "720p")).toBe(10.7);
  });

  it("quotes the cheaper rate only when video input is bound", () => {
    expect(usdPerMToken(model, "720p", { videoInput: true })).toBe(6.4);
  });

  it("leaves models with no with-video table on their single rate", () => {
    // 2.0-fast publishes one rate, unlike 2.0 and 2.0-mini which both have a
    // cheaper with-video tier.
    const fast = lookupModel("dreamina-seedance-2-0-fast-260128");
    expect(usdPerMToken(fast, "720p", { videoInput: true })).toBe(
      usdPerMToken(fast, "720p")
    );
  });

  it("gives Seedance 2.0 its own cheaper with-video rate", () => {
    const model20 = lookupModel("dreamina-seedance-2-0-260128");
    expect(usdPerMToken(model20, "720p")).toBe(7);
    expect(usdPerMToken(model20, "720p", { videoInput: true })).toBe(4.3);
  });
});

const partialRateModel = (): ModelCapabilities => ({
  ...lookupModel("dreamina-seedance-2-5-260628"),
  billing: {
    kind: "tokens",
    usdPerMTokenByResolution: { "1080p": 20, "480p": 10 },
    usdPerMTokenWithVideoInput: { "480p": 6.4 },
  },
});

describe("with-video rate falls through per resolution", () => {
  it("uses the base rate for a resolution the with-video table omits", () => {
    // Selecting the whole with-video table first would quote 6.4 for 1080p.
    expect(
      usdPerMToken(partialRateModel(), "1080p", { videoInput: true })
    ).toBe(20);
    expect(usdPerMToken(partialRateModel(), "480p", { videoInput: true })).toBe(
      6.4
    );
  });

  it("falls back to the model's dearest base rate, not the global one", () => {
    const empty: ModelCapabilities = {
      ...partialRateModel(),
      billing: {
        kind: "tokens",
        usdPerMTokenByResolution: { "480p": 10 },
        usdPerMTokenWithVideoInput: {},
      },
    };
    expect(usdPerMToken(empty, "720p", { videoInput: true })).toBe(10);
  });
});

describe("authoring limits are capability data, not model names", () => {
  // These four behaviours used to hang off an `isSeedance25()` family-string
  // predicate in src/shots.ts. The point of the flags is that a new model
  // declares what it can do instead of being added to four `if`s, so these
  // tests read the flags rather than asserting which model has them.
  it("keeps frame and reference modes apart on every Seedance", () => {
    for (const id of [
      MODEL_IDS.seedance20,
      MODEL_IDS.seedance25,
      MODEL_IDS.seedance25Flash,
      MODEL_IDS.seedance26,
      MODEL_IDS.seedance26Flash,
    ]) {
      expect(lookupModel(id).framesExcludeReferences, id).toBe(true);
    }
  });

  it("permits inlined local video/audio only where the model accepts it", () => {
    expect(lookupModel(MODEL_IDS.seedance25).inlineAudioRefs).toBe(true);
    expect(lookupModel(MODEL_IDS.seedance20).inlineAudioRefs).toBe(false);
  });

  it("raises the soft reference and prompt budgets on 2.5", () => {
    const v25 = lookupModel(MODEL_IDS.seedance25);
    const v20 = lookupModel(MODEL_IDS.seedance20);
    expect(v25.softReferenceLimit).toBeGreaterThan(v20.softReferenceLimit);
    expect(v25.promptWordLimit).toBeGreaterThan(v20.promptWordLimit);
  });

  it("expects ordinal binding only where the idiom is used", () => {
    expect(lookupModel(MODEL_IDS.seedance25).ordinalBindingIdiom).toBe(true);
    expect(lookupModel(MODEL_IDS.seedance20).ordinalBindingIdiom).toBe(false);
  });

  it("gives an unknown model the CONSERVATIVE authoring envelope", () => {
    // Capabilities fall back permissively (an unknown model must not be
    // refused), but these two flags fail the other way: guessing that frame and
    // reference modes compose lets a payload the API will reject go out and be
    // billed, while guessing that they do not costs at most a warning.
    const unknown = lookupModel("some-model-released-next-year");
    expect(unknown.known).toBe(false);
    expect(unknown.framesExcludeReferences).toBe(true);
    expect(unknown.inlineAudioRefs).toBe(false);
  });

  it("routes every registered model to a declared provider", () => {
    for (const family of Object.keys(MODEL_REGISTRY)) {
      expect(lookupModel(family).provider).toBeDefined();
    }
  });
});

/**
 * The rate table and the resolution list describe the same model from two
 * directions, so they have to agree. A resolution with no rate quotes the
 * dearest listed one, which is safe but wrong; a rate for a resolution the
 * model does not accept is a rate nobody will ever be billed, which means it
 * went unreviewed. Both are how a stale entry hides.
 *
 * This is the analogue of ComfyUI validating a price badge's `depends_on`
 * against real input ids at schema-build time. It is also what would have
 * caught `seedance-2-0` advertising 768p and 2k, which belong to MiniMax H3.
 */
const rates = (billing: (typeof MODEL_REGISTRY)[string]["billing"]) =>
  billing.kind === "tokens"
    ? billing.usdPerMTokenByResolution
    : billing.usdPerSecondByResolution;

describe("registry rate tables", () => {
  it.each(Object.keys(MODEL_REGISTRY))(
    "%s prices exactly the resolutions it accepts",
    (family) => {
      const entry = MODEL_REGISTRY[family];
      if (!entry) {
        throw new Error(`no registry entry for ${family}`);
      }
      expect(Object.keys(rates(entry.billing)).toSorted()).toEqual(
        [...entry.resolutions].toSorted()
      );
    }
  );

  it.each(Object.keys(MODEL_REGISTRY))(
    "%s prices nothing at zero",
    (family) => {
      const entry = MODEL_REGISTRY[family];
      if (!entry) {
        throw new Error(`no registry entry for ${family}`);
      }
      for (const rate of Object.values(rates(entry.billing))) {
        expect(rate).toBeGreaterThan(0);
      }
    }
  );

  it("keeps the cheaper with-video rates strictly below the base rates", () => {
    for (const [family, entry] of Object.entries(MODEL_REGISTRY)) {
      if (entry.billing.kind !== "tokens") {
        continue;
      }
      const { usdPerMTokenByResolution: base, usdPerMTokenWithVideoInput } =
        entry.billing;
      for (const [resolution, rate] of Object.entries(
        usdPerMTokenWithVideoInput ?? {}
      )) {
        expect(rate, `${family} ${resolution} with video input`).toBeLessThan(
          base[resolution as keyof typeof base] ?? 0
        );
      }
    }
  });
});

describe("Seedance 2.5 and 2.6 list prices", () => {
  // USD per 1M tokens, without then with video input, off the ModelArk pricing
  // page. 2.6 Flash is the list price, not the launch discount.
  it.each([
    [MODEL_IDS.seedance25Ark, "480p", 10.7, 6.4],
    [MODEL_IDS.seedance25Ark, "720p", 10.7, 6.4],
    [MODEL_IDS.seedance25Ark, "1080p", 11.7, 7],
    [MODEL_IDS.seedance25Ark, "4k", 4.7, 2.9],
    [MODEL_IDS.seedance25Flash, "480p", 7, 4.3],
    [MODEL_IDS.seedance25Flash, "720p", 7, 4.3],
    [MODEL_IDS.seedance26, "720p", 11.7, 7],
    [MODEL_IDS.seedance26, "1080p", 12.8, 7.7],
    [MODEL_IDS.seedance26, "4k", 5.2, 3.2],
    [MODEL_IDS.seedance26Flash, "480p", 5.2, 3.2],
    [MODEL_IDS.seedance26Flash, "720p", 4.7, 2.8],
    [MODEL_IDS.seedance26Flash, "1080p", 4.2, 2.5],
  ] as const)("%s at %s", (id, resolution, base, withVideo) => {
    const model = lookupModel(id);
    expect(usdPerMToken(model, resolution)).toBe(base);
    expect(usdPerMToken(model, resolution, { videoInput: true })).toBe(
      withVideo
    );
  });

  it("quotes an unknown model at the dearest rate in the registry", () => {
    const dearest = Math.max(
      ...Object.values(MODEL_REGISTRY).flatMap(({ billing }) =>
        billing.kind === "tokens" ? Object.values(rates(billing)) : []
      )
    );
    expect(usdPerMToken(lookupModel("seedance-9-9"), "720p")).toBe(dearest);
  });
});

describe("Seedance 2.0 rates", () => {
  // The published range is $3.5-$7.7 without video input and $2.1-$4.7 with it.
  // Pinning the endpoints is what keeps the recovered per-resolution breakdown
  // honest against the only numbers BytePlus actually publishes.
  it("spans exactly the range BytePlus publishes", () => {
    const withoutVideo = [
      usdPerMToken(lookupModel(MODEL_IDS.seedance20Mini), "720p"),
      usdPerMToken(lookupModel(MODEL_IDS.seedance20), "1080p"),
    ];
    expect(withoutVideo).toEqual([3.5, 7.7]);
  });

  it("prices 4K BELOW 1080p per token, which is the 4K trap", () => {
    // Lower per-token rate, ~4x the tokens. A flat rate cannot express this.
    expect(usdPerMToken(lookupModel(MODEL_IDS.seedance20), "4k")).toBeLessThan(
      usdPerMToken(lookupModel(MODEL_IDS.seedance20), "1080p")
    );
  });

  it("prices mini below fast below standard at the same resolution", () => {
    expect(
      usdPerMToken(lookupModel(MODEL_IDS.seedance20Mini), "720p")
    ).toBeLessThan(usdPerMToken(lookupModel(MODEL_IDS.seedance20Fast), "720p"));
    expect(
      usdPerMToken(lookupModel(MODEL_IDS.seedance20Fast), "720p")
    ).toBeLessThan(usdPerMToken(lookupModel(MODEL_IDS.seedance20), "720p"));
  });
});
