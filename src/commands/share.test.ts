import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { VsError } from "../errors.js";
import { runShare } from "./share.js";

const MAX_MB = 1;
const MAX_BYTES = MAX_MB * 1_048_576;
let encodedBytes = MAX_BYTES + 1;

vi.mock("../ffmpeg.js", () => ({
  assertFfmpeg: vi.fn(async () => {}),
  probeClip: vi.fn(() => Promise.resolve({ duration: 10, height: 720 })),
  runFfmpeg: vi.fn(async (args: string[]) => {
    const out = args.at(-1) as string;
    if (out.endsWith(".mp4")) {
      await writeFile(out, Buffer.alloc(encodedBytes));
    }
  }),
}));

async function run(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "vs-share-"));
  await runShare(join(dir, "in.mp4"), {
    audioKbps: 160,
    dryRun: false,
    height: 720,
    maxMb: MAX_MB,
    output: join(dir, "out", "v001.mp4"),
  });
}

describe("runShare size limit", () => {
  it("fails with the measured size when the export is 1 byte over", async () => {
    encodedBytes = MAX_BYTES + 1;
    const failure = await run().then(
      () => {},
      (error: unknown) => error
    );
    expect(failure).toBeInstanceOf(VsError);
    expect((failure as VsError).code).toBe("size_limit_exceeded");
    expect((failure as VsError).message).toContain(`${MAX_BYTES + 1} bytes`);
  });

  it("passes at exactly the limit", async () => {
    encodedBytes = MAX_BYTES;
    await expect(run()).resolves.toBeUndefined();
  });
});
