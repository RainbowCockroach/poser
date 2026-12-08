/*
 * Groups: a named set of characters, props and lights that hide, lock and move together, like a layer folder.
 * Members keep their own place in the world (nothing is stored relative to the group), so every other part of the
 * core, the renderer and the CLI work on them as usual. Moving a group slides each member by the same step; turning it
 * swings each member around the group's middle and adds the same turn to its heading.
 * The middle is the average of the members' spots, which stays put while they swing around it, so a long turn
 * gesture can be applied step by step without drifting. One group per object, no groups inside groups.
 * Run the checks: npm test
 */

// #region Setup
import type { Pose } from './pose.ts';
import type { Vec3 } from './rig.ts';
// #endregion

// #region Types and config
// What a scene file keeps for a group; objects name their group with "group": "<name>".
export interface SceneGroup {
  name: string;
  hidden?: boolean;
  locked?: boolean;
}

// Where an object stands and which way it faces (degrees, positive toward +X), the two things a group move changes.
export interface Placement {
  position: Vec3;
  turn: number;
}

export const DEFAULT_GROUP_NAME = 'Group';
// #endregion

// #region Main flow
// The point under the average of the members' spots, at the lowest one's height but never under the floor: a seated
// character's spot sits below the floor (its hips are lowered), and the group's handle must stay where it can be grabbed.
export function groupPivot(positions: Vec3[]): Vec3 {
  if (positions.length === 0) return [0, 0, 0];
  let x = 0;
  let z = 0;
  for (const position of positions) {
    x += position[0];
    z += position[2];
  }
  const lowest = Math.max(0, Math.min(...positions.map((position) => position[1])));
  return [round(x / positions.length, 1000), round(lowest, 1000), round(z / positions.length, 1000)];
}

// Turns a placement `turnDegrees` around the pivot's upright axis, then slides it by `offset`.
export function movePlacement(placement: Placement, pivot: Vec3, offset: Vec3, turnDegrees: number): Placement {
  const radians = (turnDegrees * Math.PI) / 180;
  const fromPivotX = placement.position[0] - pivot[0];
  const fromPivotZ = placement.position[2] - pivot[2];
  const turnedX = fromPivotX * Math.cos(radians) + fromPivotZ * Math.sin(radians);
  const turnedZ = -fromPivotX * Math.sin(radians) + fromPivotZ * Math.cos(radians);
  return {
    position: [round(pivot[0] + turnedX + offset[0], 1000), round(placement.position[1] + offset[1], 1000), round(pivot[2] + turnedZ + offset[2], 1000)],
    turn: turnDegrees === 0 ? placement.turn : round(wrapDegrees(placement.turn + turnDegrees), 10),
  };
}

// A character stands at its pose's position and faces its pelvis turn.
export function characterPlacement(pose: Pose): Placement {
  return { position: pose.position ?? [0, 0, 0], turn: pose.joints?.pelvis?.turn ?? 0 };
}

export function placeCharacter(pose: Pose, placement: Placement): Pose {
  const joints = pose.joints ?? {};
  if (placement.turn === (joints.pelvis?.turn ?? 0)) return { ...pose, position: placement.position };
  return { ...pose, position: placement.position, joints: { ...joints, pelvis: { ...joints.pelvis, turn: placement.turn } } };
}

// "Group", "Group 2", …: names are how a scene file ties objects to their group, so no two may match.
export function uniqueGroupName(wanted: string, takenNames: string[]): string {
  const base = wanted.trim() || DEFAULT_GROUP_NAME;
  const taken = new Set(takenNames.map((name) => name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let number = 2;
  while (taken.has(`${base} ${number}`.toLowerCase())) number += 1;
  return `${base} ${number}`;
}

// The groups a file lists, cleaned up, plus any group an object names that the list forgot.
export function normalizeGroups(listed: unknown, namedByObjects: (string | undefined)[]): SceneGroup[] {
  const groups: SceneGroup[] = [];
  const seen = new Set<string>();
  const entries = Array.isArray(listed) ? listed : [];
  for (const entry of entries) {
    if (typeof entry !== 'object' || !entry || typeof entry.name !== 'string' || !entry.name.trim()) continue;
    const name = entry.name.trim();
    if (seen.has(name)) continue;
    seen.add(name);
    groups.push({ name, ...(entry.hidden === true && { hidden: true }), ...(entry.locked === true && { locked: true }) });
  }
  for (const name of namedByObjects) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    groups.push({ name });
  }
  return groups;
}

export function groupNameOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
// #endregion

// #region Helpers
function wrapDegrees(degrees: number): number {
  return ((((degrees + 180) % 360) + 360) % 360) - 180;
}

function round(value: number, steps: number): number {
  return Math.round(value * steps) / steps;
}
// #endregion
