import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import * as prompts from "@clack/prompts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clipTokens } from "../cost.js";
import { loadManifest } from "../manifest.js";
import type * as ManifestModule from "../manifest.js";
import { DEFAULT_VIDEO_MODEL, lookupModel, MODEL_IDS } from "../models.js";
import type { PollOptions } from "../poll.js";
import { createArk } from "../providers/ark.js";
import { loadShotsFile } from "../shots.js";
import type { VideoModelV4 } from "../spec/video-model.js";
import { storyHash } from "../story-lock.js";
import { DEFAULT_RESOLUTION } from "../types.js";
import type { ArkTask, CreateTaskRequest, ManifestEntry } from "../types.js";
import * as context from "./context.js";
import type { GenerateOptions } from "./generate.js";
import { runGenerate } from "./generate.js";
import type * as OutputModule from "./output.js";

vi.mock(import("@clack/prompts"), async (load) => ({
  ...(await load()),
  confirm: vi.fn(),
}));

vi.mock("../download.js", () => ({
  downloadFile: vi.fn(async (_url: string, outputPath: string) => {
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, "video");
  }),
  writeVideoFile: vi.fn(async (_data: Uint8Array, outputPath: string) => {
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, "video");
  }),
}));

const manifestFailures = vi.hoisted(() => ({ save: false }));

vi.mock("../manifest.js", async (importOriginal) => {
  const actual = await importOriginal<typeof ManifestModule>();
  return {
    ...actual,
    saveManifest: async (...args: Parameters<typeof actual.saveManifest>) => {
      if (manifestFailures.save) {
        throw new Error("manifest write failed");
      }
      return await actual.saveManifest(...args);
    },
  };
});

/**
 * Capture what the command reports instead of spying on the process streams:
 * `emit` picks its branch from whether stdout is a terminal, which a test has
 * no business depending on. The human branch is always run here so both the
 * structured payload and the lines an operator reads are assertable.
 */
const reported = vi.hoisted(() => ({
  lines: [] as string[],
  payloads: [] as unknown[],
}));

vi.mock("./output.js", async (importOriginal) => {
  const actual = await importOriginal<typeof OutputModule>();
  const record = (text: string) => {
    reported.lines.push(text);
  };
  return {
    ...actual,
    emit: (payload: unknown, human: () => void) => {
      reported.payloads.push(payload);
      human();
    },
    fail: record,
    heading: record,
    line: record,
    note: record,
    ok: record,
    warn: record,
  };
});

interface RunCost {
  actualTokens: number;
  actualUsd: number;
  estimatedTokens: number;
  estimatedUsd: number;
  message: string;
  shots: number;
  withinTolerance: boolean;
}

function lastPayload(): { cost?: RunCost } {
  return reported.payloads.at(-1) as { cost?: RunCost };
}

const MODEL_ID = "dreamina-seedance-2-0-260128";
/**
 * A `VideoModelV4` that spends nothing. The wire translation is the REAL Ark
 * one, so assertions about what was submitted stay assertions about what would
 * actually be submitted; only the network is faked.
 */
function fakeClient(
  failTaskIds: string[] = [],
  completionTokens?: number,
  modelId: string = MODEL_ID
): VideoModelV4 {
  let n = 0;
  const fail = new Set(failTaskIds);
  const real = createArk({
    apiKey: "test-key",
    baseUrl: "https://example.invalid",
  }).videoModel(modelId);
  return {
    capabilities: lookupModel(modelId),
    doStart: vi.fn((): Promise<ArkTask> => {
      n += 1;
      return Promise.resolve({ id: `task-${n}`, status: "queued" });
    }),
    doStatus: vi.fn(),
    modelId,
    pollTask: vi.fn(
      async (id: string, pollOpts: PollOptions): Promise<ArkTask> => {
        const status: ArkTask["status"] = fail.has(id) ? "failed" : "succeeded";
        const billed =
          status === "succeeded" && completionTokens !== undefined
            ? {
                usage: {
                  completion_tokens: completionTokens,
                  total_tokens: completionTokens,
                },
              }
            : {};
        const task: ArkTask = {
          content:
            status === "succeeded"
              ? { video_url: `https://x/${id}.mp4` }
              : undefined,
          id,
          status,
          ...billed,
        };
        await pollOpts.onUpdate?.(task);
        return task;
      }
    ),
    provider: "ark",
    specificationVersion: "v4",
    toRequestBody: real.toRequestBody.bind(real),
  } as unknown as VideoModelV4;
}

function opts(overrides?: Partial<GenerateOptions>): GenerateOptions {
  return {
    concurrency: 2,
    download: true,
    dryRun: false,
    force: false,
    pollInterval: 0,
    timeout: 1,
    wait: true,
    yes: true,
    ...overrides,
  };
}

async function scaffold(
  shots: unknown[],
  entries?: Record<string, Partial<ManifestEntry>>
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "vs-gen-"));
  const shotsPath = join(dir, "shots.json");
  // Pinned to MODEL_ID rather than left to the default, so the film and
  // `fakeClient` always agree about which model is being exercised. The CLI
  // default is 2.5; these tests are about 2.0's envelope.
  await writeFile(
    shotsPath,
    JSON.stringify({ film: { model: MODEL_ID, title: "T" }, shots })
  );
  if (entries) {
    await writeFile(
      join(dir, "tasks.json"),
      JSON.stringify({ entries, shotsFile: shotsPath, version: 1 })
    );
  }
  return shotsPath;
}

/** One shot on the film defaults, one overriding them, and no resolution anywhere. */
async function scaffoldMixed(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "vs-gen-"));
  const shotsPath = join(dir, "shots.json");
  await writeFile(
    shotsPath,
    JSON.stringify({
      film: { defaults: { duration: 10, ratio: "9:16" }, title: "T" },
      shots: [
        { id: "inherits", prompt: "p" },
        { duration: 6, id: "overrides", prompt: "p", ratio: "1:1" },
      ],
    })
  );
  return shotsPath;
}

function entry(overrides: Partial<ManifestEntry>): ManifestEntry {
  return {
    attempts: 1,
    params: {
      duration: 5,
      generateAudio: true,
      model: MODEL_ID,
      provider: "ark",
      ratio: "16:9",
      watermark: false,
    },
    shotId: "x",
    status: "submitted",
    submittedAt: "2026-01-01T00:00:00.000Z",
    taskId: "task-old",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("runGenerate", () => {
  beforeEach(() => {
    manifestFailures.save = false;
    reported.lines.length = 0;
    reported.payloads.length = 0;
  });

  afterEach(() => {
    process.exitCode = undefined;
  });

  it("submits, polls, and downloads each shot (happy path)", async () => {
    const shotsPath = await scaffold([
      { id: "a", prompt: "p" },
      { id: "b", prompt: "p" },
    ]);
    const client = fakeClient();
    await runGenerate(shotsPath, opts(), { client });

    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a?.status).toBe("downloaded");
    expect(manifest.entries.b?.status).toBe("downloaded");
    expect(manifest.entries.a?.outputPath).toBe("output/clips/a/v001.mp4");
    expect(client.doStart).toHaveBeenCalledTimes(2);
  });

  /**
   * The window between "the POST left" and "the id landed in the manifest" is
   * the only place a paid task can be orphaned, because `isInFlight` has no id
   * to re-attach to. These pin both halves of the guard.
   */
  it("records the attempt before it spends, so a dead submit leaves a trace", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    const client = fakeClient();
    (client.doStart as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("socket hang up")
    );

    await runGenerate(shotsPath, opts(), { client });

    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a).toMatchObject({
      params: {
        model: MODEL_ID,
        provider: "ark",
      },
      status: "submitted",
      taskId: "",
    });
    // The payload hash is what identifies the orphan at the provider.
    expect(manifest.entries.a?.payloadHash).toEqual(expect.any(String));
  });

  /** The real Ark adapter and request policy, over a network that answers once. */
  function arkAnswering(answer: () => Promise<Response>): VideoModelV4 {
    return createArk({
      apiKey: "test-key",
      baseUrl: "https://example.invalid",
      fetchImpl: vi.fn(answer) as unknown as typeof fetch,
    }).videoModel(MODEL_ID);
  }

  it.each([400, 401, 403, 404, 422])(
    "closes a submit refused with HTTP %i, so the next run needs no --force",
    async (status) => {
      const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
      await runGenerate(shotsPath, opts(), {
        client: arkAnswering(() =>
          Promise.resolve(new Response("mixed reference modes", { status }))
        ),
      });

      expect(process.exitCode).toBe(1);
      const refused = await loadManifest(shotsPath);
      expect(refused.entries.a).toMatchObject({ status: "failed", taskId: "" });
      expect(refused.entries.a?.error).toContain("mixed reference modes");

      const retry = fakeClient();
      await runGenerate(shotsPath, opts(), { client: retry });
      expect(retry.doStart).toHaveBeenCalledTimes(1);
      const manifest = await loadManifest(shotsPath);
      expect(manifest.entries.a?.status).toBe("downloaded");
      expect(manifest.entries.a?.versions?.map((v) => v.status)).toEqual([
        "failed",
        "downloaded",
      ]);
    }
  );

  it.each([
    [
      "a request timeout",
      () => Promise.resolve(new Response("", { status: 408 })),
    ],
    ["a conflict", () => Promise.resolve(new Response("", { status: 409 }))],
    [
      "a gateway error",
      () => Promise.resolve(new Response("", { status: 502 })),
    ],
    [
      "a dropped socket",
      () => Promise.reject(new TypeError("fetch failed", { cause: "reset" })),
    ],
    [
      "an unreadable success",
      () => Promise.resolve(new Response("<html>", { status: 200 })),
    ],
  ])("still refuses to pay twice after %s", async (_what, answer) => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    await runGenerate(shotsPath, opts(), { client: arkAnswering(answer) });
    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a).toMatchObject({
      status: "submitted",
      taskId: "",
    });

    const retry = fakeClient();
    await expect(
      runGenerate(shotsPath, opts(), { client: retry })
    ).rejects.toMatchObject({ code: "task_uncertain" });
    expect(retry.doStart).not.toHaveBeenCalled();
  });

  it("keeps the selected take when a retake is refused", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    await runGenerate(shotsPath, opts(), { client: fakeClient() });
    await runGenerate(shotsPath, opts({ force: true }), {
      client: arkAnswering(() =>
        Promise.resolve(new Response("no", { status: 400 }))
      ),
    });

    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a?.selectedVersion).toBe(1);
    expect(manifest.entries.a?.outputPath).toBe("output/clips/a/v001.mp4");
    expect(manifest.entries.a?.versions?.at(-1)?.status).toBe("failed");
  });

  it("makes zero paid calls when persisting intent fails", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    const client = fakeClient();
    manifestFailures.save = true;

    await runGenerate(shotsPath, opts(), { client });

    expect(client.doStart).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it("does not mutate the manifest when a required credential is missing", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    const previousCwd = process.cwd();
    const previousKey = process.env.ARK_API_KEY;
    delete process.env.ARK_API_KEY;
    process.chdir(dirname(shotsPath));
    try {
      await expect(runGenerate(shotsPath, opts())).rejects.toMatchObject({
        code: "missing_credential",
      });
      expect(existsSync(join(dirname(shotsPath), "tasks.json"))).toBe(false);
    } finally {
      process.chdir(previousCwd);
      if (previousKey === undefined) {
        delete process.env.ARK_API_KEY;
      } else {
        process.env.ARK_API_KEY = previousKey;
      }
    }
  });

  it("refuses to resubmit a shot whose task id was never returned", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }], {
      a: entry({ shotId: "a", status: "submitted", taskId: "" }),
    });
    const client = fakeClient();

    await expect(
      runGenerate(shotsPath, opts(), { client })
    ).rejects.toMatchObject({ code: "task_uncertain" });
    expect(client.doStart).not.toHaveBeenCalled();
  });

  it("does not hide an unresolved retake behind its selected completed take", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    await runGenerate(shotsPath, opts(), { client: fakeClient() });

    const failedRetake = fakeClient();
    (failedRetake.doStart as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("socket hang up")
    );
    await runGenerate(shotsPath, opts({ force: true }), {
      client: failedRetake,
    });

    const restartedClient = fakeClient();
    await expect(
      runGenerate(shotsPath, opts(), { client: restartedClient })
    ).rejects.toMatchObject({ code: "task_uncertain" });
    expect(restartedClient.doStart).not.toHaveBeenCalled();
    expect(restartedClient.pollTask).not.toHaveBeenCalled();

    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a?.selectedVersion).toBe(1);
    expect(manifest.entries.a?.outputPath).toBe("output/clips/a/v001.mp4");
    expect(manifest.entries.a?.versions?.at(-1)).toMatchObject({
      params: { model: MODEL_ID, provider: "ark" },
      status: "submitted",
      taskId: "",
      version: 2,
    });
  });

  it("submits again under --force, which is the operator saying they checked", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }], {
      a: entry({ shotId: "a", status: "submitted", taskId: "" }),
    });
    const client = fakeClient();

    await runGenerate(shotsPath, opts({ force: true }), { client });

    expect(client.doStart).toHaveBeenCalledTimes(1);
    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a?.status).toBe("downloaded");
  });

  it("warns before --force pays twice, rather than waiving it silently", async () => {
    // `--force` is habitually passed for its ordinary meaning (retake a
    // finished shot). Waiving a possible double charge has to be visible.
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }], {
      a: entry({ shotId: "a", status: "submitted", taskId: "" }),
    });

    await runGenerate(shotsPath, opts({ force: true }), {
      client: fakeClient(),
    });

    expect(reported.lines.join("\n")).toContain("twice");
  });

  it("fills in the pre-written revision rather than duplicating it", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    const client = fakeClient();
    await runGenerate(shotsPath, opts(), { client });

    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a?.versions).toHaveLength(1);
    expect(manifest.entries.a?.attempts).toBe(1);
    expect(manifest.entries.a?.versions?.[0]?.taskId).toBe("task-1");
  });

  it("skips a shot already downloaded on disk", async () => {
    const shotsPath = await scaffold(
      [
        { id: "a", prompt: "p" },
        { id: "b", prompt: "p" },
      ],
      {
        a: entry({
          outputPath: "output/a.mp4",
          shotId: "a",
          status: "downloaded",
        }),
      }
    );
    // create the on-disk clip so isComplete(a) is true
    await mkdir(join(dirname(shotsPath), "output"), { recursive: true });
    await writeFile(join(dirname(shotsPath), "output", "a.mp4"), "video");

    const client = fakeClient();
    await runGenerate(shotsPath, opts(), { client });

    // only b is submitted; a was skipped
    expect(client.doStart).toHaveBeenCalledTimes(1);
    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.b?.status).toBe("downloaded");
  });

  it("re-attaches an in-flight shot instead of re-submitting", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }], {
      a: entry({ shotId: "a", status: "running", taskId: "task-live" }),
    });
    const client = fakeClient();
    await runGenerate(shotsPath, opts(), { client });

    expect(client.doStart).not.toHaveBeenCalled();
    expect(client.pollTask).toHaveBeenCalledWith(
      "task-live",
      expect.anything()
    );
    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a?.status).toBe("downloaded");
  });

  it("collects a paid take whose file never arrived instead of buying another", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }], {
      a: entry({ shotId: "a", status: "succeeded", taskId: "task-paid" }),
    });
    const client = fakeClient();
    await runGenerate(shotsPath, opts(), { client });

    expect(client.doStart).not.toHaveBeenCalled();
    expect(client.pollTask).toHaveBeenCalledWith(
      "task-paid",
      expect.anything()
    );
    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a).toMatchObject({
      attempts: 1,
      status: "downloaded",
      taskId: "task-paid",
    });
  });

  it("buys a new take under --force when the last one was never downloaded", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }], {
      a: entry({ shotId: "a", status: "succeeded", taskId: "task-paid" }),
    });
    const client = fakeClient();
    await runGenerate(shotsPath, opts({ force: true }), { client });

    expect(client.doStart).toHaveBeenCalledTimes(1);
  });

  it("resumes a known task with its recorded model after the film model changes", async () => {
    const recordedModel = "dreamina-seedance-2-5-260628";
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }], {
      a: entry({
        params: {
          duration: 24,
          generateAudio: true,
          model: recordedModel,
          provider: "ark",
          ratio: "16:9",
          watermark: false,
        },
        shotId: "a",
        status: "running",
        taskId: "task-original",
      }),
    });
    await writeFile(
      shotsPath,
      JSON.stringify({
        film: { model: MODEL_ID, title: "T" },
        // Invalid for the newly selected 2.0 model, but irrelevant to polling
        // the already-paid 2.5 task.
        shots: [{ duration: 24, id: "a", prompt: "p" }],
      })
    );
    const recordedClient = fakeClient([], undefined, recordedModel);

    await runGenerate(shotsPath, opts(), { client: recordedClient });

    expect(recordedClient.doStart).not.toHaveBeenCalled();
    expect(recordedClient.pollTask).toHaveBeenCalledWith(
      "task-original",
      expect.anything()
    );
  });

  it("fails closed for a legacy in-flight task with no provider identity", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }], {
      a: entry({
        params: undefined,
        shotId: "a",
        status: "running",
        taskId: "task-legacy",
      }),
    });
    const client = fakeClient();

    await expect(
      runGenerate(shotsPath, opts(), { client })
    ).rejects.toMatchObject({ code: "task_uncertain" });
    expect(client.doStart).not.toHaveBeenCalled();
    expect(client.pollTask).not.toHaveBeenCalled();
  });

  it("does not borrow top-level identity when the latest v2 attempt is ambiguous", async () => {
    const base = entry({
      shotId: "a",
      status: "running",
      taskId: "task-latest",
    });
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }], {
      a: {
        ...base,
        versions: [
          {
            status: "running",
            submittedAt: base.submittedAt,
            taskId: "task-latest",
            updatedAt: base.updatedAt,
            version: 1,
          },
        ],
      },
    });
    const client = fakeClient();

    await expect(
      runGenerate(shotsPath, opts(), { client })
    ).rejects.toMatchObject({ code: "task_uncertain" });
    expect(client.pollTask).not.toHaveBeenCalled();
  });

  it("refuses a mismatched injected model before starting a paid task", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    const client = fakeClient([], undefined, "dreamina-seedance-2-5-260628");

    await expect(
      runGenerate(shotsPath, opts(), { client })
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(client.doStart).not.toHaveBeenCalled();
  });

  it("dry-run neither writes a manifest nor starts or polls a task", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    const client = fakeClient();

    await runGenerate(shotsPath, opts({ dryRun: true }), { client });

    expect(client.doStart).not.toHaveBeenCalled();
    expect(client.pollTask).not.toHaveBeenCalled();
    expect(existsSync(join(dirname(shotsPath), "tasks.json"))).toBe(false);
  });

  it("never duplicates an in-flight task, even when --force is passed", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }], {
      a: entry({ shotId: "a", status: "running", taskId: "task-live" }),
    });
    const client = fakeClient();
    await runGenerate(shotsPath, opts({ force: true }), { client });

    expect(client.doStart).not.toHaveBeenCalled();
    expect(client.pollTask).toHaveBeenCalledWith(
      "task-live",
      expect.anything()
    );
    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a?.attempts).toBe(1);
  });

  it("fails fast instead of hanging when the cost prompt has no TTY", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    const client = fakeClient();
    // @clack/prompts never resolves on a non-TTY stdin, so an unguarded
    // confirm() wedges every agent and CI run forever.
    const failure = await runGenerate(shotsPath, opts({ yes: false }), {
      client,
    }).catch((error: unknown) => error);

    expect((failure as Error & { code?: string }).code).toBe("not_interactive");
    expect((failure as Error & { hint?: string }).hint).toContain("--yes");
    expect(client.doStart).not.toHaveBeenCalled();
  });

  it("lists the valid ids when --shot names an unknown shot", async () => {
    const shotsPath = await scaffold([
      { id: "a", prompt: "p" },
      { id: "b", prompt: "p" },
    ]);
    const failure = await runGenerate(shotsPath, opts({ shot: ["nope"] }), {
      client: fakeClient(),
    }).catch((error: unknown) => error);

    expect((failure as Error & { code?: string }).code).toBe("unknown_id");
    expect((failure as Error & { hint?: string }).hint).toContain("a, b");
  });

  it("refuses a 24s shot on Seedance 2.0 even though the schema allows 30", async () => {
    // `scaffold` pins 2.0; the CLI default is 2.5, which accepts 24s.
    const shotsPath = await scaffold([{ duration: 24, id: "a", prompt: "p" }]);
    const failure = await runGenerate(shotsPath, opts({ dryRun: true }), {
      client: fakeClient(),
    }).catch((error: unknown) => error);

    expect((failure as Error & { code?: string }).code).toBe("invalid_input");
    expect(String(failure)).toMatch(/duration 24s/u);
  });

  it("accepts a 24s shot on Seedance 2.5 in dry-run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vs-gen-"));
    const shotsPath = join(dir, "shots.json");
    const model = "dreamina-seedance-2-5-260628";
    await writeFile(
      shotsPath,
      JSON.stringify({
        film: { model, title: "T" },
        shots: [{ duration: 24, id: "a", prompt: "p" }],
      })
    );
    await runGenerate(shotsPath, opts({ dryRun: true }), {
      client: fakeClient([], undefined, model),
    });

    const payload = reported.payloads.at(-1) as {
      dryRun?: boolean;
      payloads?: { payload: { duration: number; model: string } }[];
    };
    expect(payload.dryRun).toBe(true);
    expect(payload.payloads?.[0]?.payload.duration).toBe(24);
    expect(payload.payloads?.[0]?.payload.model).toBe(model);
  });

  it("records the resolution actually sent, not a guessed default", async () => {
    const shotsPath = await scaffold([
      { id: "unset", prompt: "p" },
      { id: "set", prompt: "p", resolution: "720p" },
    ]);
    await runGenerate(shotsPath, opts(), { client: fakeClient() });

    const manifest = await loadManifest(shotsPath);
    // Nothing set a resolution, so nothing was sent: the audit trail says the
    // API chose, rather than claiming we asked for 1080p.
    expect(manifest.entries.unset?.params?.resolution).toBeUndefined();
    expect(manifest.entries.set?.params?.resolution).toBe("720p");
  });

  it("persists the billed tokens and keeps them through the download", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    await runGenerate(shotsPath, opts(), {
      client: fakeClient([], 400_000),
    });

    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a?.status).toBe("downloaded");
    expect(manifest.entries.a?.tokensUsed).toBe(400_000);
  });

  it("reconciles the bill against the estimate after a run", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    await runGenerate(shotsPath, opts(), { client: fakeClient([], 400_000) });

    const { cost } = lastPayload();
    expect(cost?.shots).toBe(1);
    expect(cost?.actualTokens).toBe(400_000);
    expect(cost?.estimatedTokens).toBeGreaterThan(0);
    expect(cost?.actualUsd).toBeGreaterThan(0);
    expect(cost?.message).toContain("billed");
  });

  it("flags an estimate that missed the bill by more than the tolerance", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    await runGenerate(shotsPath, opts(), { client: fakeClient([], 5_000_000) });

    const { cost } = lastPayload();
    expect(cost?.withinTolerance).toBe(false);
    expect(cost?.message).toContain("recalibrate");
  });

  it("prints the tokens and the dollars a human can act on", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    await runGenerate(shotsPath, opts(), { client: fakeClient([], 400_000) });

    const output = reported.lines.join("\n");
    expect(output).toContain("cost: billed");
    expect(output).toMatch(/\$\d+\.\d\d actual vs \$\d+\.\d\d estimated/u);
  });

  it("reports no reconciliation when the provider sends no usage", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    await runGenerate(shotsPath, opts(), { client: fakeClient() });

    expect(lastPayload().cost).toBeUndefined();
  });

  it("isolates a failed shot from a succeeding one", async () => {
    const shotsPath = await scaffold([
      { id: "a", prompt: "p" },
      { id: "b", prompt: "p" },
    ]);
    // concurrency 1 → deterministic ids: a=task-1 (fails), b=task-2 (ok)
    const client = fakeClient(["task-1"]);
    await runGenerate(shotsPath, opts({ concurrency: 1 }), { client });

    expect(process.exitCode).toBe(1);
    const manifest = await loadManifest(shotsPath);
    expect(manifest.entries.a?.status).toBe("failed");
    expect(manifest.entries.b?.status).toBe("downloaded");
  });

  it("writes retakes beside the selected take instead of overwriting it", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    await runGenerate(shotsPath, opts(), { client: fakeClient() });
    await runGenerate(shotsPath, opts({ force: true }), {
      client: fakeClient(),
    });

    const manifest = await loadManifest(shotsPath);
    const filmDir = dirname(shotsPath);
    expect(manifest.entries.a?.selectedVersion).toBe(2);
    expect(manifest.entries.a?.outputPath).toBe("output/clips/a/v002.mp4");
    expect(
      manifest.entries.a?.versions?.map((version) => version.outputPath)
    ).toEqual(["output/clips/a/v001.mp4", "output/clips/a/v002.mp4"]);
    expect(existsSync(join(filmDir, "output", "clips", "a", "v001.mp4"))).toBe(
      true
    );
    expect(existsSync(join(filmDir, "output", "clips", "a", "v002.mp4"))).toBe(
      true
    );
  });
});

/**
 * The estimate and the request are two readings of one ladder. They agreed for
 * a long time only because three literals happened to match, so pin them to
 * each other: re-derive the tokens from the payload that would actually be
 * submitted and demand the quoted number back.
 */
describe("the quote and the request", () => {
  beforeEach(() => {
    reported.payloads.length = 0;
  });

  function dryRunReport(): {
    payloads: CreateTaskRequest[];
    quotedTokens: number;
    wireTokens: number;
  } {
    const run = reported.payloads.at(-1) as {
      estimate?: { tokens: number };
      payloads?: { payload: CreateTaskRequest }[];
    };
    const payloads = (run.payloads ?? []).map((item) => item.payload);
    return {
      payloads,
      quotedTokens: run.estimate?.tokens ?? 0,
      wireTokens: payloads.reduce(
        (total, payload) =>
          total +
          clipTokens({
            duration: payload.duration,
            modelId: payload.model,
            ratio: payload.ratio,
            // An omitted resolution is not an unpriced one: the clip still
            // renders at the API's default, so that is what it bills at.
            resolution: payload.resolution ?? DEFAULT_RESOLUTION,
          }),
        0
      ),
    };
  }

  it("prices exactly the payload it would submit", async () => {
    const shotsPath = await scaffoldMixed();
    await runGenerate(shotsPath, opts({ dryRun: true }), {
      client: fakeClient([], undefined, DEFAULT_VIDEO_MODEL),
    });

    const { payloads, quotedTokens, wireTokens } = dryRunReport();
    expect(payloads[0]?.duration).toBe(10);
    expect(payloads[1]?.ratio).toBe("1:1");
    expect(payloads[0]?.resolution).toBeUndefined();
    expect(wireTokens).toBeGreaterThan(0);
    expect(quotedTokens).toBe(wireTokens);
  });

  it("prices the draft overrides, not the authored values", async () => {
    const shotsPath = await scaffoldMixed();
    await runGenerate(shotsPath, opts({ draft: true, dryRun: true }));

    const { payloads, quotedTokens, wireTokens } = dryRunReport();
    expect(payloads[0]?.model).toBe(MODEL_IDS.seedance20Mini);
    expect(payloads[0]?.resolution).toBe("480p");
    expect(wireTokens).toBeGreaterThan(0);
    expect(quotedTokens).toBe(wireTokens);
  });
});

describe("the approved-reel warning", () => {
  beforeEach(() => {
    reported.lines.length = 0;
  });

  const shots = [{ duration: 5, id: "a", prompt: "p" }];
  const reelWarnings = () =>
    reported.lines.filter((text) => text.includes("no approved reel"));

  async function screened(verdicts: ("locked" | "rework")[]): Promise<string> {
    const shotsPath = await scaffold(shots);
    const file = await loadShotsFile(shotsPath);
    await writeFile(
      join(dirname(shotsPath), "screenings.json"),
      JSON.stringify(
        verdicts.map((verdict) => ({
          animatic: 1,
          mediaSha256: "a".repeat(64),
          note: "n",
          pass: "final",
          storySha256: storyHash(file),
          verdict,
          viewers: ["Alex"],
          watchedAt: "2026-01-01T00:00:00.000Z",
        }))
      )
    );
    return shotsPath;
  }

  it.each([{ dryRun: true }, { yes: true }])(
    "names the price of a final nobody approved, under %o",
    async (flags) => {
      const client = fakeClient();
      await runGenerate(await scaffold(shots), opts(flags), { client });

      expect(reelWarnings()).toHaveLength(1);
      expect(reelWarnings()[0]).toMatch(/5s of final video ≈ .*\$\d+\.\d\d/u);
    }
  );

  it("warns when the last screening of this story asked for a rework", async () => {
    await runGenerate(
      await screened(["locked", "rework"]),
      opts({ dryRun: true }),
      { client: fakeClient() }
    );
    expect(reelWarnings()).toHaveLength(1);
  });

  it("stays quiet for an approved story, a draft, and a run that buys nothing", async () => {
    await runGenerate(await screened(["locked"]), opts({ dryRun: true }), {
      client: fakeClient(),
    });
    await runGenerate(
      await scaffold(shots),
      opts({ draft: true, dryRun: true }),
      { client: fakeClient() }
    );
    await runGenerate(
      await scaffold(shots, {
        a: entry({ shotId: "a", status: "running", taskId: "task-live" }),
      }),
      opts(),
      { client: fakeClient() }
    );
    expect(reelWarnings()).toEqual([]);
  });
});

/**
 * `--yes` is how an agent or a CI job runs `vs generate`, so a ceiling that
 * `--yes` waived would be a ceiling that never fires on the runs that need it.
 */
describe("runGenerate --max-cost", () => {
  afterEach(() => {
    process.exitCode = undefined;
  });

  const expensive = [
    { duration: 15, id: "a", prompt: "p", resolution: "4k" },
  ] as const;

  it("refuses the run when the estimate exceeds the ceiling, even under --yes", async () => {
    const shotsPath = await scaffold([...expensive]);
    const client = fakeClient();
    const failure = (await runGenerate(
      shotsPath,
      opts({ maxCost: 1, yes: true }),
      { client }
    ).catch((error: unknown) => error)) as Error & {
      code?: string;
      hint?: string;
    };

    expect(failure.code).toBe("cost_ceiling");
    expect(failure.message).toContain("--max-cost");
    expect(failure.hint).toContain("--max-cost");
    expect(client.doStart).not.toHaveBeenCalled();
  });

  /**
   * The non-interactive hint is the one line an unattended caller is guaranteed
   * to read, so it must not point at `--yes` alone: that skips the confirm and,
   * with no ceiling behind it, nothing is left between a typo and the bill.
   */
  it("names --max-cost as well as --yes when there is nobody to answer the prompt", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    const client = fakeClient();
    // Pin the non-interactive branch rather than depending on the runner's stdin.
    vi.stubEnv("CI", "1");
    const failure = (await runGenerate(shotsPath, opts({ yes: false }), {
      client,
    })
      .catch((error: unknown) => error)
      .finally(() => {
        vi.unstubAllEnvs();
      })) as Error & {
      code?: string;
      hint?: string;
    };

    expect(failure.code).toBe("not_interactive");
    expect(failure.hint).toContain("--yes --max-cost");
    // and the estimate for THIS run, so the ceiling is a number you can paste
    expect(failure.hint).toMatch(/estimated at \$\d+\.\d\d/u);
    expect(client.doStart).not.toHaveBeenCalled();
  });

  it("submits when the estimate is under the ceiling", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    const client = fakeClient();
    await runGenerate(shotsPath, opts({ maxCost: 1000 }), { client });

    expect(client.doStart).toHaveBeenCalledTimes(1);
  });

  it("enforces the ceiling in --dry-run, so a budget can be checked for free", async () => {
    const shotsPath = await scaffold([...expensive]);
    const client = fakeClient();
    const failure = (await runGenerate(
      shotsPath,
      opts({ dryRun: true, maxCost: 1 }),
      { client }
    ).catch((error: unknown) => error)) as Error & { code?: string };

    expect(failure.code).toBe("cost_ceiling");
    expect(client.doStart).not.toHaveBeenCalled();
  });

  it("passes a --dry-run that stays under the ceiling", async () => {
    const shotsPath = await scaffold([{ id: "a", prompt: "p" }]);
    await expect(
      runGenerate(shotsPath, opts({ dryRun: true, maxCost: 1000 }), {
        client: fakeClient(),
      })
    ).resolves.toBeUndefined();
  });
});

describe("paid model selection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("requires a new affirmative answer even for a forced 2.6 retake", async () => {
    const model = MODEL_IDS.seedance26;
    const path = await scaffold([]);
    await writeFile(
      path,
      JSON.stringify({
        film: { model, title: "T" },
        shots: [{ id: "a", prompt: "p" }],
      })
    );
    const client = fakeClient([], undefined, model);
    const previous = process.exitCode;
    const interactive = vi
      .spyOn(context, "assertInteractive")
      .mockImplementation(() => {});
    const prompt = vi
      .mocked(prompts.confirm)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    try {
      await runGenerate(path, opts(), { client });
      await runGenerate(path, opts({ force: true }), { client });
      expect(prompt).toHaveBeenCalledTimes(2);
      expect(prompt).toHaveBeenCalledWith(
        expect.objectContaining({
          initialValue: false,
          message: expect.stringContaining(model),
        })
      );
      expect(client.doStart).toHaveBeenCalledTimes(1);
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = previous;
      interactive.mockRestore();
      prompt.mockReset();
    }
  });

  it("collects an existing 2.6 task without another purchase or prompt", async () => {
    vi.stubEnv("CI", "1");
    const model = MODEL_IDS.seedance26;
    const path = await scaffold([{ id: "a", prompt: "p" }], {
      a: entry({
        params: {
          duration: 8,
          generateAudio: true,
          model,
          provider: "ark",
          ratio: "16:9",
          watermark: false,
        },
        shotId: "a",
        status: "running",
        taskId: "paid",
      }),
    });
    await writeFile(
      path,
      JSON.stringify({
        film: { model, title: "T" },
        shots: [{ id: "a", prompt: "p" }],
      })
    );
    const client = fakeClient([], undefined, model);
    await runGenerate(path, opts({ yes: false }), { client });
    expect(client.pollTask).toHaveBeenCalledWith("paid", expect.anything());
    expect(client.doStart).not.toHaveBeenCalled();
  });

  it.each([
    [MODEL_IDS.seedance26, false],
    [MODEL_IDS.seedance26Flash, true],
    ["ark:doubao-seedance-2-6-261215", false],
    ["bytedance/seedance-2.6", false],
    ["aisdk:bytedance/seedance-2.6-flash", true],
  ] as const)("never lets --yes approve %s", async (model, draft) => {
    vi.stubEnv("CI", "1");
    const path = await scaffold([]);
    await writeFile(
      path,
      JSON.stringify({
        film: { title: "T", ...(draft ? { draftModel: model } : { model }) },
        shots: [{ id: "a", prompt: "p" }],
      })
    );
    const client = fakeClient([], undefined, model);
    await expect(
      runGenerate(
        path,
        opts({ draft, force: true, maxCost: 100, wait: false }),
        { client }
      )
    ).rejects.toMatchObject({
      code: "not_interactive",
      message: expect.stringContaining(model),
    });
    expect(client.doStart).not.toHaveBeenCalled();
    expect(
      existsSync(join(dirname(path), draft ? "tasks.draft.json" : "tasks.json"))
    ).toBe(false);
  });

  it.each([
    [MODEL_IDS.seedance25Ark, 8, "p", MODEL_IDS.seedance20Mini],
    [MODEL_IDS.seedance26, 30, "p", MODEL_IDS.seedance25Flash],
    [MODEL_IDS.seedance25Ark, 8, "Image_1 moves", MODEL_IDS.seedance25Flash],
    [MODEL_IDS.seedance20, 15, "p", MODEL_IDS.seedance20Mini],
  ] as const)(
    "submits a compatible draft for %s at %is (%s)",
    async (model, duration, prompt, expected) => {
      const path = await scaffold([]);
      await writeFile(
        path,
        JSON.stringify({
          film: { model, title: "T" },
          shots: [{ duration, id: "a", prompt }],
        })
      );
      const client = fakeClient([], undefined, expected);
      await runGenerate(path, opts({ draft: true, wait: false }), { client });
      expect(client.doStart).toHaveBeenCalledTimes(1);
      const manifest = await loadManifest(path, "draft");
      expect(manifest.entries.a?.params.model).toBe(expected);
    }
  );
});
