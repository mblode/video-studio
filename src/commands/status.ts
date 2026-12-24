import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type { ListedTask } from "../ark.js";
import { loadCuts } from "../cut-record.js";
import type { CutSummary } from "../cut-record.js";
import { VsError } from "../errors.js";
import { couldBeTask } from "../lost-task.js";
import {
  isComplete,
  isRevisionComplete,
  isUnresolved,
  latestOperation,
  latestRevision,
  loadManifest,
  saveManifest,
  selectedRevision,
  upsertEntry,
} from "../manifest.js";
import { normalizeModelId } from "../models.js";
import type { ProviderId } from "../models.js";
import type { Pass } from "../paths.js";
import { filmFileNotFound } from "../shots.js";
import type { VideoModelV4 } from "../spec/video-model.js";
import type { Manifest } from "../types.js";
import { createArkClient, createVideoModel, resolveFilm } from "./context.js";
import { withManifestLock } from "./lock.js";
import { color, emit, heading, line, note, warn } from "./output.js";

export interface StatusOptions {
  /** `<shot>=<task-id>`: attach a task to a submit that never got its id. */
  adopt?: string;
  draft: boolean;
  refresh: boolean;
  shots: string;
}

/**
 * The positional argument is a shots file when it looks like one, otherwise a
 * task id. Both are things you hold in your hand at that moment, and demanding
 * `--shots` for the common case was the source of the broken README lines.
 */
export function looksLikeShotsFile(value: string): boolean {
  return value.toLowerCase().endsWith(".json");
}

/**
 * Poll every pending or undownloaded task and save what came back. Loads the
 * manifest itself so the caller can hold the lock across load and save.
 */
async function refreshManifest(
  shotsFile: string,
  pass: Pass,
  manifestDir: string
): Promise<Manifest> {
  const manifest = await loadManifest(shotsFile, pass);
  const entries = Object.values(manifest.entries);
  if (entries.length === 0) {
    return manifest;
  }
  // Routed PER ENTRY off the model recorded at submit time, not off one Ark
  // client for the whole film. A MiniMax or bridged task id sent to BytePlus
  // comes back as a baffling 4xx, and a film that changed `film.model` between
  // passes has entries belonging to two different backends at once. Legacy
  // entries without recorded identity fail closed below: guessing a backend
  // can attach a task id to an unrelated provider.
  const refreshable = entries.flatMap((entry) => {
    const revision = latestRevision(entry);
    if (!revision?.taskId) {
      return [];
    }
    const pending =
      revision.status === "submitted" ||
      revision.status === "queued" ||
      revision.status === "running";
    const awaitingDownload =
      revision.status === "succeeded" &&
      !isRevisionComplete(revision, manifestDir);
    return pending || awaitingDownload ? [{ entry, revision }] : [];
  });
  const clients = new Map<string, VideoModelV4>();
  const clientFor = (modelId: string, provider: ProviderId): VideoModelV4 => {
    const key = `${provider}:${modelId}`;
    const existing = clients.get(key);
    if (existing) {
      return existing;
    }
    const created = createVideoModel(modelId);
    if (created.provider !== provider) {
      throw new VsError(
        "invalid_input",
        `cannot refresh ${modelId}: it was submitted through ${provider}, but that model now routes through ${created.provider}`,
        {
          hint: "restore a model spelling that routes to the recorded provider; polling a task on a different backend cannot recover it",
        }
      );
    }
    clients.set(key, created);
    return created;
  };
  // Validate and construct every route before the first request. If one
  // legacy attempt lacks identity, refreshing must make zero guesses and
  // zero network calls rather than partially updating the film.
  const routed = refreshable.map(({ entry, revision }) => {
    const model = revision.params?.model;
    const provider = revision.params?.provider;
    if (!(model && provider)) {
      throw new VsError(
        "invalid_input",
        `${entry.shotId} task ${revision.taskId} has no recorded provider/model and cannot be refreshed safely`,
        {
          hint: "inspect the task in the provider console; legacy pending tasks cannot be assigned to a backend automatically",
        }
      );
    }
    return { client: clientFor(model, provider), entry, revision };
  });
  for (const { client, entry, revision } of routed) {
    const task = await client.doStatus(revision.taskId);
    upsertEntry(manifest, {
      shotId: entry.shotId,
      status: task.status,
      taskId: revision.taskId,
      videoUrl: task.content?.video_url,
    });
  }
  await saveManifest(shotsFile, manifest, pass);
  return manifest;
}

/** Every task id this film already accounts for, on any take. */
function claimedTaskIds(manifest: Manifest): Set<string> {
  return new Set(
    Object.values(manifest.entries)
      .flatMap((entry) => [
        entry.taskId,
        ...(entry.versions ?? []).map((revision) => revision.taskId),
      ])
      .filter(Boolean)
  );
}

/**
 * Fill in the task id a lost answer should have carried.
 *
 * A person names the task; this only checks that Ark has it, that it ran the
 * recorded model, and that no other take owns it. The attempt goes back to
 * plain `submitted`, exactly as if the id had arrived, so the next
 * `vs generate` re-attaches and downloads instead of paying again.
 */
async function adoptTask(
  shotsFile: string,
  pass: Pass,
  pair: string
): Promise<void> {
  const separator = pair.indexOf("=");
  const shotId = pair.slice(0, separator);
  const taskId = pair.slice(separator + 1);
  if (separator < 1 || !taskId) {
    throw new VsError("invalid_input", `cannot read --adopt "${pair}"`, {
      hint: "use `--adopt <shot>=<task-id>`",
    });
  }
  const manifest = await loadManifest(shotsFile, pass);
  const entry = manifest.entries[shotId];
  const attempt = latestOperation(entry);
  const params = attempt?.params;
  if (!(attempt && isUnresolved(entry) && params?.provider === "ark")) {
    throw new VsError(
      "invalid_input",
      `${shotId} has no Ark submit waiting for a task id`,
      {
        hint: `\`vs status ${shotsFile} --refresh\` lists the shots that do`,
      }
    );
  }
  if (claimedTaskIds(manifest).has(taskId)) {
    throw new VsError(
      "invalid_input",
      `task ${taskId} already belongs to a take in this film`
    );
  }
  const task = await createVideoModel(params.model).doStatus(taskId);
  if (
    task.model &&
    !params.model.startsWith("ep-") &&
    normalizeModelId(task.model) !== normalizeModelId(params.model)
  ) {
    throw new VsError(
      "invalid_input",
      `task ${taskId} ran ${task.model}, but ${shotId} was submitted to ${params.model}`
    );
  }
  upsertEntry(manifest, {
    params,
    payloadHash: attempt.payloadHash,
    shotId,
    status: "submitted",
    taskId,
  });
  await saveManifest(shotsFile, manifest, pass);
  note(
    `${shotId} now follows task ${taskId} (${task.status}); run \`vs generate ${shotsFile}${pass === "draft" ? " --draft" : ""}\` to collect it`
  );
}

interface LostSubmit {
  candidates: ListedTask[];
  shotId: string;
  submittedAt: string;
}

/** Match each submit that never got an id against the tasks Ark says it has. */
async function findLostSubmits(manifest: Manifest): Promise<LostSubmit[]> {
  const lost = Object.values(manifest.entries).flatMap((entry) => {
    const attempt = latestOperation(entry);
    return attempt && isUnresolved(entry) && attempt.params?.provider === "ark"
      ? [{ attempt, shotId: entry.shotId }]
      : [];
  });
  if (lost.length === 0) {
    return [];
  }
  const { items, total } = await createArkClient().listTasks();
  if (total !== undefined && total > items.length) {
    warn(
      `Ark holds ${total} tasks and listed ${items.length}; a match may be missing below, so check the console too`
    );
  }
  const claimed = claimedTaskIds(manifest);
  const unclaimed = items.filter((task) => !claimed.has(task.id));
  return lost.map(({ attempt, shotId }) => ({
    candidates: unclaimed.filter((task) => couldBeTask(attempt, task)),
    shotId,
    submittedAt: attempt.submittedAt,
  }));
}

function printLostSubmits(lost: LostSubmit[], shotsFile: string): void {
  if (lost.length === 0) {
    return;
  }
  heading("submits with no task id");
  for (const { candidates, shotId, submittedAt } of lost) {
    line(
      `${shotId}  submitted ${submittedAt}  ${candidates.length} Ark task(s) could match`
    );
    for (const task of candidates) {
      const created =
        task.created_at === undefined
          ? "unknown time"
          : new Date(task.created_at * 1000).toISOString();
      const settings = [
        task.duration === undefined ? undefined : `${task.duration}s`,
        task.resolution,
        task.ratio,
        task.seed === undefined ? undefined : `seed ${task.seed}`,
      ];
      line(
        `  ${task.id}  ${task.status}  created ${created}  ${settings.filter(Boolean).join(" ")}`
      );
    }
  }
  note(
    `look at a task with \`vs status <task-id>\`, then attach the right one with \`vs status ${shotsFile} --adopt <shot>=<task-id>\`; no match is not proof that nothing was billed`
  );
}

/** The film's recorded cuts for this pass: finals, --latest reels, animatics. */
async function filmCuts(shotsFile: string, pass: Pass): Promise<CutSummary[]> {
  const { outputDir } = await resolveFilm(shotsFile, { pass });
  const groups = await Promise.all(
    [
      join(outputDir, "animatics"),
      join(outputDir, "renders", "latest"),
      join(outputDir, "renders", "final"),
    ].map(loadCuts)
  );
  return groups
    .flat()
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function printCuts(cuts: CutSummary[]): void {
  if (cuts.length === 0) {
    return;
  }
  heading("cuts");
  for (const cut of cuts) {
    line(
      `${cut.kind.padEnd(8)}  ${cut.file.padEnd(20)}  ${cut.createdAt.slice(0, 10)}  ${cut.durationSeconds.toFixed(1)}s  ${cut.why ?? color("yellow", "(no reason recorded)")}`
    );
    for (const change of cut.changes) {
      line(`          ${change}`);
    }
  }
}

export async function runStatus(
  positional: string | undefined,
  options: StatusOptions
): Promise<void> {
  if (positional && !looksLikeShotsFile(positional)) {
    // A bare task id carries no film, so there is no recorded model to route
    // off and this assumes Ark. Pass the shots file instead of the id to look
    // up a MiniMax or bridged task.
    const client = createArkClient();
    const task = await client.getTask(positional);
    line(JSON.stringify(task, null, 2));
    return;
  }

  const shotsFile = positional ?? options.shots;
  // `status` is the read-only command an agent checks before it spends, and a
  // missing manifest reads as "nothing generated yet". Without this, a mistyped
  // film reads exactly the same way — a clean, empty, exit-0 answer about a film
  // that does not exist — and the hint then points `vs generate` at the typo.
  if (!existsSync(shotsFile)) {
    throw filmFileNotFound(shotsFile);
  }
  const pass: Pass = options.draft ? "draft" : "final";
  const manifestDir = dirname(resolve(shotsFile));
  const { adopt } = options;
  if (adopt !== undefined) {
    await withManifestLock(shotsFile, pass, "status --adopt", () =>
      adoptTask(shotsFile, pass, adopt)
    );
  }
  // Plain `status` never writes, so it takes no lock. `--refresh` and
  // `--adopt` take it BEFORE the load: a copy loaded outside the lock would
  // erase another writer's save.
  const manifest = options.refresh
    ? await withManifestLock(shotsFile, pass, "status --refresh", () =>
        refreshManifest(shotsFile, pass, manifestDir)
      )
    : await loadManifest(shotsFile, pass);
  const lost = options.refresh
    ? await findLostSubmits(manifest).catch((error: unknown) => {
        warn(
          `could not list Ark tasks for a submit with no id: ${error instanceof Error ? error.message : String(error)}`
        );
        return [];
      })
    : [];
  const cuts = await filmCuts(shotsFile, pass).catch((error: unknown) => {
    warn(
      `could not read cut history: ${error instanceof Error ? error.message : String(error)}`
    );
    return [];
  });
  const entries = Object.values(manifest.entries);
  if (entries.length === 0) {
    emit({ cuts, entries: [], pass, shotsFile }, () => {
      note(`no tasks recorded yet; run \`vs generate ${shotsFile}\` first`);
      printCuts(cuts);
    });
    return;
  }

  const rows = Object.values(manifest.entries).map((entry) => ({
    ...entry,
    availableVersions: (entry.versions ?? [])
      .filter(
        (revision) =>
          revision.status === "downloaded" && revision.outputPath !== undefined
      )
      .map((revision) => revision.version),
    complete: isComplete(entry, manifestDir),
    latestVersion: latestRevision(entry)?.version,
    selectedVersion: selectedRevision(entry)?.version,
  }));

  const report = {
    cuts,
    entries: rows,
    pass,
    shotsFile,
    ...(options.refresh ? { lostSubmits: lost } : {}),
  };
  emit(report, () => {
    const width = Math.max(...rows.map((row) => row.shotId.length));
    for (const row of rows) {
      let hue: "green" | "red" | "yellow" = "yellow";
      if (row.status === "failed" || row.status === "cancelled") {
        hue = "red";
      } else if (row.complete) {
        hue = "green";
      }
      const revisions =
        row.latestVersion === undefined
          ? ""
          : `  latest v${String(row.latestVersion).padStart(3, "0")}${
              row.selectedVersion === undefined
                ? ""
                : ` · selected v${String(row.selectedVersion).padStart(3, "0")}`
            }${
              row.availableVersions.length === 0
                ? ""
                : ` · available ${row.availableVersions
                    .map((version) => `v${String(version).padStart(3, "0")}`)
                    .join(", ")}`
            }`;
      line(
        `${row.shotId.padEnd(width)}  ${color(hue, row.status.padEnd(10))}  ${row.taskId}${revisions}${row.outputPath ? `  ${row.outputPath}` : ""}${row.error ? `  ${color("red", row.error)}` : ""}`
      );
    }
    printLostSubmits(lost, shotsFile);
    printCuts(cuts);
  });
}
