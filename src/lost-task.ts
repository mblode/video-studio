import type { ListedTask } from "./ark.js";
import { normalizeModelId } from "./models.js";
import { DURATION_AUTO } from "./types.js";
import type { ManifestRevision } from "./types.js";

/**
 * Which of Ark's tasks could be a submit whose answer never arrived.
 *
 * The list reply carries no prompt, so this narrows and never decides: two
 * takes of one shot, or two shots with the same settings, look identical here.
 * A field the reply leaves out cannot rule a task out, because hiding the paid
 * task is the expensive mistake and showing one too many is not.
 */

/** Clock skew between this machine and Ark. */
const EARLIEST_MS = 2 * 60 * 1000;
/** The attempt is recorded before the POST, which may then wait out 429s. */
const LATEST_MS = 15 * 60 * 1000;
/** Ark reports whole seconds, rounded down from the real frame count. */
const DURATION_SLACK_SECONDS = 1;

function agrees<T>(sent: T | undefined, listed: T | undefined): boolean {
  return sent === undefined || listed === undefined || sent === listed;
}

function createdNear(submittedAt: string, createdAt?: number): boolean {
  if (createdAt === undefined) {
    return true;
  }
  const delta = createdAt * 1000 - Date.parse(submittedAt);
  return delta >= -EARLIEST_MS && delta <= LATEST_MS;
}

function sameModel(sent: string, listed: string | undefined): boolean {
  // Ark lists an `ep-` inference endpoint under the model behind it.
  return (
    listed === undefined ||
    sent.startsWith("ep-") ||
    normalizeModelId(sent) === normalizeModelId(listed)
  );
}

export function couldBeTask(
  attempt: Pick<ManifestRevision, "params" | "submittedAt">,
  task: ListedTask
): boolean {
  const { params, submittedAt } = attempt;
  if (!createdNear(submittedAt, task.created_at)) {
    return false;
  }
  if (!params) {
    return true;
  }
  return (
    sameModel(params.model, task.model) &&
    (params.duration === DURATION_AUTO ||
      task.duration === undefined ||
      Math.abs(params.duration - task.duration) <= DURATION_SLACK_SECONDS) &&
    (params.ratio === "adaptive" || agrees<string>(params.ratio, task.ratio)) &&
    agrees<string>(params.resolution, task.resolution) &&
    agrees(params.seed, task.seed) &&
    agrees(params.generateAudio, task.generate_audio)
  );
}
