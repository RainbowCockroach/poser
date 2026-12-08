/*
 * Poser for agents and scripts: render a scene to PNG, find overlapping body parts, make parts touch,
 * apply poses and drop characters to the floor, group objects and move groups, editing ".scene.json" files in place.
 * The same commands run from the shell or as a local MCP server ("poser mcp", stdio), so Claude can
 * look at a render (the image comes back in the tool result) and fix the pose it sees.
 * Run: node src/cli/poser.ts help        (Node 22.18+ runs this TypeScript directly)
 * MCP: .mcp.json in the repo root registers it for Claude Code.
 */

// #region Setup
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { deflateRawSync } from 'node:zlib';
import { buildRig, normalizeProfile, type CharacterProfile } from '../core/rig.ts';
import { dropToFloor } from '../core/reach.ts';
import type { Pose, PoseFile } from '../core/pose.ts';
import { aimToward, DEFAULT_LIGHTS, floorHit, LIGHT_KINDS, lightForFile, newLight, normalizeLight, type LightKind, type SceneLight } from '../core/lights.ts';
import { BODY_PARTS, findOverlaps, separate, touch, type PosedCharacter, type TouchSide } from '../core/body.ts';
import { holdHands } from '../core/holding.ts';
import { MAX_SHARE_LINK_LENGTH } from '../core/share.ts';
import { applyFingers, HAND_SHAPES, type HandShapeFile, type HandSide } from '../core/hands.ts';
import { DEFAULT_FISHEYE_DEGREES, normalizeView, type CameraView } from '../core/camera.ts';
import { newProp, normalizeProp, PROP_KINDS, propBoxes, type PropKind, type SceneProp } from '../core/props.ts';
import { characterPlacement, groupNameOf, groupPivot, movePlacement, normalizeGroups, placeCharacter, uniqueGroupName, type Placement, type SceneGroup } from '../core/groups.ts';
import { renderScene, VIEWS, type View } from './render.ts';
import { encodePng } from './png.ts';
// #endregion

// #region Types and config
// An object's own flags; a group's "hidden" and "locked" cover its members on top of these.
interface ObjectFlags {
  locked?: boolean;
  hidden?: boolean;
  group?: string;
}

interface SceneFile {
  format: 'poser.scene/1';
  characters: ({ profile: CharacterProfile; pose: Pose } & ObjectFlags)[];
  props?: (SceneProp & ObjectFlags)[];
  lights?: (SceneLight & ObjectFlags)[];
  groups?: SceneGroup[];
  background?: string;
  camera?: CameraView;
  views?: CameraView[];
}

type Arguments = Record<string, string | boolean | undefined>;

interface CommandResult {
  text: string;
  png?: Buffer;
}

interface Command {
  summary: string;
  // Positional arguments in order, then options. Names are shared by the CLI (--name) and MCP (name).
  positional: string[];
  options: Record<string, string>;
  run: (args: Arguments) => CommandResult;
}

const VERSION = '0.9.0';
const SITE_URL = 'https://rainbowcockroach.github.io/poser/';
const DEFAULT_BACKGROUND = '#eef0f5';
const POSES_FOLDER = new URL('../../poses/', import.meta.url);
const SIDES: TouchSide[] = ['nearest', 'front', 'back', 'left', 'right'];
const ARGUMENT_HELP: Record<string, string> = {
  scene: 'path to a .scene.json file',
  character: 'character name, or its number in the scene (first is 0)',
  part: `body part: ${Object.keys(BODY_PARTS).join(', ')}`,
  target: 'character whose body is touched (name or number); default: the same character',
  target_part: 'body part that is touched (same names as part)',
  side: `which side of the target part: ${SIDES.join(', ')} (default nearest; front/back/left/right are the part's own sides)`,
  pose: 'a .pose.json path, or a preset name from poses/ (e.g. "Sit on a chair")',
  out: 'where to write; default: overwrite the scene file (PNG: next to the scene)',
  view: `${Object.keys(VIEWS).join(', ')}, "camera" (the view saved in the scene) or the name of a saved view; default: the saved camera if there is one, else three-quarter`,
  lens: 'lens in mm (24 wide … 85 portrait; default about 33) for the framed views, or the new lens for "camera"',
  position: 'x,y,z in meters: where the camera stands, or where the light hangs',
  look_at: 'point the camera looks at, x,y,z in meters (default: 1 m above the middle of the scene)',
  name: 'also keep this camera as a named view',
  width: 'image width in pixels (default 1200)',
  height: 'image height in pixels (default 900)',
  transparent: 'true for a transparent background',
  fisheye: 'true for a fisheye picture (straight lines bow outward, 150° across the corners unless --fisheye-angle)',
  fisheye_angle: 'fisheye angle corner to corner, 100 (mild) to 160 (strong) degrees; turns the fisheye on',
  site: 'the Poser site the link opens (default: the GitHub Pages site)',
  focus: 'render a close-up of one body part (e.g. hand_l, head, foot_r) of --character (default the first)',
  shape: `hand shape: ${Object.keys(HAND_SHAPES).join(', ')}, or a saved .hand.json file`,
  hand: 'which hand: l, r or both (default both)',
  kind: `prop: ${Object.keys(PROP_KINDS).join(', ')}`,
  x: 'left/right position on the floor in meters (default 0)',
  z: 'back/front position on the floor in meters (default 0.8, in front of a character at the middle)',
  turn: 'turn in degrees, positive toward +X (a character\'s left). Prop: default 0, a ramp rises toward -Z. Light: 0 points toward +Z',
  light: `a light as the objects list names it ("Sun", "Spot 2"…) or its number (first is 0); with --add, the kind to add: ${LIGHT_KINDS.map((entry) => entry.kind).join(', ')}`,
  add: 'true to add a new light of the kind given as <light>',
  tilt: 'light tilt in degrees: 0 level, -90 straight down, 90 straight up',
  point_at: 'x,y,z in meters: turn the light toward this point once (nothing is remembered)',
  brightness: 'light brightness 0-10; for a spot or lamp what it gives at 3 m (closer is brighter)',
  reach: 'spot or lamp: distance in meters where its light has faded out',
  cone: 'spot: half the beam width in degrees (5-80)',
  softness: 'spot: how soft the beam edge is, 0 hard to 1 soft',
  color: 'light color, #rrggbb or a name',
  shadows: 'true or false: whether the light casts shadows',
  remove: 'true to remove the light',
  size: 'width,height,depth in meters, the box the shape fills; default depends on the kind',
  group: 'group name (made when --join names objects for a group that doesn\'t exist yet)',
  join: 'objects to put in the group, comma separated: a character name or number, or prop:<number>, light:<name or number>, character:<name or number>',
  leave: 'objects to take out of the group, written like --join',
  ungroup: 'true to drop the group and keep its objects',
  move: 'dx,dy,dz in meters: slide every member of the group by this much',
  hide: 'true or false: hide or show the whole group (members keep their own eye)',
  lock: 'true or false: lock or unlock the whole group',
  rename: 'a new name for the group',
};
// #endregion

// #region Main flow
const COMMANDS: Record<string, Command> = {
  render: {
    summary: 'Render the scene to a PNG.',
    positional: ['scene'],
    options: { view: 'string', lens: 'number', fisheye: 'boolean', fisheye_angle: 'number', width: 'number', height: 'number', out: 'string', transparent: 'boolean', focus: 'string', character: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const viewName = typeof args.view === 'string' ? args.view : scene.camera ? 'camera' : 'three-quarter';
      const savedView = viewName === 'camera' ? scene.camera : scene.views?.find((entry) => entry.name?.toLowerCase() === viewName.toLowerCase());
      const isPreset = viewName in VIEWS;
      if (!isPreset && !savedView) {
        const saved = (scene.views ?? []).map((entry) => entry.name).filter(Boolean);
        throw new Error(`Unknown view "${viewName}". Known: ${[...Object.keys(VIEWS), ...(scene.camera ? ['camera'] : []), ...saved].join(', ')}`);
      }
      const view = (isPreset ? viewName : 'front') as View;
      const lensMm = args.lens === undefined ? undefined : Number(args.lens);
      const width = clampSize(args.width, 1200);
      const height = clampSize(args.height, 900);
      const rigs = scene.characters.map((entry) => buildRig(entry.profile));

      let focus: { character: number; bones: string[] } | undefined;
      if (typeof args.focus === 'string') {
        const part = BODY_PARTS[args.focus];
        if (!part) throw new Error(`Unknown body part "${args.focus}". Known: ${Object.keys(BODY_PARTS).join(', ')}`);
        const character = args.character === undefined ? 0 : characterIndex(scene, args.character);
        const side = args.focus.match(/_(l|r)$/)?.[1];
        // A hand or foot close-up includes the fingers or toes; a head close-up includes the neck.
        const belongs = (bone: string) =>
          bone === part.bone ||
          (args.focus === `hand_${side}` && new RegExp(`^(thumb|index|middle|ring|pinky)_\\d_${side}$`).test(bone)) ||
          (args.focus === `foot_${side}` && bone === `toes_${side}`) ||
          (args.focus === 'head' && bone === 'neck');
        if (isHidden(scene, scene.characters[character])) throw new Error(`${scene.characters[character].profile.name} is hidden in this scene; show it in the app first`);
        // Hidden characters aren't drawn, so the focused one's place among the drawn ones counts.
        const drawnIndex = scene.characters.slice(0, character).filter((entry) => !isHidden(scene, entry)).length;
        focus = { character: drawnIndex, bones: rigs[character].bones.map((bone) => bone.name).filter(belongs) };
      }

      const started = performance.now();
      const image = renderScene(
        {
          // Hidden objects (the app's eye in the objects list, or their group's) aren't drawn; a hidden light is off.
          characters: scene.characters.flatMap((entry, index) => (isHidden(scene, entry) ? [] : [{ rig: rigs[index], pose: entry.pose }])),
          props: scene.props?.filter((prop) => !isHidden(scene, prop)),
          lights: (scene.lights ?? DEFAULT_LIGHTS).filter((light) => !isHidden(scene, light as ObjectFlags)),
          background: scene.background ?? DEFAULT_BACKGROUND,
        },
        { width, height, view, focus, lensMm, fisheye: args.fisheye === true || args.fisheye === 'true' || args.fisheye_angle !== undefined, fisheyeDegrees: args.fisheye_angle === undefined ? undefined : Number(args.fisheye_angle), camera: isPreset || focus ? undefined : { ...savedView!, lensMm: lensMm ?? savedView!.lensMm }, isTransparent: args.transparent === true || args.transparent === 'true' },
      );
      const png = encodePng(image.width, image.height, image.rgba);
      const name = (focus ? `${viewName}.${args.focus}` : viewName).replace(/[^a-z0-9.-]+/gi, '-');
      const out = typeof args.out === 'string' ? args.out : String(args.scene).replace(/(\.scene)?\.json$/, '') + `.${name}.png`;
      writeFileSync(out, png);
      return { text: `Wrote ${out} (${width}×${height}, ${viewName} view, ${Math.round(performance.now() - started)} ms)`, png };
    },
  },

  check: {
    summary: 'List body parts that sink into each other (within a character or between characters).',
    positional: ['scene'],
    options: {},
    run: (args) => {
      const scene = readScene(args);
      const posed = posedCharacters(scene);
      const overlaps = findOverlaps(posed);
      if (overlaps.length === 0) return { text: 'No overlapping body parts.' };
      const lines = overlaps.map((overlap) => {
        const first = posed[overlap.character].name;
        const second = posed[overlap.otherCharacter].name;
        return `${first} ${overlap.part} is ${Math.round(overlap.depthMeters * 100)} cm inside ${overlap.character === overlap.otherCharacter ? 'its own' : `${second}'s`} ${overlap.otherPart}`;
      });
      return { text: `${overlaps.length} overlaps:\n${lines.join('\n')}\nFix with "separate", or adjust the joints.` };
    },
  },

  touch: {
    summary: 'Bend a limb (or slide a torso) so one body part rests on another. Edits the scene file.',
    positional: ['scene', 'character', 'part', 'target_part'],
    options: { target: 'string', side: 'string', out: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const posed = posedCharacters(scene);
      const index = characterIndex(scene, args.character);
      const targetIndex = args.target === undefined ? index : characterIndex(scene, args.target);
      const side = (args.side as TouchSide | undefined) ?? 'nearest';
      if (!SIDES.includes(side)) throw new Error(`Unknown side "${side}". Known: ${SIDES.join(', ')}`);
      const result = touch(posed, index, String(args.part), targetIndex, String(args.target_part), side);
      scene.characters[index].pose = result.pose;
      const out = writeScene(scene, args);
      const gapText = Math.abs(result.gapMeters) < 0.01 ? 'touching' : `still ${Math.round(Math.abs(result.gapMeters) * 100)} cm ${result.gapMeters > 0 ? 'apart' : 'inside'} (out of reach with these joint limits)`;
      return { text: `${posed[index].name} ${args.part} → ${posed[targetIndex].name} ${args.target_part}: ${gapText}. Wrote ${out}\nPose: ${JSON.stringify(result.pose)}` };
    },
  },

  hold: {
    summary: 'Two characters hold hands: both reach, palms meet, fingers close. A locked character stays still. Edits the scene file.',
    positional: ['scene', 'character', 'other'],
    options: { out: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const posed = posedCharacters(scene);
      const index = characterIndex(scene, args.character);
      const otherIndex = characterIndex(scene, args.other);
      if (index === otherIndex) throw new Error('A character can\'t hold its own hand; name two characters');
      const canMove: [boolean, boolean] = [!isLocked(scene, scene.characters[index]), !isLocked(scene, scene.characters[otherIndex])];
      const result = holdHands(posed, index, otherIndex, canMove);
      scene.characters[index].pose = result.poses[0];
      scene.characters[otherIndex].pose = result.poses[1];
      const out = writeScene(scene, args);
      const gapText = result.gapMeters < 0.02 ? 'holding hands' : `hands still ${Math.round(result.gapMeters * 100)} cm apart (move them closer)`;
      return { text: `${posed[index].name} (${result.sides[0] === 'l' ? 'left' : 'right'} hand) and ${posed[otherIndex].name} (${result.sides[1] === 'l' ? 'left' : 'right'} hand): ${gapText}. Wrote ${out}` };
    },
  },

  separate: {
    summary: 'Push the character\'s limbs out of its own body and out of others. Edits the scene file.',
    positional: ['scene', 'character'],
    options: { out: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const index = characterIndex(scene, args.character);
      scene.characters[index].pose = separate(posedCharacters(scene), index);
      const left = findOverlaps(posedCharacters(scene)).filter((overlap) => overlap.character === index || overlap.otherCharacter === index);
      const out = writeScene(scene, args);
      return { text: `${left.length === 0 ? 'No overlaps left' : `${left.length} overlaps left (limits stop the rest)`}. Wrote ${out}` };
    },
  },

  drop: {
    summary: 'Lift or lower characters so their lowest point stands on the floor, or on a prop top just under it. Edits the scene file.',
    positional: ['scene'],
    options: { character: 'string', out: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const indexes = args.character === undefined ? scene.characters.map((_, index) => index) : [characterIndex(scene, args.character)];
      const boxes = (scene.props ?? []).flatMap(propBoxes);
      for (const index of indexes) scene.characters[index].pose = dropToFloor(buildRig(scene.characters[index].profile), scene.characters[index].pose, boxes);
      return { text: `Dropped ${indexes.length} character(s) to the floor (or onto props). Wrote ${writeScene(scene, args)}` };
    },
  },

  pose: {
    summary: 'Apply a pose file or preset; keeps where the character stands and faces, then drops it to the floor.',
    positional: ['scene', 'character', 'pose'],
    options: { out: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const index = characterIndex(scene, args.character);
      const name = String(args.pose);
      let file: PoseFile | undefined;
      if (/\.json$/.test(name)) {
        file = JSON.parse(readFileSync(name, 'utf8')) as PoseFile;
      } else {
        const presets = readdirSync(POSES_FOLDER)
          .filter((fileName) => fileName.endsWith('.pose.json'))
          .map((fileName) => JSON.parse(readFileSync(new URL(fileName, POSES_FOLDER), 'utf8')) as PoseFile);
        file = presets.find((preset) => preset.name.toLowerCase() === name.toLowerCase());
        if (!file) throw new Error(`No pose "${name}". Presets: ${presets.map((preset) => preset.name).join(', ')}`);
      }

      const character = scene.characters[index];
      const joints = structuredClone(file.joints);
      const turn = character.pose.joints?.pelvis?.turn;
      if (turn) joints.pelvis = { ...joints.pelvis, turn };
      character.pose = dropToFloor(buildRig(character.profile), { ...character.pose, joints }, (scene.props ?? []).flatMap(propBoxes));
      return { text: `${character.profile.name}: ${file.name}. Wrote ${writeScene(scene, args)}` };
    },
  },

  hand: {
    summary: 'Set a whole hand shape (fist, point, grip...) on one or both hands. Edits the scene file.',
    positional: ['scene', 'character', 'shape'],
    options: { hand: 'string', out: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const index = characterIndex(scene, args.character);
      const side = (args.hand as HandSide | undefined) ?? 'both';
      if (!['l', 'r', 'both'].includes(side)) throw new Error(`Unknown hand "${side}". Use l, r or both`);
      const shapeName = String(args.shape);
      let shape: { label: string; fingers: HandShapeFile['fingers'] };
      if (shapeName.endsWith('.json')) {
        const file = JSON.parse(readFileSync(shapeName, 'utf8')) as HandShapeFile;
        if (file?.format !== 'poser.hand/1') throw new Error(`${shapeName} is not a hand shape file (poser.hand/1)`);
        shape = { label: file.name, fingers: file.fingers };
      } else {
        if (!HAND_SHAPES[shapeName]) throw new Error(`Unknown hand shape "${shapeName}". Known: ${Object.keys(HAND_SHAPES).join(', ')}, or a .hand.json file`);
        shape = HAND_SHAPES[shapeName];
      }
      scene.characters[index].pose = applyFingers(scene.characters[index].pose, side, shape.fingers);
      const which = side === 'both' ? 'both hands' : side === 'l' ? 'left hand' : 'right hand';
      return { text: `${scene.characters[index].profile.name}: ${shape.label.toLowerCase()} on ${which}. Wrote ${writeScene(scene, args)}` };
    },
  },

  prop: {
    summary: 'Add a prop, a basic shape (box, cylinder, sphere, cone, pyramid, prism, ramp, dome), to the scene. Edits the scene file.',
    positional: ['scene', 'kind'],
    options: { x: 'number', z: 'number', turn: 'number', size: 'string', out: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const kind = String(args.kind) as PropKind;
      if (!PROP_KINDS[kind]) throw new Error(`Unknown prop "${kind}". Known: ${Object.keys(PROP_KINDS).join(', ')}`);
      const size = typeof args.size === 'string' ? args.size.split(',').map(Number) : undefined;
      if (size && (size.length !== 3 || size.some((value) => !Number.isFinite(value)))) throw new Error('--size needs three numbers: width,height,depth');
      const prop = normalizeProp({ ...newProp(kind, [Number(args.x ?? 0), 0, Number(args.z ?? 0.8)]), turn: Number(args.turn ?? 0), ...(size && { size: size as SceneProp['size'] }) });
      scene.props = [...(scene.props ?? []), prop];
      return { text: `Added ${PROP_KINDS[kind].label.toLowerCase()} at x ${prop.position[0]}, z ${prop.position[2]} (${prop.size.join(' × ')} m). Wrote ${writeScene(scene, args)}` };
    },
  },

  light: {
    summary: 'Add, move, point or change a light. A light is a free object: a position and a direction (turn, tilt), not tied to anything. Edits the scene file.',
    positional: ['scene', 'light'],
    options: { add: 'boolean', position: 'string', turn: 'number', tilt: 'number', point_at: 'string', brightness: 'number', reach: 'number', cone: 'number', softness: 'number', color: 'string', shadows: 'string', remove: 'boolean', out: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const lights: NonNullable<SceneFile['lights']> = scene.lights ?? DEFAULT_LIGHTS.map((light) => ({ ...light }));
      const point = (value: unknown, label: string) => {
        const numbers = String(value).split(',').map(Number);
        if (numbers.length !== 3 || numbers.some((entry) => !Number.isFinite(entry))) throw new Error(`--${label} needs three numbers: x,y,z`);
        return numbers as SceneLight['position'];
      };
      // The same names as the app's objects list: the kind, numbered from the second one of that kind.
      const labelOf = (index: number) => {
        const label = LIGHT_KINDS.find((entry) => entry.kind === lights[index].kind)!.label;
        const count = lights.slice(0, index + 1).filter((other) => other.kind === lights[index].kind).length;
        return count === 1 ? label : `${label} ${count}`;
      };

      let index: number;
      const name = String(args.light);
      if (args.add === true || args.add === 'true') {
        if (!LIGHT_KINDS.some((entry) => entry.kind === name)) throw new Error(`Unknown light kind "${name}". Known: ${LIGHT_KINDS.map((entry) => entry.kind).join(', ')}`);
        lights.push(newLight(name as LightKind));
        index = lights.length - 1;
      } else {
        index = /^\d+$/.test(name) && Number(name) < lights.length ? Number(name) : lights.findIndex((_light, number) => labelOf(number).toLowerCase() === name.toLowerCase());
        if (index === -1) throw new Error(`No light "${name}". In this scene: ${lights.map((_light, number) => `${number} ${labelOf(number)}`).join(', ')}`);
      }
      const label = labelOf(index);

      if (args.remove === true || args.remove === 'true') {
        lights.splice(index, 1);
        scene.lights = lights;
        return { text: `Removed ${label}. Wrote ${writeScene(scene, args)}` };
      }

      const light = { ...lights[index] };
      for (const field of ['turn', 'tilt', 'brightness', 'reach', 'cone', 'softness'] as const) {
        if (args[field] === undefined) continue;
        const value = Number(args[field]);
        if (!Number.isFinite(value)) throw new Error(`--${field} needs a number, not "${args[field]}"`);
        light[field] = value;
      }
      if (args.position !== undefined) light.position = point(args.position, 'position');
      if (args.point_at !== undefined) Object.assign(light, aimToward(light.position, point(args.point_at, 'point_at')));
      if (typeof args.color === 'string') light.color = args.color;
      if (args.shadows !== undefined) {
        if (args.shadows !== 'true' && args.shadows !== 'false' && typeof args.shadows !== 'boolean') throw new Error(`--shadows needs true or false, not "${args.shadows}"`);
        light.shadows = args.shadows === true || args.shadows === 'true';
      }
      lights[index] = { ...normalizeLight(light), ...(light.locked && { locked: true }), ...(light.hidden && { hidden: true }), ...(light.group && { group: light.group }) };
      scene.lights = lights;

      const result = lights[index];
      const landing = result.kind === 'spot' || result.kind === 'sun' ? floorHit(result) : null;
      const where = result.kind === 'sky' ? '' : ` at ${result.position.join(', ')}`;
      const direction = result.kind === 'spot' || result.kind === 'sun' ? `, turn ${result.turn}°, tilt ${result.tilt}°${landing ? `, its middle ray lands on the floor at ${landing.map((value) => value.toFixed(2)).join(', ')}` : ', pointing level or up'}` : '';
      return { text: `${label}${where}${direction}, brightness ${result.brightness}. Wrote ${writeScene(scene, args)}` };
    },
  },

  camera: {
    summary: 'Set the scene camera (what "render" and the app open with); --name also keeps it as a named view. Edits the scene file.',
    positional: ['scene'],
    options: { position: 'string', look_at: 'string', lens: 'number', fisheye: 'boolean', fisheye_angle: 'number', name: 'string', out: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const point = (value: unknown, label: string) => {
        const numbers = String(value).split(',').map(Number);
        if (numbers.length !== 3 || numbers.some((entry) => !Number.isFinite(entry))) throw new Error(`--${label} needs three numbers: x,y,z`);
        return numbers as CameraView['position'];
      };
      const position = args.position === undefined ? scene.camera?.position : point(args.position, 'position');
      if (!position) throw new Error('This scene has no camera yet; give --position x,y,z');
      const middle = scene.characters.length === 0 ? 0 : scene.characters.reduce((sum, entry) => sum + (entry.pose.position?.[0] ?? 0), 0) / scene.characters.length;
      const target = args.look_at === undefined ? (scene.camera?.target ?? [middle, 1, 0]) : point(args.look_at, 'look_at');
      const fisheye = args.fisheye_angle !== undefined || (args.fisheye === undefined ? scene.camera?.fisheye : args.fisheye === true || args.fisheye === 'true');
      const fisheyeDegrees = args.fisheye_angle === undefined ? scene.camera?.fisheyeDegrees : Number(args.fisheye_angle);
      const view = normalizeView({ position, target, lensMm: args.lens === undefined ? scene.camera?.lensMm : Number(args.lens), fisheye, fisheyeDegrees, name: typeof args.name === 'string' ? args.name : undefined });
      if (!view) throw new Error('The camera position and the point it looks at must be apart');
      const { name, ...camera } = view;
      scene.camera = camera;
      if (name) scene.views = [...(scene.views ?? []).filter((entry) => entry.name !== name), view];
      return { text: `Camera at ${camera.position.join(', ')} looking at ${camera.target.join(', ')}, ${camera.fisheye ? `${camera.fisheyeDegrees ?? DEFAULT_FISHEYE_DEGREES}° fisheye` : `${Math.round(camera.lensMm)} mm`}${name ? `, kept as "${name}"` : ''}. Wrote ${writeScene(scene, args)}` };
    },
  },

  group: {
    summary: 'Make a group and put objects in it (--join), take them out (--leave), slide (--move) or turn (--turn) all its members together, hide, lock, rename or ungroup it. With no option, lists its members. Edits the scene file.',
    positional: ['scene', 'group'],
    options: { join: 'string', leave: 'string', ungroup: 'boolean', move: 'string', turn: 'number', hide: 'string', lock: 'string', rename: 'string', out: 'string' },
    run: (args) => {
      const scene = readScene(args);
      const props = scene.props ?? [];
      const lights: NonNullable<SceneFile['lights']> = scene.lights ?? DEFAULT_LIGHTS.map((light) => ({ ...light }));
      let groups = scene.groups ?? [];
      const wanted = String(args.group);
      let name = groups.find((group) => group.name.toLowerCase() === wanted.toLowerCase())?.name;
      const lightLabel = (index: number) => {
        const label = LIGHT_KINDS.find((entry) => entry.kind === lights[index].kind)!.label;
        const count = lights.slice(0, index + 1).filter((other) => other.kind === lights[index].kind).length;
        return count === 1 ? label : `${label} ${count}`;
      };
      // "Bush", "0", "character:Bush", "prop:1", "light:Sun 2" → the object it names.
      const objectsOf = (list: unknown): { entry: ObjectFlags; label: string }[] =>
        String(list).split(',').map((text) => text.trim()).filter(Boolean).map((text) => {
          const [kind, ...restOfName] = text.includes(':') ? text.split(':') : ['character', text];
          const reference = restOfName.join(':').trim();
          if (kind === 'character') {
            const index = characterIndex(scene, reference);
            return { entry: scene.characters[index], label: scene.characters[index].profile.name };
          }
          if (kind === 'prop') {
            const index = Number(reference);
            if (!/^\d+$/.test(reference) || index >= props.length) throw new Error(`No prop "${reference}". In this scene: ${props.map((prop, number) => `${number} ${PROP_KINDS[prop.kind].label}`).join(', ') || 'none'}`);
            return { entry: props[index], label: `prop ${index} (${PROP_KINDS[props[index].kind].label.toLowerCase()})` };
          }
          if (kind === 'light') {
            const index = /^\d+$/.test(reference) && Number(reference) < lights.length ? Number(reference) : lights.findIndex((_light, number) => lightLabel(number).toLowerCase() === reference.toLowerCase());
            if (index === -1) throw new Error(`No light "${reference}". In this scene: ${lights.map((_light, number) => `${number} ${lightLabel(number)}`).join(', ')}`);
            if (lights[index].kind === 'sky') throw new Error('The sky light has no place in the scene, so it can\'t join a group');
            return { entry: lights[index], label: lightLabel(index) };
          }
          throw new Error(`"${text}": start with character:, prop: or light: (a bare name is a character)`);
        });
      const notes: string[] = [];

      if (args.join !== undefined) {
        const joining = objectsOf(args.join);
        if (!name) {
          name = uniqueGroupName(wanted, groups.map((group) => group.name));
          groups = [...groups, { name }];
          notes.push(`Made group "${name}"`);
        }
        for (const { entry } of joining) entry.group = name;
        notes.push(`${joining.map((object) => object.label).join(', ')} joined "${name}"`);
      }
      if (!name) throw new Error(`No group "${wanted}". ${groups.length > 0 ? `In this scene: ${groups.map((group) => group.name).join(', ')}` : 'This scene has no groups'}; make one with --join`);
      const group = groups.find((entry) => entry.name === name)!;
      const everyone: ObjectFlags[] = [...scene.characters, ...props, ...lights];
      const isMember = (entry: ObjectFlags) => entry.group === name;

      if (args.leave !== undefined) {
        const leaving = objectsOf(args.leave).filter(({ entry }) => isMember(entry));
        for (const { entry } of leaving) delete entry.group;
        notes.push(leaving.length > 0 ? `${leaving.map((object) => object.label).join(', ')} left "${name}"` : 'None of those were in the group');
      }

      const move = args.move === undefined ? [0, 0, 0] : String(args.move).split(',').map(Number);
      if (move.length !== 3 || move.some((value) => !Number.isFinite(value))) throw new Error('--move needs three numbers: dx,dy,dz');
      const turn = args.turn === undefined ? 0 : Number(args.turn);
      if (!Number.isFinite(turn)) throw new Error(`--turn needs a number, not "${args.turn}"`);
      if (move.some((value) => value !== 0) || turn !== 0) {
        const placements: Placement[] = [
          ...scene.characters.filter(isMember).map((entry) => characterPlacement(entry.pose)),
          ...props.filter(isMember).map((entry) => ({ position: entry.position, turn: entry.turn })),
          ...lights.filter(isMember).map((entry) => ({ position: entry.position, turn: entry.turn })),
        ];
        const pivot = groupPivot(placements.map((placement) => placement.position));
        const offset = move as [number, number, number];
        for (const entry of scene.characters.filter(isMember)) entry.pose = placeCharacter(entry.pose, movePlacement(characterPlacement(entry.pose), pivot, offset, turn));
        for (const entry of [...props.filter(isMember), ...lights.filter(isMember)]) Object.assign(entry, movePlacement({ position: entry.position, turn: entry.turn }, pivot, offset, turn));
        notes.push(`Moved ${placements.length} member(s)${turn !== 0 ? ` and turned them ${turn}° around ${pivot.join(', ')}` : ''}`);
      }

      for (const flag of ['hide', 'lock'] as const) {
        if (args[flag] === undefined) continue;
        if (!['true', 'false'].includes(String(args[flag]))) throw new Error(`--${flag} needs true or false, not "${args[flag]}"`);
        const field = flag === 'hide' ? 'hidden' : 'locked';
        if (String(args[flag]) === 'true') group[field] = true;
        else delete group[field];
        notes.push(`"${name}" is ${String(args[flag]) === 'true' ? field : flag === 'hide' ? 'shown' : 'unlocked'}`);
      }

      if (typeof args.rename === 'string') {
        const newName = uniqueGroupName(args.rename, groups.filter((entry) => entry !== group).map((entry) => entry.name));
        for (const entry of everyone.filter(isMember)) entry.group = newName;
        notes.push(`Renamed "${name}" to "${newName}"`);
        group.name = newName;
        name = newName;
      }

      if (args.ungroup === true || args.ungroup === 'true') {
        for (const entry of everyone.filter(isMember)) delete entry.group;
        groups = groups.filter((entry) => entry !== group);
        notes.push(`Dropped group "${name}", its objects stay`);
      }

      const members = [
        ...scene.characters.filter(isMember).map((entry) => entry.profile.name),
        ...props.map((entry, index) => (isMember(entry) ? `prop ${index} (${PROP_KINDS[entry.kind].label.toLowerCase()})` : '')).filter(Boolean),
        ...lights.map((entry, index) => (isMember(entry) ? lightLabel(index) : '')).filter(Boolean),
      ];
      // A group with nothing left in it goes away, like in the app.
      groups = groups.filter((entry) => everyone.some((object) => object.group === entry.name));
      scene.groups = groups;
      if (scene.props) scene.props = props;
      if (scene.lights || lights.some((light) => light.group)) scene.lights = lights;
      const flags = [group.hidden && 'hidden', group.locked && 'locked'].filter(Boolean).join(', ');
      const listing = groups.includes(group) ? `"${name}"${flags ? ` (${flags})` : ''}: ${members.join(', ') || 'empty'}` : '';
      if (notes.length === 0) return { text: listing };
      return { text: `${[...notes, listing].filter(Boolean).join('. ')}. Wrote ${writeScene(scene, args)}` };
    },
  },

  link: {
    summary: 'Make a share link that opens the scene in the app (characters, poses and lights included).',
    positional: ['scene'],
    options: { site: 'string' },
    run: (args) => {
      // Same packing as the app (src/core/share.ts): deflate-raw, then base64url after "#scene=".
      const packed = deflateRawSync(JSON.stringify(readScene(args))).toString('base64url');
      const site = typeof args.site === 'string' ? args.site : SITE_URL;
      const link = `${site.split('#')[0]}#scene=${packed}`;
      const warning = link.length > MAX_SHARE_LINK_LENGTH ? `\nWarning: ${link.length} characters is long for chat apps; send the .scene.json file instead.` : '';
      return { text: link + warning };
    },
  },

  parts: {
    summary: 'List the body part names used by touch and check.',
    positional: [],
    options: {},
    run: () => ({ text: Object.entries(BODY_PARTS).map(([name, part]) => `${name}: ${part.label}`).join('\n') }),
  },
};

const [commandName, ...rest] = process.argv.slice(2);
if (commandName === 'mcp') {
  serveMcp();
} else if (!commandName || commandName === 'help' || !COMMANDS[commandName]) {
  console.log(`poser ${VERSION}: render and edit Poser scenes\n\nUsage: node src/cli/poser.ts <command> ...\n`);
  for (const [name, command] of Object.entries(COMMANDS)) {
    const options = Object.keys(command.options).map((option) => `[--${option} ...]`);
    console.log(`  ${[name, ...command.positional.map((argument) => `<${argument}>`), ...options].join(' ')}\n      ${command.summary}`);
  }
  console.log(`  mcp\n      Run as an MCP server on stdin/stdout.\n\nArguments:\n${Object.entries(ARGUMENT_HELP).map(([name, help]) => `  ${name}: ${help}`).join('\n')}`);
  if (commandName && commandName !== 'help') process.exitCode = 1;
} else {
  const command = COMMANDS[commandName];
  const args: Arguments = {};
  const positional: string[] = [];
  for (let index = 0; index < rest.length; index++) {
    const option = rest[index].match(/^--([a-z_-]+)(?:=(.*))?$/);
    if (!option) {
      positional.push(rest[index]);
      continue;
    }
    const name = option[1].replace(/-/g, '_');
    if (option[2] !== undefined) args[name] = option[2];
    else if (command.options[name] === 'boolean') args[name] = true;
    else args[name] = rest[++index];
  }
  command.positional.forEach((name, index) => {
    if (positional[index] !== undefined) args[name] = positional[index];
  });
  try {
    const missing = command.positional.filter((name) => args[name] === undefined);
    if (missing.length > 0) throw new Error(`Missing ${missing.map((name) => `<${name}>`).join(' ')}. Run "node src/cli/poser.ts help".`);
    console.log(command.run(args).text);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
// #endregion

// #region Helpers
// MCP over stdio: one JSON-RPC message per line. Only the parts Claude Code needs: initialize, tools/list, tools/call.
function serveMcp() {
  const send = (message: object) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const tools = Object.entries(COMMANDS).map(([name, command]) => {
    const properties: Record<string, object> = {};
    for (const argument of [...command.positional, ...Object.keys(command.options)]) {
      const type = command.options[argument] ?? 'string';
      properties[argument] = { type: type === 'number' ? 'number' : type === 'boolean' ? 'boolean' : 'string', description: ARGUMENT_HELP[argument] };
    }
    return { name, description: command.summary, inputSchema: { type: 'object', properties, required: command.positional } };
  });

  createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.trim()) return;
    let request: { id?: number | string; method: string; params?: Record<string, unknown> };
    try {
      request = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    if (typeof request !== 'object' || request === null) return send({ id: null, error: { code: -32600, message: 'Invalid Request' } });
    if (request.id === undefined) return;

    if (request.method === 'initialize') {
      const protocolVersion = (request.params?.protocolVersion as string | undefined) ?? '2025-06-18';
      send({ id: request.id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'poser', version: VERSION } } });
      return;
    }
    if (request.method === 'ping') return send({ id: request.id, result: {} });
    if (request.method === 'tools/list') return send({ id: request.id, result: { tools } });
    if (request.method !== 'tools/call') return send({ id: request.id, error: { code: -32601, message: `Unknown method ${request.method}` } });

    const name = request.params?.name as string;
    const command = COMMANDS[name];
    if (!command) return send({ id: request.id, error: { code: -32602, message: `Unknown tool ${name}` } });
    try {
      const args = Object.fromEntries(Object.entries((request.params?.arguments ?? {}) as Record<string, unknown>).map(([key, value]) => [key, typeof value === 'boolean' ? value : String(value)]));
      const result = command.run(args);
      const content: object[] = [{ type: 'text', text: result.text }];
      if (result.png) content.push({ type: 'image', data: result.png.toString('base64'), mimeType: 'image/png' });
      send({ id: request.id, result: { content } });
    } catch (error) {
      send({ id: request.id, result: { content: [{ type: 'text', text: (error as Error).message }], isError: true } });
    }
  });
}

function readScene(args: Arguments): SceneFile {
  const path = String(args.scene);
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (data.format !== 'poser.scene/1' || !Array.isArray(data.characters)) throw new Error(`${path} is not a poser.scene/1 file`);
  return {
    ...data,
    characters: data.characters.map((entry: { profile?: Partial<CharacterProfile>; pose?: Pose } & ObjectFlags) => ({ ...entry, group: undefined, ...flagsOf(entry), profile: normalizeProfile(entry.profile ?? {}), pose: entry.pose ?? {} })),
    camera: typeof data.camera === 'object' && data.camera ? (normalizeView(data.camera) ?? undefined) : undefined,
    views: Array.isArray(data.views) ? data.views.map((view: Partial<CameraView>) => (typeof view === 'object' && view ? normalizeView(view) : null)).filter(Boolean) : undefined,
    props: Array.isArray(data.props) ? data.props.filter((prop: unknown) => typeof prop === 'object' && prop).map((prop: SceneProp & ObjectFlags) => ({ ...normalizeProp(prop), ...flagsOf(prop) })) : undefined,
    lights: Array.isArray(data.lights)
      ? data.lights
          .filter((light: unknown) => typeof light === 'object' && light)
          // The sky has no place in the scene, so it belongs to no group (the app ignores one there too).
          .map((light: Partial<SceneLight> & ObjectFlags) => ({ ...normalizeLight(light), ...flagsOf(light.kind === 'sky' ? { ...light, group: undefined } : light) }))
      : undefined,
    groups: (() => {
      const named = [...data.characters, ...(Array.isArray(data.props) ? data.props : []), ...(Array.isArray(data.lights) ? data.lights : [])].map((entry) => groupNameOf(entry?.group));
      const groups = normalizeGroups(data.groups, named);
      return groups.length > 0 ? groups : undefined;
    })(),
    background: /^#[0-9a-f]{6}$/i.test(data.background ?? '') ? data.background : undefined,
  };
}

function flagsOf(entry: ObjectFlags): ObjectFlags {
  const group = groupNameOf(entry.group);
  return { ...(entry.locked === true && { locked: true }), ...(entry.hidden === true && { hidden: true }), ...(group && { group }) };
}

function isHidden(scene: SceneFile, entry: ObjectFlags): boolean {
  return entry.hidden === true || (!!entry.group && scene.groups?.some((group) => group.name === entry.group && group.hidden) === true);
}

function isLocked(scene: SceneFile, entry: ObjectFlags): boolean {
  return entry.locked === true || (!!entry.group && scene.groups?.some((group) => group.name === entry.group && group.locked) === true);
}

function writeScene(scene: SceneFile, args: Arguments): string {
  const out = typeof args.out === 'string' ? args.out : String(args.scene);
  const lights = scene.lights?.map(({ locked, hidden, group, ...light }) => ({ ...lightForFile(light), ...(locked && { locked }), ...(hidden && { hidden }), ...(group && { group }) }));
  // A group with nothing left in it (its last member removed) goes away, like in the app.
  const named = new Set([...scene.characters, ...(scene.props ?? []), ...(scene.lights ?? [])].map((entry) => entry.group));
  const { groups: allGroups, ...rest } = scene;
  const groups = allGroups?.filter((group) => named.has(group.name));
  writeFileSync(out, JSON.stringify({ ...rest, ...(lights && { lights }), ...(groups && groups.length > 0 && { groups }) }, null, 2) + '\n');
  return out;
}

function posedCharacters(scene: SceneFile): PosedCharacter[] {
  return scene.characters.map((entry) => ({ name: entry.profile.name, rig: buildRig(entry.profile), pose: entry.pose }));
}

function characterIndex(scene: SceneFile, value: unknown): number {
  const text = String(value);
  if (/^\d+$/.test(text) && Number(text) < scene.characters.length) return Number(text);
  const index = scene.characters.findIndex((entry) => entry.profile.name.toLowerCase() === text.toLowerCase());
  if (index === -1) throw new Error(`No character "${text}". In this scene: ${scene.characters.map((entry, number) => `${number} ${entry.profile.name}`).join(', ')}`);
  return index;
}

function clampSize(value: unknown, fallback: number): number {
  const number = Number(value ?? fallback);
  return Math.min(4096, Math.max(16, Number.isFinite(number) ? Math.round(number) : fallback));
}
// #endregion
