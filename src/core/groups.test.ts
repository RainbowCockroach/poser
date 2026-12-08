/*
 * Checks groups: the middle of a group, sliding and turning its members around it (a turned character's body swings
 * exactly like its spot), unique names, and cleaning up the group list of a scene file.
 * Run: npm test
 */

// #region Setup
import { describe, expect, it } from 'vitest';
import { characterPlacement, groupPivot, movePlacement, normalizeGroups, placeCharacter, uniqueGroupName } from './groups.ts';
import { forwardKinematics, solvePose, type Pose } from './pose.ts';
import { buildRig, type CharacterProfile } from './rig.ts';
import bush from '../../characters/bush.oc.json';
// #endregion

// #region Tests
describe('groups', () => {
  it('puts the middle under the average spot, at the lowest height', () => {
    expect(groupPivot([[0, 0, 0], [2, 1.5, 1], [1, 0.4, -1]])).toEqual([1, 0, 0]);
    expect(groupPivot([])).toEqual([0, 0, 0]);
    expect(groupPivot([[0, -0.4, 0], [2, 0, 0]])).toEqual([1, 0, 0]);
    expect(groupPivot([[0, 2, 0], [2, 2.5, 0]])).toEqual([1, 2, 0]);
  });

  it('slides a placement without turning it', () => {
    expect(movePlacement({ position: [1, 0, 2], turn: 30 }, [0, 0, 0], [0.5, 0.1, -1], 0)).toEqual({ position: [1.5, 0.1, 1], turn: 30 });
  });

  it('swings a placement around the middle the way a turn of 90 faces +Z toward +X', () => {
    const moved = movePlacement({ position: [0, 0, 1], turn: 0 }, [0, 0, 0], [0, 0, 0], 90);
    expect(moved.position).toEqual([1, 0, 0]);
    expect(moved.turn).toBe(90);
    expect(movePlacement({ position: [0, 0, 0], turn: 170 }, [0, 0, 0], [0, 0, 0], 30).turn).toBe(-160);
  });

  it('keeps the middle where it is while the members swing around it', () => {
    const spots: [number, number, number][] = [[0, 0, 0], [2, 0, 0], [1, 0, 3]];
    const pivot = groupPivot(spots);
    const turned = spots.map((position) => movePlacement({ position, turn: 0 }, pivot, [0, 0, 0], 47).position);
    const after = groupPivot(turned);
    expect(after[0]).toBeCloseTo(pivot[0], 2);
    expect(after[2]).toBeCloseTo(pivot[2], 2);
  });

  it('turns a character\'s whole body with its spot, so nothing in the group shifts against the rest', () => {
    const rig = buildRig(bush as CharacterProfile);
    const pose: Pose = { position: [1, 0, 0.5], joints: { pelvis: { turn: 20 }, shoulder_l: { flexion: 60 } } };
    const pivot: [number, number, number] = [0, 0, 0];
    const turned = placeCharacter(pose, movePlacement(characterPlacement(pose), pivot, [0, 0, 0], 90));
    expect(turned.joints?.shoulder_l).toEqual({ flexion: 60 });
    expect(turned.joints?.pelvis?.turn).toBe(110);

    const handBefore = forwardKinematics(rig, solvePose(pose)).wrist_l.position;
    const handAfter = forwardKinematics(rig, solvePose(turned)).wrist_l.position;
    expect(handAfter.x).toBeCloseTo(handBefore.z, 2);
    expect(handAfter.z).toBeCloseTo(-handBefore.x, 2);
    expect(handAfter.y).toBeCloseTo(handBefore.y, 5);
  });

  it('numbers a name that is taken', () => {
    expect(uniqueGroupName('Group', [])).toBe('Group');
    expect(uniqueGroupName('Group', ['group', 'Group 2'])).toBe('Group 3');
    expect(uniqueGroupName('  ', ['Group'])).toBe('Group 2');
  });

  it('cleans up the group list of a file and adds groups only objects name', () => {
    const groups = normalizeGroups([{ name: 'Table', hidden: true }, { name: 'Table' }, { name: '' }, 'odd', { name: 'Band', locked: 'yes' }], ['Table', 'Sofa', undefined, 'Sofa']);
    expect(groups).toEqual([{ name: 'Table', hidden: true }, { name: 'Band' }, { name: 'Sofa' }]);
    expect(normalizeGroups(undefined, [])).toEqual([]);
  });
});
// #endregion
