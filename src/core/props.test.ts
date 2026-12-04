/*
 * Checks props: their boxes sit where the file says, odd files are cleaned up, and "Drop to floor"
 * lands a character on a seat or a step but not on top of a wall it stands next to, and follows the top of each shape.
 * Run: npm test
 */

// #region Setup
import { describe, expect, it } from 'vitest';
import { newProp, normalizeProp, propBoxes, shapeTopAt } from './props.ts';
import { dropToFloor } from './reach.ts';
import { buildRig, type CharacterProfile } from './rig.ts';
import bush from '../../characters/bush.oc.json';
import potat from '../../characters/potat.oc.json';
import sitOnChair from '../../poses/sit-chair.pose.json';
// #endregion

// #region Tests
describe('props', () => {
  it('stands one solid on the floor at the prop\'s spot, the size of its box', () => {
    const cube = newProp('box', [1, 0, 2]);
    const boxes = propBoxes({ ...cube, turn: 30 });
    expect(boxes).toHaveLength(1);
    expect(boxes[0].center).toEqual([1, cube.size[1] / 2, 2]);
    expect(boxes[0].halfSize).toEqual(cube.size.map((size) => size / 2));
    expect(boxes[0].turnDegrees).toBe(30);
    expect(boxes[0].shape).toBe('box');
  });

  it('cleans up props from files: unknown kinds (old furniture too), missing numbers, silly sizes', () => {
    const prop = normalizeProp({ kind: 'sofa' as never, position: [1, 'x' as never, 2] as never, size: [100, -1, 0.3] as never, color: 'red' });
    expect(prop.kind).toBe('box');
    expect(prop.position).toEqual([1, 0, 2]);
    expect(prop.size).toEqual([5, 0.05, 0.3]);
    expect(prop.color).toMatch(/^#/);
    expect(normalizeProp({ kind: 'chair' as never, size: [0.45, 0.45, 0.45] })).toMatchObject({ kind: 'box', size: [0.45, 0.45, 0.45] });
  });

  it('drops a small sitting character onto a cube for a seat, feet hanging', () => {
    const rig = buildRig(bush as CharacterProfile);
    const pose = { position: [0, 0, 0] as [number, number, number], joints: sitOnChair.joints };
    const onFloor = dropToFloor(rig, pose);
    const seat = { ...newProp('box', [0, 0, 0]), size: [0.45, 0.45, 0.45] as [number, number, number] };
    const onSeat = dropToFloor(rig, pose, propBoxes(seat));
    expect(onSeat.position![1]).toBeGreaterThan(onFloor.position![1] + 0.1);
  });

  it('steps up onto a low block under the feet, but not onto a tall slab next to the body', () => {
    const rig = buildRig(potat as CharacterProfile);
    const standing = { position: [0, 0, 0] as [number, number, number] };
    const step = { ...newProp('box', [0, 0, 0]), size: [0.8, 0.2, 0.4] as [number, number, number] };
    expect(dropToFloor(rig, standing, propBoxes(step)).position![1]).toBeCloseTo(0.2, 2);

    const wall = { ...newProp('box', [0, 0, -0.2]), size: [2, 2.4, 0.12] as [number, number, number] };
    expect(dropToFloor(rig, standing, propBoxes(wall)).position![1]).toBeCloseTo(0, 2);
  });

  it('knows the top of every basic shape: flat, round, pointed, sloped', () => {
    expect(shapeTopAt('box', 0.9, 0.9)).toBe(1);
    expect(shapeTopAt('cylinder', 0.9, 0.9)).toBeNull();
    expect(shapeTopAt('sphere', 0, 0)).toBe(1);
    expect(shapeTopAt('cone', 0, 0.5)).toBeCloseTo(0, 5);
    expect(shapeTopAt('pyramid', 0.5, 0)).toBeCloseTo(0, 5);
    expect(shapeTopAt('prism', 0, 1)).toBe(1);
    expect(shapeTopAt('ramp', 0, -1)).toBe(1);
    expect(shapeTopAt('ramp', 0, 1)).toBe(-1);
    expect(shapeTopAt('dome', 0, 0)).toBe(1);
  });

  it('stands a character on a cylinder top, and higher up a ramp toward its back', () => {
    const rig = buildRig(potat as CharacterProfile);
    const standing = { position: [0, 0, 0] as [number, number, number] };
    const drum = { ...newProp('cylinder', [0, 0, 0]), size: [0.8, 0.2, 0.8] as [number, number, number] };
    expect(dropToFloor(rig, standing, propBoxes(drum)).position![1]).toBeCloseTo(0.2, 2);

    const ramp = { ...newProp('ramp', [0, 0, 0]), size: [1, 0.2, 2] as [number, number, number] };
    const low = dropToFloor(rig, { position: [0, 0, 0.6] }, propBoxes(ramp)).position![1];
    const high = dropToFloor(rig, { position: [0, 0, -0.6] }, propBoxes(ramp)).position![1];
    expect(high).toBeGreaterThan(low + 0.05);
  });
});
// #endregion
