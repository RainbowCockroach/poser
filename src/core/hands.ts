/*
 * Hand shapes: a whole hand in one step (fist, point, grip…) instead of fourteen finger sliders.
 * A shape is the angles of the five finger controls (thumb_l, index_l…), written for the left hand;
 * right-hand controls are mirror images in pose.ts, so the same angles make the same shape on the right.
 * Applying a shape replaces only the finger controls, so the wrist and the rest of the pose stay.
 * Saved shapes ("poser.hand/1" files) are the same finger angles with a name, read off either hand.
 * Run the checks: npm test
 */

// #region Setup
import { CONTROLS, type Pose } from './pose.ts';
// #endregion

// #region Types and config
export type HandSide = 'l' | 'r' | 'both';

export interface HandShape {
  label: string;
  fingers: Record<string, Record<string, number>>;
}

export type FingerAngles = Record<string, Record<string, number>>;

export interface HandShapeFile {
  format: 'poser.hand/1';
  name: string;
  fingers: FingerAngles;
}

export const FINGER_CONTROLS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
// "Curl all" and "Spread all" move these together; the middle finger is what the others spread away from.
const LONG_FINGERS = ['index', 'middle', 'ring', 'pinky'];
const SPREADING_FINGERS = ['index', 'ring', 'pinky'];

const CURLED = { base_flexion: 85, middle_flexion: 100 };
const THUMB_OVER_FINGERS = { cmc_flexion: -10, cmc_abduction: -10, cmc_opposition: -10, mcp_flexion: 30, ip_flexion: 45 };

export const HAND_SHAPES: Record<string, HandShape> = {
  relaxed: {
    label: 'Relaxed',
    fingers: {
      thumb: { cmc_flexion: 5, cmc_abduction: 5, mcp_flexion: 10, ip_flexion: 15 },
      index: { base_flexion: 15, middle_flexion: 20 },
      middle: { base_flexion: 20, middle_flexion: 25 },
      ring: { base_flexion: 25, middle_flexion: 30 },
      pinky: { base_flexion: 30, middle_flexion: 35 },
    },
  },
  fist: {
    label: 'Fist',
    fingers: { thumb: THUMB_OVER_FINGERS, index: CURLED, middle: CURLED, ring: CURLED, pinky: CURLED },
  },
  flat: {
    label: 'Flat',
    fingers: { thumb: { cmc_flexion: -5, cmc_abduction: -10 }, index: {}, middle: {}, ring: {}, pinky: {} },
  },
  spread: {
    label: 'Spread',
    fingers: {
      thumb: { cmc_flexion: -25, cmc_abduction: 10, mcp_flexion: -5, ip_flexion: -10 },
      index: { spread: 15, base_flexion: -5 },
      middle: { base_flexion: -5 },
      ring: { spread: 12, base_flexion: -5 },
      pinky: { spread: 20, base_flexion: -5 },
    },
  },
  point: {
    label: 'Point',
    fingers: { thumb: { cmc_flexion: 10, cmc_abduction: -5, cmc_opposition: -10, mcp_flexion: 20, ip_flexion: 35 }, index: {}, middle: CURLED, ring: CURLED, pinky: CURLED },
  },
  peace: {
    label: 'Peace',
    fingers: { thumb: { cmc_flexion: 40, cmc_abduction: 10, cmc_opposition: -5, mcp_flexion: -10, ip_flexion: 35 }, index: { spread: 12 }, middle: { spread: -12 }, ring: CURLED, pinky: CURLED },
  },
  // Fitted around a handle about 4.5 cm thick that crosses the palm slightly diagonally, as in holding a hammer.
  grip: {
    label: 'Grip',
    fingers: {
      thumb: { cmc_flexion: 20, cmc_abduction: 10, cmc_opposition: 35, mcp_flexion: 10, ip_flexion: -15 },
      index: { base_flexion: 37.5, middle_flexion: 50 },
      middle: { base_flexion: 50, middle_flexion: 60 },
      ring: { base_flexion: 60, middle_flexion: 52.5 },
      pinky: { base_flexion: 60, middle_flexion: 35 },
    },
  },
  pinch: {
    label: 'Pinch',
    fingers: {
      thumb: { cmc_flexion: 20, cmc_abduction: 20, mcp_flexion: 20, ip_flexion: -15 },
      index: { base_flexion: 75, middle_flexion: 30 },
      middle: { base_flexion: 10, middle_flexion: 10, spread: -5 },
      ring: { base_flexion: 15, middle_flexion: 15, spread: 5 },
      pinky: { base_flexion: 20, middle_flexion: 20, spread: 12 },
    },
  },
};
// #endregion

// #region Main flow
export function applyHandShape(pose: Pose, side: HandSide, shapeName: string): Pose {
  const shape = HAND_SHAPES[shapeName];
  if (!shape) throw new Error(`Unknown hand shape "${shapeName}". Known: ${Object.keys(HAND_SHAPES).join(', ')}`);
  return applyFingers(pose, side, shape.fingers);
}

export function applyFingers(pose: Pose, side: HandSide, fingers: FingerAngles): Pose {
  const joints = { ...pose.joints };
  for (const handSide of side === 'both' ? ['l', 'r'] : [side]) {
    for (const finger of FINGER_CONTROLS) {
      const angles = fingers[finger] ?? {};
      if (Object.keys(angles).length === 0) delete joints[`${finger}_${handSide}`];
      else joints[`${finger}_${handSide}`] = { ...angles };
    }
  }
  return { ...pose, joints };
}

// The same numbers mean the same shape on either hand, so a shape read off the right hand fits the left one too.
export function readFingers(pose: Pose, side: 'l' | 'r'): FingerAngles {
  return Object.fromEntries(FINGER_CONTROLS.map((finger) => [finger, { ...pose.joints?.[`${finger}_${side}`] }]));
}

// The fingers and the wrist; the arm stays where it is.
export function copyHandToOtherSide(pose: Pose, side: 'l' | 'r'): Pose {
  const other = side === 'l' ? 'r' : 'l';
  const joints = { ...applyFingers(pose, other, readFingers(pose, side)).joints };
  const wrist = pose.joints?.[`wrist_${side}`];
  if (wrist) joints[`wrist_${other}`] = { ...wrist };
  else delete joints[`wrist_${other}`];
  return { ...pose, joints };
}

// The average curl of the four long fingers, and a new pose with each of them curled that much more.
export function fingersCurl(pose: Pose, side: 'l' | 'r'): number {
  return average(LONG_FINGERS.map((finger) => pose.joints?.[`${finger}_${side}`]?.base_flexion ?? 0));
}

export function curlFingers(pose: Pose, side: 'l' | 'r', degrees: number): Pose {
  return addToFingers(pose, side, LONG_FINGERS, ['base_flexion', 'middle_flexion'], degrees);
}

export function fingersSpread(pose: Pose, side: 'l' | 'r'): number {
  return average(SPREADING_FINGERS.map((finger) => pose.joints?.[`${finger}_${side}`]?.spread ?? 0));
}

export function spreadFingers(pose: Pose, side: 'l' | 'r', degrees: number): Pose {
  return addToFingers(pose, side, SPREADING_FINGERS, ['spread'], degrees);
}
// #endregion

// #region Helpers
function addToFingers(pose: Pose, side: 'l' | 'r', fingers: string[], motions: string[], degrees: number): Pose {
  const joints = { ...pose.joints };
  for (const finger of fingers) {
    const control = `${finger}_${side}`;
    const angles = { ...joints[control] };
    for (const motion of motions) {
      const limits = CONTROLS[control].motions[motion];
      angles[motion] = Math.round(Math.min(limits.max, Math.max(limits.min, (angles[motion] ?? 0) + degrees)) * 10) / 10;
    }
    joints[control] = angles;
  }
  return { ...pose, joints };
}

function average(values: number[]) {
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
}
// #endregion
