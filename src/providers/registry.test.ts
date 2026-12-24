import { describe, expect, it } from "vitest";

import { lookupModel, MODEL_IDS } from "../models.js";
import { resolveModelId } from "./registry.js";

/**
 * Routing is the one thing that fails silently and expensively: a model id sent
 * to the wrong backend does not read as a routing bug, it reads as a baffling
 * 4xx from a provider you were not trying to use.
 */
describe("resolveModelId", () => {
  it("routes a bare id through the registry", () => {
    expect(resolveModelId(MODEL_IDS.seedance20)).toEqual({
      modelId: MODEL_IDS.seedance20,
      provider: "ark",
    });
  });

  it("routes the Gateway Seedance spelling to the aisdk bridge", () => {
    expect(resolveModelId(MODEL_IDS.seedance25)).toEqual({
      modelId: MODEL_IDS.seedance25,
      provider: "aisdk",
    });
    expect(resolveModelId("bytedance/seedance-2.5")).toEqual({
      modelId: "bytedance/seedance-2.5",
      provider: "aisdk",
    });
  });

  it("keeps the BytePlus 2.5 id on Ark", () => {
    expect(resolveModelId(MODEL_IDS.seedance25Ark)).toEqual({
      modelId: MODEL_IDS.seedance25Ark,
      provider: "ark",
    });
  });

  it("sends a bare google/veo id through the Gateway catalog", () => {
    expect(resolveModelId("google/veo-3.1-fast-generate-preview")).toEqual({
      modelId: "google/veo-3.1-fast-generate-preview",
      provider: "aisdk",
    });
  });

  it("strips an explicit provider prefix from the wire id", () => {
    // The prefix is addressed to this CLI, not to the provider. Leaving it on
    // would send `ark:dreamina-...` as the model name and 400.
    expect(resolveModelId(`ark:${MODEL_IDS.seedance20}`)).toEqual({
      modelId: MODEL_IDS.seedance20,
      provider: "ark",
    });
  });

  it("lets an explicit prefix override what the registry would infer", () => {
    // The whole reason the prefix exists: an id this repo has never seen falls
    // back to Ark, so without a way to say otherwise it would be POSTed to
    // BytePlus.
    const unknown = "some-model-released-next-year";
    expect(resolveModelId(unknown).provider).toBe("ark");
    expect(resolveModelId(`aisdk:${unknown}`)).toEqual({
      modelId: unknown,
      provider: "aisdk",
    });
  });

  it("is case-insensitive about the prefix but not the id", () => {
    expect(resolveModelId("ARK:Dreamina-Seedance-2-0-260128")).toEqual({
      modelId: "Dreamina-Seedance-2-0-260128",
      provider: "ark",
    });
  });

  it("leaves an unrecognised prefix alone rather than guessing", () => {
    // A colon is likelier to be part of the id than a typo'd provider, so the
    // whole string goes to the registry untouched.
    const id = "vendor:some-model";
    expect(resolveModelId(id)).toEqual({ modelId: id, provider: "ark" });
  });

  it("resolves a prefixed id to the same capabilities as a bare one", () => {
    // `normalizeModelId` has to strip the prefix too. If it did not, a prefixed
    // id would miss its registry entry and be quoted on the permissive fallback.
    const bare = lookupModel(MODEL_IDS.seedance20);
    const prefixed = lookupModel(`ark:${MODEL_IDS.seedance20}`);
    expect(prefixed).toEqual({ ...bare, id: prefixed.id });
  });
});
