/*
 * Scene lights: the data format saved in scene files, the presets, and the math of where a light points.
 * A light is a free object like a prop: a `position` and a direction (`turn`, `tilt`), nothing it is tied to.
 * Spots and lamps get dimmer with distance like real ones; `brightness` is what they give at 3 m, and they fade
 * out by their `reach`. A sun only has a direction (its position just says where its marker sits) and a sky lights
 * everything evenly. The app draws them with three.js, the CLI's ray tracer (cli/render.ts) with the same math.
 * Run the checks: npm test
 */

// #region Setup
import { Color } from 'three';
import type { Vec3 } from './rig.ts';
// #endregion

// #region Types and config
export type LightKind = 'sun' | 'spot' | 'lamp' | 'sky';

export interface SceneLight {
  kind: LightKind;
  color: string;
  brightness: number;
  // Where the light is (meters). For a sun only where its marker is drawn; its shadows are centred where its ray lands.
  position: Vec3;
  // Degrees, like a prop's turn: 0 points toward +Z, 90 toward +X.
  turn: number;
  // Degrees: 0 points level, -90 straight down, 90 straight up.
  tilt: number;
  shadows: boolean;
  // Spot and lamp: the distance in meters where the light has faded out.
  reach?: number;
  // Spot: half the beam's width in degrees, and how soft its edge is (0 hard … 1 soft).
  cone?: number;
  softness?: number;
  // Sky: the color bounced up from the floor.
  groundColor?: string;
}

export const LIGHT_KINDS: { kind: LightKind; label: string }[] = [
  { kind: 'sun', label: 'Sun' },
  { kind: 'spot', label: 'Spot' },
  { kind: 'lamp', label: 'Lamp' },
  { kind: 'sky', label: 'Sky' },
];

// A spot or lamp gives exactly its `brightness` on things this far away: a usual distance from a light to a model.
export const BRIGHTNESS_METERS = 3;
export const MAX_BRIGHTNESS = 10;
export const MAX_REACH = 50;
const DEFAULT_REACH = 10;

export const LIGHT_PRESETS: { name: string; lights: SceneLight[] }[] = [
  {
    name: 'Soft day',
    lights: [
      { kind: 'sky', color: '#ffffff', groundColor: '#b9a99a', brightness: 1.2, position: [0, 3, 0], turn: 0, tilt: -90, shadows: false },
      { kind: 'sun', color: '#ffffff', brightness: 2, position: [3, 6, 4], turn: -143.1, tilt: -45, shadows: true },
    ],
  },
  {
    name: 'Studio',
    lights: [
      { kind: 'sky', color: '#ffffff', groundColor: '#8a8f9e', brightness: 0.4, position: [0, 3, 0], turn: 0, tilt: -90, shadows: false },
      { kind: 'spot', color: '#fff4e5', brightness: 5.5, position: [2.2, 3, 2.8], turn: -141.8, tilt: -29.3, shadows: true, reach: DEFAULT_REACH, cone: 35, softness: 0.5 },
      { kind: 'lamp', color: '#dce8ff', brightness: 1.2, position: [-3, 1.6, 2], turn: 0, tilt: 0, shadows: false, reach: DEFAULT_REACH },
      { kind: 'spot', color: '#ffffff', brightness: 3.3, position: [-1, 2.8, -3], turn: 18.4, tilt: -23.9, shadows: false, reach: DEFAULT_REACH, cone: 30, softness: 0.6 },
    ],
  },
  {
    name: 'Dramatic side',
    lights: [
      { kind: 'sky', color: '#9aa4c4', groundColor: '#2a2d3a', brightness: 0.15, position: [0, 3, 0], turn: 0, tilt: -90, shadows: false },
      { kind: 'spot', color: '#ffe2c0', brightness: 5.8, position: [3.5, 1.8, 0.3], turn: -94.9, tilt: -12.8, shadows: true, reach: DEFAULT_REACH, cone: 30, softness: 0.3 },
    ],
  },
  {
    name: 'Rim light',
    lights: [
      { kind: 'sky', color: '#ffffff', groundColor: '#6b6f80', brightness: 0.3, position: [0, 3, 0], turn: 0, tilt: -90, shadows: false },
      { kind: 'lamp', color: '#ffffff', brightness: 1, position: [1.5, 1.8, 3.5], turn: 0, tilt: 0, shadows: false, reach: DEFAULT_REACH },
      { kind: 'spot', color: '#9fd4ff', brightness: 7.2, position: [-2.2, 2.4, -2.6], turn: 40.2, tilt: -19.4, shadows: false, reach: DEFAULT_REACH, cone: 35, softness: 0.5 },
      { kind: 'spot', color: '#ffb28a', brightness: 7.2, position: [2.2, 2.4, -2.6], turn: -40.2, tilt: -19.4, shadows: false, reach: DEFAULT_REACH, cone: 35, softness: 0.5 },
    ],
  },
  {
    name: 'Stage pool',
    lights: [
      { kind: 'sky', color: '#7d86a8', groundColor: '#1f2230', brightness: 0.15, position: [0, 3, 0], turn: 0, tilt: -90, shadows: false },
      { kind: 'spot', color: '#fff1d6', brightness: 4, position: [0, 3.2, 0], turn: 0, tilt: -90, shadows: true, reach: DEFAULT_REACH, cone: 22, softness: 0.4 },
    ],
  },
  {
    name: 'From below',
    lights: [
      { kind: 'sky', color: '#7d86a8', groundColor: '#1f2230', brightness: 0.2, position: [0, 3, 0], turn: 0, tilt: -90, shadows: false },
      { kind: 'spot', color: '#ffd9a0', brightness: 1.8, position: [0.4, 0.15, 1.6], turn: -166, tilt: 34.9, shadows: true, reach: DEFAULT_REACH, cone: 45, softness: 0.4 },
    ],
  },
  {
    name: 'Night',
    lights: [
      { kind: 'sky', color: '#5a6aa0', groundColor: '#151826', brightness: 0.35, position: [0, 3, 0], turn: 0, tilt: -90, shadows: false },
      { kind: 'sun', color: '#a9c1ff', brightness: 0.8, position: [-3, 7, 2], turn: 123.7, tilt: -59, shadows: true },
    ],
  },
];

export const DEFAULT_LIGHTS = LIGHT_PRESETS[0].lights;
// #endregion

// #region Main flow
export function newLight(kind: LightKind, position: Vec3 = [0, 2.5, 1.5]): SceneLight {
  if (kind === 'sky') return { kind, color: '#ffffff', groundColor: '#8a8f9e', brightness: 0.5, position, turn: 0, tilt: -90, shadows: false };
  if (kind === 'sun') return { kind, color: '#ffffff', brightness: 2, position, turn: -150, tilt: -45, shadows: true };
  if (kind === 'lamp') return { kind, color: '#ffffff', brightness: 2, position, turn: 0, tilt: 0, shadows: true, reach: DEFAULT_REACH };
  return { kind, color: '#ffffff', brightness: 3, position, turn: 0, tilt: -90, shadows: true, reach: DEFAULT_REACH, cone: 30, softness: 0.4 };
}

// Scene files are written by hand and by agents, so anything missing or out of range gets a sane value.
export function normalizeLight(input: Partial<SceneLight>): SceneLight {
  const kind: LightKind = LIGHT_KINDS.some((entry) => entry.kind === input.kind) ? input.kind! : 'lamp';
  const fallback = newLight(kind);
  // Color pickers only understand "#rrggbb", so names like "white" become hex.
  const hexColor = (value: unknown, fallbackColor: string) => (typeof value === 'string' ? `#${new Color(value).getHexString()}` : fallbackColor);
  const numberOr = (value: unknown, fallbackValue: number, min: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallbackValue);
  const isVec3 = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every((number) => Number.isFinite(number));

  const light: SceneLight = {
    kind,
    color: hexColor(input.color, fallback.color),
    brightness: numberOr(input.brightness, fallback.brightness, 0, MAX_BRIGHTNESS),
    position: isVec3(input.position) ? input.position : fallback.position,
    turn: Math.round(((((numberOr(input.turn, fallback.turn, -1e6, 1e6) + 180) % 360) + 360) % 360 - 180) * 10) / 10,
    tilt: numberOr(input.tilt, fallback.tilt, -90, 90),
    shadows: kind === 'sky' ? false : typeof input.shadows === 'boolean' ? input.shadows : fallback.shadows,
  };
  if (kind === 'spot' || kind === 'lamp') light.reach = numberOr(input.reach, fallback.reach!, 0.5, MAX_REACH);
  if (kind === 'spot') {
    light.cone = numberOr(input.cone, fallback.cone!, 5, 80);
    light.softness = numberOr(input.softness, fallback.softness!, 0, 1);
  }
  if (kind === 'sky') light.groundColor = hexColor(input.groundColor, fallback.groundColor!);
  return light;
}

// What a scene file keeps: only the fields that mean something for this kind of light.
export function lightForFile(light: SceneLight): Partial<SceneLight> {
  const { kind, color, brightness, position, turn, tilt, shadows, reach, cone, softness, groundColor } = light;
  if (kind === 'sky') return { kind, color, groundColor, brightness };
  if (kind === 'sun') return { kind, color, brightness, position, turn, tilt, shadows };
  if (kind === 'lamp') return { kind, color, brightness, position, shadows, reach };
  return { kind, color, brightness, position, turn, tilt, shadows, reach, cone, softness };
}

export function lightDirection(light: Pick<SceneLight, 'turn' | 'tilt'>): Vec3 {
  const turn = (light.turn * Math.PI) / 180;
  const tilt = (light.tilt * Math.PI) / 180;
  return [Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)];
}

// The turn and tilt that point a light at `from` toward `point`, to a tenth of a degree. Nothing is remembered.
export function aimToward(from: Vec3, point: Vec3): { turn: number; tilt: number } {
  const [x, y, z] = point.map((value, axis) => value - from[axis]);
  const length = Math.hypot(x, y, z);
  if (length < 1e-6) return { turn: 0, tilt: -90 };
  const level = Math.hypot(x, z);
  const round = (radians: number) => Math.round((radians * 1800) / Math.PI) / 10;
  return { turn: level < 1e-6 ? 0 : round(Math.atan2(x, z)), tilt: round(Math.asin(Math.max(-1, Math.min(1, y / length)))) };
}

// Where a light's middle ray meets the floor (y = 0), or null when it points level or up.
export function floorHit(light: Pick<SceneLight, 'position' | 'turn' | 'tilt'>): Vec3 | null {
  const direction = lightDirection(light);
  if (direction[1] > -1e-3) return null;
  const distance = -light.position[1] / direction[1];
  if (distance < 0) return null;
  return [light.position[0] + direction[0] * distance, 0, light.position[2] + direction[2] * distance];
}

// How much of a spot's or lamp's brightness reaches something `distance` away: real falloff, faded to 0 at `reach`.
// The same curve as three.js (inverse square, smoothed to zero at the light's distance).
export function lightFalloff(distance: number, reach: number): number {
  const fade = Math.max(0, Math.min(1, 1 - (distance / reach) ** 4));
  return ((BRIGHTNESS_METERS * BRIGHTNESS_METERS) / Math.max(distance * distance, 0.01)) * fade * fade;
}
// #endregion
