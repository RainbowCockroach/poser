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

export const HAND_SHAPES: Record<string, HandShape> = {
  // The resting cascade: each finger a little more curled than the one before it (Neff & Seidel 2006, between the
  // hanging and the weightless measurements), the thumb loosely beside the index.
  relaxed: {
    label: 'Relaxed',
    fingers: {
      thumb: { cmc_flexion: 8, cmc_abduction: 5, cmc_opposition: 15, mcp_flexion: 15, ip_flexion: 25 },
      index: { base_flexion: 22, middle_flexion: 32 },
      middle: { base_flexion: 30, middle_flexion: 42 },
      ring: { base_flexion: 37, spread: 2, middle_flexion: 50 },
      pinky: { base_flexion: 44, spread: 4, middle_flexion: 56 },
    },
  },
  // Each finger curls a little more than the one before it, and the thumb lies across the index and middle fingers.
  fist: {
    label: 'Fist',
    fingers: {
      thumb: { cmc_flexion: 10, cmc_abduction: -5, cmc_opposition: 10, mcp_flexion: 35, ip_flexion: 45 },
      index: { base_flexion: 82, middle_flexion: 95 },
      middle: { base_flexion: 86, middle_flexion: 98 },
      ring: { base_flexion: 89, middle_flexion: 100 },
      pinky: { base_flexion: 90, middle_flexion: 100 },
    },
  },
  flat: {
    label: 'Flat',
    fingers: { thumb: { cmc_flexion: -5, cmc_abduction: -25 }, index: {}, middle: {}, ring: {}, pinky: {} },
  },
  spread: {
    label: 'Spread',
    fingers: {
      thumb: { cmc_flexion: -40, cmc_abduction: -15, mcp_flexion: -5, ip_flexion: -10 },
      index: { spread: 15, base_flexion: -5 },
      middle: { base_flexion: -5 },
      ring: { spread: 12, base_flexion: -5 },
      pinky: { spread: 20, base_flexion: -5 },
    },
  },
  point: {
    label: 'Pointing',
    fingers: {
      thumb: { cmc_flexion: 12, cmc_abduction: -5, cmc_opposition: -8, mcp_flexion: 25, ip_flexion: 40 },
      index: { base_flexion: 2, middle_flexion: 6 },
      middle: { base_flexion: 82, middle_flexion: 95 },
      ring: { base_flexion: 86, middle_flexion: 100 },
      pinky: { base_flexion: 90, middle_flexion: 100 },
    },
  },
  peace: {
    label: 'Peace',
    fingers: {
      thumb: { cmc_flexion: 40, cmc_abduction: 10, cmc_opposition: -5, mcp_flexion: 0, ip_flexion: 45 },
      index: { base_flexion: 5, spread: 17, middle_flexion: 8 },
      middle: { base_flexion: 5, spread: -15, middle_flexion: 8 },
      ring: { base_flexion: 85, middle_flexion: 100 },
      pinky: { base_flexion: 90, middle_flexion: 100 },
    },
  },
  // Around a handle about 3.5-4 cm thick running diagonally across the palm (hammer, bat), so the fingers curl more
  // toward the pinky; the thumb wraps the other side and rests on the index and middle fingers.
  grip: {
    label: 'Strong grip',
    fingers: {
      thumb: { cmc_flexion: 20, cmc_abduction: 20, cmc_opposition: -10, mcp_flexion: 10, ip_flexion: 35 },
      index: { base_flexion: 42.5, middle_flexion: 50 },
      middle: { base_flexion: 52.5, middle_flexion: 55 },
      ring: { base_flexion: 62.5, middle_flexion: 45 },
      pinky: { base_flexion: 60, middle_flexion: 30 },
    },
  },
  // Tip to tip, the index at a measured tip pinch (Chao 1989: MCP 48, PIP 50). The thumb rises from the thumb-side
  // edge of the palm and curves gently; swinging it across the palm instead makes it poke out of the middle of the palm.
  pinch: {
    label: 'Pinch',
    fingers: {
      thumb: { cmc_abduction: 5, mcp_flexion: 10, ip_flexion: 20 },
      index: { base_flexion: 48, middle_flexion: 50 },
      middle: { base_flexion: 25, spread: -3, middle_flexion: 30 },
      ring: { base_flexion: 32, spread: 3, middle_flexion: 38 },
      pinky: { base_flexion: 40, spread: 8, middle_flexion: 45 },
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
