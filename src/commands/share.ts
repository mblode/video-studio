import { mkdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";

import { VsError } from "../errors.js";
import { assertFfmpeg, probeClip, runFfmpeg } from "../ffmpeg.js";
import { resolveOutput } from "../paths.js";
import { buildSharePlan } from "../share.js";
import { assertNewVideoOutput, nextExportPath } from "../versions.js";
import { emit, heading, line, note, ok } from "./output.js";

export interface ShareCommandOptions {
  audioKbps: number;
  dryRun: boolean;
  height: number;
  maxMb: number;
  output?: string;
}

/** Default output path: `exports/<name>-whatsapp/vNNN.mp4` beside the input. */
function defaultOutput(inputPath: string): string {
  const dir = dirname(inputPath);
  const name = basename(inputPath, extname(inputPath));
  return nextExportPath(join(dir, "exports", `${name}-whatsapp`), inputPath);
}

/**
 * Compress a finished video to a hard size ceiling for messaging apps
 * (WhatsApp/Telegram/email). Two-pass x264 so the size lands predictably,
 * preserving the source audio at a clean bitrate.
 */
export async function runShare(
  videoPath: string,
  options: ShareCommandOptions
): Promise<void> {
  await assertFfmpeg();
  const inputPath = resolve(process.cwd(), videoPath);
  const outputPath = resolveOutput(options.output, defaultOutput(inputPath));

  const probe = await probeClip(inputPath);
  const maxBytes = Math.floor(options.maxMb * 1_048_576);
  const plan = buildSharePlan({
    audioKbps: options.audioKbps,
    durationSec: probe.duration,
    height: options.height,
    inputPath,
    maxBytes,
    outputPath,
    passLogPrefix: join(
      tmpdir(),
      `vs-share-${basename(inputPath, extname(inputPath))}`
    ),
    sourceHeight: probe.height,
  });

  if (options.dryRun) {
    const commands = [
      { args: plan.pass1, description: "pass 1/2: analysis" },
      { args: plan.pass2, description: "pass 2/2: encode + audio" },
    ];
    emit(
      { commands, dryRun: true, outputPath, videoKbps: plan.videoKbps },
      () => {
        heading(
          `# two-pass encode → ${outputPath} (target ${options.maxMb}MB, video ${plan.videoKbps}kbps + audio ${options.audioKbps}kbps)`
        );
        for (const command of commands) {
          line(`ffmpeg ${command.args.join(" ")}`);
        }
      }
    );
    return;
  }

  assertNewVideoOutput(outputPath);
  note(`pass 1/2: video ${plan.videoKbps}kbps (target ${options.maxMb}MB)`);
  await mkdir(dirname(outputPath), { recursive: true });
  await runFfmpeg(plan.pass1);
  note("pass 2/2: encoding + audio");
  await runFfmpeg(plan.pass2);

  const finalStat = await stat(outputPath);
  const finalBytes = finalStat.size;
  if (finalBytes > maxBytes) {
    throw new VsError(
      "size_limit_exceeded",
      `${outputPath} is ${finalBytes} bytes (${(finalBytes / 1_048_576).toFixed(2)}MB), over the ${options.maxMb}MB limit of ${maxBytes} bytes`,
      { hint: "re-run with a lower --height or --max-mb" }
    );
  }
  const finalMb = Number((finalBytes / 1_048_576).toFixed(1));
  emit({ outputPath, sizeMb: finalMb, within: true }, () => {
    ok(`${outputPath} (${finalMb}MB)`);
  });
}
