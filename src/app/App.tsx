/*
 * Poser app shell: the 3D stage on the left (or top on phones) and the edit panel.
 * Scene state lives here: the characters (each a profile and a pose), the props, the lights, the background, saved
 * camera views, groups (core/groups.ts), plus undo history. The camera itself (position, lens) belongs to the stage
 * and is read when saving. A group's eye and lock cover its members: the stage and the card see the combined flags,
 * the objects list each object's own. A selected group gets one move handle that slides and turns all its members.
 * Scenes and characters are saved as JSON files ("poser.scene/1", "poser.character/1") to share.
 * The scene and the camera are also kept in this browser (localStorage) a moment after every change, so a reload or
 * a return visit opens where the user left off; "Reset" in the file menu starts over (undo brings it back).
 * "Save PNG" re-renders the current view without the editing helpers (grid, ruler, light markers).
 * Run: npm run dev
 */

// #region Setup
import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, events as pointerEvents, useFrame, useThree } from '@react-three/fiber';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { FISHEYE_SHADER, fisheyeView, sourceFieldOfViewDegrees, sourceSharpnessScale, toSourcePointer, updateFisheyeView } from './fisheyeView';
import { Grid, Html, OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import { Box3, HalfFloatType, Mesh, MOUSE, Plane, Raycaster, ShaderMaterial, UniformsUtils, WebGLRenderTarget, PerspectiveCamera as ThreePerspectiveCamera, Vector2, Vector3 } from 'three';
import { Mannequin } from './Mannequin';
import { Panel, type Mode, type ViewName } from './Panel';
import type { ObjectRef } from './Outliner';
import { partName } from './labels';
import { Help } from './Help';
import { TouchForm, type TouchPick } from './TouchForm';
import { SceneLights } from './SceneLights';
import { buildRig, normalizeProfile, type CharacterProfile } from '../core/rig';
import { CONTROL_FOR_BONE, CONTROLS, copyLimbToOtherSide, forwardKinematics, mirrorPose, solvePose, type Pose } from '../core/pose';
import { dropToFloor, type Pin } from '../core/reach';
import { BODY_PARTS, findOverlaps, separate, type TouchSide } from '../core/body';
import { touchOffThread } from './touchOffThread';
import type { Object3D, Vector3 as ThreeVector3 } from 'three';
import { DEFAULT_LIGHTS, floorHit, lightDirection, lightForFile, normalizeLight, type SceneLight } from '../core/lights';
import { partOfBone, pinOfBone, useDragPosing, type TouchTarget } from './useDragPosing';
import { holdHands } from '../core/holding';
import { Handles } from './Handles';
import { ReferenceImage, type ReferencePicture } from './ReferenceImage';
import { bodyPartOfBone, measureLabel, ShapingScreen, type MeasureKey } from './BodyShaping';
import { HandScreen, type HandPart } from './HandEditing';
import type { HandShapeFile } from '../core/hands';
import type { ReachMotion } from '../core/reach';
import { characterPlacement, groupNameOf, groupPivot, movePlacement, normalizeGroups, placeCharacter, uniqueGroupName, type SceneGroup } from '../core/groups';
import { MoveHandle } from './MoveHandle';
import { PropMeshes, type PropEntry } from './Props';
import { normalizeProp, propBoxes, type SceneProp } from '../core/props';
import { clampFisheyeDegrees, DEFAULT_FISHEYE_DEGREES, DEFAULT_LENS_MM, distanceForLens, fieldOfViewDegrees, fisheyeEquivalentLensMm, normalizeView, steerView, type CameraView, type ViewSteer } from '../core/camera';
import { Icon } from './Icon';
import type { Vec3 } from '../core/rig';
// #endregion

// #region Types and config
export interface SceneCharacter {
  id: string;
  profile: CharacterProfile;
  pose: Pose;
  reference?: ReferencePicture;
  // A locked character can't be selected, dragged or posed until it is unlocked; it can still be removed.
  isLocked?: boolean;
  // A hidden object isn't drawn, can't be clicked and doesn't count for landing on props; a hidden light is off.
  isHidden?: boolean;
  groupId?: string;
}

export interface LightEntry extends SceneLight {
  id: string;
  isLocked?: boolean;
  isHidden?: boolean;
  groupId?: string;
}

export interface GroupEntry {
  id: string;
  name: string;
  isLocked?: boolean;
  isHidden?: boolean;
}

export interface SceneState {
  characters: SceneCharacter[];
  sceneProps: PropEntry[];
  lights: LightEntry[];
  groups: GroupEntry[];
  background: string;
  views: CameraView[];
}

export interface SceneFile {
  format: 'poser.scene/1';
  characters: { profile: CharacterProfile; pose: Pose; locked?: boolean; hidden?: boolean; group?: string }[];
  props?: (SceneProp & { locked?: boolean; hidden?: boolean; group?: string })[];
  lights?: (Partial<SceneLight> & { locked?: boolean; hidden?: boolean; group?: string })[];
  groups?: SceneGroup[];
  background?: string;
  camera?: CameraView;
  views?: CameraView[];
}

export interface ExportRequest {
  scale: number;
  isTransparent: boolean;
  isShowingGuides: boolean;
}

const SAMPLE_PROFILES = Object.values(
  import.meta.glob('../../characters/*.oc.json', { eager: true, import: 'default' }),
) as CharacterProfile[];

export const DEFAULT_BACKGROUND = '#eef0f5';
const CHARACTER_SPACING = 0.9;
const RULER_HEIGHT_METERS = 2.5;
const UNDO_STEPS = 100;
// Changes with the same key closer together than this are one undo step (one slider drag).
const SAME_GESTURE_MILLISECONDS = 800;
// Arrow keys move the selected object across and ahead as the camera sees it, Page Up / Down lift it.
const NUDGE_KEYS: Record<string, { across: number; ahead: number; up: number }> = {
  ArrowLeft: { across: -1, ahead: 0, up: 0 },
  ArrowRight: { across: 1, ahead: 0, up: 0 },
  ArrowUp: { across: 0, ahead: 1, up: 0 },
  ArrowDown: { across: 0, ahead: -1, up: 0 },
  PageUp: { across: 0, ahead: 0, up: 1 },
  PageDown: { across: 0, ahead: 0, up: -1 },
};
const NUDGE_METERS = 0.01;
const NUDGE_SHIFT_METERS = 0.1;
// W A S D turn and tilt the camera, Q E back it off and bring it in; with Shift, W A S D slide it. Holding a key
// repeats a fifth of the step, about 90° a second, so a held key turns smoothly instead of jumping.
const CAMERA_KEY_STEERS: Record<string, { steer: ViewSteer; shiftSteer: ViewSteer }> = {
  a: { steer: { turnDegrees: -15 }, shiftSteer: { slideAcross: -0.1 } },
  d: { steer: { turnDegrees: 15 }, shiftSteer: { slideAcross: 0.1 } },
  w: { steer: { tiltDegrees: 15 }, shiftSteer: { slideUp: 0.1 } },
  s: { steer: { tiltDegrees: -15 }, shiftSteer: { slideUp: -0.1 } },
  e: { steer: { zoom: 0.15 }, shiftSteer: { zoom: 0.15 } },
  q: { steer: { zoom: -0.15 }, shiftSteer: { zoom: -0.15 } },
};
const CAMERA_KEY_REPEAT_SHARE = 0.2;
// Dragging the camera button turns the view about as fast as dragging empty space does.
const CAMERA_BUTTON_DEGREES_PER_PIXEL = 0.4;
const CAMERA_BUTTON_TAP_MILLISECONDS = 350;
const TRACKPAD_DEGREES_PER_PIXEL = 0.25;
const TRACKPAD_SLIDE_PER_PIXEL = 0.002;
const TRACKPAD_SWIPE_STORAGE_KEY = 'poser.trackpadSwipe';
// Under useDragPosing's DRAG_START_PIXELS nothing has moved yet, so a second finger can still take the press for the camera.
const SECOND_FINGER_HANDOVER_PIXELS = 5;
// Big renders can fail on phones; the long side of a PNG stays under this.
const MAX_EXPORT_PIXELS = 4096;
const DOUBLE_CLICK_MILLISECONDS = 350;
// A closer look never goes nearer than this around a part, and leaves this much air around what it frames.
const MIN_FRAME_RADIUS = 0.12;
const FRAME_MARGIN = 0.08;
const THREE_QUARTER_DEGREES = 35;
const PENCIL_ONLY_STORAGE_KEY = 'poser.pencilOnly';
// The scene as a "poser.scene/1" file, written this long after the last change (a slider drag writes once).
const SCENE_STORAGE_KEY = 'poser.scene';
const AUTOSAVE_MILLISECONDS = 500;
// The click a lifted finger makes arrives within this long after it lifts.
const MENU_SETTLE_MILLISECONDS = 350;
// The fisheye draws a cheap frame while the camera or a drag moves, and a sharp one this long after it stops.
const FISHEYE_SETTLE_MILLISECONDS = 220;
// About the part menu's height with every item, so it opens upward near the bottom of the window.
const PART_MENU_HEIGHT_PIXELS = 440;
const MY_HAND_SHAPES_STORAGE_KEY = 'poser.myHandShapes';
// Must match the phone layout in styles.css (max-width: 760px).
const PHONE_LAYOUT_QUERY = '(max-width: 760px)';
// The move handle of a group reaches this far past the members furthest from its middle.
const GROUP_HANDLE_MARGIN_METERS = 0.15;
const GROUP_ARROW_RISE_METERS = 0.9;
// The body part a selected control stands for when it is asked to touch something.
const PART_FOR_CONTROL: Record<string, string> = {
  wrist: 'hand', thumb: 'hand', index: 'hand', middle: 'hand', ring: 'hand', pinky: 'hand',
  elbow: 'forearm', shoulder: 'upper_arm', shoulder_girdle: 'shoulder',
  hip: 'thigh', knee: 'knee', ankle: 'foot', toes: 'foot',
  neck: 'head', thoracic: 'chest', lumbar: 'belly', pelvis: 'hips',
};
// On screens wider than phones the objects list and the card float over the stage; these match styles.css (list and card plus gaps).
const WIDE_STAGE_PIXELS = 760;
const RAIL_SPACE_PIXELS = 240;
const CARD_SPACE_PIXELS = 340;
// Safari and every iPhone/iPad browser (WebKit) put the whole scene in shadow with PCF shadow maps; variance shadow maps work there.
// three.js can't do variance shadows for lamps (point lights), so lamps cast no shadow on those browsers.
export const SHADOW_TYPE = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Android/.test(navigator.userAgent) ? 'variance' : 'percentage';
// #endregion

// #region Main flow
export function App() {
  // The scene this browser kept from the last visit; a broken or missing one starts with the sample characters.
  const [restored] = useState(() => {
    try {
      const stored = localStorage.getItem(SCENE_STORAGE_KEY);
      if (stored) return sceneFromFile(JSON.parse(stored));
    } catch (error) {
      console.warn('Could not restore the saved scene, starting fresh:', error);
    }
    return { scene: defaultScene(), camera: undefined };
  });
  const [scene, setScene] = useState(() => ({ present: restored.scene, past: [] as SceneState[], future: [] as SceneState[] }));
  const { characters: ownCharacters, sceneProps: ownProps, lights: ownLights, groups, background, views } = scene.present;
  // Everything but the objects list sees an object as hidden or locked when its group is.
  const { characters, sceneProps, lights } = useMemo(() => {
    const hiddenGroups = new Set(groups.filter((group) => group.isHidden).map((group) => group.id));
    const lockedGroups = new Set(groups.filter((group) => group.isLocked).map((group) => group.id));
    const withGroupFlags = <Entry extends { groupId?: string; isHidden?: boolean; isLocked?: boolean }>(entry: Entry): Entry => {
      if (!entry.groupId || (!hiddenGroups.has(entry.groupId) && !lockedGroups.has(entry.groupId))) return entry;
      return { ...entry, isHidden: entry.isHidden || hiddenGroups.has(entry.groupId), isLocked: entry.isLocked || lockedGroups.has(entry.groupId) };
    };
    return { characters: ownCharacters.map(withGroupFlags), sceneProps: ownProps.map(withGroupFlags), lights: ownLights.map(withGroupFlags) };
  }, [scene.present]);
  const lastChange = useRef({ key: '', time: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(() => characters[0]?.id ?? null);
  const [selectedControl, setSelectedControl] = useState<string | null>(null);
  const [selectedLightId, setSelectedLightId] = useState<string | null>(null);
  // "Point at…" on a light's card: the next press on the stage turns this light toward it.
  const [aimingLightId, setAimingLightId] = useState<string | null>(null);
  // "Point at…" in the camera card: the next press on the stage turns the camera to look there.
  const [isAimingCamera, setIsAimingCamera] = useState(false);
  const [selectedPropId, setSelectedPropId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  // Rows picked in the objects list to be grouped (Shift-, Ctrl- or ⌘-click, or "Pick").
  const [pickedObjects, setPickedObjects] = useState<ObjectRef[]>([]);
  // A group drag works from where the members were when it started, so a long turn doesn't drift.
  const groupGesture = useRef<{ key: string; start: SceneState; pivot: Vec3 } | null>(null);
  const [isFrontView, setIsFrontView] = useState(false);
  // Pinned hands and feet per character; part of the editing, not of the scene file.
  const [pins, setPins] = useState<Record<string, Pin[]>>({});
  const [touchTarget, setTouchTarget] = useState<TouchTarget | null>(null);
  const [touchMessage, setTouchMessage] = useState('');
  const [touchPick, setTouchPick] = useState<TouchPick | null>(null);
  const [isPencilOnly, setIsPencilOnly] = useState(() => {
    try {
      return localStorage.getItem(PENCIL_ONLY_STORAGE_KEY) === 'yes';
    } catch {
      return false;
    }
  });
  const [isTrackpadSwipe, setIsTrackpadSwipe] = useState(() => {
    try {
      return localStorage.getItem(TRACKPAD_SWIPE_STORAGE_KEY) === 'yes';
    } catch {
      return false;
    }
  });
  // Camera mode: the stage ignores every press except for moving the camera. On stays until turned off (C, the
  // camera button); held lasts while Space or the camera button is down.
  const [isCameraModeOn, setIsCameraModeOn] = useState(false);
  const [isCameraHeld, setIsCameraHeld] = useState(false);
  const isCameraMode = isCameraModeOn || isCameraHeld;
  // Read by the stage's pointer filter, which is made once with the canvas.
  const isCameraModeNow = useRef(isCameraMode);
  isCameraModeNow.current = isCameraMode;
  const fingersOnStage = useRef(0);
  const cameraButtonPress = useRef<{ pointerId: number; startX: number; startY: number; lastX: number; lastY: number; time: number; hasDragged: boolean } | null>(null);
  const [partMenu, setPartMenu] = useState<{ characterId: string; bone: string; clientX: number; clientY: number } | null>(null);
  // After a long press the finger is still down; the click from lifting it must not close the menu it just opened.
  const isMenuWaitingForRelease = useRef(false);
  const [exportRequest, setExportRequest] = useState<ExportRequest | null>(null);
  const [sceneVersion, setSceneVersion] = useState(0);
  const [lensMm, setLensMm] = useState(restored.camera?.lensMm ?? DEFAULT_LENS_MM);
  const [isFisheye, setIsFisheye] = useState(restored.camera?.fisheye === true);
  const [fisheyeDegrees, setFisheyeDegrees] = useState(clampFisheyeDegrees(restored.camera?.fisheyeDegrees));
  const [cameraJump, setCameraJump] = useState<CameraView | null>(restored.camera ?? null);
  // The 3D camera as the user left it, kept up to date by the stage without re-rendering, for saving and "Save this view".
  const cameraView = useRef<CameraView | null>(restored.camera ?? null);
  // Several steers can arrive before the stage moves the camera; each one builds on the last instead of the stale view.
  const steeredView = useRef<CameraView | null>(null);
  const autosaveTimer = useRef(0);
  const hasWarnedAboutStorage = useRef(false);
  const latestScene = useRef(scene.present);
  latestScene.current = scene.present;

  const saveToBrowser = () => {
    clearTimeout(autosaveTimer.current);
    try {
      localStorage.setItem(SCENE_STORAGE_KEY, JSON.stringify(fileFromScene(latestScene.current, cameraView.current)));
    } catch (error) {
      console.warn('Could not keep the scene in this browser:', error);
      if (hasWarnedAboutStorage.current) return;
      hasWarnedAboutStorage.current = true;
      setTouchMessage('This browser would not keep the scene (private window or full storage); use Export > File to keep it.');
    }
  };
  const saveToBrowserSoon = () => {
    clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(saveToBrowser, AUTOSAVE_MILLISECONDS);
  };
  useEffect(saveToBrowserSoon, [scene.present]);
  // Closing the tab or switching away on a phone may not leave time for the timer.
  useEffect(() => {
    const saveNow = () => document.visibilityState === 'hidden' && saveToBrowser();
    document.addEventListener('visibilitychange', saveNow);
    window.addEventListener('pagehide', saveToBrowser);
    return () => {
      document.removeEventListener('visibilitychange', saveNow);
      window.removeEventListener('pagehide', saveToBrowser);
    };
  }, []);

  const goToView = (view: CameraView) => {
    setIsFrontView(false);
    setLensMm(view.lensMm);
    setIsFisheye(view.fisheye === true);
    setFisheyeDegrees(clampFisheyeDegrees(view.fisheyeDegrees));
    setCameraJump(view);
  };

  // Camera keys, the camera button and trackpad swipes; the flat front view only zooms and slides with the mouse.
  const steerCamera = (steer: ViewSteer) => {
    const from = steeredView.current ?? cameraView.current;
    if (isFrontView || !from) return;
    const next = steerView(from, steer);
    steeredView.current = next;
    setCameraJump(next);
  };
  const latestSteerCamera = useRef(steerCamera);
  latestSteerCamera.current = steerCamera;

  const [mode, setMode] = useState<Mode>('pose');
  // Leaving the camera card puts "Point at…" away, so a later click on the stage doesn't turn the camera.
  useEffect(() => {
    if (mode !== 'camera') setIsAimingCamera(false);
  }, [mode]);
  const [isPhoneLayout, setIsPhoneLayout] = useState(() => matchMedia(PHONE_LAYOUT_QUERY).matches);
  // The shaping mode (BodyShaping.tsx) shows only this character; the rest of the interface hides.
  const [shapingId, setShapingId] = useState<string | null>(null);
  const [shapingMeasure, setShapingMeasure] = useState<MeasureKey>('heightCm');
  const frontViewBeforeShaping = useRef(false);
  // Which characters and props were already hidden before "show only this", so turning it off puts them back.
  const hiddenBeforeSolo = useRef<Set<string> | null>(null);
  // A body part tapped while shaping: it stays lit, and offers its measures while isChoosing.
  const [bodyPart, setBodyPart] = useState<{ characterId: string; label: string; measures: MeasureKey[]; bones: string[]; clientX: number; clientY: number; isChoosing: boolean } | null>(null);
  const shapingCharacter = characters.find((character) => character.id === shapingId) ?? null;
  // Hand editing (HandEditing.tsx): only this character, close in on one hand; the only place fingers move.
  const [handEditing, setHandEditing] = useState<{ characterId: string; side: 'l' | 'r' } | null>(null);
  const [handPart, setHandPart] = useState<HandPart>('all');
  const viewBeforeHandEditing = useRef<{ camera: CameraView | null; isFrontView: boolean }>({ camera: null, isFrontView: false });
  const handCharacter = shapingCharacter ? null : (characters.find((character) => character.id === handEditing?.characterId) ?? null);
  const [myHandShapes, setMyHandShapes] = useState<HandShapeFile[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(MY_HAND_SHAPES_STORAGE_KEY) ?? '[]');
      return Array.isArray(stored) ? stored.filter((shape) => shape?.format === 'poser.hand/1') : [];
    } catch {
      return [];
    }
  });
  const saveMyHandShapes = (shapes: HandShapeFile[]) => {
    setMyHandShapes(shapes);
    try {
      localStorage.setItem(MY_HAND_SHAPES_STORAGE_KEY, JSON.stringify(shapes));
    } catch {
      setTouchMessage('This browser would not keep the hand shape; use "Download" to keep it as a file.');
    }
  };

  useEffect(() => {
    const query = matchMedia(PHONE_LAYOUT_QUERY);
    const listener = () => setIsPhoneLayout(query.matches);
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
  }, []);

  // Undo can take away the character being shaped; then there is nothing left to shape.
  useEffect(() => {
    if (shapingId && !shapingCharacter) stopShaping();
  }, [shapingId, shapingCharacter]);
  useEffect(() => {
    if (handEditing && !handCharacter) stopHandEditing();
  }, [handEditing, handCharacter]);
  // Runs once the hand controls have taken their room, so the hand is framed in the stage that is left.
  useEffect(() => {
    if (!handCharacter || !handEditing) return;
    const side = handEditing.side;
    frame(bonePoints(handCharacter, (bone) => bone === `wrist_${side}` || new RegExp(`^(thumb|index|middle|ring|pinky)_\\d_${side}$`).test(bone)), undefined, 'hand');
  }, [handEditing?.characterId, handEditing?.side]);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isCleanView, setIsCleanView] = useState(false);
  const [isCardFolded, setIsCardFolded] = useState(false);
  const stageElement = useRef<HTMLDivElement>(null);
  const lastMissedClick = useRef(0);

  // Moves the camera until these points fill the stage, from the direction given or the one it is looking from now.
  // In hand editing the hand controls take the card's place on wide screens, and the objects list is gone.
  const frame = (points: Vector3[], towardCamera?: Vector3, layout: 'usual' | 'hand' = 'usual') => {
    if (points.length === 0) return;
    const center = new Box3().setFromPoints(points).getCenter(new Vector3());
    const radius = Math.max(MIN_FRAME_RADIUS, ...points.map((point) => point.distanceTo(center))) + FRAME_MARGIN;
    const current = cameraView.current;
    const direction = towardCamera ?? (current ? new Vector3(...current.position).sub(new Vector3(...current.target)).normalize() : new Vector3(0.1, 0.2, 1).normalize());
    const stageWidth = stageElement.current?.clientWidth ?? 1;
    const stageHeight = stageElement.current?.clientHeight ?? 1;
    const isWide = stageWidth > WIDE_STAGE_PIXELS && (layout === 'hand' || !isCleanView);
    const freeWidth = !isWide ? stageWidth : layout === 'hand' ? stageWidth - CARD_SPACE_PIXELS : stageWidth - RAIL_SPACE_PIXELS - (isCardFolded ? 0 : CARD_SPACE_PIXELS);
    // A fisheye frames like the normal lens that shows the middle at the same size.
    const framingLensMm = isFisheye ? fisheyeEquivalentLensMm(fisheyeView.halfDiagonal, fisheyeDegrees) : lensMm;
    const halfVertical = (fieldOfViewDegrees(framingLensMm) * Math.PI) / 360;
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * (freeWidth / Math.max(1, stageHeight)));
    const distance = radius / Math.sin(Math.min(halfVertical, halfHorizontal));
    goToView({ position: center.clone().addScaledVector(direction, distance).toArray(), target: center.toArray(), lensMm, ...(isFisheye && { fisheye: true, fisheyeDegrees }) });
  };

  const bonePoints = (character: SceneCharacter, isWanted: (bone: string) => boolean = () => true) => {
    const rig = buildRig(character.profile);
    const world = forwardKinematics(rig, solvePose(character.pose));
    const points = rig.bones.filter((bone) => isWanted(bone.name)).map((bone) => world[bone.name].position);
    // The head bone sits at the base of the skull; without its top a framed character loses its crown.
    if (isWanted('head')) {
      const headHeight = character.profile.heightCm / 100 / character.profile.proportions.headsTall;
      points.push(new Vector3(0, headHeight, 0).applyQuaternion(world.head.quaternion).add(world.head.position));
    }
    return points;
  };

  // A part's joint, plus what hangs from it: the next joint down, or every finger for a hand.
  const lookCloser = (character: SceneCharacter, controlName: string) => {
    const rig = buildRig(character.profile);
    const own = new Set(Object.values(CONTROLS[controlName].motions).flatMap((motion) => motion.bones.map(([bone]) => bone)));
    const isHand = controlName.startsWith('wrist_');
    const wanted = new Set(own);
    for (const bone of rig.bones) {
      if (bone.parent && (own.has(bone.parent) || (isHand && wanted.has(bone.parent)))) wanted.add(bone.name);
    }
    frame(bonePoints(character, (bone) => wanted.has(bone)));
  };

  const changeScene = (update: (state: SceneState) => SceneState, key: string) => {
    const now = performance.now();
    // A body drag has its own key, so holding still mid-drag doesn't split it into two undo steps.
    const isSameGesture = key === lastChange.current.key && (key.startsWith('drag:') || now - lastChange.current.time < SAME_GESTURE_MILLISECONDS);
    lastChange.current = { key, time: now };
    setScene((current) => ({
      present: withoutEmptyGroups(update(current.present)),
      past: isSameGesture ? current.past : [...current.past.slice(-UNDO_STEPS), current.present],
      future: [],
    }));
  };
  const changeCharacters = (update: (list: SceneCharacter[]) => SceneCharacter[], key: string) =>
    changeScene((state) => ({ ...state, characters: update(state.characters) }), key);

  // Reference images are local blob URLs, not part of the scene, so undo keeps whatever image is showing now.
  const travel = (direction: 'undo' | 'redo') => {
    lastChange.current = { key: '', time: 0 };
    setScene((current) => {
      const source = direction === 'undo' ? current.past : current.future;
      if (source.length === 0) return current;
      const target = direction === 'undo' ? source[source.length - 1] : source[0];
      const restored: SceneState = {
        ...target,
        characters: target.characters.map((character) => ({ ...character, reference: current.present.characters.find((now) => now.id === character.id)?.reference })),
      };
      if (direction === 'undo') return { present: restored, past: current.past.slice(0, -1), future: [current.present, ...current.future] };
      return { present: restored, past: [...current.past, current.present], future: current.future.slice(1) };
    });
  };

  const selected = characters.find((character) => character.id === selectedId) ?? null;
  const selectedPins = selected ? (pins[selected.id] ?? []) : [];
  const latestCharacters = useRef(characters);
  latestCharacters.current = characters;
  const latestTouchJob = useRef(0);

  // A whole-body lean can take a second or more on a phone, so it runs in a worker and the page keeps moving.
  // Only the newest touch lands, and only when neither character was posed while it was worked out.
  const touchOnDrop = (character: SceneCharacter, part: string, target: TouchTarget, side: TouchSide = 'nearest') => {
    if (part.startsWith('hand') && target.part.startsWith('hand') && target.characterId !== character.id) return holdHandsWith(character.id, target.characterId);
    const targetName = BODY_PARTS[target.part]?.label.toLowerCase() ?? target.part;
    console.log(`Touch on drop: ${character.profile.name} ${part} → ${target.part} (${target.bone})`);
    setTouchMessage(`Touching the ${targetName}…`);
    const list = latestCharacters.current.map((entry) => (entry.id === character.id ? character : entry));
    const job = (latestTouchJob.current += 1);
    const startedAt = performance.now();
    touchOffThread({
      characters: list.map((entry) => ({ name: entry.profile.name, profile: entry.profile, pose: entry.pose })),
      index: list.findIndex((entry) => entry.id === character.id),
      part,
      targetIndex: list.findIndex((entry) => entry.id === target.characterId),
      targetPart: target.part,
      side,
    })
      .then((touched) => {
        if (job !== latestTouchJob.current) return;
        console.log(`Touch worked out in ${Math.round(performance.now() - startedAt)} ms`);
        const mover = latestCharacters.current.find((entry) => entry.id === character.id);
        if (!mover) return setTouchMessage('');
        const targetBefore = list.find((entry) => entry.id === target.characterId);
        const targetNow = latestCharacters.current.find((entry) => entry.id === target.characterId);
        if (mover.pose !== character.pose || targetNow?.pose !== targetBefore?.pose) return setTouchMessage('Something moved while the touch was worked out; try it again.');
        updateCharacter(character.id, { pose: touched.pose }, 'touch');
        const gap = Math.round(Math.abs(touched.gapMeters) * 100);
        setTouchMessage(gap < 1 ? '' : `Got within ${gap} cm of the ${targetName}; the joints can't reach further.`);
      })
      .catch((error: Error) => {
        if (job === latestTouchJob.current) setTouchMessage(error.message);
      });
  };

  useEffect(() => {
    if (!touchMessage || touchMessage.endsWith('…')) return;
    const timer = setTimeout(() => setTouchMessage(''), 4000);
    return () => clearTimeout(timer);
  }, [touchMessage]);

  const posedList = (list: SceneCharacter[]) => list.map((entry) => ({ name: entry.profile.name, rig: buildRig(entry.profile), pose: entry.pose }));

  const holdHandsWith = (characterId: string, otherId: string) => {
    setTouchMessage('Holding hands…');
    setTimeout(() => {
      const list = latestCharacters.current;
      const index = list.findIndex((entry) => entry.id === characterId);
      const otherIndex = list.findIndex((entry) => entry.id === otherId);
      if (index < 0 || otherIndex < 0) return setTouchMessage('');
      const result = holdHands(posedList(list), index, otherIndex, [!list[index].isLocked, !list[otherIndex].isLocked]);
      changeCharacters(
        (current) => current.map((entry) => (entry.id === characterId ? { ...entry, pose: result.poses[0] } : entry.id === otherId ? { ...entry, pose: result.poses[1] } : entry)),
        'hold',
      );
      setTouchMessage(result.gapMeters < 0.02 ? '' : `The hands are still ${Math.round(result.gapMeters * 100)} cm apart; move the two closer and try again.`);
    }, 30);
  };

  const fixOverlaps = (character: SceneCharacter) => {
    const list = latestCharacters.current;
    const index = list.findIndex((entry) => entry.id === character.id);
    const before = findOverlaps(posedList(list)).filter((overlap) => overlap.character === index || overlap.otherCharacter === index).length;
    if (before === 0) return setTouchMessage(`Nothing of ${character.profile.name} sinks into a body.`);
    const pose = separate(posedList(list), index);
    updateCharacter(character.id, { pose }, 'separate');
    const after = findOverlaps(posedList(list.map((entry) => (entry.id === character.id ? { ...entry, pose } : entry)))).filter((overlap) => overlap.character === index || overlap.otherCharacter === index).length;
    setTouchMessage(after === 0 ? `Pulled ${before === 1 ? 'a body part' : `${before} body parts`} back out.` : `${after} left that the joints can't pull out further.`);
  };

  // The touch form starts on the nearest part of the nearest other character (or the character itself when alone).
  const startTouch = (characterId: string, part: string) => {
    const list = latestCharacters.current;
    const source = list.find((entry) => entry.id === characterId);
    if (!source) return;
    const worldOf = (character: SceneCharacter) => forwardKinematics(buildRig(character.profile), solvePose(character.pose));
    const from = worldOf(source)[BODY_PARTS[part]?.bone ?? 'wrist_r'].position;
    const others = list.filter((entry) => entry.id !== characterId);
    let best = { characterId, part: part === 'head' ? 'chest' : 'head', distance: Infinity };
    for (const other of others) {
      const world = worldOf(other);
      for (const [name, bodyPart] of Object.entries(BODY_PARTS)) {
        const distance = world[bodyPart.bone].position.distanceTo(from);
        if (distance < best.distance) best = { characterId: other.id, part: name, distance };
      }
    }
    setTouchPick({ characterId, part, targetCharacterId: best.characterId, targetPart: best.part, side: 'nearest' });
  };

  const runTouch = (pick: TouchPick) => {
    setTouchPick(null);
    const source = latestCharacters.current.find((entry) => entry.id === pick.characterId);
    if (!source) return;
    const isHandToOtherHand = pick.part.startsWith('hand') && pick.targetPart.startsWith('hand') && pick.targetCharacterId !== source.id;
    if (isHandToOtherHand) return holdHandsWith(source.id, pick.targetCharacterId);
    touchOnDrop(source, pick.part, { characterId: pick.targetCharacterId, bone: BODY_PARTS[pick.targetPart]?.bone ?? '', part: pick.targetPart }, pick.side);
  };

  // Clicking a part on the stage while the touch form is open picks it as the target and touches right away.
  const finishTouchPick = (characterId: string, object: Object3D, point: ThreeVector3) => {
    if (!touchPick) return;
    runTouch({ ...touchPick, targetCharacterId: characterId, targetPart: partOfBone(object, point), side: 'nearest' });
  };

  const removeCharacter = (id: string) => {
    changeCharacters((list) => list.filter((character) => character.id !== id), 'remove');
    if (selectedId === id) setSelectedId(characters.find((character) => character.id !== id && !character.isLocked)?.id ?? null);
    setSelectedControl(null);
    setTouchPick(null);
  };

  const isCharacterMode = mode === 'pose' || mode === 'library' || mode === 'body';

  const selectObject = (object: ObjectRef) => {
    setTouchPick(null);
    setPickedObjects([]);
    if (object.kind !== 'light' || object.id !== aimingLightId) setAimingLightId(null);
    if (object.kind === 'character') {
      setSelectedId(object.id);
      setSelectedControl(null);
      if (!isCharacterMode) setMode('pose');
      return;
    }
    if (object.kind === 'prop') setSelectedPropId(object.id);
    if (object.kind === 'light') setSelectedLightId(object.id);
    if (object.kind === 'group') setSelectedGroupId(object.id);
    setMode(object.kind);
  };

  // A locked object stays listed and can be removed, but the stage lets clicks and drags pass it by.
  // "Unlock" (or L) on an object that is locked only by its group unlocks the group; the objects list's lock, which
  // shows the object's own flag, always changes that flag.
  const toggleLock = (object: ObjectRef, isOwnFlagOnly = false) => {
    const member = object.kind === 'character' ? ownCharacters.find((entry) => entry.id === object.id) : object.kind === 'prop' ? ownProps.find((entry) => entry.id === object.id) : ownLights.find((entry) => entry.id === object.id);
    const memberGroup = member && !member.isLocked && !isOwnFlagOnly ? groups.find((group) => group.id === member.groupId && group.isLocked) : undefined;
    if (object.kind === 'group' || memberGroup) {
      const groupId = memberGroup?.id ?? object.id;
      changeScene((state) => ({ ...state, groups: state.groups.map((group) => (group.id === groupId ? { ...group, isLocked: !group.isLocked } : group)) }), 'lock');
      return;
    }
    if (object.kind === 'character') {
      const character = ownCharacters.find((entry) => entry.id === object.id);
      if (!character) return;
      updateCharacter(object.id, { isLocked: !character.isLocked }, 'lock');
      if (!character.isLocked) setSelectedControl(null);
      return;
    }
    if (object.kind === 'prop') changeScene((state) => ({ ...state, sceneProps: state.sceneProps.map((prop) => (prop.id === object.id ? { ...prop, isLocked: !prop.isLocked } : prop)) }), 'lock');
    if (object.kind === 'light') changeScene((state) => ({ ...state, lights: state.lights.map((light) => (light.id === object.id ? { ...light, isLocked: !light.isLocked } : light)) }), 'lock');
  };

  const removeObject = (object: ObjectRef) => {
    if (object.kind === 'character') return removeCharacter(object.id);
    if (object.kind === 'group') {
      const isGone = (entry: { groupId?: string }) => entry.groupId === object.id;
      changeScene(
        (state) => ({ ...state, characters: state.characters.filter((entry) => !isGone(entry)), sceneProps: state.sceneProps.filter((entry) => !isGone(entry)), lights: state.lights.filter((entry) => !isGone(entry)), groups: state.groups.filter((group) => group.id !== object.id) }),
        'groups:remove',
      );
      if (selected && isGone(selected)) setSelectedId(characters.find((character) => !isGone(character) && !character.isLocked)?.id ?? null);
      if (selectedGroupId === object.id) setSelectedGroupId(null);
      setSelectedControl(null);
      return;
    }
    if (object.kind === 'prop') {
      changeScene((state) => ({ ...state, sceneProps: state.sceneProps.filter((prop) => prop.id !== object.id) }), 'props:remove');
      if (selectedPropId === object.id) setSelectedPropId(null);
    }
    if (object.kind === 'light') {
      changeScene((state) => ({ ...state, lights: state.lights.filter((light) => light.id !== object.id) }), 'lights:remove');
      if (selectedLightId === object.id) setSelectedLightId(null);
    }
  };

  // The object the card is about: Delete removes it and L locks it.
  const focusedObject = (): ObjectRef | null => {
    if (isCharacterMode) return selected ? { kind: 'character', id: selected.id } : null;
    if (mode === 'prop' && selectedPropId) return { kind: 'prop', id: selectedPropId };
    if (mode === 'light' && selectedLightId) return { kind: 'light', id: selectedLightId };
    if (mode === 'group' && selectedGroupId) return { kind: 'group', id: selectedGroupId };
    return null;
  };

  // Picked rows go into one group: the first picked group if there is one (the other picked groups join it), else a new one.
  const groupObjects = (objects: ObjectRef[]) => {
    const pickedGroupIds = objects.filter((object) => object.kind === 'group').map((object) => object.id);
    const pickedKeys = new Set(objects.map((object) => `${object.kind}:${object.id}`));
    const targetId = pickedGroupIds[0] ?? newGroupId();
    const joins = (kind: ObjectRef['kind'], entry: { id: string; groupId?: string }) => pickedKeys.has(`${kind}:${entry.id}`) || (!!entry.groupId && pickedGroupIds.includes(entry.groupId));
    changeScene(
      (state) => ({
        ...state,
        characters: state.characters.map((entry) => (joins('character', entry) ? { ...entry, groupId: targetId } : entry)),
        sceneProps: state.sceneProps.map((entry) => (joins('prop', entry) ? { ...entry, groupId: targetId } : entry)),
        lights: state.lights.map((entry) => (joins('light', entry) && entry.kind !== 'sky' ? { ...entry, groupId: targetId } : entry)),
        groups: state.groups.some((group) => group.id === targetId) ? state.groups : [...state.groups, { id: targetId, name: uniqueGroupName('Group', state.groups.map((group) => group.name)) }],
      }),
      'group',
    );
    setPickedObjects([]);
    console.log(`Grouped ${objects.length} picked rows into ${targetId}`);
    selectObject({ kind: 'group', id: targetId });
  };

  // A group lets go of all its members; a member leaves its group.
  const ungroup = (object: ObjectRef) => {
    const isLeaving = (kind: ObjectRef['kind'], entry: { id: string; groupId?: string }) => (object.kind === 'group' ? entry.groupId === object.id : kind === object.kind && entry.id === object.id);
    const leave = <Entry extends { id: string; groupId?: string }>(kind: ObjectRef['kind'], entry: Entry): Entry => {
      if (!isLeaving(kind, entry)) return entry;
      const { groupId: _groupId, ...rest } = entry;
      return rest as Entry;
    };
    changeScene(
      (state) => ({
        ...state,
        characters: state.characters.map((entry) => leave('character', entry)),
        sceneProps: state.sceneProps.map((entry) => leave('prop', entry)),
        lights: state.lights.map((entry) => leave('light', entry)),
        groups: object.kind === 'group' ? state.groups.filter((group) => group.id !== object.id) : state.groups,
      }),
      'ungroup',
    );
    if (object.kind === 'group' && selectedGroupId === object.id) setSelectedGroupId(null);
  };

  const renameGroup = (id: string, wanted: string) =>
    changeScene((state) => ({ ...state, groups: state.groups.map((group) => (group.id === id ? { ...group, name: uniqueGroupName(wanted, state.groups.filter((other) => other.id !== id).map((other) => other.name)) } : group)) }), `group:${id}:name`);

  // A drag on the group's handle: `position` is where its middle has gone, `turn` how far it has turned since the drag began.
  const moveGroup = (groupId: string, change: { position?: Vec3; turn?: number }, gestureKey: string) => {
    if (groupGesture.current?.key !== gestureKey) {
      const start = latestScene.current;
      const positions = [
        ...start.characters.filter((entry) => entry.groupId === groupId).map((entry) => characterPlacement(entry.pose).position),
        ...[...start.sceneProps, ...start.lights].filter((entry) => entry.groupId === groupId).map((entry) => entry.position),
      ];
      groupGesture.current = { key: gestureKey, start, pivot: groupPivot(positions) };
    }
    const { start, pivot } = groupGesture.current;
    const offset: Vec3 = change.position ? [change.position[0] - pivot[0], change.position[1] - pivot[1], change.position[2] - pivot[2]] : [0, 0, 0];
    changeScene((state) => moveGroupMembers(state, start, groupId, pivot, offset, change.turn ?? 0), gestureKey);
  };

  const isPinFeet = selectedPins.includes('foot_l') && selectedPins.includes('foot_r');
  const togglePin = (characterId: string, pin: Pin) =>
    setPins((current) => {
      const list = current[characterId] ?? [];
      return { ...current, [characterId]: list.includes(pin) ? list.filter((entry) => entry !== pin) : [...list, pin] };
    });
  const togglePinFeet = () => {
    if (!selected) return;
    const others = selectedPins.filter((pin) => !pin.startsWith('foot'));
    setPins((current) => ({ ...current, [selected.id]: isPinFeet ? others : [...others, 'foot_l', 'foot_r'] }));
  };

  // The selected character seen from its own front, its left side, its back, or between front and side.
  const lookFrom = (view: ViewName, character = selected) => {
    if (!character) return;
    const heading = ((character.pose.joints?.pelvis?.turn ?? 0) * Math.PI) / 180;
    const facing = new Vector3(Math.sin(heading), 0, Math.cos(heading));
    const itsLeft = new Vector3(Math.cos(heading), 0, -Math.sin(heading));
    const threeQuarter = (THREE_QUARTER_DEGREES * Math.PI) / 180;
    const direction = {
      front: facing,
      side: itsLeft,
      back: facing.clone().negate(),
      'three-quarter': facing.clone().multiplyScalar(Math.cos(threeQuarter)).addScaledVector(itsLeft, Math.sin(threeQuarter)).setY(0.25).normalize(),
    }[view];
    frame(bonePoints(character), direction);
  };
  const frameAll = () => frame(characters.filter((character) => !character.isHidden).flatMap((character) => bonePoints(character)));
  const selectedGroup = groups.find((group) => group.id === selectedGroupId) ?? null;

  // Frames an object: a character (or its selected part), a prop, a light with the spot it shines at, or a whole group.
  const focusObject = (object: ObjectRef) => {
    if (object.kind === 'group') {
      const points = [
        ...characters.filter((entry) => entry.groupId === object.id).flatMap((entry) => bonePoints(entry)),
        ...sceneProps.filter((entry) => entry.groupId === object.id).flatMap((entry) => propBoxes(entry).flatMap((box) => [-1, 1].map((sign) => new Vector3(...box.center).addScaledVector(new Vector3(...box.halfSize), sign)))),
        ...lights.filter((entry) => entry.groupId === object.id).map((entry) => new Vector3(...entry.position)),
      ];
      return points.length > 0 ? frame(points) : frameAll();
    }
    const character = object.kind === 'character' ? characters.find((entry) => entry.id === object.id) : undefined;
    if (character) return character.id === selected?.id && selectedControl ? lookCloser(character, selectedControl) : frame(bonePoints(character));
    const prop = object.kind === 'prop' ? sceneProps.find((entry) => entry.id === object.id) : undefined;
    if (prop) {
      const corners = propBoxes(prop).flatMap((box) => [-1, 1].map((sign) => new Vector3(...box.center).addScaledVector(new Vector3(...box.halfSize), sign)));
      return frame(corners);
    }
    const light = object.kind === 'light' ? lights.find((entry) => entry.id === object.id) : undefined;
    if (light && light.kind === 'lamp') return frame([new Vector3(...light.position)]);
    if (light && light.kind !== 'sky') {
      const lit = floorHit(light) ?? new Vector3(...light.position).addScaledVector(new Vector3(...lightDirection(light)), 2).toArray();
      return frame([new Vector3(...light.position), new Vector3(...lit)]);
    }
    frameAll();
  };

  const toggleHidden = (object: ObjectRef) => {
    if (object.kind === 'group') changeScene((state) => ({ ...state, groups: state.groups.map((group) => (group.id === object.id ? { ...group, isHidden: !group.isHidden } : group)) }), 'hide');
    if (object.kind === 'character') changeCharacters((list) => list.map((entry) => (entry.id === object.id ? { ...entry, isHidden: !entry.isHidden } : entry)), 'hide');
    if (object.kind === 'prop') changeScene((state) => ({ ...state, sceneProps: state.sceneProps.map((prop) => (prop.id === object.id ? { ...prop, isHidden: !prop.isHidden } : prop)) }), 'hide');
    if (object.kind === 'light') changeScene((state) => ({ ...state, lights: state.lights.map((light) => (light.id === object.id ? { ...light, isHidden: !light.isHidden } : light)) }), 'hide');
  };

  // Holding or double-clicking an eye shows only that character, prop or group (lights stay on); again puts back what
  // was hidden before. An object's group is shown with it; a group's members are all shown.
  const toggleSolo = (object: ObjectRef) => {
    if (object.kind !== 'character' && object.kind !== 'prop' && object.kind !== 'group') return;
    const target = object.kind === 'character' ? ownCharacters.find((entry) => entry.id === object.id) : object.kind === 'prop' ? ownProps.find((entry) => entry.id === object.id) : undefined;
    const soloGroupId = object.kind === 'group' ? object.id : target?.groupId;
    const shownKeys = new Set([`${object.kind}:${object.id}`, ...(soloGroupId ? [`group:${soloGroupId}`] : [])]);
    if (object.kind === 'group') {
      for (const entry of ownCharacters) if (entry.groupId === object.id) shownKeys.add(`character:${entry.id}`);
      for (const entry of ownProps) if (entry.groupId === object.id) shownKeys.add(`prop:${entry.id}`);
    }
    const everyone = [
      ...ownCharacters.map((entry) => ({ key: `character:${entry.id}`, isHidden: !!entry.isHidden })),
      ...ownProps.map((entry) => ({ key: `prop:${entry.id}`, isHidden: !!entry.isHidden })),
      ...groups.filter((group) => group.id === soloGroupId).map((group) => ({ key: `group:${group.id}`, isHidden: !!group.isHidden })),
    ];
    const isAlreadyAlone = everyone.every((entry) => (shownKeys.has(entry.key) ? !entry.isHidden : entry.isHidden));

    let isHiddenAfter: (key: string) => boolean;
    if (isAlreadyAlone) {
      const hiddenBefore = hiddenBeforeSolo.current;
      hiddenBeforeSolo.current = null;
      isHiddenAfter = (key) => key !== `${object.kind}:${object.id}` && (hiddenBefore?.has(key) ?? false);
    } else {
      hiddenBeforeSolo.current = new Set(everyone.filter((entry) => entry.isHidden).map((entry) => entry.key));
      isHiddenAfter = (key) => !shownKeys.has(key);
    }
    changeScene(
      (state) => ({
        ...state,
        characters: state.characters.map((entry) => ({ ...entry, isHidden: isHiddenAfter(`character:${entry.id}`) })),
        sceneProps: state.sceneProps.map((entry) => ({ ...entry, isHidden: isHiddenAfter(`prop:${entry.id}`) })),
        groups: state.groups.map((group) => (group.id === soloGroupId ? { ...group, isHidden: isHiddenAfter(`group:${group.id}`) } : group)),
      }),
      'solo',
    );
  };

  // The shortcut list people see is in Help.tsx; keep the two in step.
  const handleKey = (event: KeyboardEvent) => {
    const target = event.target;
    const isTyping =
      (target instanceof HTMLInputElement && !['range', 'color', 'checkbox', 'file'].includes(target.type)) || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
    const key = event.key.toLowerCase();

    if (event.metaKey || event.ctrlKey) {
      if (isTyping || (key !== 'z' && key !== 'y' && key !== 'g')) return;
      event.preventDefault();
      if (key !== 'g') return travel(key === 'y' || event.shiftKey ? 'redo' : 'undo');
      if (handCharacter || shapingCharacter) return;
      // Ctrl/⌘ G groups the picked rows (or the object the card is about); with Shift it ungroups.
      const objects = pickedObjects.length > 0 ? pickedObjects : [focusedObject()].filter((object): object is ObjectRef => object !== null);
      if (!event.shiftKey) {
        if (objects.length > 0) groupObjects(objects);
        return;
      }
      for (const object of objects) ungroup(object);
      setPickedObjects([]);
      return;
    }
    if (isTyping || event.altKey) return;
    if (key === 'c') return setIsCameraModeOn(!isCameraModeOn);
    // Hand editing and shaping have their own keys (HandEditing.tsx, BodyShaping.tsx).
    if (handCharacter || shapingCharacter) return;

    if (key === 'escape') {
      if (touchPick) setTouchPick(null);
      else if (pickedObjects.length > 0) setPickedObjects([]);
      else if (partMenu) setPartMenu(null);
      else if (isHelpOpen) setIsHelpOpen(false);
      else if (isCleanView) setIsCleanView(false);
      else setSelectedControl(null);
      return;
    }
    if (key === '?') return setIsHelpOpen(!isHelpOpen);
    if (key === 'h') return setIsCleanView(!isCleanView);
    if (key === 'p') {
      const pin = selectedControl ? pinOfBone(Object.values(CONTROLS[selectedControl].motions)[0].bones[0][0]) : null;
      if (selected && pin) return togglePin(selected.id, pin);
      return togglePinFeet();
    }
    if (key === 'n') {
      const unlocked = characters.filter((character) => !character.isLocked);
      if (unlocked.length === 0) return;
      const next = unlocked[(unlocked.findIndex((character) => character.id === selectedId) + 1) % unlocked.length];
      setSelectedId(next.id);
      setSelectedControl(null);
      return;
    }
    if (key === 'f') {
      const object = focusedObject();
      return event.shiftKey || !object ? frameAll() : focusObject(object);
    }
    const cameraKey = CAMERA_KEY_STEERS[key];
    if (cameraKey) {
      event.preventDefault();
      const steer = event.shiftKey ? cameraKey.shiftSteer : cameraKey.steer;
      const share = event.repeat ? CAMERA_KEY_REPEAT_SHARE : 1;
      return steerCamera(Object.fromEntries(Object.entries(steer).map(([motion, amount]) => [motion, amount * share])));
    }
    const nudge = NUDGE_KEYS[event.key];
    if (nudge && !(target instanceof HTMLInputElement)) {
      const object = focusedObject();
      if (!object) return;
      event.preventDefault();
      // The combined flag: an object in a locked group stays put too.
      const isLockedNow = object.kind === 'group' ? selectedGroup?.isLocked : [...characters, ...sceneProps, ...lights].find((entry) => entry.id === object.id)?.isLocked;
      if (isLockedNow) return;
      // Snapped to the nearest floor direction, so a nudge changes one number by a round step.
      const view = cameraView.current;
      const lookX = view ? view.target[0] - view.position[0] : 0;
      const lookZ = view ? view.target[2] - view.position[2] : -1;
      const ahead = Math.abs(lookX) > Math.abs(lookZ) ? [Math.sign(lookX), 0] : [0, Math.sign(lookZ) || -1];
      const step = event.shiftKey ? NUDGE_SHIFT_METERS : NUDGE_METERS;
      const nudged = ([x, y, z]: Vec3): Vec3 => [
        Math.round((x + step * (nudge.ahead * ahead[0] - nudge.across * ahead[1])) * 1000) / 1000,
        Math.round((y + step * nudge.up) * 1000) / 1000,
        Math.round((z + step * (nudge.ahead * ahead[1] + nudge.across * ahead[0])) * 1000) / 1000,
      ];
      const gestureKey = `nudge:${object.kind}:${object.id}`;
      if (object.kind === 'group') {
        const offset = nudged([0, 0, 0]);
        changeScene((state) => moveGroupMembers(state, state, object.id, [0, 0, 0], offset, 0), gestureKey);
      }
      if (object.kind === 'character') changeCharacters((list) => list.map((entry) => (entry.id === object.id && !entry.isLocked ? { ...entry, pose: { ...entry.pose, position: nudged(entry.pose.position ?? [0, 0, 0]) } } : entry)), gestureKey);
      if (object.kind === 'prop') changeScene((state) => ({ ...state, sceneProps: state.sceneProps.map((prop) => (prop.id === object.id && !prop.isLocked ? { ...prop, position: nudged(prop.position) } : prop)) }), gestureKey);
      if (object.kind === 'light') changeScene((state) => ({ ...state, lights: state.lights.map((light) => (light.id === object.id && !light.isLocked ? { ...light, position: nudged(light.position) } : light)) }), gestureKey);
      return;
    }
    if (key === 'delete' || key === 'backspace' || key === 'l') {
      const object = focusedObject();
      if (!object) return;
      if (key === 'l') return toggleLock(object);
      return removeObject(object);
    }
    if (!selected || selected.isLocked) return;

    const joints = selected.pose.joints ?? {};
    const view = ({ '1': 'front', '2': 'side', '3': 'back', '4': 'three-quarter' } as Record<string, ViewName>)[key];
    if (view) return lookFrom(view);
    if (key === 'g') return updateCharacter(selected.id, { pose: dropToFloor(buildRig(selected.profile), selected.pose, sceneProps.filter((prop) => !prop.isHidden).flatMap(propBoxes)) });
    if (key === 'x') return updateCharacter(selected.id, { pose: mirrorPose(selected.pose, 'flip') });
    if (key === 'r' && event.shiftKey) return updateCharacter(selected.id, { pose: { ...selected.pose, joints: joints.pelvis?.turn ? { pelvis: { turn: joints.pelvis.turn } } : {} } });
    if (!selectedControl) return;

    if (key === 'r') {
      const { [selectedControl]: _removed, ...rest } = joints;
      return updateCharacter(selected.id, { pose: { ...selected.pose, joints: rest } });
    }
    if (key === 'm') updateCharacter(selected.id, { pose: copyLimbToOtherSide(selected.pose, selectedControl) });
  };
  const latestHandleKey = useRef(handleKey);
  latestHandleKey.current = handleKey;
  useEffect(() => {
    const listener = (event: KeyboardEvent) => latestHandleKey.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  // Space held: camera mode for as long as it is down (Figma's and Photoshop's hand tool). It still types in text
  // fields, and doesn't press a focused button. Leaving the window lets go, so it can't stick on.
  useEffect(() => {
    const holdOrRelease = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      const isTyping = (target instanceof HTMLInputElement && !['range', 'color', 'checkbox', 'file', 'button'].includes(target.type)) || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
      if (isTyping) return;
      event.preventDefault();
      setIsCameraHeld(event.type === 'keydown');
    };
    const release = () => setIsCameraHeld(false);
    window.addEventListener('keydown', holdOrRelease);
    window.addEventListener('keyup', holdOrRelease);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', holdOrRelease);
      window.removeEventListener('keyup', holdOrRelease);
      window.removeEventListener('blur', release);
    };
  }, []);

  // A second finger on the stage means the camera (pinch, two-finger slide), never posing. If the first finger grabbed
  // something but hasn't moved it yet, that grab is cancelled and the camera gets both fingers.
  useEffect(() => {
    const fingers = new Map<number, { x: number; y: number; hasMoved: boolean; canvas: HTMLCanvasElement }>();
    const press = (event: PointerEvent) => {
      if (!event.isTrusted || event.pointerType !== 'touch' || !(event.target instanceof HTMLCanvasElement)) return;
      // The first finger of a new gesture; a lift the page never heard about can't leave the stage stuck in camera mode.
      if (event.isPrimary) fingers.clear();
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY, hasMoved: false, canvas: event.target });
      fingersOnStage.current = fingers.size;
      if (fingers.size !== 2) return;
      const [firstId, first] = [...fingers][0];
      if (first.hasMoved) return;
      // Every drag (body, handles, props, lights) ends on a pointercancel and switches the camera controls back on.
      window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: firstId, pointerType: 'touch' }));
      // The camera counts a repeated press twice and breaks until reload, and a grab may have hidden the first one from it:
      // so it lets go of that finger (only its own document listener hears this), then counts it again exactly once.
      document.dispatchEvent(new PointerEvent('pointerup', { pointerId: firstId, pointerType: 'touch', isPrimary: true, clientX: first.x, clientY: first.y }));
      first.canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: firstId, pointerType: 'touch', isPrimary: true, bubbles: true, clientX: first.x, clientY: first.y }));
      console.log('Second finger on the stage: the camera takes both');
    };
    const move = (event: PointerEvent) => {
      const finger = fingers.get(event.pointerId);
      if (!finger || finger.hasMoved) return;
      if (Math.hypot(event.clientX - finger.x, event.clientY - finger.y) < SECOND_FINGER_HANDOVER_PIXELS) return;
      finger.hasMoved = true;
    };
    const lift = (event: PointerEvent) => {
      if (!event.isTrusted) return;
      fingers.delete(event.pointerId);
      fingersOnStage.current = fingers.size;
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', lift, true);
    window.addEventListener('pointercancel', lift, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', lift, true);
      window.removeEventListener('pointercancel', lift, true);
    };
  }, []);

  // Opt-in, because a mouse wheel and a trackpad swipe look the same to the page: when on, a two-finger swipe turns
  // the camera (Shift: slides it) and a pinch, which arrives as a wheel with Ctrl, still zooms.
  useEffect(() => {
    const stage = stageElement.current;
    if (!stage || !isTrackpadSwipe) return;
    const swipe = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) latestSteerCamera.current({ slideAcross: event.deltaX * TRACKPAD_SLIDE_PER_PIXEL, slideUp: -event.deltaY * TRACKPAD_SLIDE_PER_PIXEL });
      else latestSteerCamera.current({ turnDegrees: event.deltaX * TRACKPAD_DEGREES_PER_PIXEL, tiltDegrees: -event.deltaY * TRACKPAD_DEGREES_PER_PIXEL });
    };
    stage.addEventListener('wheel', swipe, { capture: true, passive: false });
    return () => stage.removeEventListener('wheel', swipe, { capture: true });
  }, [isTrackpadSwipe]);

  const highlightedBones =
    shapingCharacter && bodyPart && !shapingCharacter.reference?.isAdjusting
      ? bodyPart.bones
      : handCharacter && handEditing
        ? handPartBones(handPart, handEditing.side)
        : selectedControl
        ? Object.values(CONTROLS[selectedControl].motions).flatMap((motion) => motion.bones.map(([bone]) => bone))
        : [];

  const updateCharacter = (id: string, change: Partial<SceneCharacter>, key = `${id}:${Object.keys(change).join()}`) =>
    changeCharacters((list) => list.map((character) => (character.id === id ? { ...character, ...change } : character)), key);

  const startShaping = (id: string) => {
    frontViewBeforeShaping.current = isFrontView;
    setSelectedId(id);
    setSelectedControl(null);
    setIsFrontView(true);
    setShapingId(id);
  };

  const stopShaping = () => {
    const reference = shapingCharacter?.reference;
    if (shapingCharacter && reference?.isAdjusting) updateReference(shapingCharacter.id, { ...reference, isAdjusting: false });
    setShapingId(null);
    setBodyPart(null);
    setIsFrontView(frontViewBeforeShaping.current);
    // The 3D camera is rebuilt after the flat view; put it back where it was looking before shaping.
    if (!frontViewBeforeShaping.current && cameraView.current) setCameraJump(cameraView.current);
  };

  const startHandEditing = (characterId: string, side: 'l' | 'r', part: HandPart = 'all') => {
    if (shapingCharacter) return;
    if (!handEditing) viewBeforeHandEditing.current = { camera: cameraView.current, isFrontView };
    setSelectedId(characterId);
    setSelectedControl(null);
    setTouchPick(null);
    setPartMenu(null);
    setHandPart(part);
    setHandEditing({ characterId, side });
  };

  const stopHandEditing = () => {
    setHandEditing(null);
    const before = viewBeforeHandEditing.current;
    if (before.isFrontView) setIsFrontView(true);
    else if (before.camera) setCameraJump(before.camera);
  };

  // Undo keeps whatever reference picture is showing (see travel), so changing one makes no undo step.
  const updateReference = (id: string, reference: ReferencePicture | undefined) =>
    setScene((current) => ({ ...current, present: { ...current.present, characters: current.present.characters.map((character) => (character.id === id ? { ...character, reference } : character)) } }));

  return (
    <div className={['app', isCleanView && 'is-clean', shapingCharacter && 'is-shaping', handCharacter && 'is-hand-editing'].filter(Boolean).join(' ')}>
      <div className={isCameraMode ? 'stage is-camera-mode' : 'stage'} ref={stageElement}>
        {/* Draws only when something changes, so phones stay cool. */}
        <Canvas
          shadows={SHADOW_TYPE}
          // With the fisheye on, a press is bent back to the spot the wide camera saw there, so it hits what is drawn under it.
          events={(store) => ({
            ...pointerEvents(store),
            // The move handle's arrow and ring (MoveHandle.tsx) take a press before a body that stands in front of them.
            // In camera mode, or with two fingers down, nothing on the stage takes a press; the camera gets it all.
            filter: (hits) => (isCameraModeNow.current || fingersOnStage.current >= 2 ? [] : [...hits.filter((hit) => hit.object.userData.isHandle), ...hits.filter((hit) => !hit.object.userData.isHandle)]),
            compute: (event, state) => {
              state.pointer.set((event.offsetX / state.size.width) * 2 - 1, -(event.offsetY / state.size.height) * 2 + 1);
              state.raycaster.setFromCamera(toSourcePointer(state.pointer), state.camera);
            },
          })}
          frameloop="demand"
          dpr={[1, 2]}
          onPointerMissed={() => {
            if (handCharacter || isCameraModeNow.current) return;
            setTouchPick(null);
            setSelectedControl(null);
            const now = performance.now();
            if (now - lastMissedClick.current < DOUBLE_CLICK_MILLISECONDS) frameAll();
            lastMissedClick.current = now;
          }}
        >
          <Stage
            characters={
              shapingCharacter
                ? [{ ...shapingCharacter, pose: restPoseAt(shapingCharacter.pose), isHidden: false, isLocked: false }]
                : handCharacter
                  ? [{ ...handCharacter, isHidden: false, isLocked: false }]
                  : characters
            }
            sceneProps={shapingCharacter || handCharacter ? [] : sceneProps}
            lights={shapingCharacter ? [] : lights}
            isShaping={!!shapingCharacter}
            handFocus={handCharacter ? handEditing!.side : null}
            onEditHand={startHandEditing}
            onPickHandPart={setHandPart}
            isPanelHidden={isCleanView}
            isShowingReference={!!shapingCharacter}
            background={background}
            selected={selected}
            selectedLightId={mode === 'light' ? selectedLightId : null}
            selectedPropId={mode === 'prop' ? selectedPropId : null}
            onSelectProp={(id) => selectObject({ kind: 'prop', id })}
            onSelectLight={(id) => selectObject({ kind: 'light', id })}
            onMoveLight={(id, position, gestureKey) => changeScene((state) => ({ ...state, lights: state.lights.map((light) => (light.id === id ? { ...light, position } : light)) }), gestureKey)}
            onAimLight={(id, aim, gestureKey) => changeScene((state) => ({ ...state, lights: state.lights.map((light) => (light.id === id ? { ...light, ...aim } : light)) }), gestureKey)}
            aimingLightId={aimingLightId}
            isAimingCamera={isAimingCamera && mode === 'camera'}
            onAimCamera={(point) => {
              const view = cameraView.current;
              if (view) goToView({ ...view, target: point });
            }}
            onStopAimingCamera={() => setIsAimingCamera(false)}
            onStopAimingLight={() => setAimingLightId(null)}
            onMoveProp={(id, position, gestureKey) => changeScene((state) => ({ ...state, sceneProps: state.sceneProps.map((prop) => (prop.id === id ? { ...prop, position } : prop)) }), gestureKey)}
            onTurnProp={(id, turn, gestureKey) => changeScene((state) => ({ ...state, sceneProps: state.sceneProps.map((prop) => (prop.id === id ? { ...prop, turn } : prop)) }), gestureKey)}
            movingGroupId={mode === 'group' && selectedGroup && !selectedGroup.isLocked && !selectedGroup.isHidden && !isCleanView && !handCharacter && !shapingCharacter ? selectedGroup.id : null}
            onMoveGroup={moveGroup}
            highlightedBones={isCleanView ? [] : highlightedBones}
            isCleanView={isCleanView}
            isCardFolded={isCardFolded}
            onLookCloser={(character, bone) => {
              const controlName = CONTROL_FOR_BONE[bone];
              if (controlName) lookCloser(character, controlName);
            }}
            isFrontView={isFrontView}
            isShowingHandles={mode === 'pose' && !isCleanView && !handCharacter && !selected?.isLocked && !selected?.isHidden}
            touchTarget={touchTarget}
            isPicking={touchPick !== null}
            onPick={finishTouchPick}
            isPencilOnly={isPencilOnly}
            onTouchTarget={setTouchTarget}
            onTouchDrop={touchOnDrop}
            selectedControl={selectedControl}
            pins={pins}
            onMenu={(characterId, bone, clientX, clientY, isFingerDown) => {
              setSelectedId(characterId);
              setSelectedControl(CONTROL_FOR_BONE[bone] ?? null);
              setPartMenu({ characterId, bone, clientX, clientY });
              isMenuWaitingForRelease.current = isFingerDown;
              if (!isFingerDown) return;
              const release = () => setTimeout(() => (isMenuWaitingForRelease.current = false), MENU_SETTLE_MILLISECONDS);
              window.addEventListener('pointerup', release, { once: true });
            }}
            onTwist={(id, control, motion, degrees, startPose, gestureKey) =>
              updateCharacter(id, { pose: { ...startPose, joints: { ...startPose.joints, [control]: { ...startPose.joints?.[control], [motion]: degrees } } } }, gestureKey)
            }
            exportRequest={exportRequest}
            sceneVersion={sceneVersion}
            lensMm={lensMm}
            isFisheye={isFisheye}
            fisheyeDegrees={fisheyeDegrees}
            cameraJump={cameraJump}
            onCameraJumped={() => {
              setCameraJump(null);
              steeredView.current = null;
            }}
            onCameraChange={(view) => {
              cameraView.current = view;
              saveToBrowserSoon();
            }}
            onExported={() => setExportRequest(null)}
            onSelect={(id, control) => {
              setSelectedId(id);
              setSelectedControl(control);
              if (!isCharacterMode) setMode('pose');
            }}
            onPose={(id, pose, gestureKey) => updateCharacter(id, { pose }, gestureKey)}
            onUpdateReference={updateReference}
            // Only phones pick a measure by tapping the body; on computers the shaped body ignores the pointer.
            onTapPart={
              shapingCharacter && isPhoneLayout
                ? (characterId, bone, clientX, clientY) => {
                    const part = bodyPartOfBone(bone, buildRig(shapingCharacter.profile).bones.map((entry) => entry.name));
                    setBodyPart(part && { ...part, characterId, clientX, clientY, isChoosing: true });
                  }
                : null
            }
          />
        </Canvas>
        {!isCleanView && (
          <button
            className={isCameraModeOn ? 'camera-button is-on' : 'camera-button'}
            aria-pressed={isCameraModeOn}
            aria-label="Camera mode"
            title="Camera mode (C): drags only move the camera. Hold it, or Space, for a moment of it; drag it to turn the camera"
            // A tap switches camera mode on or off, a hold gives it while held, a drag turns the camera like a joystick.
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              cameraButtonPress.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY, time: performance.now(), hasDragged: false };
              setIsCameraHeld(true);
            }}
            onPointerMove={(event) => {
              const press = cameraButtonPress.current;
              if (!press || press.pointerId !== event.pointerId) return;
              if (!press.hasDragged && Math.hypot(event.clientX - press.startX, event.clientY - press.startY) < SECOND_FINGER_HANDOVER_PIXELS) return;
              press.hasDragged = true;
              steerCamera({ turnDegrees: -(event.clientX - press.lastX) * CAMERA_BUTTON_DEGREES_PER_PIXEL, tiltDegrees: (event.clientY - press.lastY) * CAMERA_BUTTON_DEGREES_PER_PIXEL });
              press.lastX = event.clientX;
              press.lastY = event.clientY;
            }}
            onPointerUp={() => {
              const press = cameraButtonPress.current;
              cameraButtonPress.current = null;
              setIsCameraHeld(false);
              if (press && !press.hasDragged && performance.now() - press.time < CAMERA_BUTTON_TAP_MILLISECONDS) setIsCameraModeOn(!isCameraModeOn);
            }}
            onPointerCancel={() => {
              cameraButtonPress.current = null;
              setIsCameraHeld(false);
            }}
            // Enter or Space on the focused button; a pointer is handled above.
            onClick={(event) => {
              if (event.detail === 0) setIsCameraModeOn(!isCameraModeOn);
            }}
          >
            <Icon name="camera" />
          </button>
        )}
        {touchPick && !isCleanView && <TouchForm characters={characters} pick={touchPick} onChange={setTouchPick} onTouch={() => runTouch(touchPick)} onCancel={() => setTouchPick(null)} />}
        {touchMessage && !touchPick && !isCleanView && (
          <div className="stage-notice" role="status">
            {touchMessage}
          </div>
        )}
        {isCleanView && (
          <button className="show-controls" onClick={() => setIsCleanView(false)}>
            Show controls
          </button>
        )}
      </div>
      {shapingCharacter && (
        <ShapingScreen
          character={shapingCharacter}
          measure={shapingMeasure}
          onPickMeasure={setShapingMeasure}
          onUpdateCharacter={updateCharacter}
          onUpdateReference={updateReference}
          canUndo={scene.past.length > 0}
          canRedo={scene.future.length > 0}
          onTravel={travel}
          // Esc with the body part menu open closes only the menu; its backdrop covers Done, so a click can't get here.
          onDone={() => (bodyPart?.isChoosing ? setBodyPart({ ...bodyPart, isChoosing: false }) : stopShaping())}
        />
      )}
      {handCharacter && handEditing && (
        <HandScreen
          character={handCharacter}
          side={handEditing.side}
          part={handPart}
          onPickPart={setHandPart}
          onChangeSide={(side) => setHandEditing({ ...handEditing, side })}
          onUpdateCharacter={updateCharacter}
          myHandShapes={myHandShapes}
          onSaveMyHandShapes={saveMyHandShapes}
          canUndo={scene.past.length > 0}
          canRedo={scene.future.length > 0}
          onTravel={travel}
          onDone={stopHandEditing}
        />
      )}
      {bodyPart?.isChoosing && (
        <>
          <div className="menu-backdrop" onClick={() => setBodyPart({ ...bodyPart, isChoosing: false })} />
          <div className="menu-list part-chooser" style={{ left: Math.max(8, Math.min(bodyPart.clientX - 120, window.innerWidth - 248)), top: Math.max(8, bodyPart.clientY - 70) }} role="menu" aria-label={`${bodyPart.label}: what to change`}>
            <strong>{bodyPart.label}</strong>
            <div className="part-chooser-options">
              {bodyPart.measures.map((measure) => (
                <button
                  key={measure}
                  role="menuitem"
                  className={measure === shapingMeasure ? 'is-active' : ''}
                  onClick={() => {
                    setShapingMeasure(measure);
                    setBodyPart({ ...bodyPart, isChoosing: false });
                  }}
                >
                  {measureLabel(measure)}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      {partMenu && (() => {
        const character = characters.find((entry) => entry.id === partMenu.characterId);
        const controlName = CONTROL_FOR_BONE[partMenu.bone];
        if (!character || !controlName) return null;
        const pin = pinOfBone(partMenu.bone);
        const isPinned = !!pin && (pins[character.id] ?? []).includes(pin);
        const joints = character.pose.joints ?? {};
        const isSided = /_[lr]$/.test(controlName);
        const isLeg = /^(hip|knee|ankle|toes)_/.test(controlName);
        const act = (action: () => void) => () => {
          action();
          setPartMenu(null);
        };
        return (
          <>
            <div
              className="menu-backdrop"
              onClick={() => {
                if (!isMenuWaitingForRelease.current) setPartMenu(null);
              }}
              onContextMenu={(event) => event.preventDefault()}
            />
            <div className="menu-list part-menu" style={{ left: Math.min(partMenu.clientX, window.innerWidth - 240), top: Math.max(8, Math.min(partMenu.clientY, window.innerHeight - PART_MENU_HEIGHT_PIXELS)) }} role="menu">
              <strong>{partName(controlName)}</strong>
              <button onClick={act(() => lookCloser(character, controlName))}>Look closer</button>
              <button
                onClick={act(() => {
                  const { [controlName]: _removed, ...rest } = joints;
                  updateCharacter(character.id, { pose: { ...character.pose, joints: rest } });
                })}
              >
                Reset this part
              </button>
              {isSided && <button onClick={act(() => updateCharacter(character.id, { pose: copyLimbToOtherSide(character.pose, controlName) }))}>Copy this {isLeg ? 'leg' : 'arm'} to the other side</button>}
              {pin && <button onClick={act(() => togglePin(character.id, pin))}>{isPinned ? 'Unpin' : 'Pin'} this {pin.startsWith('hand') ? 'hand' : 'foot'}</button>}
              <button onClick={act(() => startTouch(character.id, partForControl(controlName)))}>Touch…</button>
              <button onClick={act(() => fixOverlaps(character))}>Pull sunk-in parts out</button>
              <hr />
              <button onClick={act(() => toggleLock({ kind: 'character', id: character.id }))}>Lock {character.profile.name}</button>
              <button className="danger" onClick={act(() => removeCharacter(character.id))}>
                Remove {character.profile.name}
              </button>
            </div>
          </>
        );
      })()}
      {isHelpOpen && (
        <Help
          isPencilOnly={isPencilOnly}
          onChangePencilOnly={(isOn) => {
            setIsPencilOnly(isOn);
            try {
              localStorage.setItem(PENCIL_ONLY_STORAGE_KEY, isOn ? 'yes' : 'no');
            } catch {
              // Only a convenience; the setting still works for this visit.
            }
          }}
          isTrackpadSwipe={isTrackpadSwipe}
          onChangeTrackpadSwipe={(isOn) => {
            setIsTrackpadSwipe(isOn);
            try {
              localStorage.setItem(TRACKPAD_SWIPE_STORAGE_KEY, isOn ? 'yes' : 'no');
            } catch {
              // Only a convenience; the setting still works for this visit.
            }
          }}
          onClose={() => setIsHelpOpen(false)}
          onHideControls={() => {
            setIsHelpOpen(false);
            setIsCleanView(true);
          }}
        />
      )}
      <Panel
        sceneState={scene.present}
        selectedGroupId={selectedGroupId}
        pickedObjects={pickedObjects}
        onChangePicked={setPickedObjects}
        onGroup={groupObjects}
        onUngroup={ungroup}
        onRenameGroup={renameGroup}
        characters={characters}
        sceneProps={sceneProps}
        lights={lights}
        background={background}
        selected={selected}
        selectedControl={selectedControl}
        selectedLightId={selectedLightId}
        selectedPropId={selectedPropId}
        onSelectLight={setSelectedLightId}
        onSelectProp={setSelectedPropId}
        onSelectObject={selectObject}
        onRemoveObject={removeObject}
        onToggleHidden={toggleHidden}
        onToggleSolo={toggleSolo}
        onFocusObject={focusObject}
        onShowLight={(id) => {
          const light = lights.find((entry) => entry.id === id);
          if (light) frame([...characters.flatMap((character) => bonePoints(character)), new Vector3(...light.position)]);
        }}
        aimingLightId={aimingLightId}
        onStartAimingLight={(id) => setAimingLightId(aimingLightId === id ? null : id)}
        onChangeProps={(update, key) => changeScene((state) => ({ ...state, sceneProps: update(state.sceneProps) }), key)}
        mode={mode}
        onChangeMode={setMode}
        onLookFrom={(view, characterId) => lookFrom(view, characters.find((character) => character.id === characterId))}
        isAimingCamera={isAimingCamera}
        onStartAimingCamera={() => setIsAimingCamera(!isAimingCamera)}
        onFrameAll={frameAll}
        isFrontView={isFrontView}
        onToggleFrontView={() => setIsFrontView(!isFrontView)}
        isPinFeet={isPinFeet}
        onTogglePinFeet={togglePinFeet}
        pins={selectedPins}
        onTogglePin={(pin) => selected && togglePin(selected.id, pin)}
        canUndo={scene.past.length > 0}
        canRedo={scene.future.length > 0}
        onTravel={travel}
        onOpenHelp={() => setIsHelpOpen(true)}
        isCardFolded={isCardFolded}
        onFoldCard={setIsCardFolded}
        views={views}
        lensMm={lensMm}
        isFisheye={isFisheye}
        onToggleFisheye={() => {
          setIsFrontView(false);
          setIsFisheye(!isFisheye);
        }}
        fisheyeDegrees={fisheyeDegrees}
        onChangeFisheyeDegrees={(degrees) => {
          setIsFrontView(false);
          setFisheyeDegrees(degrees);
        }}
        onChangeLens={(next) => {
          setIsFrontView(false);
          setLensMm(next);
        }}
        getCameraView={() => cameraView.current}
        onGoToView={goToView}
        onChangeViews={(update, key) => changeScene((state) => ({ ...state, views: update(state.views) }), key)}
        onChangeLights={(update, key) => changeScene((state) => ({ ...state, lights: update(state.lights) }), key)}
        onChangeBackground={(color) => changeScene((state) => ({ ...state, background: color }), 'background')}
        onExport={setExportRequest}
        onSelectCharacter={(id) => {
          if (characters.find((character) => character.id === id)?.isLocked) return;
          setSelectedId(id);
          setSelectedControl(null);
        }}
        onStartTouch={(part) => selected && startTouch(selected.id, part)}
        onFixOverlaps={() => selected && fixOverlaps(selected)}
        onToggleLock={toggleLock}
        onSelectControl={setSelectedControl}
        onUpdateCharacter={updateCharacter}
        isPhoneLayout={isPhoneLayout}
        onStartShaping={startShaping}
        onEditHand={(side) => selected && startHandEditing(selected.id, side)}
        myHandShapes={myHandShapes}
        onSaveMyHandShapes={saveMyHandShapes}
        onReplaceScene={(next, camera) => {
          changeScene(() => next, 'replace');
          setSceneVersion((version) => version + 1);
          if (camera) goToView(camera);
          else setIsFrontView(false);
          setSelectedId(next.characters[0]?.id ?? null);
          setSelectedControl(null);
          setSelectedLightId(null);
          setSelectedPropId(null);
          setSelectedGroupId(null);
          setPickedObjects([]);
        }}
        onAddCharacter={(profile) => {
          const rightmost = Math.max(-CHARACTER_SPACING, ...characters.map((character) => character.pose.position?.[0] ?? 0));
          const added: SceneCharacter = { id: newCharacterId(), profile: normalizeProfile(profile), pose: { position: [rightmost + CHARACTER_SPACING, 0, 0] } };
          changeCharacters((list) => [...list, added], 'add');
          setSelectedId(added.id);
          setSelectedControl(null);
        }}
        onRemoveCharacter={removeCharacter}
      />
    </div>
  );
}

interface StageProps {
  characters: SceneCharacter[];
  sceneProps: PropEntry[];
  lights: LightEntry[];
  background: string;
  selected: SceneCharacter | null;
  selectedLightId: string | null;
  selectedPropId: string | null;
  onSelectProp: (id: string) => void;
  onSelectLight: (id: string) => void;
  onMoveLight: (id: string, position: Vec3, gestureKey: string) => void;
  onAimLight: (id: string, aim: { turn: number; tilt: number }, gestureKey: string) => void;
  aimingLightId: string | null;
  isAimingCamera: boolean;
  onAimCamera: (point: Vec3) => void;
  onStopAimingCamera: () => void;
  onStopAimingLight: () => void;
  onMoveProp: (id: string, position: Vec3, gestureKey: string) => void;
  onTurnProp: (id: string, turn: number, gestureKey: string) => void;
  // The group whose move handle shows, or null.
  movingGroupId: string | null;
  onMoveGroup: (groupId: string, change: { position?: Vec3; turn?: number }, gestureKey: string) => void;
  highlightedBones: string[];
  isCleanView: boolean;
  isCardFolded: boolean;
  onLookCloser: (character: SceneCharacter, bone: string) => void;
  isFrontView: boolean;
  isShowingHandles: boolean;
  touchTarget: TouchTarget | null;
  isPicking: boolean;
  onPick: (characterId: string, object: Object3D, point: ThreeVector3) => void;
  isPencilOnly: boolean;
  onTouchTarget: (target: TouchTarget | null) => void;
  onTouchDrop: (character: SceneCharacter, part: string, target: TouchTarget) => void;
  selectedControl: string | null;
  pins: Record<string, Pin[]>;
  onMenu: (characterId: string, bone: string, clientX: number, clientY: number, isFingerDown: boolean) => void;
  onTwist: (id: string, control: string, motion: string, degrees: number, startPose: Pose, gestureKey: string) => void;
  exportRequest: ExportRequest | null;
  sceneVersion: number;
  lensMm: number;
  isFisheye: boolean;
  fisheyeDegrees: number;
  cameraJump: CameraView | null;
  onCameraJumped: () => void;
  onCameraChange: (view: CameraView) => void;
  onExported: () => void;
  onSelect: (id: string, control: string | null) => void;
  onPose: (id: string, pose: Pose, gestureKey: string) => void;
  onUpdateReference: (id: string, reference: ReferencePicture | undefined) => void;
  // Only the shaping character, flat colors, no grid or name label.
  isShaping: boolean;
  // Reference pictures are for shaping the body (BodyShaping.tsx); posing never shows them.
  isShowingReference: boolean;
  // Set while shaping: a tap on a body part picks what to change instead of posing it.
  onTapPart: ((characterId: string, bone: string, clientX: number, clientY: number) => void) | null;
  // Hand editing: only this hand reacts, and a drag bends one finger (or the wrist).
  handFocus: 'l' | 'r' | null;
  onEditHand: (characterId: string, side: 'l' | 'r') => void;
  onPickHandPart: (part: HandPart) => void;
  // No objects list or card over the stage (clean view), so the picture uses the whole width.
  isPanelHidden: boolean;
}

function Stage(props: StageProps) {
  const { characters, lights, background, selected, highlightedBones, isFrontView, exportRequest, onSelect, onPose } = props;
  const viewportHeight = useThree((state) => state.size.height);
  const viewportWidth = useThree((state) => state.size.width);
  // Start far enough back that everyone fits, even on a narrow phone held upright. Later the camera is the user's.
  // Recomputed only when a whole scene is opened (file or share link), so normal editing never moves the camera.
  const isWide = viewportWidth > WIDE_STAGE_PIXELS && !props.isPanelHidden;
  // Hand editing and shaping have no objects list, and their controls sit where the card does.
  const isOwnControls = !!props.handFocus || props.isShaping;
  const coveredLeft = isWide && !isOwnControls ? RAIL_SPACE_PIXELS : 0;
  const coveredRight = isWide && (!props.isCardFolded || isOwnControls) ? CARD_SPACE_PIXELS : 0;
  const startDistance = useMemo(() => {
    const halfSpread = Math.max(0, ...characters.map((character) => Math.abs(character.pose.position?.[0] ?? 0))) + 0.6;
    const freeWidth = viewportWidth - coveredLeft - coveredRight;
    const horizontalHalfTangent = Math.tan((fieldOfViewDegrees(props.lensMm) * Math.PI) / 360) * (freeWidth / Math.max(1, viewportHeight));
    return Math.max(5.5, halfSpread / horizontalHalfTangent + 0.5);
  }, [props.sceneVersion]);
  const renderer = useThree((state) => state.gl);
  const threeScene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const startDrag = useDragPosing({
    onPose,
    onLongPress: (character, bone, clientX, clientY) => props.onMenu(character.id, bone, clientX, clientY, true),
    onTouchTarget: props.onTouchTarget,
    onTouchDrop: props.onTouchDrop,
    // A tap on a hand opens hand editing; a drag still moves the arm.
    onTap: (character, bone) => {
      if (!props.handFocus && /^(wrist|thumb|index|middle|ring|pinky)_/.test(bone)) props.onEditHand(character.id, bone.slice(-1) as 'l' | 'r');
    },
  });
  const isExporting = exportRequest !== null;
  const isShowingGuides = !isExporting || exportRequest.isShowingGuides;

  // Opening a scene swaps in a new camera and controls during this render; reading the store when an effect runs gets the new ones.
  const getThree = useThree((state) => state.get);
  const liveCamera = () => {
    const { camera: current, controls } = getThree();
    const orbit = controls as unknown as { target: Vector3; update: () => void } | null;
    return current instanceof ThreePerspectiveCamera && orbit ? { camera: current, controls: orbit } : null;
  };
  const lastLensMm = useRef(props.lensMm);
  const wasFisheye = useRef(props.isFisheye);
  const lastFisheyeDegrees = useRef(props.fisheyeDegrees);

  // Mannequin and light targets move their three.js objects directly, which "demand" drawing doesn't notice.
  useEffect(() => invalidate());

  updateFisheyeView(props.isFisheye && !isFrontView, props.fisheyeDegrees, viewportWidth / Math.max(1, viewportHeight), -(coveredRight - coveredLeft) / Math.max(1, viewportWidth));
  // The wide picture is drawn into its own image, then bent onto the screen by the shader. While things move it is
  // drawn at screen size (as cheap as without the fisheye); once they settle, one sharper frame replaces it.
  // Each size has its own image so switching between them doesn't reallocate graphics memory.
  const fisheye = useMemo(() => {
    const material = new ShaderMaterial({ ...FISHEYE_SHADER, uniforms: UniformsUtils.clone(FISHEYE_SHADER.uniforms) });
    return { moving: new WebGLRenderTarget(1, 1, { type: HalfFloatType }), sharp: new WebGLRenderTarget(1, 1, { type: HalfFloatType }), material, quad: new FullScreenQuad(material) };
  }, []);
  useEffect(
    () => () => {
      fisheye.moving.dispose();
      fisheye.sharp.dispose();
      fisheye.material.dispose();
      fisheye.quad.dispose();
    },
    [fisheye],
  );
  const lastMotion = useRef(0);
  const settleTimer = useRef(0);
  useEffect(() => {
    const markMotion = (event: Event) => {
      if (event.type === 'wheel' || (event as PointerEvent).buttons) lastMotion.current = performance.now();
    };
    window.addEventListener('pointermove', markMotion, { passive: true });
    window.addEventListener('wheel', markMotion, { passive: true });
    return () => {
      window.removeEventListener('pointermove', markMotion);
      window.removeEventListener('wheel', markMotion);
      clearTimeout(settleTimer.current);
    };
  }, []);

  const drawFisheye = (pixelRatio: number, isTransparent: boolean, isMoving: boolean) => {
    const scale = pixelRatio * (isMoving ? 1 : sourceSharpnessScale(viewportWidth * pixelRatio, viewportHeight * pixelRatio, renderer.capabilities.maxTextureSize));
    const target = isMoving ? fisheye.moving : fisheye.sharp;
    target.setSize(Math.round(viewportWidth * scale), Math.round(viewportHeight * scale));
    const uniforms = fisheye.material.uniforms;
    uniforms.tDiffuse.value = target.texture;
    uniforms.aspect.value = fisheyeView.aspect;
    uniforms.centerX.value = fisheyeView.centerX;
    uniforms.halfDiagonal.value = fisheyeView.halfDiagonal;
    uniforms.sourceHalfTangent.value = fisheyeView.sourceHalfTangent;
    uniforms.maxAngle.value = (fisheyeView.fisheyeDegrees * Math.PI) / 360;
    // Color.set() turns a hex color into linear light; the shader mixes in screen colors.
    uniforms.background.value.set(background).convertLinearToSRGB();
    uniforms.isTransparent.value = isTransparent;

    // Drawn see-through, without the background, so the shader knows where nothing was drawn (see fisheyeView.ts).
    const savedBackground = threeScene.background;
    const savedClearAlpha = renderer.getClearAlpha();
    threeScene.background = null;
    renderer.setRenderTarget(target);
    renderer.setClearAlpha(0);
    renderer.clear();
    renderer.render(threeScene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearAlpha(savedClearAlpha);
    threeScene.background = savedBackground;
    fisheye.quad.render(renderer);
  };

  // This takes over drawing: plain, or through the fisheye bend.
  useFrame(() => {
    if (!fisheyeView.isOn) return renderer.render(threeScene, camera);
    const isMoving = performance.now() - lastMotion.current < FISHEYE_SETTLE_MILLISECONDS;
    drawFisheye(renderer.getPixelRatio(), false, isMoving);
    if (!isMoving) return;
    // Drawing only happens on change, so ask for one more frame once things have settled: the sharp one.
    clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(invalidate, FISHEYE_SETTLE_MILLISECONDS);
  }, 1);

  // Switching the fisheye on moves the camera in as if to a wide lens that keeps the middle the same size, and back out.
  useEffect(() => {
    const wasOn = wasFisheye.current;
    wasFisheye.current = props.isFisheye;
    const live = liveCamera();
    if (wasOn === props.isFisheye || props.cameraJump || !live) return;
    const fisheyeLensMm = fisheyeEquivalentLensMm(fisheyeView.halfDiagonal, props.fisheyeDegrees);
    const offset = live.camera.position.clone().sub(live.controls.target);
    const distance = props.isFisheye ? distanceForLens(offset.length(), props.lensMm, fisheyeLensMm) : distanceForLens(offset.length(), fisheyeLensMm, props.lensMm);
    live.camera.position.copy(live.controls.target).addScaledVector(offset.normalize(), distance);
    live.controls.update();
    reportCamera();
  }, [props.isFisheye]);

  // A new fisheye angle moves the camera the same way, so the middle of the picture keeps its size.
  useEffect(() => {
    const previous = lastFisheyeDegrees.current;
    lastFisheyeDegrees.current = props.fisheyeDegrees;
    const live = liveCamera();
    if (previous === props.fisheyeDegrees || !props.isFisheye || props.cameraJump || !live) return;
    const offset = live.camera.position.clone().sub(live.controls.target);
    const distance = distanceForLens(offset.length(), fisheyeEquivalentLensMm(fisheyeView.halfDiagonal, previous), fisheyeEquivalentLensMm(fisheyeView.halfDiagonal, props.fisheyeDegrees));
    live.camera.position.copy(live.controls.target).addScaledVector(offset.normalize(), distance);
    live.controls.update();
    reportCamera();
  }, [props.fisheyeDegrees]);

  // The picture slides sideways so the middle of the view is the middle of the stage the rail and card leave free.
  useEffect(() => {
    const shift = (coveredRight - coveredLeft) / 2;
    if (shift === 0) camera.clearViewOffset();
    else camera.setViewOffset(viewportWidth, viewportHeight, shift, 0, viewportWidth, viewportHeight);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, viewportWidth, viewportHeight, coveredLeft, coveredRight]);

  const reportCamera = () => {
    // The camera also drifts on its own for a moment after a flick; that counts as moving for the fisheye too.
    lastMotion.current = performance.now();
    const live = liveCamera();
    if (isFrontView || !live) return;
    const round = (vector: Vector3) => vector.toArray().map((value) => Math.round(value * 1000) / 1000) as Vec3;
    props.onCameraChange({ position: round(live.camera.position), target: round(live.controls.target), lensMm: props.lensMm, ...(props.isFisheye && { fisheye: true }), ...(props.isFisheye && props.fisheyeDegrees !== DEFAULT_FISHEYE_DEGREES && { fisheyeDegrees: props.fisheyeDegrees }) });
  };

  // A new lens moves the camera closer or further along its line of sight, so the characters keep their size and only the perspective changes.
  useEffect(() => {
    const previous = lastLensMm.current;
    lastLensMm.current = props.lensMm;
    const live = liveCamera();
    if (previous === props.lensMm || props.cameraJump || !live) return;
    const offset = live.camera.position.clone().sub(live.controls.target);
    const distance = distanceForLens(offset.length(), previous, props.lensMm);
    live.camera.position.copy(live.controls.target).addScaledVector(offset.normalize(), distance);
    live.controls.update();
    reportCamera();
  }, [props.lensMm]);

  useEffect(() => {
    const live = liveCamera();
    if (!props.cameraJump || !live) return;
    live.camera.position.set(...props.cameraJump.position);
    live.controls.target.set(...props.cameraJump.target);
    live.controls.update();
    props.onCameraJumped();
    reportCamera();
  }, [props.cameraJump, camera]);
  useEffect(reportCamera, [camera, isFrontView]);

  // "Point at…" for the camera: the next press on the stage looks at the first surface under it (or the floor). Esc cancels.
  useEffect(() => {
    if (!props.isAimingCamera) return;
    const canvas = renderer.domElement;
    const handlePress = (event: PointerEvent) => {
      if (event.target !== canvas) return;
      event.stopPropagation();
      event.preventDefault();
      const bounds = canvas.getBoundingClientRect();
      const pointer = new Vector2(((event.clientX - bounds.left) / bounds.width) * 2 - 1, -((event.clientY - bounds.top) / bounds.height) * 2 + 1);
      const raycaster = new Raycaster();
      raycaster.setFromCamera(toSourcePointer(pointer), camera);
      let point: Vector3 | null = null;
      for (const hit of raycaster.intersectObjects(threeScene.children, true)) {
        if (!(hit.object instanceof Mesh) || hit.object.userData.isHandle || hit.object.userData.isGrabArea) continue;
        // Editing overlays (rings, arrows) are drawn over everything; they are not surfaces.
        if (!Array.isArray(hit.object.material) && hit.object.material.depthTest === false) continue;
        let isVisible = true;
        hit.object.traverseAncestors((ancestor) => (isVisible &&= ancestor.visible));
        if (!isVisible || !hit.object.visible) continue;
        point = hit.point;
        break;
      }
      point ??= raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
      if (point) props.onAimCamera(point.toArray().map((value) => Math.round(value * 1000) / 1000) as Vec3);
      props.onStopAimingCamera();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') props.onStopAimingCamera();
    };
    window.addEventListener('pointerdown', handlePress, true);
    window.addEventListener('keydown', handleKey);
    canvas.style.cursor = 'crosshair';
    return () => {
      window.removeEventListener('pointerdown', handlePress, true);
      window.removeEventListener('keydown', handleKey);
      canvas.style.cursor = '';
    };
  }, [props.isAimingCamera, camera]);

  // Runs after React has hidden the helpers, renders one sharper frame by hand and saves it.
  useEffect(() => {
    if (!exportRequest) return;
    const size = renderer.getSize(new Vector2());
    const screenPixelRatio = renderer.getPixelRatio();
    const pixelRatio = Math.min(exportRequest.scale, MAX_EXPORT_PIXELS / Math.max(size.x, size.y));
    const savedBackground = threeScene.background;
    if (exportRequest.isTransparent) threeScene.background = null;
    renderer.setPixelRatio(pixelRatio);
    let url: string;
    if (fisheyeView.isOn) {
      drawFisheye(pixelRatio, exportRequest.isTransparent, false);
      url = renderer.domElement.toDataURL('image/png');
    } else {
      renderer.render(threeScene, camera);
      url = renderer.domElement.toDataURL('image/png');
    }
    threeScene.background = savedBackground;
    renderer.setPixelRatio(screenPixelRatio);
    console.log(`Saved PNG ${Math.round(size.x * pixelRatio)}×${Math.round(size.y * pixelRatio)}`);

    const link = document.createElement('a');
    link.href = url;
    link.download = 'poser.png';
    link.click();
    props.onExported();
  }, [exportRequest]);
  const leftmost = Math.min(...characters.map((character) => character.pose.position?.[0] ?? 0));
  // Framed once per character, so reshaping it against a reference picture doesn't zoom the flat view along with it.
  const { focusX, focusHeight } = useMemo(
    () => ({ focusX: selected?.pose.position?.[0] ?? 0, focusHeight: selected ? selected.profile.heightCm / 100 : 1.7 }),
    [isFrontView, selected?.id],
  );

  // The group's handle sits under the middle of its members and rings them all.
  let groupHandle: { pivot: Vec3; radius: number } | null = null;
  const movingGroupId = props.movingGroupId;
  if (movingGroupId && !isExporting) {
    const members = [
      ...characters.filter((entry) => entry.groupId === movingGroupId).map((entry) => ({ position: entry.pose.position ?? ([0, 0, 0] as Vec3), size: 0.3 })),
      ...props.sceneProps.filter((entry) => entry.groupId === movingGroupId).map((entry) => ({ position: entry.position, size: Math.hypot(entry.size[0], entry.size[2]) / 2 })),
      ...lights.filter((entry) => entry.groupId === movingGroupId).map((entry) => ({ position: entry.position, size: 0.1 })),
    ];
    if (members.length > 0) {
      const pivot = groupPivot(members.map((member) => member.position));
      const radius = Math.max(...members.map((member) => Math.hypot(member.position[0] - pivot[0], member.position[2] - pivot[2]) + member.size)) + GROUP_HANDLE_MARGIN_METERS;
      groupHandle = { pivot, radius };
    }
  }

  const rulerTicks: number[] = [];
  for (let centimeters = 0; centimeters <= RULER_HEIGHT_METERS * 100; centimeters += 10) rulerTicks.push(centimeters);

  return (
    <>
      <color attach="background" args={[background]} />
      {isFrontView ? (
        <OrthographicCamera makeDefault position={[focusX, focusHeight / 2, 10]} zoom={viewportHeight / (focusHeight * 1.25)} />
      ) : (
        <PerspectiveCamera key={props.sceneVersion} makeDefault position={[0.6, 1.5, startDistance]} fov={fisheyeView.isOn ? sourceFieldOfViewDegrees() : fieldOfViewDegrees(props.lensMm)} />
      )}
      <OrbitControls key={isFrontView ? `front-${focusX}` : `free-${props.sceneVersion}`} target={[isFrontView ? focusX : 0, isFrontView ? focusHeight / 2 : 1, 0]} enableRotate={!isFrontView} mouseButtons={{ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.ROTATE, RIGHT: MOUSE.PAN }} zoomToCursor enableDamping={false} makeDefault onChange={reportCamera} />

      <SceneLights
        lights={lights}
        selectedLightId={props.selectedLightId}
        isShowingMarkers={!isExporting}
        aimingLightId={props.aimingLightId}
        onSelect={props.onSelectLight}
        onMove={props.onMoveLight}
        onAim={props.onAimLight}
        onStopAiming={props.onStopAimingLight}
      />

      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[40, 40]} />
        <shadowMaterial opacity={0.18} />
      </mesh>
      {groupHandle && movingGroupId && (
        <MoveHandle
          position={groupHandle.pivot}
          base={groupHandle.pivot}
          radius={groupHandle.radius}
          isShowingDisk
          arrowRise={GROUP_ARROW_RISE_METERS}
          isPencilOnly={props.isPencilOnly}
          onMove={(position, gestureKey) => props.onMoveGroup(movingGroupId, { position }, gestureKey)}
          onTurn={(turn, gestureKey) => props.onMoveGroup(movingGroupId, { turn }, gestureKey)}
        />
      )}
      <PropMeshes props={props.sceneProps} selectedPropId={props.selectedPropId} isExporting={isExporting} onSelect={props.onSelectProp} onMove={props.onMoveProp} onTurn={props.onTurnProp} />
      <Grid visible={isShowingGuides && !props.isShaping && !props.handFocus} infiniteGrid cellSize={0.1} sectionSize={1} cellColor="#c9ccd6" sectionColor="#9aa0b3" fadeDistance={25} position={[0, 0.001, 0]} />

      {/* The height ruler is for shaping the body only; its labels are page elements, so it must not mount at all. */}
      {props.isShaping && (
        <group visible={isShowingGuides} position={[leftmost - 0.7, 0, -0.3]}>
          <mesh position={[0, RULER_HEIGHT_METERS / 2, 0]}>
            <boxGeometry args={[0.008, RULER_HEIGHT_METERS, 0.008]} />
            <meshBasicMaterial color="#6b7085" />
          </mesh>
          {rulerTicks.map((centimeters) => (
            <mesh key={centimeters} position={[0.03, centimeters / 100, 0]}>
              <boxGeometry args={[centimeters % 50 === 0 ? 0.08 : 0.04, 0.004, 0.004]} />
              <meshBasicMaterial color="#6b7085" />
              {centimeters % 50 === 0 && !fisheyeView.isOn && (
                <Html position={[0.08, 0, 0]} center={false} className="ruler-label" zIndexRange={[1, 0]}>
                  {centimeters} cm
                </Html>
              )}
            </mesh>
          ))}
        </group>
      )}

      {characters.map((character) => (
        <group key={character.id} visible={!character.isHidden}>
          <Mannequin
            characterId={character.id}
            targetBone={props.touchTarget?.characterId === character.id ? props.touchTarget.bone : null}
            pinnedBones={(props.pins[character.id] ?? []).flatMap((pin) =>
              pin.startsWith('hand') ? [`wrist_${pin.slice(-1)}`, ...['thumb', 'index', 'middle', 'ring', 'pinky'].flatMap((finger) => [1, 2, 3].map((joint) => `${finger}_${joint}_${pin.slice(-1)}`))] : [`ankle_${pin.slice(-1)}`, `toes_${pin.slice(-1)}`],
            )}
            isPencilOnly={props.isPencilOnly}
            isLocked={character.isLocked === true || character.isHidden === true || (props.isShowingReference && character.id === selected?.id && character.reference?.isAdjusting === true)}
            onTapPart={props.onTapPart && ((bone, clientX, clientY) => props.onTapPart!(character.id, bone, clientX, clientY))}
            isFlat={props.isShaping}
            isInert={props.isShaping && !props.onTapPart}
            handFocus={props.handFocus}
            isPicking={props.isPicking}
            onPick={(object, point) => props.onPick(character.id, object, point)}
            profile={character.profile}
            pose={character.pose}
            highlightedBones={character.id === selected?.id && !isExporting ? highlightedBones : []}
            onGrab={(grab) => {
              if (props.handFocus) {
                const control = CONTROL_FOR_BONE[grab.bone];
                props.onPickHandPart(control.replace(/_[lr]$/, '') as HandPart);
                startDrag(character, grab, [], handDragMotions(control));
                return;
              }
              onSelect(character.id, CONTROL_FOR_BONE[grab.bone] ?? null);
              startDrag(character, grab, props.pins[character.id] ?? []);
            }}
            onLookCloser={(bone) => {
              onSelect(character.id, CONTROL_FOR_BONE[bone] ?? null);
              props.onLookCloser(character, bone);
            }}
            onMenu={(bone, clientX, clientY) => props.onMenu(character.id, bone, clientX, clientY, false)}
          />
          {character.id === selected?.id && props.isShowingHandles && !isExporting && (
            <Handles
              character={character}
              selectedControl={props.selectedControl}
              isPencilOnly={props.isPencilOnly}
              onTwist={(control, motion, degrees, startPose, gestureKey) => props.onTwist(character.id, control, motion, degrees, startPose, gestureKey)}
              onMove={(position, gestureKey) => props.onPose(character.id, { ...character.pose, position }, gestureKey)}
            />
          )}
          {character.reference && props.isShowingReference && (
            <ReferenceImage
              character={character}
              isVisible={!isExporting}
              isAdjusting={character.reference.isAdjusting && character.id === selected?.id && !isExporting}
              onChange={(reference) => props.onUpdateReference(character.id, reference)}
            />
          )}
          {character.id === selected?.id && !props.isCleanView && !props.isShaping && !props.handFocus && !fisheyeView.isOn && (
            <Html position={[character.pose.position?.[0] ?? 0, character.profile.heightCm / 100 + 0.12, character.pose.position?.[2] ?? 0]} center className="name-label" zIndexRange={[1, 0]}>
              {character.profile.name} · {character.profile.heightCm} cm
            </Html>
          )}
        </group>
      ))}
    </>
  );
}

// The thumb's turn about its own length can't be aimed by dragging; it has its own chip.
function handDragMotions(control: string): ReachMotion[] {
  return Object.keys(CONTROLS[control].motions)
    .filter((motion) => motion !== 'cmc_opposition')
    .map((motion) => ({ control, motion }));
}

function handPartBones(part: HandPart, side: 'l' | 'r'): string[] {
  if (part === 'wrist') return [`wrist_${side}`];
  const fingers = part === 'all' ? ['index', 'middle', 'ring', 'pinky'] : [part];
  return fingers.flatMap((finger) => [1, 2, 3].map((joint) => `${finger}_${joint}_${side}`));
}

export function partForControl(controlName: string): string {
  const side = controlName.match(/_(l|r)$/)?.[0] ?? '';
  const part = PART_FOR_CONTROL[controlName.replace(/_(l|r)$/, '')] ?? 'hand';
  return /^(head|chest|belly|hips)$/.test(part) ? part : `${part}${side}`;
}

// The sample characters side by side under the default lights: the first visit, and "Reset".
export function defaultScene(): SceneState {
  return {
    characters: [...SAMPLE_PROFILES]
      .sort((a, b) => b.heightCm - a.heightCm)
      .map((profile, index, all): SceneCharacter => ({
        id: newCharacterId(),
        profile: normalizeProfile(profile),
        pose: { position: [(index - (all.length - 1) / 2) * CHARACTER_SPACING, 0, 0] },
      })),
    sceneProps: [],
    lights: DEFAULT_LIGHTS.map((light) => ({ ...light, id: newLightId() })),
    groups: [],
    background: DEFAULT_BACKGROUND,
    views: [],
  };
}

// Opened files, share links, backups and the scene kept in the browser all come in through here. Throws on a file that isn't a scene.
export function sceneFromFile(file: SceneFile): { scene: SceneState; camera?: CameraView } {
  if (file?.format !== 'poser.scene/1' || !Array.isArray(file.characters)) throw new Error('not a Poser scene');
  const camera = typeof file.camera === 'object' && file.camera ? (normalizeView(file.camera) ?? undefined) : undefined;
  const fileProps = Array.isArray(file.props) ? file.props.filter((prop) => typeof prop === 'object' && prop) : [];
  // A scene without a lights list gets the default daylight.
  const fileLights = Array.isArray(file.lights) ? file.lights.filter((light) => typeof light === 'object' && light) : DEFAULT_LIGHTS;
  // Objects name their group; inside the app each group has an id, so renaming it doesn't touch its members.
  const groupNames = [...file.characters, ...fileProps, ...fileLights].map((entry) => ('group' in entry ? groupNameOf(entry.group) : undefined));
  const groups: GroupEntry[] = normalizeGroups(file.groups, groupNames).map((group) => ({ id: newGroupId(), name: group.name, isHidden: group.hidden === true, isLocked: group.locked === true }));
  const groupIdOf = (entry: object) => {
    const name = 'group' in entry ? groupNameOf(entry.group) : undefined;
    const id = groups.find((group) => group.name === name)?.id;
    return id ? { groupId: id } : {};
  };
  const scene: SceneState = {
    characters: file.characters.map((entry) => ({ id: newCharacterId(), profile: normalizeProfile(entry.profile), pose: entry.pose ?? {}, isLocked: entry.locked === true, isHidden: entry.hidden === true, ...groupIdOf(entry) })),
    sceneProps: fileProps.map((prop) => ({ ...normalizeProp(prop), id: newPropId(), isLocked: prop.locked === true, isHidden: prop.hidden === true, ...groupIdOf(prop) })),
    lights: fileLights.map((light) => ({ ...normalizeLight(light), id: newLightId(), isLocked: 'locked' in light && light.locked === true, isHidden: 'hidden' in light && light.hidden === true, ...(light.kind !== 'sky' && groupIdOf(light)) })),
    groups,
    background: /^#[0-9a-f]{6}$/i.test(file.background ?? '') ? file.background! : DEFAULT_BACKGROUND,
    views: (Array.isArray(file.views) ? file.views : []).flatMap((view) => (typeof view === 'object' && view ? (normalizeView(view) ?? []) : [])),
  };
  return { scene: withoutEmptyGroups(scene), camera };
}

// Reference images are this visit's local pictures, so they are never part of the file.
export function fileFromScene(scene: SceneState, camera: CameraView | null): SceneFile {
  const groupNameOfId = new Map(scene.groups.map((group) => [group.id, group.name]));
  const flags = (entry: { isLocked?: boolean; isHidden?: boolean; groupId?: string }) => ({
    ...(entry.isLocked && { locked: true }),
    ...(entry.isHidden && { hidden: true }),
    ...(entry.groupId && groupNameOfId.has(entry.groupId) && { group: groupNameOfId.get(entry.groupId) }),
  });
  return {
    format: 'poser.scene/1',
    characters: scene.characters.map((entry) => ({ profile: entry.profile, pose: entry.pose, ...flags(entry) })),
    ...(scene.sceneProps.length > 0 && { props: scene.sceneProps.map(({ id: _id, isLocked, isHidden, groupId, ...prop }) => ({ ...prop, ...flags({ isLocked, isHidden, groupId }) })) }),
    lights: scene.lights.map(({ id: _id, isLocked, isHidden, groupId, ...light }) => ({ ...lightForFile(light), ...flags({ isLocked, isHidden, groupId }) })),
    ...(scene.groups.length > 0 && { groups: scene.groups.map((group) => ({ name: group.name, ...(group.isHidden && { hidden: true }), ...(group.isLocked && { locked: true }) })) }),
    background: scene.background,
    ...(camera && { camera }),
    ...(scene.views.length > 0 && { views: scene.views }),
  };
}

// crypto.randomUUID only exists on https/localhost; a phone opening the dev server over Wi-Fi uses plain http.
let idCounter = 0;
export function newCharacterId() {
  idCounter += 1;
  return `character-${idCounter}`;
}

export function newLightId() {
  idCounter += 1;
  return `light-${idCounter}`;
}

// New mannequins and props get a soft random color so they're easy to tell apart. Orange hues are skipped: that's the
// color a selected body part lights up in.
export function randomObjectColor(): string {
  const hue = (45 + Math.random() * 325) % 360;
  const saturation = 0.45;
  const lightness = 0.62;
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    const value = lightness - saturation * Math.min(lightness, 1 - lightness) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

// Shaping shows the body standing straight and facing the camera, where it stands; its real pose is untouched.
function restPoseAt(pose: Pose): Pose {
  const [x, , z] = pose.position ?? [0, 0, 0];
  return { position: [x, 0, z] };
}

export function newPropId() {
  idCounter += 1;
  return `prop-${idCounter}`;
}

export function newGroupId() {
  idCounter += 1;
  return `group-${idCounter}`;
}

// A group with nothing left in it (its last member removed or moved out) goes away.
function withoutEmptyGroups(scene: SceneState): SceneState {
  if (scene.groups.length === 0) return scene;
  const used = new Set([...scene.characters, ...scene.sceneProps, ...scene.lights].map((entry) => entry.groupId));
  if (scene.groups.every((group) => used.has(group.id))) return scene;
  return { ...scene, groups: scene.groups.filter((group) => used.has(group.id)) };
}

// Every member of the group, placed from where it was in `start`: turned around the pivot, then slid by the offset.
function moveGroupMembers(state: SceneState, start: SceneState, groupId: string, pivot: Vec3, offset: Vec3, turnDegrees: number): SceneState {
  const startCharacters = new Map(start.characters.map((entry) => [entry.id, entry]));
  const startProps = new Map(start.sceneProps.map((entry) => [entry.id, entry]));
  const startLights = new Map(start.lights.map((entry) => [entry.id, entry]));
  return {
    ...state,
    characters: state.characters.map((entry) => {
      const from = startCharacters.get(entry.id);
      if (entry.groupId !== groupId || !from) return entry;
      return { ...entry, pose: placeCharacter(entry.pose, movePlacement(characterPlacement(from.pose), pivot, offset, turnDegrees)) };
    }),
    sceneProps: state.sceneProps.map((entry) => {
      const from = startProps.get(entry.id);
      if (entry.groupId !== groupId || !from) return entry;
      return { ...entry, ...movePlacement({ position: from.position, turn: from.turn }, pivot, offset, turnDegrees) };
    }),
    lights: state.lights.map((entry) => {
      const from = startLights.get(entry.id);
      if (entry.groupId !== groupId || !from) return entry;
      return { ...entry, ...movePlacement({ position: from.position, turn: from.turn }, pivot, offset, turnDegrees) };
    }),
  };
}
// #endregion
