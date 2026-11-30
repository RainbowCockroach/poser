/*
 * touch() from core/body.ts as a promise that runs in a worker (touch.worker.ts), so a long solve doesn't freeze the
 * page. A browser that can't start the worker runs it on the page instead, a moment after the call so a notice
 * set just before it still shows.
 */

// #region Setup
import { buildRig, type CharacterProfile } from '../core/rig';
import { touch, type TouchResult, type TouchSide } from '../core/body';
import type { Pose } from '../core/pose';
// #endregion

// #region Config
export interface TouchJob {
  characters: { name: string; profile: CharacterProfile; pose: Pose }[];
  index: number;
  part: string;
  targetIndex: number;
  targetPart: string;
  side: TouchSide;
}

const PAINT_FIRST_MILLISECONDS = 30;

const pending = new Map<number, { resolve: (result: TouchResult) => void; reject: (error: Error) => void }>();
let nextJobId = 0;
let worker: Worker | null = null;
let isWorkerBroken = false;
// #endregion

// #region Main flow
export function touchOffThread(job: TouchJob): Promise<TouchResult> {
  if (!worker && !isWorkerBroken) {
    try {
      worker = new Worker(new URL('./touch.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<{ id: number; result?: TouchResult; error?: string }>) => {
        const { id, result, error } = event.data;
        const waiter = pending.get(id);
        pending.delete(id);
        if (error !== undefined || !result) waiter?.reject(new Error(error ?? 'The touch could not be worked out'));
        else waiter?.resolve(result);
      };
      worker.onerror = (event) => {
        console.warn('Touch runs on the page from now on: the worker failed', event.message);
        isWorkerBroken = true;
        worker = null;
        for (const waiter of pending.values()) waiter.reject(new Error('The touch could not be worked out; try again.'));
        pending.clear();
      };
    } catch (error) {
      console.warn('Touch runs on the page: this browser cannot start the worker', error);
      isWorkerBroken = true;
    }
  }

  if (!worker) {
    return new Promise((resolve, reject) =>
      setTimeout(() => {
        try {
          const posed = job.characters.map((character) => ({ name: character.name, rig: buildRig(character.profile), pose: character.pose }));
          resolve(touch(posed, job.index, job.part, job.targetIndex, job.targetPart, job.side));
        } catch (error) {
          reject(error as Error);
        }
      }, PAINT_FIRST_MILLISECONDS),
    );
  }

  nextJobId += 1;
  const id = nextJobId;
  const running = worker;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    running.postMessage({ id, job });
  });
}
// #endregion
