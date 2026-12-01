/*
 * Checks the keys held while moving a whole object: Shift keeps one floor direction, Cmd or Ctrl snaps to the grid.
 * Run: npm test
 */

// #region Setup
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { steadyMove } from './MoveHandle';

const noKeys = { shiftKey: false, metaKey: false, ctrlKey: false };
// #endregion

// #region Tests
describe('steadyMove', () => {
  it('moves by the offset, rounded to millimeters', () => {
    expect(steadyMove(new Vector3(1, 0, 2), new Vector3(0.12345, 0, -0.5), noKeys)).toEqual([1.123, 0, 1.5]);
  });

  it('keeps only the bigger floor direction with Shift', () => {
    expect(steadyMove(new Vector3(0, 0, 0), new Vector3(0.3, 0, 0.1), { ...noKeys, shiftKey: true })).toEqual([0.3, 0, 0]);
    expect(steadyMove(new Vector3(0, 0, 0), new Vector3(0.1, 0, -0.4), { ...noKeys, shiftKey: true })).toEqual([0, 0, -0.4]);
  });

  it('snaps only what moved to 10 cm with Cmd or Ctrl', () => {
    expect(steadyMove(new Vector3(0.03, 0.5, 0.07), new Vector3(0.24, 0, 0), { ...noKeys, metaKey: true })).toEqual([0.3, 0.5, 0.07]);
    expect(steadyMove(new Vector3(0, 0.02, 0), new Vector3(0, 0.33, 0), { ...noKeys, ctrlKey: true })).toEqual([0, 0.4, 0]);
  });
});
// #endregion
