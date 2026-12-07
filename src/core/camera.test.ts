/*
 * Checks camera lenses and saved views: lens to angle of view, the dolly that keeps the subject's size,
 * and views from files that are broken.
 * Run: npm test
 */

// #region Setup
import { describe, expect, it } from 'vitest';
import { distanceForLens, fieldOfViewDegrees, fisheyeEquivalentLensMm, fisheyePoint, fisheyeRay, DEFAULT_FISHEYE_DEGREES, normalizeView, steerView } from './camera.ts';
// #endregion

// #region Tests
describe('camera', () => {
  it('steers a view around, over, along and toward its target', () => {
    const view = { position: [0, 1, 5] as [number, number, number], target: [0, 1, 0] as [number, number, number], lensMm: 33 };
    const turned = steerView(view, { turnDegrees: 90 });
    expect(turned.position[0]).toBeCloseTo(5, 6);
    expect(turned.position[2]).toBeCloseTo(0, 6);
    expect(turned.target).toEqual(view.target);

    const raised = steerView(view, { tiltDegrees: 30 });
    expect(raised.position[1]).toBeCloseTo(1 + 5 * Math.sin(Math.PI / 6), 6);
    expect(steerView(view, { tiltDegrees: 500 }).position[1]).toBeLessThan(6);

    const slid = steerView(view, { slideAcross: 0.1, slideUp: 0.1 });
    expect(slid.target[0]).toBeCloseTo(0.5, 6);
    expect(slid.target[1]).toBeCloseTo(1.5, 6);
    expect(slid.position[2] - slid.target[2]).toBeCloseTo(5, 6);

    expect(steerView(view, { zoom: 0.2 }).position[2]).toBeCloseTo(4, 6);
    expect(steerView(view, { zoom: 5 }).position[2]).toBeGreaterThan(0);
  });

  it('turns a full-frame lens into the vertical angle of view', () => {
    expect(fieldOfViewDegrees(50)).toBeCloseTo(26.99, 1);
    expect(fieldOfViewDegrees(24)).toBeGreaterThan(fieldOfViewDegrees(85));
  });

  it('moves the camera so the subject keeps its size when the lens changes', () => {
    const visibleHeight = (distance: number, lensMm: number) => 2 * distance * Math.tan((fieldOfViewDegrees(lensMm) * Math.PI) / 360);
    const distance = distanceForLens(5, 33, 85);
    expect(distance).toBeGreaterThan(5);
    expect(visibleHeight(distance, 85)).toBeCloseTo(visibleHeight(5, 33), 6);
  });

  it('keeps good views, clamps the lens, and drops broken ones', () => {
    expect(normalizeView({ position: [0, 1, 5], target: [0, 1, 0], lensMm: 500, name: '  Low angle  ' })).toEqual({ position: [0, 1, 5], target: [0, 1, 0], lensMm: 200, name: 'Low angle' });
    expect(normalizeView({ position: [0, 1, 5], target: [0, 1, 0] })?.lensMm).toBe(33);
    expect(normalizeView({ position: [0, 1] as never, target: [0, 1, 0] })).toBeNull();
    expect(normalizeView({ position: [0, 1, 0], target: [0, 1, 0] })).toBeNull();
  });
  it('bends fisheye rays evenly by angle, reaching half the fisheye angle in the corners, and maps them back', () => {
    const halfDiagonal = Math.hypot(1.6, 1);
    for (const degrees of [100, DEFAULT_FISHEYE_DEGREES, 160]) {
      const [cornerX, cornerY] = fisheyeRay(1.6, 1, halfDiagonal, degrees);
      expect((Math.atan(Math.hypot(cornerX, cornerY)) * 180) / Math.PI).toBeCloseTo(degrees / 2, 3);
      const [backX, backY] = fisheyePoint(...fisheyeRay(0.7, -0.3, halfDiagonal, degrees), halfDiagonal, degrees);
      expect(backX).toBeCloseTo(0.7, 6);
      expect(backY).toBeCloseTo(-0.3, 6);
    }
    expect(fisheyeEquivalentLensMm(halfDiagonal, DEFAULT_FISHEYE_DEGREES)).toBeGreaterThan(14);
    expect(fisheyeEquivalentLensMm(halfDiagonal, DEFAULT_FISHEYE_DEGREES)).toBeLessThan(24);
    expect(fisheyeEquivalentLensMm(halfDiagonal, 100)).toBeGreaterThan(fisheyeEquivalentLensMm(halfDiagonal, 160));
  });
  it('keeps the fisheye angle only with the fisheye on, clamped, and leaves out the default', () => {
    const view = { position: [0, 1, 3] as [number, number, number], target: [0, 1, 0] as [number, number, number], lensMm: 33 };
    expect(normalizeView({ ...view, fisheye: true })).toEqual({ ...view, fisheye: true });
    expect(normalizeView({ ...view, fisheye: true, fisheyeDegrees: 200 })?.fisheyeDegrees).toBe(160);
    expect(normalizeView({ ...view, fisheye: true, fisheyeDegrees: 120.4 })?.fisheyeDegrees).toBe(120);
    expect(normalizeView({ ...view, fisheyeDegrees: 120 })?.fisheyeDegrees).toBeUndefined();
  });
});
// #endregion
