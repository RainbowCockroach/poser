/*
 * Props: basic shapes (cube, cylinder, sphere, cone, pyramid, triangle, ramp, dome) to build furniture from.
 * Each prop is one solid filling its box, so the app draws it, the CLI render traces it, and "Drop to floor" lands a
 * character on its top with the same shape. Size is width × height × depth in meters. A prop at rest faces +Z like a
 * character, so a ramp's high end is on its −Z side. Files with a kind this doesn't know (the old chair, wall, …)
 * open it as a cube of the same size.
 * Run the checks: npm test
 */

// #region Setup
import { Vector3 } from 'three';
import type { Vec3 } from './rig.ts';
// #endregion

// #region Types and config
export type PropKind = 'box' | 'cylinder' | 'sphere' | 'cone' | 'pyramid' | 'prism' | 'ramp' | 'dome';

export interface SceneProp {
  kind: PropKind;
  // Floor point under the middle of the prop.
  position: Vec3;
  turn: number;
  size: Vec3;
  color: string;
}

export interface PropBox {
  center: Vec3;
  halfSize: Vec3;
  turnDegrees: number;
  shape: PropKind;
}

// A solid in its box scaled to −1…1 on every axis: inside every plane (normal · point ≤ offset) and, when it has one,
// inside the quadric Σ scale·(point − center)² + constant ≤ 0 (a sphere, a cylinder's side, a cone's side).
export interface ShapeSolid {
  planes: [number, number, number, number][];
  quadric?: { scale: Vec3; center: Vec3; constant: number };
}

export const PROP_KINDS: Record<PropKind, { label: string; size: Vec3; color: string }> = {
  box: { label: 'Cube', size: [0.5, 0.5, 0.5], color: '#c9b79c' },
  cylinder: { label: 'Cylinder', size: [0.5, 0.5, 0.5], color: '#c9b79c' },
  sphere: { label: 'Sphere', size: [0.5, 0.5, 0.5], color: '#c9b79c' },
  cone: { label: 'Cone', size: [0.5, 0.6, 0.5], color: '#c9b79c' },
  pyramid: { label: 'Pyramid', size: [0.5, 0.5, 0.5], color: '#c9b79c' },
  prism: { label: 'Triangle', size: [0.5, 0.45, 0.5], color: '#c9b79c' },
  ramp: { label: 'Ramp', size: [0.5, 0.4, 0.8], color: '#c9b79c' },
  dome: { label: 'Dome', size: [0.5, 0.25, 0.5], color: '#c9b79c' },
};

const BOX_PLANES: ShapeSolid['planes'] = [[1, 0, 0, 1], [-1, 0, 0, 1], [0, 1, 0, 1], [0, -1, 0, 1], [0, 0, 1, 1], [0, 0, -1, 1]];
// Slanted sides: |x| ≤ (1 − y) / 2 is x + y/2 ≤ 1/2.
export const SHAPE_SOLIDS: Record<PropKind, ShapeSolid> = {
  box: { planes: BOX_PLANES },
  cylinder: { planes: BOX_PLANES, quadric: { scale: [1, 0, 1], center: [0, 0, 0], constant: -1 } },
  sphere: { planes: BOX_PLANES, quadric: { scale: [1, 1, 1], center: [0, 0, 0], constant: -1 } },
  cone: { planes: BOX_PLANES, quadric: { scale: [1, -0.25, 1], center: [0, 1, 0], constant: 0 } },
  pyramid: { planes: [...BOX_PLANES, [1, 0.5, 0, 0.5], [-1, 0.5, 0, 0.5], [0, 0.5, 1, 0.5], [0, 0.5, -1, 0.5]] },
  prism: { planes: [...BOX_PLANES, [1, 0.5, 0, 0.5], [-1, 0.5, 0, 0.5]] },
  ramp: { planes: [...BOX_PLANES, [0, 1, 1, 0]] },
  dome: { planes: BOX_PLANES, quadric: { scale: [1, 0.25, 1], center: [0, -1, 0], constant: -1 } },
};

export const MIN_PROP_SIZE = 0.05;
export const MAX_PROP_SIZE = 5;
// #endregion

// #region Main flow
export function newProp(kind: PropKind, position: Vec3 = [0, 0, 0.8]): SceneProp {
  const defaults = PROP_KINDS[kind];
  return { kind, position, turn: 0, size: [...defaults.size], color: defaults.color };
}

export function normalizeProp(data: Partial<SceneProp>): SceneProp {
  const kind = data.kind && data.kind in PROP_KINDS ? data.kind : 'box';
  const defaults = PROP_KINDS[kind];
  const number = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
  const position = Array.isArray(data.position) ? data.position : [];
  const size = Array.isArray(data.size) ? data.size : [];
  return {
    kind,
    position: [number(position[0], 0), number(position[1], 0), number(position[2], 0)],
    turn: number(data.turn, 0),
    size: [0, 1, 2].map((axis) => Math.min(MAX_PROP_SIZE, Math.max(MIN_PROP_SIZE, number(size[axis], defaults.size[axis])))) as Vec3,
    color: /^#[0-9a-f]{6}$/i.test(data.color ?? '') ? data.color! : defaults.color,
  };
}

// The solid a prop is, in the world. A list, so code that lands on or draws props can take any number of them.
export function propBoxes(prop: SceneProp): PropBox[] {
  const [width, height, depth] = prop.size;
  const center = new Vector3(...prop.position).add(new Vector3(0, height / 2, 0));
  return [{ center: center.toArray() as Vec3, halfSize: [width / 2, height / 2, depth / 2], turnDegrees: prop.turn, shape: prop.kind }];
}

// The top of a solid above a point of its footprint, both in the −1…1 box (x, z in; y out), or null off the footprint.
export function shapeTopAt(shape: PropKind, x: number, z: number): number | null {
  if (Math.abs(x) > 1 || Math.abs(z) > 1) return null;
  const round = x * x + z * z;
  if (shape === 'box') return 1;
  if (shape === 'ramp') return -z;
  if (shape === 'prism') return 1 - 2 * Math.abs(x);
  if (shape === 'pyramid') return 1 - 2 * Math.max(Math.abs(x), Math.abs(z));
  if (round > 1) return null;
  if (shape === 'cylinder') return 1;
  if (shape === 'cone') return 1 - 2 * Math.sqrt(round);
  if (shape === 'sphere') return Math.sqrt(1 - round);
  return -1 + 2 * Math.sqrt(1 - round);
}
// #endregion
