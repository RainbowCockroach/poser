/*
 * Checks that the rig is the right height and that joints move the anatomical way.
 * Run: npm test
 */

// #region Setup
import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { buildRig, type CharacterProfile } from './rig.ts';
import { forwardKinematics, solvePose, type Pose } from './pose.ts';
import potat from '../../characters/potat.oc.json';
import seana from '../../characters/seana.oc.json';
import notMad from '../../characters/not-mad.oc.json';
import bush from '../../characters/bush.oc.json';
// #endregion

// #region Config
const CHARACTERS = [potat, seana, notMad, bush] as CharacterProfile[];
// #endregion

// #region Tests
describe('rig proportions', () => {
  for (const profile of CHARACTERS) {
    it(`${profile.name} is exactly ${profile.heightCm} cm and stands on the ground`, () => {
      const rig = buildRig(profile);
      const world = forwardKinematics(rig, solvePose({}));
      const headBone = rig.bones.find((bone) => bone.name === 'head')!;
      const skull = headBone.shapes[0];
      if (skull.kind !== 'ellipsoid') throw new Error('Head shape changed');
      const crown = world.head.position.y + skull.center[1] + skull.radii[1];
      expect(crown).toBeCloseTo(profile.heightCm / 100, 2);

      const footBone = rig.bones.find((bone) => bone.name === 'ankle_l')!;
      const foot = footBone.shapes[1];
      if (foot.kind !== 'capsule') throw new Error('Foot shape changed');
      const sole = world.ankle_l.position.y + foot.start[1] - foot.radiusStart * foot.squash![1];
      expect(sole).toBeCloseTo(0, 2);
    });
  }

  it('Bush is a chibi: head is over a quarter of the height', () => {
    const rig = buildRig(bush as CharacterProfile);
    expect(rig.headHeight / rig.heightMeters).toBeGreaterThan(0.25);
  });

  it('a hand is about 11% of the height at any head count, a toddler a little more and wider', () => {
    const handOf = (heightCm: number, headsTall: number) => {
      const rig = buildRig({ heightCm, proportions: { headsTall } } as CharacterProfile);
      const bone = (name: string) => rig.bones.find((entry) => entry.name === name)!;
      const capsuleOf = (name: string) => bone(name).shapes.find((shape) => shape.kind === 'capsule')!;
      const tip = [1, 2, 3].reduce((sum, index) => {
        const phalanx = capsuleOf(`middle_${index}_l`);
        return phalanx.kind === 'capsule' ? sum - phalanx.end[1] : sum;
      }, -bone('middle_1_l').offset[1]);
      const palm = capsuleOf('wrist_l');
      const wrist = capsuleOf('elbow_l');
      if (palm.kind !== 'capsule' || wrist.kind !== 'capsule') throw new Error('Hand shapes changed');
      return { share: tip / (heightCm / 100), width: (2 * palm.radiusEnd) / tip, wrist: wrist.radiusEnd / palm.radiusEnd };
    };
    for (const [heightCm, headsTall] of [[170, 7.5], [135, 6.3], [110, 5.5]]) {
      expect(handOf(heightCm, headsTall).share).toBeCloseTo(0.11, 2);
      expect(handOf(heightCm, headsTall).width).toBeCloseTo(0.45, 2);
    }
    const toddler = handOf(85, 4);
    expect(toddler.share).toBeCloseTo(0.118, 2);
    expect(toddler.width).toBeCloseTo(0.5, 2);
    expect(toddler.wrist).toBeCloseTo(0.72, 2);
  });
});

describe('joint motions', () => {
  const rig = buildRig(potat as CharacterProfile);
  const pointAt = (pose: Pose, from: string, to: string) => {
    const world = forwardKinematics(rig, solvePose(pose));
    return world[to].position.clone().sub(world[from].position).normalize();
  };

  it('elbow flexion brings the forearm forward', () => {
    const direction = pointAt({ joints: { elbow_l: { flexion: 90 } } }, 'elbow_l', 'wrist_l');
    expect(direction.z).toBeCloseTo(1, 3);
  });

  it('knee flexion sends the shin backward', () => {
    const direction = pointAt({ joints: { knee_r: { flexion: 90 } } }, 'knee_r', 'ankle_r');
    expect(direction.z).toBeCloseTo(-1, 3);
  });

  it('abduction moves each arm away from the body on its own side', () => {
    const leftArm = pointAt({ joints: { shoulder_l: { abduction: 90 } } }, 'shoulder_l', 'elbow_l');
    const rightArm = pointAt({ joints: { shoulder_r: { abduction: 90 } } }, 'shoulder_r', 'elbow_r');
    expect(leftArm.x).toBeCloseTo(1, 3);
    expect(rightArm.x).toBeCloseTo(-1, 3);
  });

  it('flexion plus abduction points the arm halfway between front and side', () => {
    const direction = pointAt({ joints: { shoulder_l: { flexion: 90, abduction: 90 } } }, 'shoulder_l', 'elbow_l');
    expect(direction.y).toBeCloseTo(0, 3);
    expect(direction.x).toBeCloseTo(direction.z, 3);
  });

  it('the pelvis turn stays a heading when the body tilts forward', () => {
    const world = forwardKinematics(rig, solvePose({ joints: { pelvis: { turn: 90, forward_tilt: 30 } } }));
    const up = new Vector3(0, 1, 0).applyQuaternion(world.pelvis.quaternion);
    expect(up.x).toBeGreaterThan(0.4);
  });

  it('raising the arm lifts the shoulder girdle but the arm still points straight up', () => {
    const rest = forwardKinematics(rig, solvePose({}));
    const raisedPose = { joints: { shoulder_l: { flexion: 180 } } };
    const raised = forwardKinematics(rig, solvePose(raisedPose));
    expect(raised.shoulder_l.position.y).toBeGreaterThan(rest.shoulder_l.position.y + 0.02);
    expect(pointAt(raisedPose, 'shoulder_l', 'elbow_l').y).toBeCloseTo(1, 3);
  });

  it('limits clamp impossible angles', () => {
    const overBent = pointAt({ joints: { elbow_l: { flexion: 300 } } }, 'elbow_l', 'wrist_l');
    const maxBent = pointAt({ joints: { elbow_l: { flexion: 150 } } }, 'elbow_l', 'wrist_l');
    expect(overBent.distanceTo(maxBent)).toBeLessThan(1e-6);
  });

  it('turning the head left makes the face point to the character left (+X)', () => {
    const world = forwardKinematics(rig, solvePose({ joints: { neck: { rotation: 70 } } }));
    const facing = new Vector3(0, 0, 1).applyQuaternion(world.head.quaternion);
    expect(facing.x).toBeGreaterThan(0.9);
  });

  it('the fingertip follows the middle finger joint', () => {
    const solved = solvePose({ joints: { index_l: { middle_flexion: 90 }, pinky_l: { middle_flexion: 90 } } });
    const share = (finger: string) => Math.acos(solved.rotations[`${finger}_3_l`].w) / Math.acos(solved.rotations[`${finger}_2_l`].w);
    expect(share('index')).toBeCloseTo(0.75, 2);
    expect(share('pinky')).toBeCloseTo(0.75, 2);
  });

  it('a finger spreads less as it bends and cannot spread at all bent 90', () => {
    const spreadAt = (bend: number) => {
      const spread = solvePose({ joints: { index_l: { base_flexion: bend, spread: 20 } } }).rotations.index_1_l;
      const plain = solvePose({ joints: { index_l: { base_flexion: bend } } }).rotations.index_1_l ?? new Quaternion();
      return (2 * Math.acos(Math.min(1, Math.abs(spread.dot(plain)))) * 180) / Math.PI;
    };
    expect(spreadAt(0)).toBeCloseTo(20, 0);
    expect(spreadAt(60)).toBeLessThan(spreadAt(30));
    expect(spreadAt(90)).toBeCloseTo(0, 1);
  });

  it('bent fingers lean toward the thumb, the little finger most, and its palm bone cups', () => {
    const rig = buildRig(potat as CharacterProfile);
    const towardThumb = (pose: Pose, finger: string) => {
      const world = forwardKinematics(rig, solvePose(pose));
      return world[`${finger}_3_l`].position.clone().sub(world.wrist_l.position).applyQuaternion(world.wrist_l.quaternion.clone().invert()).z;
    };
    const fist = { base_flexion: 90, middle_flexion: 100 };
    const lean = (finger: string) => towardThumb({ joints: { [`${finger}_l`]: fist } }, finger) - towardThumb({}, finger);
    expect(Math.abs(lean('index'))).toBeLessThan(0.002);
    expect(lean('pinky')).toBeGreaterThan(lean('ring'));
    expect(lean('ring')).toBeGreaterThan(0);

    expect(solvePose({}).rotations.pinky_0_l).toBeUndefined();
    const cupped = solvePose({ joints: { pinky_l: fist } }).rotations.pinky_0_l;
    expect((2 * Math.acos(cupped.w) * 180) / Math.PI).toBeGreaterThan(10);
  });

  it('the wrist bends less far while it is tilted, except along the dart thrower\'s motion', () => {
    const bendOf = (joints: Pose['joints']) => (2 * Math.acos(solvePose({ joints }).rotations.wrist_l.w) * 180) / Math.PI;
    const straight = bendOf({ wrist_l: { flexion: 80 } });
    const tiltedTowardThumb = bendOf({ wrist_l: { flexion: 80, radial_deviation: 20 } });
    const tiltedTowardLittleFinger = bendOf({ wrist_l: { flexion: 80, radial_deviation: -30 } });
    expect(straight).toBeCloseTo(80, 0);
    expect(tiltedTowardThumb).toBeLessThan(65);
    expect(tiltedTowardLittleFinger).toBeGreaterThan(tiltedTowardThumb);
    expect(solvePose({ joints: { wrist_l: { flexion: 80, radial_deviation: 20 } } }, { ignoreLimits: true }).rotations.wrist_l.w).toBeLessThan(
      solvePose({ joints: { wrist_l: { flexion: 80, radial_deviation: 20 } } }).rotations.wrist_l.w,
    );
  });

  it('swings a raised thigh out by the full abduction, then rolls it, like sitting cross-legged', () => {
    const rig = buildRig(potat as CharacterProfile);
    const world = forwardKinematics(rig, solvePose({ joints: { hip_l: { flexion: 90, abduction: 45, internal_rotation: -70 }, knee_l: { flexion: 150 } } }));
    const thigh = world.knee_l.position.clone().sub(world.hip_l.position).normalize();
    expect((Math.atan2(thigh.x, thigh.z) * 180) / Math.PI).toBeCloseTo(45, 0);
    const shin = world.ankle_l.position.clone().sub(world.knee_l.position).normalize();
    // The shin folds in across the body and lies nearly flat, not hanging down.
    expect(shin.x).toBeLessThan(-0.7);
    expect(Math.abs(shin.y)).toBeLessThan(0.3);
  });
});
// #endregion
