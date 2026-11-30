/*
 * Runs core/body.ts touch() off the page's thread. A whole-body lean can take a second or more on a phone, and
 * the page (camera, sliders, the "Touching…" notice) keeps moving meanwhile. touchOffThread.ts sends the jobs.
 */

// #region Setup
import { buildRig } from '../core/rig';
import { touch } from '../core/body';
import type { TouchJob } from './touchOffThread';
// #endregion

// #region Main flow
self.onmessage = (event: MessageEvent<{ id: number; job: TouchJob }>) => {
  const { id, job } = event.data;
  const posed = job.characters.map((character) => ({ name: character.name, rig: buildRig(character.profile), pose: character.pose }));
  try {
    const result = touch(posed, job.index, job.part, job.targetIndex, job.targetPart, job.side);
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: (error as Error).message });
  }
};
// #endregion
