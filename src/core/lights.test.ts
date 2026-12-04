/*
 * Checks scene lights: hand-written light data gets cleaned up, aiming and direction agree, and falloff is real.
 * Run: npm test
 */

// #region Setup
import { describe, expect, it } from 'vitest';
import { aimToward, BRIGHTNESS_METERS, floorHit, LIGHT_PRESETS, lightDirection, lightFalloff, lightForFile, MAX_BRIGHTNESS, normalizeLight } from './lights.ts';
// #endregion

// #region Tests
describe('lights', () => {
  it('fills in a half-written spot and keeps values in range', () => {
    const light = normalizeLight({ kind: 'spot', brightness: 99, cone: 200, tilt: -300, turn: 270 });
    expect(light.brightness).toBe(MAX_BRIGHTNESS);
    expect(light.cone).toBe(80);
    expect(light.tilt).toBe(-90);
    expect(light.turn).toBe(-90);
    expect(light.softness).toBeGreaterThanOrEqual(0);
    expect(light.reach).toBeGreaterThan(0);
  });

  it('turns color names into hex for the color pickers', () => {
    expect(normalizeLight({ kind: 'sun', color: 'white' }).color).toBe('#ffffff');
  });

  it('never lets the sky cast shadows', () => {
    expect(normalizeLight({ kind: 'sky', shadows: true }).shadows).toBe(false);
  });

  it('points turn 0 toward +Z, turn 90 toward +X and tilt -90 straight down', () => {
    expect(lightDirection({ turn: 0, tilt: 0 })[2]).toBeCloseTo(1);
    expect(lightDirection({ turn: 90, tilt: 0 })[0]).toBeCloseTo(1);
    expect(lightDirection({ turn: 37, tilt: -90 })[1]).toBeCloseTo(-1);
  });

  it('aims at a point and its ray then passes through that point', () => {
    const from: [number, number, number] = [2, 3, -1];
    const point: [number, number, number] = [-0.5, 0, 0.8];
    const aim = aimToward(from, point);
    const hit = floorHit({ position: from, ...aim })!;
    expect(hit[0]).toBeCloseTo(point[0], 1);
    expect(hit[2]).toBeCloseTo(point[2], 1);
  });

  it('has no floor spot for a light that points up', () => {
    expect(floorHit({ position: [0, 2, 0], turn: 0, tilt: 10 })).toBeNull();
  });

  it('gives its brightness at 3 m, more when closer and nothing past its reach', () => {
    expect(lightFalloff(BRIGHTNESS_METERS, 1000)).toBeCloseTo(1, 3);
    expect(lightFalloff(1.5, 1000)).toBeCloseTo(4, 2);
    expect(lightFalloff(12, 10)).toBe(0);
  });

  it('saves only what means something for each kind', () => {
    expect(Object.keys(lightForFile(normalizeLight({ kind: 'sky' }))).sort()).toEqual(['brightness', 'color', 'groundColor', 'kind']);
    expect(lightForFile(normalizeLight({ kind: 'lamp' }))).not.toHaveProperty('tilt');
    expect(lightForFile(normalizeLight({ kind: 'sun' }))).not.toHaveProperty('reach');
  });

  it('has presets that are already clean', () => {
    for (const preset of LIGHT_PRESETS) {
      for (const light of preset.lights) expect(normalizeLight(light)).toEqual(light);
    }
  });
});
// #endregion
