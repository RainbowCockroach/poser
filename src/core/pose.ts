/*
 * Pose = anatomical joint angles in degrees, e.g. { joints: { elbow_l: { flexion: 90 } } }.
 * Each control (elbow_l, lumbar, index_l...) has named motions with a positive direction
 * (flexion, abduction, internal_rotation...) and limits from normal human range of motion.
 * Coupled movement like a real body:
 *   - a spine bend spreads over two vertebra segments, the neck over neck and head
 *   - the last finger knuckle follows the middle one at about 3/4
 *   - fingers spread less as they bend and lean toward the base of the thumb; the ring and little finger
 *     bones of the palm curl with their fingers, so a fist cups the palm
 *   - wrist bend and side tilt limit each other (an oval range, widest along the dart thrower's motion)
 *   - raising an arm lifts the shoulder girdle (scapulohumeral rhythm, about 2:1 above 30 degrees)
 * Shoulder angles are measured against the chest, so the girdle lift never changes where the arm points.
 * Run the checks: npm test
 */

// #region Setup
import { Euler, Quaternion, Vector3 } from 'three';
import type { Rig, Vec3 } from './rig.ts';
// #endregion

// #region Types
export interface Pose {
  position?: Vec3;
  joints?: Record<string, Record<string, number>>;
}

export interface Motion {
  axis: Vec3;
  min: number;
  max: number;
  bones: [bone: string, share: number][];
  // Scaled by the cosine of this motion of the same control: a finger can't spread once its knuckle is bent 90.
  fadesWith?: string;
}

export interface Control {
  label: string;
  motions: Record<string, Motion>;
  // Motions turn one after another in the listed order, each about the already moved bone, the way clinicians
  // measure the hip: lift the thigh, then swing it out, then roll it. Without this they blend into one swing.
  isInOrder?: boolean;
}

export interface SolvedPose {
  position: Vec3;
  rotations: Record<string, Quaternion>;
}

export interface PoseFile {
  format: 'poser.pose/1';
  name: string;
  joints: Record<string, Record<string, number>>;
}

export type MirrorMode = 'left-to-right' | 'right-to-left' | 'flip';

export interface BoneWorld {
  position: Vector3;
  quaternion: Quaternion;
}
// #endregion

// #region Config
// Defined for the left side and midline; right-side controls are mirrored below.
// Axes are in the bone's rest frame (see rig.ts): a positive angle moves the body part in the named direction.
const LEFT_AND_MIDLINE_CONTROLS: Record<string, Control> = {
  pelvis: {
    label: 'Pelvis (whole body)',
    motions: {
      turn: { axis: [0, 1, 0], min: -180, max: 180, bones: [['pelvis', 1]] },
      forward_tilt: { axis: [1, 0, 0], min: -90, max: 90, bones: [['pelvis', 1]] },
      side_tilt: { axis: [0, 0, -1], min: -90, max: 90, bones: [['pelvis', 1]] },
    },
  },
  lumbar: {
    label: 'Lower back',
    motions: {
      flexion: { axis: [1, 0, 0], min: -20, max: 50, bones: [['lumbar_lower', 0.5], ['lumbar_upper', 0.5]] },
      side_bend: { axis: [0, 0, -1], min: -20, max: 20, bones: [['lumbar_lower', 0.5], ['lumbar_upper', 0.5]] },
      rotation: { axis: [0, 1, 0], min: -10, max: 10, bones: [['lumbar_lower', 0.5], ['lumbar_upper', 0.5]] },
    },
  },
  thoracic: {
    label: 'Upper back / chest',
    motions: {
      flexion: { axis: [1, 0, 0], min: -15, max: 30, bones: [['thoracic_lower', 0.5], ['thoracic_upper', 0.5]] },
      side_bend: { axis: [0, 0, -1], min: -15, max: 15, bones: [['thoracic_lower', 0.5], ['thoracic_upper', 0.5]] },
      rotation: { axis: [0, 1, 0], min: -35, max: 35, bones: [['thoracic_lower', 0.5], ['thoracic_upper', 0.5]] },
    },
  },
  neck: {
    label: 'Neck and head',
    motions: {
      flexion: { axis: [1, 0, 0], min: -55, max: 45, bones: [['neck', 0.6], ['head', 0.4]] },
      side_bend: { axis: [0, 0, -1], min: -40, max: 40, bones: [['neck', 0.6], ['head', 0.4]] },
      // Most head turning happens at the top vertebra (C1-C2), so the head bone takes the larger share.
      rotation: { axis: [0, 1, 0], min: -70, max: 70, bones: [['neck', 0.4], ['head', 0.6]] },
    },
  },
  shoulder_girdle_l: {
    label: 'Left shoulder girdle (shrug)',
    motions: {
      elevation: { axis: [0, 0, 1], min: -10, max: 35, bones: [['clavicle_l', 1]] },
      protraction: { axis: [0, -1, 0], min: -20, max: 20, bones: [['clavicle_l', 1]] },
    },
  },
  shoulder_l: {
    label: 'Left shoulder',
    motions: {
      flexion: { axis: [-1, 0, 0], min: -60, max: 180, bones: [['shoulder_l', 1]] },
      abduction: { axis: [0, 0, 1], min: -30, max: 180, bones: [['shoulder_l', 1]] },
      internal_rotation: { axis: [0, -1, 0], min: -90, max: 70, bones: [['shoulder_l', 1]] },
    },
  },
  elbow_l: {
    label: 'Left elbow and forearm',
    motions: {
      flexion: { axis: [-1, 0, 0], min: 0, max: 150, bones: [['elbow_l', 1]] },
      pronation: { axis: [0, -1, 0], min: -80, max: 80, bones: [['elbow_l', 1]] },
    },
  },
  wrist_l: {
    label: 'Left wrist',
    motions: {
      flexion: { axis: [0, 0, -1], min: -70, max: 80, bones: [['wrist_l', 1]] },
      radial_deviation: { axis: [-1, 0, 0], min: -30, max: 20, bones: [['wrist_l', 1]] },
    },
  },
  thumb_l: {
    label: 'Left thumb',
    // The base (CMC) is a saddle joint: across the palm, away from the palm, and a turn of the thumb about its own
    // length (opposition) that brings its pad to face the fingers. The two knuckles curl it across the palm, because
    // a thumb's nail faces sideways compared to the fingers' nails.
    // Limits put the thumb metacarpal at the measured angles to the index metacarpal: about 61 in front of the palm
    // and 63 out to the side at most (goniometry of 100 adults, PMC3653006), and flat in the palm plane for a hand on a table.
    motions: {
      cmc_flexion: { axis: [1, 0, 0], min: -40, max: 50, bones: [['thumb_1_l', 1]] },
      cmc_abduction: { axis: [0, 0, -1], min: -30, max: 35, bones: [['thumb_1_l', 1]] },
      cmc_opposition: { axis: [0, 1, 0], min: -10, max: 35, bones: [['thumb_1_l', 1]] },
      mcp_flexion: { axis: [0.7, 0, -0.71], min: -10, max: 60, bones: [['thumb_2_l', 1]] },
      ip_flexion: { axis: [0.7, 0, -0.71], min: -15, max: 85, bones: [['thumb_3_l', 1]] },
    },
  },
  // Each knuckle bends about a slightly slanted axis, so bent fingers lean toward the base of the thumb, more toward
  // the little finger (a bent finger points at the scaphoid). Neighbours lean nearly alike, so they stay side by side.
  index_l: fingerControl('Left index finger', 'index', [-1, 0, 0], 0),
  middle_l: fingerControl('Left middle finger', 'middle', [-1, 0, 0], 4),
  ring_l: fingerControl('Left ring finger', 'ring', [1, 0, 0], 8),
  pinky_l: fingerControl('Left pinky', 'pinky', [1, 0, 0], 10),
  // Passive ranges with the knee bent: sitting cross-legged takes about 88 flexion, 29 abduction and 62 (up to 82)
  // external rotation (Ganokroj 2021), and the knee about 150; kneeling on the heels takes the knee to about 155.
  hip_l: {
    label: 'Left hip',
    isInOrder: true,
    motions: {
      flexion: { axis: [-1, 0, 0], min: -20, max: 130, bones: [['hip_l', 1]] },
      abduction: { axis: [0, 0, 1], min: -30, max: 50, bones: [['hip_l', 1]] },
      internal_rotation: { axis: [0, -1, 0], min: -80, max: 45, bones: [['hip_l', 1]] },
    },
  },
  knee_l: {
    label: 'Left knee',
    motions: {
      flexion: { axis: [1, 0, 0], min: 0, max: 155, bones: [['knee_l', 1]] },
    },
  },
  ankle_l: {
    label: 'Left ankle',
    motions: {
      // 20 degrees is the textbook passive value; standing with the body weight on it (lunge, deep squat) the ankle bends about 35.
      dorsiflexion: { axis: [-1, 0, 0], min: -50, max: 35, bones: [['ankle_l', 1]] },
      inversion: { axis: [0, 0, -1], min: -15, max: 35, bones: [['ankle_l', 1]] },
    },
  },
  toes_l: {
    label: 'Left toes',
    motions: {
      flexion: { axis: [1, 0, 0], min: -60, max: 40, bones: [['toes_l', 1]] },
    },
  },
};

export const CONTROLS: Record<string, Control> = mirrorControls(LEFT_AND_MIDLINE_CONTROLS);

export const CONTROL_FOR_BONE: Record<string, string> = Object.fromEntries(
  Object.entries(CONTROLS)
    .flatMap(([controlName, control]) =>
      Object.values(control.motions).flatMap((motion) => motion.bones.map(([bone]) => [bone, controlName] as const)),
    )
    .reverse(),
);
// The ring and little finger palm bones move only with their fingers; clicking them picks the palm, like the rest of it.
for (const side of ['l', 'r']) for (const finger of ['ring', 'pinky']) CONTROL_FOR_BONE[`${finger}_0_${side}`] = `wrist_${side}`;

// solvePose runs tens of thousands of times per touch or hold, so each motion's unit axis is worked out once here.
const CONTROLS_IN_SOLVE_ORDER = Object.entries(CONTROLS).map(([controlName, control]) => ({
  controlName,
  isInOrder: control.isInOrder === true,
  motions: Object.entries(control.motions).map(([motionName, motion]) => {
    const axis = new Vector3(...motion.axis).normalize();
    return { motionName, motion, axis, isTwist: Math.abs(axis.y) === 1 };
  }),
}));
// Keyed by a rig bone's own restRotationDegrees array, which never changes once the rig is built.
const REST_ROTATIONS = new WeakMap<Vec3, Quaternion>();

const ARM_CONTROLS = ['shoulder_girdle', 'shoulder', 'elbow', 'wrist', 'thumb', 'index', 'middle', 'ring', 'pinky'];
const LEG_CONTROLS = ['hip', 'knee', 'ankle', 'toes'];
const ARM_LIFT_BEFORE_GIRDLE_MOVES = 30;
const MAX_AUTOMATIC_GIRDLE_ELEVATION = 30;
// Palm bones that curl with their finger's knuckle, per degree of it: about 10 for the ring finger's and 10-15 for the
// little finger's in a fist; the index and middle ones don't move. The little finger's also turns toward the thumb,
// measured at 10-15 but kept to about 5 so it doesn't run into the bent ring finger.
const PALM_CUPPING = [
  { finger: 'ring', bend: 0.1, turnTowardThumb: 0 },
  { finger: 'pinky', bend: 0.15, turnTowardThumb: 0.06 },
];
// Wrist limits by quarter: bend (flexion +, extension -) and tilt (toward the thumb +, the little finger -). The two
// quarters of the dart thrower's motion (bent back toward the thumb, forward toward the little finger) stay roomy.
const WRIST_LIMITS = { flexion: 80, extension: 70, towardThumb: 20, towardLittleFinger: 30 };
const WRIST_OVAL_POWER = 2;
const WRIST_DART_THROW_POWER = 4;
// #endregion

// #region Main flow
export function solvePose(pose: Pose, options: { ignoreLimits?: boolean } = {}): SolvedPose {
  // Per bone: a swing (where the segment points) and a twist (turn around its own long Y axis).
  const swings: Record<string, { sum: Vector3; largestDegrees: number }> = {};
  const twistDegrees: Record<string, number> = {};
  const inOrder: Record<string, Quaternion> = {};

  for (const { controlName, isInOrder, motions } of CONTROLS_IN_SOLVE_ORDER) {
    const requestedAngles = pose.joints?.[controlName];
    if (!requestedAngles) continue;
    const angles = !options.ignoreLimits && controlName.startsWith('wrist_') ? limitWrist(requestedAngles) : requestedAngles;

    for (const { motionName, motion, axis, isTwist } of motions) {
      const requested = angles[motionName];
      if (!requested) continue;
      let degrees = options.ignoreLimits ? requested : Math.min(motion.max, Math.max(motion.min, requested));
      if (motion.fadesWith) degrees *= Math.cos((Math.min(90, Math.max(0, angles[motion.fadesWith] ?? 0)) * Math.PI) / 180);
      for (const [bone, share] of motion.bones) {
        if (isInOrder) {
          inOrder[bone] = (inOrder[bone] ?? new Quaternion()).multiply(new Quaternion().setFromAxisAngle(axis, (degrees * share * Math.PI) / 180));
          continue;
        }
        if (isTwist) {
          twistDegrees[bone] = (twistDegrees[bone] ?? 0) + degrees * share * axis.y;
          continue;
        }
        swings[bone] ??= { sum: new Vector3(), largestDegrees: 0 };
        swings[bone].sum.addScaledVector(axis, degrees * share);
        swings[bone].largestDegrees = Math.max(swings[bone].largestDegrees, Math.abs(degrees * share));
      }
    }
  }

  const rotations: Record<string, Quaternion> = {};
  for (const bone of new Set([...Object.keys(swings), ...Object.keys(twistDegrees)])) {
    // Combined swing turns by the largest single angle, toward the blend of the motions:
    // flexion 90 + abduction 90 = horizontal, halfway between front and side.
    const hasSwing = swings[bone] && swings[bone].sum.lengthSq() > 1e-12;
    const swing = hasSwing ? new Quaternion().setFromAxisAngle(swings[bone].sum.clone().normalize(), (swings[bone].largestDegrees * Math.PI) / 180) : new Quaternion();
    const twist = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), ((twistDegrees[bone] ?? 0) * Math.PI) / 180);
    // The pelvis turn is a heading in the world, so it goes outside the tilt; every other twist is around the bent segment.
    rotations[bone] = bone === 'pelvis' ? twist.multiply(swing) : swing.multiply(twist);
  }
  Object.assign(rotations, inOrder);

  for (const side of ['l', 'r']) {
    const arm = rotations[`shoulder_${side}`] ?? new Quaternion();
    const armDirection = new Vector3(0, -1, 0).applyQuaternion(arm);
    const armLiftDegrees = (armDirection.angleTo(new Vector3(0, -1, 0)) * 180) / Math.PI;
    const liftShare = Math.min(1, Math.max(0, (armLiftDegrees - ARM_LIFT_BEFORE_GIRDLE_MOVES) / (180 - ARM_LIFT_BEFORE_GIRDLE_MOVES)));
    const elevationAxis = new Vector3(...CONTROLS[`shoulder_girdle_${side}`].motions.elevation.axis);
    const automaticLift = new Quaternion().setFromAxisAngle(elevationAxis, (liftShare * MAX_AUTOMATIC_GIRDLE_ELEVATION * Math.PI) / 180);

    const girdle = (rotations[`clavicle_${side}`] ?? new Quaternion()).clone().multiply(automaticLift);
    rotations[`clavicle_${side}`] = girdle;
    rotations[`shoulder_${side}`] = girdle.clone().invert().multiply(arm);

    // The same axes as a finger's own bend and twist, mirrored for the right hand like every right-side control.
    const towardPalm = new Vector3(0, 0, side === 'l' ? -1 : 1);
    const towardThumb = new Vector3(0, side === 'l' ? 1 : -1, 0);
    for (const { finger, bend, turnTowardThumb } of PALM_CUPPING) {
      const knuckle = Math.min(90, Math.max(0, pose.joints?.[`${finger}_${side}`]?.base_flexion ?? 0));
      if (knuckle === 0) continue;
      const curl = new Quaternion().setFromAxisAngle(towardPalm, (knuckle * bend * Math.PI) / 180);
      rotations[`${finger}_0_${side}`] = curl.multiply(new Quaternion().setFromAxisAngle(towardThumb, (knuckle * turnTowardThumb * Math.PI) / 180));
    }
  }

  return { position: pose.position ?? [0, 0, 0], rotations };
}

export function forwardKinematics(rig: Rig, solved: SolvedPose): Record<string, BoneWorld> {
  const world: Record<string, BoneWorld> = {};
  for (const bone of rig.bones) {
    const local = restRotation(bone.restRotationDegrees).multiply(solved.rotations[bone.name] ?? new Quaternion());
    const offset = new Vector3(...bone.offset);
    if (!bone.parent) {
      world[bone.name] = { position: offset.add(new Vector3(...solved.position)), quaternion: local };
      continue;
    }
    const parent = world[bone.parent];
    world[bone.name] = {
      position: offset.applyQuaternion(parent.quaternion).add(parent.position),
      quaternion: parent.quaternion.clone().multiply(local),
    };
  }
  return world;
}

export function mirrorPose(pose: Pose, mode: MirrorMode): Pose {
  const joints: Record<string, Record<string, number>> = {};
  for (const [controlName, angles] of Object.entries(pose.joints ?? {})) {
    const side = controlName.match(/_(l|r)$/)?.[1];
    const otherSide = controlName.replace(/_(l|r)$/, side === 'l' ? '_r' : '_l');

    if (!side) {
      if (mode !== 'flip') {
        joints[controlName] = angles;
        continue;
      }
      // A midline bend or turn to the left becomes the same to the right; forward stays forward. The heading stays.
      const flipped: Record<string, number> = {};
      for (const [motionName, degrees] of Object.entries(angles)) {
        const isSideways = CONTROLS[controlName]?.motions[motionName]?.axis[0] === 0;
        flipped[motionName] = isSideways && !(controlName === 'pelvis' && motionName === 'turn') ? -degrees : degrees;
      }
      joints[controlName] = flipped;
      continue;
    }

    // Right-side controls are defined as mirror images, so the same angles mean the mirrored motion.
    if (mode === 'flip') joints[otherSide] = angles;
    if (mode === 'left-to-right' && side === 'l') joints[controlName] = joints[otherSide] = angles;
    if (mode === 'right-to-left' && side === 'r') joints[controlName] = joints[otherSide] = angles;
  }
  return { ...pose, joints };
}

// Copies the whole arm (shoulder to fingertips) or leg (hip to toes) that this control belongs to onto the other side.
export function copyLimbToOtherSide(pose: Pose, controlName: string): Pose {
  const side = controlName.match(/_(l|r)$/)?.[1];
  if (!side) return pose;
  const otherSide = side === 'l' ? 'r' : 'l';
  const base = controlName.replace(/_(l|r)$/, '');
  const limb = LEG_CONTROLS.includes(base) ? LEG_CONTROLS : ARM_CONTROLS;
  const joints = { ...pose.joints };
  for (const part of limb) {
    const angles = joints[`${part}_${side}`];
    if (angles) joints[`${part}_${otherSide}`] = angles;
    else delete joints[`${part}_${otherSide}`];
  }
  return { ...pose, joints };
}

export function restRotation(degrees: Vec3 | undefined): Quaternion {
  if (!degrees) return new Quaternion();
  const cached = REST_ROTATIONS.get(degrees);
  if (cached) return cached.clone();
  const toRadians = Math.PI / 180;
  const rotation = new Quaternion().setFromEuler(new Euler(degrees[0] * toRadians, degrees[1] * toRadians, degrees[2] * toRadians, 'XYZ'));
  REST_ROTATIONS.set(degrees, rotation);
  return rotation.clone();
}
// #endregion

// #region Helpers
// Shrinks a bend plus tilt that together go past the wrist's oval range back onto it, keeping their proportion.
function limitWrist(angles: Record<string, number>): Record<string, number> {
  const bend = Math.min(WRIST_LIMITS.flexion, Math.max(-WRIST_LIMITS.extension, angles.flexion ?? 0));
  const tilt = Math.min(WRIST_LIMITS.towardThumb, Math.max(-WRIST_LIMITS.towardLittleFinger, angles.radial_deviation ?? 0));
  const isDartThrow = (bend < 0 && tilt > 0) || (bend > 0 && tilt < 0);
  const power = isDartThrow ? WRIST_DART_THROW_POWER : WRIST_OVAL_POWER;
  const bendShare = Math.abs(bend) / (bend >= 0 ? WRIST_LIMITS.flexion : WRIST_LIMITS.extension);
  const tiltShare = Math.abs(tilt) / (tilt >= 0 ? WRIST_LIMITS.towardThumb : WRIST_LIMITS.towardLittleFinger);
  const reach = bendShare ** power + tiltShare ** power;
  const scale = reach > 1 ? reach ** (-1 / power) : 1;
  return { ...angles, flexion: bend * scale, radial_deviation: tilt * scale };
}

function fingerControl(label: string, finger: string, spreadAxis: Vec3, leanTowardThumbDegrees: number): Control {
  const lean = (leanTowardThumbDegrees * Math.PI) / 180;
  return {
    label,
    motions: {
      base_flexion: { axis: [-Math.sin(lean), 0, -Math.cos(lean)], min: -30, max: 90, bones: [[`${finger}_1_l`, 1]] },
      spread: { axis: spreadAxis, min: -15, max: 20, bones: [[`${finger}_1_l`, 1]], fadesWith: 'base_flexion' },
      // The fingertip joint can't move on its own in a real hand; it follows the middle joint at about 3/4 (0.75 over
      // all fingers gripping cylinders, Shimawaki 2019; 0.57-0.77 in a fist, Mentzel 2011). Middle joint up to 105
      // (103-107 across studies, Lee & Jung 2015 review).
      middle_flexion: { axis: [0, 0, -1], min: 0, max: 105, bones: [[`${finger}_2_l`, 1], [`${finger}_3_l`, 0.75]] },
    },
  };
}

function mirrorControls(controls: Record<string, Control>): Record<string, Control> {
  const result: Record<string, Control> = {};
  for (const [name, control] of Object.entries(controls)) {
    result[name] = control;
    if (!name.endsWith('_l')) continue;

    const motions: Record<string, Motion> = {};
    for (const [motionName, motion] of Object.entries(control.motions)) {
      motions[motionName] = {
        ...motion,
        // A mirrored rotation keeps its X component and flips Y and Z, so "abduction" still means "away from the body".
        axis: [motion.axis[0], -motion.axis[1], -motion.axis[2]],
        bones: motion.bones.map(([bone, share]) => [bone.replace(/_l$/, '_r'), share]),
      };
    }
    result[name.replace(/_l$/, '_r')] = { ...control, label: control.label.replace(/^Left/, 'Right'), motions };
  }
  return result;
}
// #endregion
