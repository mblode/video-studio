import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type * as ContextModule from "./context.js";
import { looksLikeShotsFile, runStatus } from "./status.js";

// The positional shots-file path must never reach the network.
vi.mock("./context.js", async (importOriginal) => {
  const actual = await importOriginal<typeof ContextModule>();
  return {
    ...actual,
    createArkClient: vi.fn(() => {
      throw new Error("createArkClient must not be called");
    }),
    createVideoModel: vi.fn((modelId: string) => ({
      doStatus: vi.fn((taskId: string) =>
        Promise.resolve({
          content:
            taskId === "task-result"
              ? { video_url: "https://fresh/result.mp4" }
              : undefined,
          id: taskId,
          model: modelId,
          status: taskId === "task-result" ? "succeeded" : "running",
        })
      ),
      modelId,
      provider: modelId === "bytedance/seedance-2.5" ? "aisdk" : "ark",
    })),
  };
});

async function scaffold(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "vs-status-"));
  const shotsPath = join(dir, "shots.json");
  await writeFile(
    shotsPath,
    JSON.stringify({ film: { title: "T" }, shots: [{ id: "a", prompt: "p" }] })
  );
  await writeFile(
    join(dir, "tasks.json"),
    JSON.stringify({
      entries: {
        a: {
          attempts: 1,
          shotId: "a",
          status: "succeeded",
          submittedAt: "2026-01-01T00:00:00.000Z",
          taskId: "task-1",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      shotsFile: shotsPath,
      version: 2,
    })
  );
  return shotsPath;
}

describe("looksLikeShotsFile", () => {
  it("treats a *.json path as a shots file and anything else as a task id", () => {
    expect(looksLikeShotsFile("films/x/shots.json")).toBe(true);
    expect(looksLikeShotsFile("cgt-2026061112-abcdef")).toBe(false);
  });
});

describe("runStatus", () => {
  const write = vi
    .spyOn(process.stdout, "write")
    .mockImplementation(() => true);
  afterEach(() => {
    write.mockClear();
  });

  it("reads the manifest from a positional shots file", async () => {
    const shotsPath = await scaffold();
    await runStatus(shotsPath, {
      draft: false,
      refresh: false,
      shots: "./shots.json",
    });
    const output = write.mock.calls.map((call) => String(call[0])).join("");
    expect(output).toContain("task-1");
  });

  /**
   * `status` is what an agent reads to decide whether to spend, so a typo must
   * not come back as a clean, empty, exit-0 "nothing generated yet".
   */
  it("fails on a shots file that is not there", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vs-status-"));
    const missing = join(dir, "nope.json");
    const failure = (await runStatus(missing, {
      draft: false,
      refresh: false,
      shots: "./shots.json",
    }).catch((error: unknown) => error)) as Error & {
      code?: string;
      hint?: string;
    };

    expect(failure.code).toBe("file_not_found");
    expect(failure.message).toContain(missing);
    expect(failure.hint).toContain("vs init");
  });

  it("still reports an empty manifest for a real film with nothing generated", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vs-status-"));
    const shotsPath = join(dir, "shots.json");
    await writeFile(
      shotsPath,
      JSON.stringify({
        film: { title: "T" },
        shots: [{ id: "a", prompt: "p" }],
      })
    );
    await expect(
      runStatus(shotsPath, {
        draft: false,
        refresh: false,
        shots: "./shots.json",
      })
    ).resolves.toBeUndefined();
  });
});

const inFlight = (shotId: string, model: string) => ({
  attempts: 1,
  params: {
    duration: 8,
    generateAudio: true,
    model,
    provider: model === "bytedance/seedance-2.5" ? "aisdk" : "ark",
    ratio: "16:9",
  },
  shotId,
  status: "running",
  submittedAt: "2026-01-01T00:00:00.000Z",
  taskId: `task-${shotId}`,
  updatedAt: "2026-01-01T00:00:00.000Z",
});

/**
 * `--refresh` used to build ONE `ArkClient` for the whole film, so refreshing a
 * bridged film sent its task ids to BytePlus with an ARK_API_KEY and
 * came back as a baffling 4xx. Routing is per entry, off the model recorded at
 * submit time, because a film that changed `film.model` between passes has
 * entries belonging to two backends at once.
 */
describe("vs status --refresh routing", () => {
  it("asks each entry's own backend, not one Ark client for the film", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vs-status-refresh-"));
    const shotsPath = join(dir, "shots.json");
    await writeFile(
      shotsPath,
      JSON.stringify({
        film: { title: "T" },
        shots: [
          { id: "a", prompt: "p" },
          { id: "b", prompt: "p" },
        ],
      })
    );
    await writeFile(
      join(dir, "tasks.json"),
      JSON.stringify({
        entries: {
          a: inFlight("a", "dreamina-seedance-2-0-260128"),
          b: inFlight("b", "bytedance/seedance-2.5"),
        },
        shotsFile: shotsPath,
        version: 2,
      })
    );

    const context = await import("./context.js");
    await runStatus(shotsPath, {
      draft: false,
      refresh: true,
      shots: shotsPath,
    });

    const asked = vi
      .mocked(context.createVideoModel)
      .mock.calls.map(([modelId]) => modelId);
    expect(asked).toContain("dreamina-seedance-2-0-260128");
    expect(asked).toContain("bytedance/seedance-2.5");
  });

  it("fails closed before the network for a pending legacy task", async () => {
    const shotsPath = await scaffold();
    await writeFile(
      join(dirname(shotsPath), "tasks.json"),
      JSON.stringify({
        entries: { a: inFlight("a", "dreamina-seedance-2-0-260128") },
        shotsFile: shotsPath,
        version: 2,
      })
    );
    const raw = JSON.parse(
      await readFile(join(dirname(shotsPath), "tasks.json"), "utf-8")
    ) as { entries: { a: { params?: unknown } } };
    raw.entries.a.params = undefined;
    await writeFile(
      join(dirname(shotsPath), "tasks.json"),
      JSON.stringify(raw)
    );
    const context = await import("./context.js");
    vi.mocked(context.createVideoModel).mockClear();

    const failure = await runStatus(shotsPath, {
      draft: false,
      refresh: true,
      shots: shotsPath,
    }).catch((error: unknown) => error);

    expect(failure).toMatchObject({ code: "invalid_input" });
    expect(context.createVideoModel).not.toHaveBeenCalled();
  });

  it("refreshes a succeeded undownloaded revision through its recorded backend", async () => {
    const shotsPath = await scaffold();
    const attempt = {
      ...inFlight("a", "bytedance/seedance-2.5"),
      status: "succeeded",
      taskId: "task-result",
    };
    await writeFile(
      join(dirname(shotsPath), "tasks.json"),
      JSON.stringify({
        entries: {
          a: { ...attempt, versions: [{ ...attempt, version: 1 }] },
        },
        shotsFile: shotsPath,
        version: 2,
      })
    );

    await runStatus(shotsPath, {
      draft: false,
      refresh: true,
      shots: shotsPath,
    });

    const manifest = JSON.parse(
      await readFile(join(dirname(shotsPath), "tasks.json"), "utf-8")
    ) as { entries: { a: { versions: { videoUrl?: string }[] } } };
    expect(manifest.entries.a.versions[0]?.videoUrl).toBe(
      "https://fresh/result.mp4"
    );
  });

  it("refreshes the latest revision task rather than stale top-level identity", async () => {
    const shotsPath = await scaffold();
    const old = inFlight("a", "dreamina-seedance-2-0-260128");
    const latest = { ...old, taskId: "task-new", version: 2 };
    await writeFile(
      join(dirname(shotsPath), "tasks.json"),
      JSON.stringify({
        entries: {
          a: { ...old, attempts: 2, taskId: "task-old", versions: [latest] },
        },
        shotsFile: shotsPath,
        version: 2,
      })
    );
    const context = await import("./context.js");
    vi.mocked(context.createVideoModel).mockClear();

    await runStatus(shotsPath, {
      draft: false,
      refresh: true,
      shots: shotsPath,
    });

    const client = vi.mocked(context.createVideoModel).mock.results[0]?.value;
    expect(client?.doStatus).toHaveBeenCalledWith("task-new");
  });
});

const at = (iso: string) => Date.parse(iso) / 1000;

const manifestOf = async (shotsPath: string) =>
  JSON.parse(
    await readFile(join(dirname(shotsPath), "tasks.json"), "utf-8")
  ) as {
    entries: Record<
      string,
      { status: string; taskId: string; versions: { taskId: string }[] }
    >;
  };

const adopt = (shotsPath: string, pair: string) =>
  runStatus(shotsPath, {
    adopt: pair,
    draft: false,
    refresh: false,
    shots: shotsPath,
  });

describe("a submit that never returned its task id", () => {
  const MODEL = "dreamina-seedance-2-5-260628";
  const SUBMITTED = "2026-12-24T03:00:00.000Z";

  const write = vi
    .spyOn(process.stdout, "write")
    .mockImplementation(() => true);
  afterEach(() => {
    write.mockClear();
  });

  const lostSubmit = (overrides: object = {}) => {
    const attempt = {
      ...inFlight("a", MODEL),
      status: "submitted",
      submittedAt: SUBMITTED,
      taskId: "",
      ...overrides,
    };
    return { ...attempt, versions: [{ ...attempt, version: 1 }] };
  };

  async function film(entries: object): Promise<string> {
    const shotsPath = await scaffold();
    await writeFile(
      join(dirname(shotsPath), "tasks.json"),
      JSON.stringify({ entries, shotsFile: shotsPath, version: 2 })
    );
    return shotsPath;
  }

  /** What Ark lists for the lost submit above, before any override. */
  const listed = (id: string, overrides: object = {}) => ({
    created_at: at("2026-12-24T03:00:02.000Z"),
    duration: 8,
    generate_audio: true,
    id,
    model: MODEL,
    ratio: "16:9",
    status: "running",
    ...overrides,
  });

  async function refresh(shotsPath: string, items: object[]) {
    const context = await import("./context.js");
    write.mockClear();
    vi.mocked(context.createArkClient).mockReturnValueOnce({
      listTasks: () => Promise.resolve({ items, total: items.length }),
    } as never);
    await runStatus(shotsPath, {
      draft: false,
      refresh: true,
      shots: shotsPath,
    });
    const report = JSON.parse(
      write.mock.calls.map((call) => String(call[0])).join("")
    ) as {
      lostSubmits: { candidates: { id: string }[]; shotId: string }[];
    };
    return report.lostSubmits.map(({ candidates, shotId }) => [
      shotId,
      candidates.map((task) => task.id),
    ]);
  }

  it("lists both tasks that could match and picks neither", async () => {
    const shotsPath = await film({ a: lostSubmit() });
    await expect(
      refresh(shotsPath, [listed("cgt-1"), listed("cgt-2")])
    ).resolves.toEqual([["a", ["cgt-1", "cgt-2"]]]);
    const { entries } = await manifestOf(shotsPath);
    expect(entries.a).toMatchObject({ status: "submitted", taskId: "" });
  });

  it.each([
    ["created an hour earlier", { created_at: at("2026-12-24T02:00:00.000Z") }],
    ["created an hour later", { created_at: at("2026-12-24T04:00:00.000Z") }],
    ["on another model", { model: "dreamina-seedance-2-0-260128" }],
    ["of another length", { duration: 30 }],
    ["in another shape", { ratio: "9:16" }],
    ["without audio", { generate_audio: false }],
    ["with another seed", { seed: 7 }],
  ])("leaves out a task %s", async (_what, difference) => {
    const params = { ...inFlight("a", MODEL).params, seed: 42 };
    const shotsPath = await film({ a: lostSubmit({ params }) });
    await expect(
      refresh(shotsPath, [
        listed("cgt-other", { seed: 42, ...difference }),
        listed("cgt-mine", { seed: 42 }),
      ])
    ).resolves.toEqual([["a", ["cgt-mine"]]]);
  });

  it("leaves out a task another take already owns", async () => {
    const shotsPath = await film({
      a: lostSubmit(),
      b: { ...inFlight("b", MODEL), taskId: "cgt-b" },
    });
    await expect(refresh(shotsPath, [listed("cgt-b")])).resolves.toEqual([
      ["a", []],
    ]);
  });

  it("still reports the film when Ark cannot be listed", async () => {
    const shotsPath = await film({ a: lostSubmit() });
    // The module mock's default `createArkClient` throws.
    await expect(
      runStatus(shotsPath, { draft: false, refresh: true, shots: shotsPath })
    ).resolves.toBeUndefined();
  });

  it("attaches the task a person names, for the next run to collect", async () => {
    const shotsPath = await film({ a: lostSubmit() });
    await adopt(shotsPath, "a=cgt-1");
    const { entries } = await manifestOf(shotsPath);
    expect(entries.a).toMatchObject({ status: "submitted", taskId: "cgt-1" });
    expect(entries.a?.versions.map((take) => take.taskId)).toEqual(["cgt-1"]);
  });

  it("refuses to attach a task to a shot that is not missing one", async () => {
    const shotsPath = await film({ a: inFlight("a", MODEL) });
    await expect(adopt(shotsPath, "a=cgt-1")).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("refuses a task another take owns, or one that ran another model", async () => {
    const shotsPath = await film({
      a: lostSubmit(),
      b: { ...inFlight("b", MODEL), taskId: "cgt-b" },
    });
    await expect(adopt(shotsPath, "a=cgt-b")).rejects.toMatchObject({
      message: expect.stringContaining("already belongs"),
    });

    const context = await import("./context.js");
    vi.mocked(context.createVideoModel).mockReturnValueOnce({
      doStatus: () =>
        Promise.resolve({
          id: "cgt-9",
          model: "dreamina-seedance-2-0-260128",
          status: "running",
        }),
    } as never);
    await expect(adopt(shotsPath, "a=cgt-9")).rejects.toMatchObject({
      message: expect.stringContaining("ran dreamina-seedance-2-0"),
    });
    const { entries } = await manifestOf(shotsPath);
    expect(entries.a?.taskId).toBe("");
  });
});
