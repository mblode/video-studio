import { existsSync } from "node:fs";
import { extname, join } from "node:path";

import { VsError } from "./errors.js";
import { safeJoin } from "./paths.js";

export function versionLabel(version: number): string {
  return `v${String(version).padStart(3, "0")}`;
}

/** The immutable destination for one paid generation attempt. */
export function clipRevisionPath(
  outputDir: string,
  shotId: string,
  version: number,
  customOutput?: string
): string {
  const label = versionLabel(version);
  if (customOutput) {
    return safeJoin(outputDir, join("clips", shotId, label, customOutput));
  }
  return safeJoin(outputDir, join("clips", shotId, `${label}.mp4`));
}

/** `v003.mp4` → `v003-TEMP-AUDIO.mp4`: a render that must not be released. */
export function tempAudioPath(renderPath: string): string {
  const extension = extname(renderPath);
  return `${renderPath.slice(0, renderPath.length - extension.length)}-TEMP-AUDIO${extension}`;
}

export function cutRecordPath(renderPath: string): string {
  return `${renderPath.slice(0, renderPath.length - extname(renderPath).length)}.cut.json`;
}

/**
 * Allocate a new local render path. Explicit --output values bypass this:
 * naming a file is an explicit request, while defaults are always immutable.
 */
export function nextRenderPath(
  directory: string,
  extension = ".mp4",
  occupied: (path: string) => boolean = existsSync
): string {
  for (let version = 1; ; version += 1) {
    const candidate = join(directory, `${versionLabel(version)}${extension}`);
    // A temp-audio render takes its version number too, so vNNN names one cut.
    if (![candidate, tempAudioPath(candidate)].some(occupied)) {
      return candidate;
    }
  }
}

export function nextCutPath(directory: string): string {
  return nextRenderPath(
    directory,
    ".mp4",
    (path) => existsSync(path) || existsSync(cutRecordPath(path))
  );
}

/** Version an export family while keeping its original media extension. */
export function nextExportPath(directory: string, inputPath: string): string {
  return nextRenderPath(directory, extname(inputPath) || ".mp4");
}

/** Refuse to replace an explicitly named deliverable. */
export function assertNewVideoOutput(...paths: string[]): void {
  const outputPath = paths.find((path) => existsSync(path));
  if (outputPath !== undefined) {
    throw new VsError(
      "already_exists",
      `refusing to overwrite existing video output: ${outputPath}`,
      {
        hint: "choose a new --output path, or omit --output to get the next automatic revision",
      }
    );
  }
}
