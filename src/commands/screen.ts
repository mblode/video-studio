import { join } from "node:path";

import { recordScreening } from "../story-lock.js";
import { versionLabel } from "../versions.js";
import { resolveFilm } from "./context.js";
import { withManifestLock } from "./lock.js";
import { emit, ok } from "./output.js";

export async function runScreen(
  shotsFile: string,
  options: {
    animatic: number;
    draft?: boolean;
    viewers: string[];
    verdict: string;
    note: string;
    noteBehind?: string;
  }
): Promise<void> {
  const { draft, ...screening } = options;
  const pass = draft ? "draft" : "final";
  const { shotsDir, outputDir } = await resolveFilm(shotsFile, { pass });
  const path = join(
    outputDir,
    "animatics",
    `${versionLabel(screening.animatic)}.mp4`
  );
  const receipt = await withManifestLock(shotsFile, "final", "screen", () =>
    recordScreening(shotsDir, path, { ...screening, pass })
  );
  emit(receipt, () => ok(`${receipt.verdict}: ${path}`));
}
