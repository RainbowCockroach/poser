/*
 * Everything on top of the stage: the top bar (file menu, objects list on phones, undo), the objects list and the
 * card for the selected object (on the right, a bottom sheet on phones). Card actions are icon tools (Tool, below).
 * Pose mode shows only the selected body part; with none selected it shows whole-pose actions. Exact numbers,
 * mirroring and placing by numbers sit behind "More".
 * Joint sliders only allow the range a real body can do (limits live in core/pose.ts); labels are in labels.ts.
 * "My poses", "My hand shapes" and "My characters" are kept in this browser (localStorage); download one to share it.
 * Export > File puts the scene and those lists in one "poser.backup/1" file, and Import brings them all back.
 * Fingers are posed only in hand editing (HandEditing.tsx), so the part lists here stop at the wrist.
 */

// #region Setup
import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { CONTROLS, copyLimbToOtherSide, mirrorPose, type Pose, type PoseFile } from '../core/pose';
import { dropToFloor, type Pin } from '../core/reach';
import { MAX_SHARE_LINK_LENGTH, packForLink, readShareHash, shareLink, unpackFromLink, type SharedKind } from '../core/share';
import { applyFingers, HAND_SHAPES, type HandShapeFile, type HandSide } from '../core/hands';
import { buildRig, DEFAULT_PROFILE, normalizeProfile, type CharacterProfile, type Vec3 } from '../core/rig';
import { aimToward, DEFAULT_LIGHTS, LIGHT_KINDS, LIGHT_PRESETS, lightDirection, MAX_BRIGHTNESS, MAX_REACH, newLight, type LightKind, type SceneLight } from '../core/lights';
import { newProp, PROP_KINDS, propBoxes, MAX_PROP_SIZE, MIN_PROP_SIZE, type PropKind } from '../core/props';
import type { PropEntry } from './Props';
import { ColorPicker } from './ColorPicker';
import { AdjustRow, BodyCard } from './BodyShaping';
import { handShapePicture } from './HandEditing';
import { motionWords, partName } from './labels';
import { Outliner, type ObjectRef } from './Outliner';
import { Icon, type IconName } from './Icon';
import { THUMBNAIL_PIXELS, Tile, type ThumbnailRequest } from './Thumbnail';
import { LENS_PRESETS, MAX_FISHEYE_DEGREES, MAX_LENS_MM, MIN_FISHEYE_DEGREES, MIN_LENS_MM, type CameraView } from '../core/camera';
import { partForControl, randomObjectColor, defaultScene, fileFromScene, newLightId, newPropId, sceneFromFile, type ExportRequest, type LightEntry, type GroupEntry, type SceneCharacter, type SceneFile, type SceneState } from './App';
// #endregion

// #region Config
// What the card shows: one of a character's three tabs, or the card of another kind of object.
export type Mode = 'pose' | 'library' | 'body' | 'scene' | 'camera' | 'prop' | 'light' | 'group';
export type ViewName = 'front' | 'side' | 'back' | 'three-quarter';

const CHARACTER_TABS: { mode: Mode; label: string }[] = [
  { mode: 'pose', label: 'Pose' },
  { mode: 'library', label: 'Presets' },
  { mode: 'body', label: 'Model' },
];

const VIEW_BUTTONS: { view: ViewName; label: string; key: string }[] = [
  { view: 'front', label: 'Front', key: '1' },
  { view: 'side', label: 'Side', key: '2' },
  { view: 'back', label: 'Back', key: '3' },
  { view: 'three-quarter', label: 'Three-quarter', key: '4' },
];

const PRESET_POSES = (Object.values(import.meta.glob('../../poses/*.pose.json', { eager: true, import: 'default' })) as PoseFile[]).sort((a, b) =>
  a.name.localeCompare(b.name),
);
const MY_POSES_STORAGE_KEY = 'poser.myPoses';
const MY_CHARACTERS_STORAGE_KEY = 'poser.myCharacters';
const THUMBNAIL_BACKGROUND = '#eef0f5';
const SHOW_MORE_STORAGE_KEY = 'poser.showMore';
const MESSAGE_MILLISECONDS = 5000;
// Only so nothing gets lost far off the stage; F still brings any selected object back into view.
const MAX_PLACE_METERS = 100;
// The camera card reads the live camera this often, so it follows a drag on the stage or the camera keys.
const CAMERA_CARD_REFRESH_MILLISECONDS = 150;
// Straight up or down the turn is lost, so the tilt stops just short of it.
const MAX_CAMERA_TILT_DEGREES = 89;
// A camera moves across rooms, not centimeters: its + and − buttons step 10 cm, a big step 50 cm.
const CAMERA_STEP_METERS = 0.1;
const CAMERA_BIG_STEP_METERS = 0.5;
// Where the camera looks when it looks through a light, along the light's middle ray.
const LOOK_THROUGH_TARGET_METERS = 2;
// "Select" lists every part, for hands and other parts hidden behind other bodies in a crowded scene.
const MIDLINE_PARTS = ['pelvis', 'lumbar', 'thoracic', 'neck'];
const SIDED_PART_GROUPS: { title: string; parts: string[] }[] = [
  { title: 'Arms', parts: ['shoulder_girdle', 'shoulder', 'elbow', 'wrist'] },
  { title: 'Legs', parts: ['hip', 'knee', 'ankle', 'toes'] },
];

const SHEET_MAX_SHARE = 0.88;
const SHEET_MIN_PIXELS = 140;
const SHEET_FOLD_BELOW_PIXELS = 130;
const SHEET_DRAG_START_PIXELS = 6;

const HAND_SIDES: { side: HandSide; label: string }[] = [
  { side: 'both', label: 'Both hands' },
  { side: 'l', label: 'Left' },
  { side: 'r', label: 'Right' },
];

interface BackupFile {
  format: 'poser.backup/1';
  scene: SceneFile;
  poses: PoseFile[];
  characters: CharacterProfile[];
  hands?: HandShapeFile[];
}

// #endregion

// #region Main flow
interface PanelProps {
  // The scene as saved: each object's own hidden and locked flags, for the objects list and for export.
  sceneState: SceneState;
  selectedGroupId: string | null;
  pickedObjects: ObjectRef[];
  onChangePicked: (objects: ObjectRef[]) => void;
  onGroup: (objects: ObjectRef[]) => void;
  onUngroup: (object: ObjectRef) => void;
  onRenameGroup: (id: string, name: string) => void;
  characters: SceneCharacter[];
  sceneProps: PropEntry[];
  lights: LightEntry[];
  background: string;
  selected: SceneCharacter | null;
  selectedControl: string | null;
  selectedLightId: string | null;
  selectedPropId: string | null;
  mode: Mode;
  onChangeMode: (mode: Mode) => void;
  onSelectCharacter: (id: string) => void;
  onSelectControl: (control: string | null) => void;
  onSelectLight: (id: string | null) => void;
  onSelectProp: (id: string | null) => void;
  onChangeProps: (update: (props: PropEntry[]) => PropEntry[], key: string) => void;
  views: CameraView[];
  lensMm: number;
  onChangeLens: (lensMm: number) => void;
  getCameraView: () => CameraView | null;
  onGoToView: (view: CameraView) => void;
  onChangeViews: (update: (views: CameraView[]) => CameraView[], key: string) => void;
  onLookFrom: (view: ViewName, characterId: string) => void;
  onFrameAll: () => void;
  isFrontView: boolean;
  onToggleFrontView: () => void;
  isPinFeet: boolean;
  onTogglePinFeet: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onTravel: (direction: 'undo' | 'redo') => void;
  onOpenHelp: () => void;
  isCardFolded: boolean;
  pins: Pin[];
  onTogglePin: (pin: Pin) => void;
  onFoldCard: (isFolded: boolean) => void;
  onUpdateCharacter: (id: string, change: Partial<SceneCharacter>) => void;
  isPhoneLayout: boolean;
  onStartShaping: (id: string) => void;
  onEditHand: (side: 'l' | 'r') => void;
  myHandShapes: HandShapeFile[];
  onSaveMyHandShapes: (shapes: HandShapeFile[]) => void;
  onChangeLights: (update: (lights: LightEntry[]) => LightEntry[], key: string) => void;
  onChangeBackground: (color: string) => void;
  onExport: (request: ExportRequest) => void;
  onReplaceScene: (scene: SceneState, camera?: CameraView) => void;
  onAddCharacter: (profile: CharacterProfile) => void;
  onRemoveCharacter: (id: string) => void;
  onStartTouch: (part: string) => void;
  onFixOverlaps: () => void;
  onSelectObject: (object: ObjectRef) => void;
  onToggleLock: (object: ObjectRef, isOwnFlagOnly?: boolean) => void;
  onRemoveObject: (object: ObjectRef) => void;
  onShowLight: (id: string) => void;
  aimingLightId: string | null;
  onStartAimingLight: (id: string) => void;
  isAimingCamera: boolean;
  onStartAimingCamera: () => void;
  isFisheye: boolean;
  onToggleFisheye: () => void;
  fisheyeDegrees: number;
  onChangeFisheyeDegrees: (degrees: number) => void;
  onToggleHidden: (object: ObjectRef) => void;
  onToggleSolo: (object: ObjectRef) => void;
  onFocusObject: (object: ObjectRef) => void;
}

export function Panel(props: PanelProps) {
  const { characters, selected, selectedControl, mode } = props;
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isLayersOpen, setIsLayersOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isExportChoicesOpen, setIsExportChoicesOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [sharedLink, setSharedLink] = useState('');
  const [presetsView, setPresetsView] = useState<'poses' | 'hands'>('poses');
  // Phones: the card is a bottom sheet the grab bar pulls taller or folds down to its title; null = its usual height.
  const [sheetHeight, setSheetHeight] = useState<number | null>(null);
  const [presetsHandSide, setPresetsHandSide] = useState<HandSide>('both');
  const [isShowingMore, setIsShowingMore] = useState(() => {
    try {
      return localStorage.getItem(SHOW_MORE_STORAGE_KEY) === 'yes';
    } catch {
      return false;
    }
  });
  const [myPoses, setMyPoses] = useState<PoseFile[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(MY_POSES_STORAGE_KEY) ?? '[]');
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  });
  const [myCharacters, setMyCharacters] = useState<CharacterProfile[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(MY_CHARACTERS_STORAGE_KEY) ?? '[]');
      return Array.isArray(stored) ? stored.map(normalizeProfile) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), MESSAGE_MILLISECONDS);
    return () => clearTimeout(timer);
  }, [message]);

  const toggleMore = () => {
    setIsShowingMore(!isShowingMore);
    try {
      localStorage.setItem(SHOW_MORE_STORAGE_KEY, isShowingMore ? 'no' : 'yes');
    } catch {
      // Only a convenience; the toggle still works for this visit.
    }
  };

  const saveMyPoses = (poses: PoseFile[]) => {
    setMyPoses(poses);
    try {
      localStorage.setItem(MY_POSES_STORAGE_KEY, JSON.stringify(poses));
    } catch {
      setMessage('This browser would not keep the pose; use "Download pose" instead');
    }
  };

  const saveMyCharacters = (profiles: CharacterProfile[]) => {
    setMyCharacters(profiles);
    try {
      localStorage.setItem(MY_CHARACTERS_STORAGE_KEY, JSON.stringify(profiles));
    } catch {
      setMessage('This browser would not keep the character; use "Download character" instead');
    }
  };

  // A library pose replaces the joint angles but keeps where the character stands and which way it faces.
  const applyPose = (file: PoseFile) => {
    if (!selected) return;
    const turn = selected.pose.joints?.pelvis?.turn;
    const joints = structuredClone(file.joints);
    if (turn) joints.pelvis = { ...joints.pelvis, turn };
    const pose: Pose = dropToFloor(buildRig(selected.profile), { ...selected.pose, joints }, props.sceneProps.filter((prop) => !prop.isHidden).flatMap(propBoxes));
    props.onUpdateCharacter(selected.id, { pose });
    setMessage(`${selected.profile.name}: ${file.name}`);
  };

  // Opened files and share links both end up here, so a link behaves exactly like opening the file.
  const openData = (data: { format?: string; name?: string }) => {
    if (data.format === 'poser.scene/1') {
      const opened = sceneFromFile(data as SceneFile);
      props.onReplaceScene(opened.scene, opened.camera);
      setMessage(`Opened scene with ${opened.scene.characters.length} characters`);
      return;
    }
    // A backup adds its poses and characters to this browser's lists and opens its scene. Nothing already kept is replaced.
    if (data.format === 'poser.backup/1') {
      const backup = data as BackupFile;
      const poses = Array.isArray(backup.poses) ? backup.poses.filter((pose) => pose?.format === 'poser.pose/1') : [];
      const hands = Array.isArray(backup.hands) ? backup.hands.filter((hand) => hand?.format === 'poser.hand/1') : [];
      const profiles = Array.isArray(backup.characters) ? backup.characters.filter((profile) => typeof profile === 'object' && profile).map(normalizeProfile) : [];
      const opened = sceneFromFile(backup.scene);
      const posesAfter = keepBoth(myPoses, poses);
      const charactersAfter = keepBoth(myCharacters, profiles);
      saveMyPoses(posesAfter);
      saveMyCharacters(charactersAfter);
      props.onSaveMyHandShapes(keepBoth(props.myHandShapes, hands));
      props.onReplaceScene(opened.scene, opened.camera);
      const addedPoses = posesAfter.length - myPoses.length;
      const addedCharacters = charactersAfter.length - myCharacters.length;
      setMessage(`Imported the scene, ${addedPoses === 1 ? '1 new pose' : `${addedPoses} new poses`} and ${addedCharacters === 1 ? '1 new character' : `${addedCharacters} new characters`}`);
      return;
    }
    if (data.format === 'poser.character/1') {
      props.onAddCharacter(data as CharacterProfile);
      setMessage(`Added ${data.name}`);
      return;
    }
    if (data.format === 'poser.pose/1') {
      const posesAfter = keepBoth(myPoses, [data as PoseFile]);
      saveMyPoses(posesAfter);
      const isNew = posesAfter.length > myPoses.length;
      const pose = isNew ? posesAfter[posesAfter.length - 1] : (data as PoseFile);
      if (!selected) {
        setMessage(isNew ? `Added pose ${pose.name} to My poses` : `${pose.name} is already in My poses`);
        return;
      }
      applyPose(pose);
      return;
    }
    if (data.format === 'poser.hand/1') {
      const shapesAfter = keepBoth(props.myHandShapes, [data as HandShapeFile]);
      props.onSaveMyHandShapes(shapesAfter);
      setMessage(shapesAfter.length > props.myHandShapes.length ? `Added hand shape ${data.name} to Presets › Hands` : `${data.name} is already in My hand shapes`);
      return;
    }
    setMessage('That file is not a Poser scene, character, pose or hand shape');
  };

  const openFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      openData(JSON.parse(await file.text()));
    } catch (error) {
      setMessage(`Could not read ${file.name}: ${(error as Error).message}`);
    }
  };

  const latestOpenData = useRef(openData);
  latestOpenData.current = openData;

  // A share link (#scene=… or #character=…) opens once, then leaves the address bar so a reload doesn't add it again.
  useEffect(() => {
    const openSharedLink = async () => {
      const shared = readShareHash(location.hash);
      if (!shared) return;
      history.replaceState(null, '', location.pathname + location.search);
      if (typeof DecompressionStream === 'undefined') {
        setMessage('This browser is too old to open share links (Safari 16.4 or newer works); ask for the file instead');
        return;
      }
      try {
        latestOpenData.current((await unpackFromLink(shared.packed)) as { format?: string });
      } catch {
        setMessage('That share link is broken or cut off; ask for it again, or for the file');
      }
    };
    openSharedLink();
    window.addEventListener('hashchange', openSharedLink);
    return () => window.removeEventListener('hashchange', openSharedLink);
  }, []);

  const share = async (kind: SharedKind, data: object, title: string) => {
    setSharedLink('');
    let link: string;
    try {
      link = shareLink(location.href, kind, await packForLink(data));
    } catch {
      setMessage('This browser is too old to make share links; use Export > File and send the file');
      return;
    }
    if (link.length > MAX_SHARE_LINK_LENGTH) {
      setMessage(`This ${kind} is too big for a link (${link.length} characters); use Export > File and send the file`);
      return;
    }
    // Phones get their share sheet (Discord, Messages…); computers get the clipboard.
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ title, url: link });
        setMessage('');
      } catch (error) {
        if ((error as Error).name !== 'AbortError') setSharedLink(link);
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      setMessage(`Link to ${title} copied`);
    } catch {
      setSharedLink(link);
    }
  };

  const sceneFile = () => fileFromScene(props.sceneState, props.getCameraView());

  const download = (data: object, fileName: string) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const exportFile = () => {
    const backup: BackupFile = { format: 'poser.backup/1', scene: sceneFile(), poses: myPoses, characters: myCharacters, hands: props.myHandShapes };
    download(backup, `poser-${new Date().toISOString().slice(0, 10)}.json`);
  };

  const startNewScene = () => {
    props.onReplaceScene(defaultScene());
    setMessage('Scene reset. Undo brings the old one back.');
  };

  const startSheetDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const handle = event.currentTarget;
    const card = handle.parentElement!;
    handle.setPointerCapture(event.pointerId);
    const { pointerId, clientY: startY } = event;
    const startHeight = card.getBoundingClientRect().height;
    const tallest = window.innerHeight * SHEET_MAX_SHARE;
    let isDragging = false;

    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const pulled = startY - moveEvent.clientY;
      if (!isDragging && Math.abs(pulled) < SHEET_DRAG_START_PIXELS) return;
      isDragging = true;
      if (props.isCardFolded) props.onFoldCard(false);
      setSheetHeight(Math.min(tallest, Math.max(SHEET_MIN_PIXELS, startHeight + pulled)));
    };
    const handleEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      handle.removeEventListener('pointermove', handleMove);
      handle.removeEventListener('pointerup', handleEnd);
      handle.removeEventListener('pointercancel', handleEnd);
      if (!isDragging) {
        props.onFoldCard(!props.isCardFolded);
        return;
      }
      // Let go low enough and it folds down to just its title bar.
      if (startHeight + (startY - endEvent.clientY) < SHEET_FOLD_BELOW_PIXELS) {
        props.onFoldCard(true);
        setSheetHeight(null);
      }
    };
    handle.addEventListener('pointermove', handleMove);
    handle.addEventListener('pointerup', handleEnd);
    handle.addEventListener('pointercancel', handleEnd);
  };

  const isCharacterMode = mode === 'pose' || mode === 'library' || mode === 'body';
  const saveToMyCharacters = () => {
    if (!selected) return;
    const isReplacing = myCharacters.some((entry) => entry.name === selected.profile.name);
    saveMyCharacters([...myCharacters.filter((entry) => entry.name !== selected.profile.name), structuredClone(selected.profile)]);
    setMessage(`${isReplacing ? 'Updated' : 'Saved'} ${selected.profile.name} in My characters; add it again from "Add" in the objects list`);
  };
  const selectedProp = props.sceneProps.find((prop) => prop.id === props.selectedPropId) ?? null;
  const selectedLight = props.lights.find((light) => light.id === props.selectedLightId) ?? null;
  const selectedGroup = props.sceneState.groups.find((group) => group.id === props.selectedGroupId) ?? null;
  const selectedObject: ObjectRef = isCharacterMode
    ? { kind: 'character', id: selected?.id ?? '' }
    : mode === 'prop'
      ? { kind: 'prop', id: selectedProp?.id ?? '' }
      : mode === 'light'
        ? { kind: 'light', id: selectedLight?.id ?? '' }
        : mode === 'group'
          ? { kind: 'group', id: selectedGroup?.id ?? '' }
          : { kind: mode, id: '' };
  const cardTitle = isCharacterMode
    ? selected
      ? selectedControl && mode === 'pose'
        ? `${selected.profile.name}: ${partName(selectedControl).toLowerCase()}`
        : selected.profile.name
      : 'Characters'
    : mode === 'prop'
      ? selectedProp ? PROP_KINDS[selectedProp.kind].label : 'Prop'
      : mode === 'light'
        ? selectedLight ? `${LIGHT_KINDS.find((entry) => entry.kind === selectedLight.kind)!.label} light` : 'Light'
        : mode === 'group'
          ? selectedGroup?.name ?? 'Group'
          : mode === 'camera' ? 'Camera' : 'Scene';

  // The card's top edge takes the selected character's or prop's color, to tell at a glance whose card this is.
  const cardColor = isCharacterMode ? selected?.profile.color : mode === 'prop' ? selectedProp?.color : undefined;

  // A new shape goes in front of the selected character, where it is easy to see and grab.
  const addProp = (kind: PropKind) => {
    const [x, , z] = selected?.pose.position ?? [0, 0, 0];
    const added = { ...newProp(kind, [x, 0, z + 0.6]), color: randomObjectColor(), id: newPropId() };
    props.onChangeProps((list) => [...list, added], 'props:add');
    props.onSelectObject({ kind: 'prop', id: added.id });
  };
  // A new light hangs in view, up and to the front-left of the selected character, pointed at its chest.
  const addLight = (kind: LightKind) => {
    const [x, , z] = selected?.pose.position ?? [0, 0, 0];
    const height = selected ? selected.profile.heightCm / 100 : 1.7;
    const position: LightEntry['position'] = kind === 'sun' ? [x + 1.5, height + 1.5, z + 1.5] : [x + 0.9, height + 0.3, z + 0.9];
    const added = { ...newLight(kind, position), ...aimToward(position, [x, height * 0.6, z]), id: newLightId() };
    props.onChangeLights((list) => [...list, added], 'lights:add');
    props.onSelectObject({ kind: 'light', id: added.id });
  };

  return (
    <>
      <header className="topbar">
        <div className="topbar-group">
          <div className="menu">
            <button
              className="icon-button"
              onClick={() => {
                setIsMenuOpen(!isMenuOpen);
                setIsExportChoicesOpen(false);
              }}
              aria-expanded={isMenuOpen}
              aria-label="Menu"
              title="Reset, import, export, shortcuts"
            >
              <Icon name="menu" />
            </button>
            {isMenuOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setIsMenuOpen(false)} />
                <div className="menu-list" onClick={() => setIsMenuOpen(false)}>
                  <button onClick={startNewScene} title="Start over with the sample characters (undo brings this scene back)">
                    Reset
                  </button>
                  <label className="button" title="Open an exported file, or a scene, character or pose file">
                    Import…
                    <input type="file" accept=".json,application/json" onChange={openFile} hidden />
                  </label>
                  {/* Export only folds its choices open, so the menu stays up for the next tap. */}
                  <button
                    className="menu-group"
                    onClick={(event) => {
                      event.stopPropagation();
                      setIsExportChoicesOpen(!isExportChoicesOpen);
                    }}
                    aria-expanded={isExportChoicesOpen}
                  >
                    Export
                    <Icon name={isExportChoicesOpen ? 'chevron-up' : 'chevron-down'} />
                  </button>
                  {isExportChoicesOpen && (
                    <>
                      <button className="menu-sub" onClick={() => share('scene', sceneFile(), 'this scene')} title="Copy or send a link that opens this scene">
                        Link
                      </button>
                      <button className="menu-sub" onClick={exportFile} title="One file with this scene, My poses and My characters; Import brings them all back, here or in another browser">
                        File
                      </button>
                      <button className="menu-sub" onClick={() => setIsExportOpen(true)} title="A PNG picture of the current view">
                        Image…
                      </button>
                    </>
                  )}
                  <hr />
                  <button onClick={props.onOpenHelp} title="Mouse, touch and keyboard shortcuts (?)">
                    Shortcuts
                  </button>
                </div>
              </>
            )}
          </div>
          <button className="icon-button" onClick={() => props.onTravel('undo')} disabled={!props.canUndo} title="Undo (Ctrl/Cmd Z)" aria-label="Undo">
            <Icon name="undo" />
          </button>
          <button className="icon-button" onClick={() => props.onTravel('redo')} disabled={!props.canRedo} title="Redo (Ctrl/Cmd Shift Z)" aria-label="Redo">
            <Icon name="redo" />
          </button>
        </div>
        <div className="topbar-group">
          {props.isFrontView && (
            <button className="is-active" onClick={props.onToggleFrontView}>
              Back to 3D
            </button>
          )}
          <button className="icon-button layers-button" onClick={() => setIsLayersOpen(true)} aria-label="Objects list" title="Characters, props and lights">
            <Icon name="layers" />
          </button>
        </div>
      </header>

      {(message || sharedLink) && (
        <div className="toast" role="status">
          {message && <span>{message}</span>}
          {sharedLink && (
            <label className="field">
              Copy this link:
              <input readOnly value={sharedLink} onFocus={(event) => event.currentTarget.select()} />
            </label>
          )}
          {sharedLink && <button onClick={() => setSharedLink('')}>Done</button>}
        </div>
      )}

      <Outliner
        characters={props.sceneState.characters}
        sceneProps={props.sceneState.sceneProps}
        lights={props.sceneState.lights}
        groups={props.sceneState.groups}
        selected={selectedObject}
        picked={props.pickedObjects}
        onChangePicked={props.onChangePicked}
        onGroup={props.onGroup}
        onSelect={(object) => {
          props.onSelectObject(object);
          props.onFoldCard(false);
          setIsLayersOpen(false);
        }}
        onToggleLock={props.onToggleLock}
        onToggleHidden={props.onToggleHidden}
        onToggleSolo={props.onToggleSolo}
        onRemove={props.onRemoveObject}
        isOpen={isLayersOpen}
        onClose={() => setIsLayersOpen(false)}
        onFocus={(object) => {
          props.onSelectObject(object);
          props.onFocusObject(object);
        }}
        myCharacters={myCharacters}
        onAddCharacter={props.onAddCharacter}
        onForgetCharacter={(name) => saveMyCharacters(myCharacters.filter((entry) => entry.name !== name))}
        onAddProp={addProp}
        onAddLight={addLight}
      />

      <aside
        className={['card', props.isCardFolded && 'is-collapsed', sheetHeight !== null && 'has-sheet-height', cardColor && 'has-color'].filter(Boolean).join(' ')}
        style={{
          ...(props.isPhoneLayout && !props.isCardFolded && sheetHeight !== null && { height: sheetHeight }),
          ...(cardColor && ({ '--card-color': cardColor } as CSSProperties)),
        }}
        aria-label={cardTitle}
      >
        <div
          className="sheet-handle"
          role="button"
          aria-label={props.isCardFolded ? 'Show the card' : 'Fold the card away'}
          onPointerDown={startSheetDrag}
        />
        <header className="card-header">
          {/* On phones the title opens the objects list, to switch to another character without finding it on the stage. */}
          <button className="card-title" onClick={() => setIsLayersOpen(true)} aria-label={`${cardTitle}: pick another object`}>
            {cardColor && <span className="card-swatch" style={{ background: cardColor }} />}
            <strong>{cardTitle}</strong>
            <Icon name="chevron-down" />
          </button>
          {mode !== 'scene' && (
            <button className="icon-button card-focus" onClick={() => props.onFocusObject(selectedObject)} aria-label="Focus" title="Bring it to the middle of the view (key F; double-click its row)">
              <Icon name="focus" />
            </button>
          )}
          <button className="icon-button card-toggle" onClick={() => props.onFoldCard(!props.isCardFolded)} aria-label={props.isCardFolded ? 'Show the card' : 'Fold the card away'} title={props.isCardFolded ? 'Show the card' : 'Fold the card away'}>
            <Icon name={props.isCardFolded ? 'chevron-up' : 'chevron-down'} />
          </button>
        </header>
        <div className="card-body">
          {isCharacterMode && selected && !selected.isLocked && (
            <div className="card-tabs" role="tablist">
              {CHARACTER_TABS.map((tab) => (
                <button key={tab.mode} role="tab" aria-selected={tab.mode === mode} className={tab.mode === mode ? 'is-active' : ''} onClick={() => props.onChangeMode(tab.mode)}>
                  {tab.label}
                </button>
              ))}
            </div>
          )}
          {isCharacterMode && !selected && (
            <>
              {characters.length === 0 ? <p className="hint">No character yet.</p> : <p className="hint">Pick a character in the list, or click it on the stage.</p>}
              <button onClick={() => props.onAddCharacter({ ...DEFAULT_PROFILE, color: randomObjectColor() })}>Add a mannequin</button>
            </>
          )}
          {isCharacterMode && selected?.isLocked && <LockedCard name={selected.profile.name} onUnlock={() => props.onToggleLock({ kind: 'character', id: selected.id })} onRemove={() => props.onRemoveObject({ kind: 'character', id: selected.id })} />}
          {selected && !selected.isLocked && mode === 'pose' && (
            <PoseCard
              {...props}
              selected={selected}
              isShowingMore={isShowingMore}
              onToggleMore={toggleMore}
            />
          )}
          {selected && !selected.isLocked && mode === 'library' && (
            <LibraryCard
              {...props}
              selected={selected}
              myPoses={myPoses}
              onApplyPose={applyPose}
              onSaveMyPoses={saveMyPoses}
              view={presetsView}
              onChangeView={setPresetsView}
              handSide={presetsHandSide}
              onChangeHandSide={setPresetsHandSide}
            />
          )}
          {selected && !selected.isLocked && mode === 'body' && (
            <BodyCard
              {...props}
              selected={selected}
              onShareCharacter={() => share('character', selected.profile, selected.profile.name)}
              onSaveToMyCharacters={saveToMyCharacters}
            />
          )}
          {mode === 'prop' && selectedProp && (selectedProp.isLocked ? <LockedCard name={PROP_KINDS[selectedProp.kind].label} onUnlock={() => props.onToggleLock({ kind: 'prop', id: selectedProp.id })} onRemove={() => props.onRemoveObject({ kind: 'prop', id: selectedProp.id })} /> : <PropCard {...props} prop={selectedProp} />)}
          {mode === 'light' && selectedLight && (selectedLight.isLocked ? <LockedCard name="This light" onUnlock={() => props.onToggleLock({ kind: 'light', id: selectedLight.id })} onRemove={() => props.onRemoveObject({ kind: 'light', id: selectedLight.id })} /> : <LightCard {...props} light={selectedLight} />)}
          {mode === 'group' && selectedGroup && (selectedGroup.isLocked ? <LockedCard name={selectedGroup.name} onUnlock={() => props.onToggleLock({ kind: 'group', id: selectedGroup.id })} onRemove={() => props.onRemoveObject({ kind: 'group', id: selectedGroup.id })} /> : <GroupCard {...props} group={selectedGroup} />)}
          {mode === 'group' && !selectedGroup && <p className="hint">Pick rows in the objects list with "Pick" (or Shift-click), then "Group".</p>}
          {(mode === 'prop' && !selectedProp) || (mode === 'light' && !selectedLight) ? <p className="hint">Pick one in the list, or add one with "+ Add".</p> : null}
          {mode === 'scene' && <SceneCard {...props} />}
          {mode === 'camera' && <CameraEditor {...props} />}
        </div>
      </aside>

      {isExportOpen && (
        <div className="dialog-backdrop" onClick={() => setIsExportOpen(false)}>
          <div className="dialog" role="dialog" aria-label="Export image" onClick={(event) => event.stopPropagation()}>
            <header>
              <strong>Export image</strong>
              <button className="icon-button" onClick={() => setIsExportOpen(false)} aria-label="Close" title="Close">
                <Icon name="close" />
              </button>
            </header>
            <ImageExport
              onExport={(request) => {
                setIsExportOpen(false);
                props.onExport(request);
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}

interface PoseCardProps extends PanelProps {
  selected: SceneCharacter;
  isShowingMore: boolean;
  onToggleMore: () => void;
}

function PoseCard(props: PoseCardProps) {
  const { selected, selectedControl, onSelectControl, onUpdateCharacter, isShowingMore } = props;
  const { profile, pose } = selected;
  const position = pose.position ?? [0, 0, 0];
  const joints = pose.joints ?? {};
  const control = selectedControl ? CONTROLS[selectedControl] : null;
  const side = selectedControl?.match(/_(l|r)$/)?.[1] as 'l' | 'r' | undefined;
  const isHandPart = !!selectedControl && /^(wrist|thumb|index|middle|ring|pinky)_/.test(selectedControl);
  const isLegPart = !!selectedControl && /^(hip|knee|ankle|toes)_/.test(selectedControl);
  const pin = side && isHandPart ? (`hand_${side}` as Pin) : side && /^(ankle|toes)_/.test(selectedControl ?? '') ? (`foot_${side}` as Pin) : null;
  const pinWord = pin?.startsWith('hand') ? 'Hand' : 'Foot';

  const [isPickingPart, setIsPickingPart] = useState(false);

  const setPose = (change: Partial<Pose>) => onUpdateCharacter(selected.id, { pose: { ...pose, ...change } });
  const setMotion = (controlName: string, motion: string, degrees: number) =>
    setPose({ joints: { ...joints, [controlName]: { ...joints[controlName], [motion]: degrees } } });
  const partButton = (controlName: string, label: string) => (
    <button
      key={controlName}
      className={controlName === selectedControl ? 'is-active' : ''}
      onClick={() => {
        onSelectControl(controlName);
        setIsPickingPart(false);
      }}
    >
      {label.charAt(0).toUpperCase() + label.slice(1)}
    </button>
  );

  return (
    <>
      {isPickingPart ? (
        <div className="part-picker">
          <div className="part-picker-head">
            <strong>Select a part</strong>
            <button onClick={() => setIsPickingPart(false)}>Cancel</button>
          </div>
          <div className="part-picker-list">{MIDLINE_PARTS.map((name) => partButton(name, partName(name)))}</div>
          {SIDED_PART_GROUPS.map((group) => (
            <section key={group.title}>
              <h3>{group.title}</h3>
              <div className="part-picker-columns">
                {(['l', 'r'] as const).map((sideLetter) => (
                  <div key={sideLetter} className="part-picker-list">
                    <small>{sideLetter === 'l' ? 'Its left' : 'Its right'}</small>
                    {group.parts.map((base) => partButton(`${base}_${sideLetter}`, partName(base)))}
                  </div>
                ))}
              </div>
            </section>
          ))}
          <section>
            <h3>Fingers</h3>
            <div className="part-picker-columns">
              {(['l', 'r'] as const).map((sideLetter) => (
                <div key={sideLetter} className="part-picker-list">
                  <button
                    onClick={() => {
                      setIsPickingPart(false);
                      props.onEditHand(sideLetter);
                    }}
                  >
                    {sideLetter === 'l' ? 'Its left hand…' : 'Its right hand…'}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : control && selectedControl ? (
        <>
          {Object.entries(control.motions).map(([motionName, motion]) => {
            const words = motionWords(selectedControl, motionName);
            return (
              <Slider
                key={motionName}
                label={words.label}
                ends={[words.low, words.high]}
                unit="°"
                isShowingValue={isShowingMore}
                min={motion.min}
                max={motion.max}
                step={1}
                value={joints[selectedControl]?.[motionName] ?? 0}
                onChange={(degrees) => setMotion(selectedControl, motionName, degrees)}
              />
            );
          })}
          <div className="tools">
            {isHandPart && side && <Tool icon="hand" label="Fingers" title="Edit this hand: fingers, wrist and hand shapes" onClick={() => props.onEditHand(side)} />}
            <Tool
              icon="reset"
              label="Reset"
              title="Reset this part (key R)"
              onClick={() => {
                const { [selectedControl]: _removed, ...rest } = joints;
                setPose({ joints: rest });
              }}
            />
            {side && <Tool icon="copy" label={`Copy ${isLegPart ? 'leg' : 'arm'}`} title={`Copy this ${isLegPart ? 'leg' : 'arm'} to the other side (key M)`} onClick={() => setPose(copyLimbToOtherSide(pose, selectedControl))} />}
            {pin && (
              <Tool
                icon="pin"
                label={props.pins.includes(pin) ? 'Pinned' : `Pin ${pinWord.toLowerCase()}`}
                title="A pinned hand or foot stays where it is while the rest of the body moves (key P)"
                isActive={props.pins.includes(pin)}
                onClick={() => props.onTogglePin(pin)}
              />
            )}
            {selectedControl === 'pelvis' && <Tool icon="pin" label={props.isPinFeet ? 'Feet pinned' : 'Pin feet'} title="When on, dragging the hips bends the legs and keeps the feet where they are (key P)" isActive={props.isPinFeet} onClick={props.onTogglePinFeet} />}
            <Tool icon="touch" label="Touch…" title="Pick what this part should touch, from a list or by clicking it" onClick={() => props.onStartTouch(partForControl(selectedControl))} />
            <Tool icon="list" label="Select" title="Pick another part from a list" onClick={() => setIsPickingPart(true)} />
            <Tool icon="check" label="Done" title="Back to the whole body (key Esc)" onClick={() => onSelectControl(null)} />
          </div>
        </>
      ) : (
        <>
          <p className="hint card-hint">Drag any body part to pose it. Drag a ring to twist or turn. Right-click or hold a part for more.</p>
          <div className="tools">
            <Tool icon="list" label="Select" title="Pick a body part from a list, for hands and other parts that are hard to reach" onClick={() => setIsPickingPart(true)} />
            <Tool icon="reset" label="Reset" title="Reset the whole pose (key Shift R)" onClick={() => setPose({ joints: joints.pelvis?.turn ? { pelvis: { turn: joints.pelvis.turn } } : {} })} />
            <Tool icon="flip" label="Flip" title="Swap left and right (key X)" onClick={() => setPose(mirrorPose(pose, 'flip'))} />
            <Tool
              icon="floor"
              label="To floor"
              title="Move up or down until the lowest body part touches the floor, or a seat or step just under it (key G)"
              onClick={() => setPose(dropToFloor(buildRig(profile), pose, props.sceneProps.filter((prop) => !prop.isHidden).flatMap(propBoxes)))}
            />
            <Tool icon="pin" label={props.isPinFeet ? 'Feet pinned' : 'Pin feet'} title="When on, dragging the hips bends the legs and keeps the feet where they are (key P)" isActive={props.isPinFeet} onClick={props.onTogglePinFeet} />
            <Tool icon="unsink" label="Pull out" title="Pull sunk-in parts out: bend arms and legs out of any body they sink into" onClick={props.onFixOverlaps} />
            <Tool icon="touch" label="Touch…" title="Put one body part on another, of this character or someone else" onClick={() => props.onStartTouch('hand_r')} />
            <Tool icon="hand" label="Hands" title="Edit the hands: fingers, wrist and hand shapes (or tap a hand)" onClick={() => props.onEditHand('r')} />
          </div>
        </>
      )}

      {isShowingMore && (
        <section className="card-section">
          <h3>Mirror</h3>
          <div className="row">
            <button onClick={() => setPose(mirrorPose(pose, 'left-to-right'))} title="Copy the left arm and leg onto the right">
              Mirror L → R
            </button>
            <button onClick={() => setPose(mirrorPose(pose, 'right-to-left'))} title="Copy the right arm and leg onto the left">
              Mirror R → L
            </button>
          </div>
          {!selectedControl && (
            <>
            <h3>Place</h3>
            <button onClick={() => setPose(dropToFloor(buildRig(profile), { ...pose, position: [0, 0, 0] }, []))} title="Stand it on the ground in the middle of the stage, keeping its pose and heading">
              Move to origin
            </button>
            <PlaceRuler label="Left / right" value={position[0]} onChange={(x) => setPose({ position: [x, position[1], position[2]] })} />
            <PlaceRuler label="Back / front" value={position[2]} onChange={(z) => setPose({ position: [position[0], position[1], z] })} />
            <PlaceRuler label="Up / down" value={position[1]} onChange={(y) => setPose({ position: [position[0], y, position[2]] })} />
            <Slider label="turn around" unit="°" min={-180} max={180} step={1} value={joints.pelvis?.turn ?? 0} onChange={(degrees) => setMotion('pelvis', 'turn', degrees)} />
            </>
          )}
        </section>
      )}
      <button className="more-toggle" onClick={props.onToggleMore} aria-expanded={isShowingMore}>
        {isShowingMore ? 'Less' : selectedControl ? 'More: numbers, mirror' : 'More: numbers, mirror, place'}
      </button>
    </>
  );
}

interface LibraryCardProps extends PanelProps {
  selected: SceneCharacter;
  myPoses: PoseFile[];
  onApplyPose: (file: PoseFile) => void;
  onSaveMyPoses: (poses: PoseFile[]) => void;
  view: 'poses' | 'hands';
  onChangeView: (view: 'poses' | 'hands') => void;
  handSide: HandSide;
  onChangeHandSide: (side: HandSide) => void;
}

function LibraryCard({ selected, onUpdateCharacter, myPoses, onApplyPose, onSaveMyPoses, view, onChangeView, handSide, onChangeHandSide, myHandShapes, onSaveMyHandShapes, onEditHand }: LibraryCardProps) {
  const { profile, pose } = selected;
  const joints = pose.joints ?? {};
  const [poseName, setPoseName] = useState('');

  // The heading is where the character faces in the scene, not part of the pose itself.
  const currentPoseFile = (name: string): PoseFile => {
    const { pelvis, ...rest } = structuredClone(joints);
    const { turn: _heading, ...pelvisTilt } = pelvis ?? {};
    return { format: 'poser.pose/1', name, joints: Object.keys(pelvisTilt).length > 0 ? { ...rest, pelvis: pelvisTilt } : rest };
  };

  const downloadPose = () => {
    const file = currentPoseFile(poseName.trim() || `${profile.name} pose`);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    link.download = `${file.name.toLowerCase().replace(/\s+/g, '-')}.pose.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <>
      <div className="chip-switch" role="tablist" aria-label="Which presets">
        <button role="tab" aria-selected={view === 'poses'} className={view === 'poses' ? 'is-active' : ''} onClick={() => onChangeView('poses')}>
          Poses
        </button>
        <button role="tab" aria-selected={view === 'hands'} className={view === 'hands' ? 'is-active' : ''} onClick={() => onChangeView('hands')}>
          Hands
        </button>
      </div>

      {view === 'poses' && (
        <>
          <p className="hint">Tap a pose to put {profile.name} in it. It keeps its place and the way it faces.</p>
          <div className="tiles">
            {PRESET_POSES.map((file) => (
              <Tile key={file.name} label={file.name} request={posePicture(profile, file.joints)} onClick={() => onApplyPose(file)} />
            ))}
          </div>

          <h3>My poses</h3>
          {myPoses.length === 0 && <p className="hint">None yet. Pose a character, name it below and save it.</p>}
          <div className="tiles">
            {myPoses.map((file) => (
              <span key={file.name} className="tile-with-remove">
                <Tile label={file.name} request={posePicture(profile, file.joints)} onClick={() => onApplyPose(file)} />
                <button className="tile-remove danger" title={`Forget ${file.name}`} aria-label={`Forget ${file.name}`} onClick={() => onSaveMyPoses(myPoses.filter((entry) => entry.name !== file.name))}>
                  <Icon name="close" />
                </button>
              </span>
            ))}
          </div>
          <div className="row save-pose-row">
            <input value={poseName} placeholder={`${profile.name} pose`} aria-label="Pose name" onChange={(event) => setPoseName(event.target.value)} />
            <button
              onClick={() => {
                const file = currentPoseFile(poseName.trim() || `${profile.name} pose`);
                onSaveMyPoses([...myPoses.filter((entry) => entry.name !== file.name), file]);
                setPoseName('');
              }}
            >
              Save
            </button>
          </div>
          <button className="link-button" onClick={downloadPose}>
            Download this pose as a file
          </button>
        </>
      )}

      {view === 'hands' && (
        <>
          <div className="chip-switch is-small" role="radiogroup" aria-label="Which hand">
            {HAND_SIDES.map(({ side, label }) => (
              <button key={side} role="radio" aria-checked={handSide === side} className={handSide === side ? 'is-active' : ''} onClick={() => onChangeHandSide(side)}>
                {label}
              </button>
            ))}
          </div>
          <p className="hint">Tap a shape to curl the fingers of {handSide === 'both' ? 'both hands' : handSide === 'l' ? 'the left hand' : 'the right hand'}.</p>
          <div className="tiles">
            {Object.entries(HAND_SHAPES).map(([name, shape]) => (
              <Tile key={name} label={shape.label} request={handShapePicture(profile, shape.fingers)} onClick={() => onUpdateCharacter(selected.id, { pose: applyFingers(pose, handSide, shape.fingers) })} />
            ))}
          </div>

          <h3>My hand shapes</h3>
          {myHandShapes.length === 0 && <p className="hint">None yet. Tap a hand on the stage, shape the fingers, then "Save shape…".</p>}
          <div className="tiles">
            {myHandShapes.map((shape) => (
              <span key={shape.name} className="tile-with-remove">
                <Tile label={shape.name} request={handShapePicture(profile, shape.fingers)} onClick={() => onUpdateCharacter(selected.id, { pose: applyFingers(pose, handSide, shape.fingers) })} />
                <button className="tile-remove danger" title={`Forget ${shape.name}`} aria-label={`Forget ${shape.name}`} onClick={() => onSaveMyHandShapes(myHandShapes.filter((entry) => entry.name !== shape.name))}>
                  <Icon name="close" />
                </button>
              </span>
            ))}
          </div>
          <button className="link-button" onClick={() => onEditHand(handSide === 'l' ? 'l' : 'r')}>
            Shape the fingers yourself
          </button>
        </>
      )}
    </>
  );
}

function PropCard({ prop, onChangeProps, onToggleLock, onRemoveObject }: PanelProps & { prop: PropEntry }) {
  const updateProp = (change: Partial<PropEntry>) =>
    onChangeProps((list) => list.map((entry) => (entry.id === prop.id ? { ...entry, ...change } : entry)), `prop:${prop.id}:${Object.keys(change).join()}`);
  const sizeLabels = ['Width', 'Height', 'Depth'];

  return (
    <>
      <p className="hint">Drag it on the stage to move it, the arrow to lift it, the ring to turn it. Pick a sitting pose for a character on a seat and it lands on it.</p>
      <PlaceRuler label="Left / right" value={prop.position[0]} onChange={(x) => updateProp({ position: [x, prop.position[1], prop.position[2]] })} />
      <PlaceRuler label="Back / front" value={prop.position[2]} onChange={(z) => updateProp({ position: [prop.position[0], prop.position[1], z] })} />
      <PlaceRuler label="Up / down" value={prop.position[1]} onChange={(y) => updateProp({ position: [prop.position[0], y, prop.position[2]] })} />
      <Slider label="turn" unit="°" min={-180} max={180} step={1} value={prop.turn} onChange={(turn) => updateProp({ turn })} />
      {sizeLabels.map((label, axis) => (
        <Slider
          key={label}
          label={label}
          unit=" m"
          min={MIN_PROP_SIZE}
          max={Math.min(MAX_PROP_SIZE, axis === 1 ? 3 : 4)}
          step={0.01}
          value={prop.size[axis]}
          onChange={(value) => updateProp({ size: prop.size.map((current, index) => (index === axis ? value : current)) as PropEntry['size'] })}
        />
      ))}
      <ColorPicker label="Color" value={prop.color} onChange={(color) => updateProp({ color })} />
      <div className="tools">
        <Tool icon="lock" label="Lock" title="A locked prop can't be clicked or moved (key L)" onClick={() => onToggleLock({ kind: 'prop', id: prop.id })} />
        <Tool icon="trash" label="Remove" title="Remove this prop (key Delete; undo brings it back)" isDanger onClick={() => onRemoveObject({ kind: 'prop', id: prop.id })} />
      </div>
    </>
  );
}

function CameraEditor({ views, lensMm, onChangeLens, getCameraView, onGoToView, onChangeViews, onLookFrom, onFrameAll, isFrontView, onToggleFrontView, selected, characters, lights, background, isFisheye, onToggleFisheye, fisheyeDegrees, onChangeFisheyeDegrees, isAimingCamera, onStartAimingCamera }: PanelProps) {
  // The camera is moved on the stage too (drags, keys), which doesn't re-render the panel; the card keeps up by reading it.
  const [view, setView] = useState(getCameraView);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const live = getCameraView();
      setView((shown) => (JSON.stringify(shown) === JSON.stringify(live) ? shown : live));
    }, CAMERA_CARD_REFRESH_MILLISECONDS);
    return () => window.clearInterval(timer);
  }, [getCameraView]);
  const [framedId, setFramedId] = useState(selected?.id ?? characters[0]?.id ?? '');
  const framed = characters.find((character) => character.id === framedId) ?? selected ?? characters[0];

  // Set at once as well, so a slider doesn't jump back to the old value until the next read.
  const moveTo = (next: CameraView) => {
    setView(next);
    onGoToView(next);
  };
  const aim = view ? aimToward(view.position, view.target) : { turn: 0, tilt: 0 };
  // Moving keeps the direction it looks in: what it looks at moves along.
  const setPlace = (axis: number, value: number) => {
    if (!view) return;
    const shift = value - view.position[axis];
    moveTo({ ...view, position: view.position.map((current, index) => (index === axis ? value : current)) as Vec3, target: view.target.map((current, index) => (index === axis ? current + shift : current)) as Vec3 });
  };
  // Turning and tilting swing the view around the camera itself, like a camera on a tripod.
  const setAim = (turn: number, tilt: number) => {
    if (!view) return;
    const distance = Math.hypot(...view.target.map((value, axis) => value - view.position[axis]));
    const direction = lightDirection({ turn, tilt: Math.max(-MAX_CAMERA_TILT_DEGREES, Math.min(MAX_CAMERA_TILT_DEGREES, tilt)) });
    moveTo({ ...view, target: view.position.map((value, axis) => value + direction[axis] * distance) as Vec3 });
  };

  return (
    <>
      {isFrontView ? (
        <p className="hint">Flat view is on: it looks straight at the selected character. Turn it off under Lens to place the camera anywhere.</p>
      ) : (
        view && (
          <>
            <p className="hint">Move and aim the camera here, like a light. On the stage: hold Space and drag, or W A S D.</p>
            <div className="row">
              <button className={isAimingCamera ? 'is-active' : ''} onClick={onStartAimingCamera} title="Then click anywhere on the stage: the floor, a prop, a body (Esc cancels). The camera stays where it is and turns to look there">
                {isAimingCamera ? 'Click the stage…' : 'Point at…'}
              </button>
              <button onClick={() => setAim(aim.turn, 0)} title="Tilt to level, so upright lines stay upright">
                Level
              </button>
            </div>
            <PlaceRuler label="Left / right" fineStep={CAMERA_STEP_METERS} bigStep={CAMERA_BIG_STEP_METERS} value={view.position[0]} onChange={(x) => setPlace(0, x)} />
            <PlaceRuler label="Back / front" fineStep={CAMERA_STEP_METERS} bigStep={CAMERA_BIG_STEP_METERS} value={view.position[2]} onChange={(z) => setPlace(2, z)} />
            <PlaceRuler label="Up / down" fineStep={CAMERA_STEP_METERS} bigStep={CAMERA_BIG_STEP_METERS} value={view.position[1]} onChange={(y) => setPlace(1, y)} />
            <Slider label="Turn" unit="°" min={-180} max={180} step={1} value={aim.turn} onChange={(turn) => setAim(turn, aim.tilt)} />
            <Slider label="Tilt" unit="°" min={-MAX_CAMERA_TILT_DEGREES} max={MAX_CAMERA_TILT_DEGREES} step={1} value={aim.tilt} onChange={(tilt) => setAim(aim.turn, tilt)} />
          </>
        )
      )}
      <h3>Lens</h3>
      <div className="row">
        <button className={isFisheye ? 'is-active' : ''} aria-pressed={isFisheye} onClick={onToggleFisheye} title="A very wide lens that bows straight lines outward, for dramatic close shots">
          Fisheye {isFisheye ? 'on' : 'off'}
        </button>
        <button className={isFrontView ? 'is-active' : ''} aria-pressed={isFrontView} onClick={onToggleFrontView} title="No perspective, straight at the selected character's front: to line up a reference image">
          Flat view {isFrontView ? 'on' : 'off'}
        </button>
      </div>
      {isFisheye ? (
        <>
          <p className="hint">The fisheye replaces the lens. A wider angle bends more, and so does moving the camera close; turn it off to pick a lens again.</p>
          <Slider label="Fisheye angle" unit="°" min={MIN_FISHEYE_DEGREES} max={MAX_FISHEYE_DEGREES} step={1} value={Math.round(fisheyeDegrees)} onChange={onChangeFisheyeDegrees} />
        </>
      ) : (
        <>
          <p className="hint">Lens in mm. Wide lenses stretch depth (a hand toward the camera looks huge); long ones flatten it. The characters keep their size on screen.</p>
          <div className="tiles">
            {LENS_PRESETS.map((preset) => (
              <Tile
                key={preset.lensMm}
                label={preset.label}
                isActive={Math.round(lensMm) === preset.lensMm}
                request={framed ? { ...scenePicture(framed, lights, background), lensMm: preset.lensMm, view: 'front', focus: 'portrait' } : null}
                onClick={() => onChangeLens(preset.lensMm)}
              />
            ))}
          </div>
          <Slider label="Lens" unit=" mm" min={MIN_LENS_MM} max={MAX_LENS_MM} step={1} value={Math.round(lensMm)} onChange={onChangeLens} />
        </>
      )}
      <div className="row">
        <button
          onClick={() => {
            const current = getCameraView();
            if (!current) return;
            const taken = new Set(views.map((view) => view.name));
            let number = views.length + 1;
            while (taken.has(`View ${number}`)) number += 1;
            onChangeViews((list) => [...list, { ...current, name: `View ${number}` }], 'views:add');
          }}
          title="Keep this angle and lens in the scene, to come back to it or share it"
        >
          Save this view
        </button>
      </div>
      {views.length > 0 && (
        <div className="row">
          {views.map((view) => (
            <span key={view.name} className="pose-chip">
              <button onClick={() => onGoToView(view)}>{view.name}</button>
              <button className="danger" title={`Forget ${view.name}`} onClick={() => onChangeViews((list) => list.filter((entry) => entry.name !== view.name), 'views:remove')}>
                <Icon name="close" />
              </button>
            </span>
          ))}
        </div>
      )}
      <p className="hint">Saved scenes and share links open from the angle you leave the camera at.</p>
      <h3>Frame a character</h3>
      {characters.length > 0 && (
        <div className="row">
          <label className="field">
            <span>Look at</span>
            <select value={framed?.id ?? ''} onChange={(event) => setFramedId(event.target.value)}>
              {characters.map((character) => (
                <option key={character.id} value={character.id}>
                  {character.profile.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="row">
        {VIEW_BUTTONS.map(({ view: viewName, label, key }) => (
          <button key={viewName} disabled={!framed} onClick={() => framed && onLookFrom(viewName, framed.id)} title={`From the character's ${label.toLowerCase()} (key ${key} looks at the selected character)`}>
            {label}
          </button>
        ))}
      </div>
      <div className="row">
        <button onClick={onFrameAll} title="Key Shift F, or double-click empty space">
          See everyone
        </button>
      </div>
    </>
  );
}

function LightCard({ light, onChangeLights, onToggleLock, onRemoveObject, onShowLight, aimingLightId, onStartAimingLight, getCameraView, onGoToView }: PanelProps & { light: LightEntry }) {
  const updateLight = (change: Partial<LightEntry>) =>
    onChangeLights((list) => list.map((entry) => (entry.id === light.id ? { ...entry, ...change } : entry)), `light:${light.id}:${Object.keys(change).join()}`);
  const isAimed = light.kind === 'spot' || light.kind === 'sun';
  const hints: Record<LightKind, string> = {
    sky: 'Soft light from everywhere: the sky above and the floor bouncing it back.',
    sun: 'Only its direction counts. Drag the orange dot to where its light should land; the ball just holds it.',
    spot: 'Drag the ball to move it, the arrow to lift it, the orange dot to point it at anything.',
    lamp: 'Shines all around. Drag the ball to move it, the arrow to lift it.',
  };
  const setPosition = (axis: number, value: number) => updateLight({ position: light.position.map((current, index) => (index === axis ? value : current)) as LightEntry['position'] });

  return (
    <>
      <p className="hint">{hints[light.kind]}</p>
      {light.kind !== 'sky' && (
        <div className="row">
          <button onClick={() => onShowLight(light.id)}>Show on stage</button>
          {isAimed && (
            <button className={aimingLightId === light.id ? 'is-active' : ''} onClick={() => onStartAimingLight(light.id)} title="Then click anywhere on the stage: the floor, a prop, a body (Esc cancels)">
              {aimingLightId === light.id ? 'Click the stage…' : 'Point at…'}
            </button>
          )}
          <button
            title="Put the light where the camera is, pointing where it looks"
            onClick={() => {
              const view = getCameraView();
              if (view) updateLight({ position: view.position, ...(isAimed && aimToward(view.position, view.target)) });
            }}
          >
            From my view
          </button>
          {isAimed && (
            <button
              title="See what the light sees; then move the camera and press From my view to bring the light along"
              onClick={() => {
                const target = light.position.map((value, axis) => value + lightDirection(light)[axis] * LOOK_THROUGH_TARGET_METERS) as LightEntry['position'];
                onGoToView({ position: light.position, target, lensMm: getCameraView()?.lensMm ?? 35 });
              }}
            >
              Look through
            </button>
          )}
        </div>
      )}
      <ColorPicker label="Color" value={light.color} onChange={(color) => updateLight({ color })} />
      {light.kind === 'sky' && <ColorPicker label="Floor bounce color" value={light.groundColor ?? light.color} onChange={(groundColor) => updateLight({ groundColor })} />}
      <Slider label="Brightness" min={0} max={MAX_BRIGHTNESS} step={0.05} value={light.brightness} onChange={(brightness) => updateLight({ brightness })} />
      {(light.kind === 'spot' || light.kind === 'lamp') && (
        <Slider label="Reach" unit=" m" min={0.5} max={MAX_REACH} step={0.1} value={light.reach ?? 10} onChange={(reach) => updateLight({ reach })} />
      )}
      {light.kind !== 'sky' && (
        <>
          <PlaceRuler label="Left / right" value={light.position[0]} onChange={(x) => setPosition(0, x)} />
          <PlaceRuler label="Back / front" value={light.position[2]} onChange={(z) => setPosition(2, z)} />
          <PlaceRuler label="Up / down" value={light.position[1]} onChange={(y) => setPosition(1, y)} />
        </>
      )}
      {isAimed && (
        <>
          <Slider label="Turn" unit="°" min={-180} max={180} step={1} value={light.turn} onChange={(turn) => updateLight({ turn })} />
          <Slider label="Tilt" unit="°" min={-90} max={90} step={1} value={light.tilt} onChange={(tilt) => updateLight({ tilt })} />
        </>
      )}
      {light.kind === 'spot' && (
        <>
          <Slider label="Cone" unit="°" min={5} max={80} step={1} value={light.cone ?? 30} onChange={(cone) => updateLight({ cone })} />
          <Slider label="Soft edge" min={0} max={1} step={0.05} value={light.softness ?? 0.4} onChange={(softness) => updateLight({ softness })} />
        </>
      )}
      {light.kind !== 'sky' && (
        <div className="row">
          <button className={light.shadows ? 'is-active' : ''} onClick={() => updateLight({ shadows: !light.shadows })}>
            Shadows {light.shadows ? 'on' : 'off'}
          </button>
        </div>
      )}
      <div className="tools">
        <Tool icon="lock" label="Lock" title="A locked light can't be clicked or moved (key L)" onClick={() => onToggleLock({ kind: 'light', id: light.id })} />
        <Tool icon="trash" label="Remove" title="Remove this light (key Delete; undo brings it back)" isDanger onClick={() => onRemoveObject({ kind: 'light', id: light.id })} />
      </div>
    </>
  );
}

function SceneCard({ background, selected, onChangeLights, onChangeBackground, onSelectObject }: PanelProps) {
  return (
    <>
      <p className="hint">Everything in the scene is in the list. "+ Add" adds characters, shapes and lights.</p>
      <h3>Lighting</h3>
      <p className="hint">A preset replaces all lights.</p>
      <div className="tiles">
        {LIGHT_PRESETS.map((preset) => (
          <Tile
            key={preset.name}
            label={preset.name}
            request={selected ? scenePicture(selected, preset.lights, background) : null}
            onClick={() => {
              onChangeLights(() => preset.lights.map((light) => ({ ...light, id: newLightId() })), 'lights:preset');
              onSelectObject({ kind: 'scene', id: '' });
            }}
          />
        ))}
      </div>
      <ColorPicker label="Background" value={background} onChange={onChangeBackground} />
    </>
  );
}

function GroupCard({ group, sceneState, onRenameGroup, onUngroup, onSelectObject, onToggleLock, onToggleHidden, onRemoveObject }: PanelProps & { group: GroupEntry }) {
  const [name, setName] = useState(group.name);
  useEffect(() => setName(group.name), [group.name]);
  const members: { object: ObjectRef; label: string; color: string }[] = [
    ...sceneState.characters.filter((entry) => entry.groupId === group.id).map((entry) => ({ object: { kind: 'character' as const, id: entry.id }, label: entry.profile.name, color: entry.profile.color })),
    ...sceneState.sceneProps.filter((entry) => entry.groupId === group.id).map((entry) => ({ object: { kind: 'prop' as const, id: entry.id }, label: PROP_KINDS[entry.kind].label, color: entry.color })),
    ...sceneState.lights.filter((entry) => entry.groupId === group.id).map((entry) => ({ object: { kind: 'light' as const, id: entry.id }, label: `${LIGHT_KINDS.find((kind) => kind.kind === entry.kind)!.label} light`, color: entry.color })),
  ];
  const commitName = () => {
    if (name.trim() && name.trim() !== group.name) onRenameGroup(group.id, name);
    else setName(group.name);
  };

  return (
    <>
      <p className="hint">Drag the disk on the floor to slide the whole group, the arrow to lift it, the ring to turn it around its middle. A click on the stage still picks one member, to pose it.</p>
      <label className="field">
        <span>Name</span>
        <input value={name} onChange={(event) => setName(event.target.value)} onBlur={commitName} onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()} />
      </label>
      <div className="group-members">
        {members.map((member) => (
          <div key={`${member.object.kind}:${member.object.id}`} className="group-member">
            <button className="group-member-name" onClick={() => onSelectObject(member.object)} title={`Select ${member.label}`}>
              <span className="outliner-swatch" style={{ background: member.color }} />
              <span>{member.label}</span>
            </button>
            <button className="icon-button" onClick={() => onUngroup(member.object)} aria-label={`Take ${member.label} out of the group`} title={`Take ${member.label} out of the group`}>
              <Icon name="close" />
            </button>
          </div>
        ))}
      </div>
      <p className="hint">To add more, pick this group and the objects in the list, then "Group".</p>
      <div className="tools">
        <Tool icon={group.isHidden ? 'eye-off' : 'eye'} label={group.isHidden ? 'Show' : 'Hide'} title="Hide or show everything in the group" onClick={() => onToggleHidden({ kind: 'group', id: group.id })} />
        <Tool icon="lock" label="Lock" title="A locked group can't be clicked or moved (key L)" onClick={() => onToggleLock({ kind: 'group', id: group.id })} />
        <Tool icon="ungroup" label="Ungroup" title="Keep the objects, drop the group (Ctrl/⌘ Shift G)" onClick={() => onUngroup({ kind: 'group', id: group.id })} />
        <Tool icon="trash" label="Remove" title="Remove the group and everything in it (key Delete; undo brings it back)" isDanger onClick={() => onRemoveObject({ kind: 'group', id: group.id })} />
      </div>
    </>
  );
}

function LockedCard({ name, onUnlock, onRemove }: { name: string; onUnlock: () => void; onRemove: () => void }) {
  return (
    <>
      <p className="hint lock-note">
        <Icon name="lock" /> {name} is locked: it can't be clicked or moved on the stage.
      </p>
      <div className="tools">
        <Tool icon="unlock" label="Unlock" title="Unlock so it can be clicked and moved again (key L)" onClick={onUnlock} />
        <Tool icon="trash" label="Remove" title="Remove it (key Delete; undo brings it back)" isDanger onClick={onRemove} />
      </div>
    </>
  );
}

function ImageExport({ onExport }: { onExport: (request: ExportRequest) => void }) {
  const [scale, setScale] = useState(2);
  const [isTransparent, setIsTransparent] = useState(false);
  const [isShowingGuides, setIsShowingGuides] = useState(false);

  return (
    <>
      <p className="hint">Saves what the stage shows now, without the light markers and the selection color.</p>
      <label className="field">
        Size
        <select value={scale} onChange={(event) => setScale(Number(event.target.value))}>
          <option value={1}>Screen size</option>
          <option value={2}>2× sharper</option>
          <option value={4}>4× sharper (big file)</option>
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={isTransparent} onChange={(event) => setIsTransparent(event.target.checked)} />
        Transparent background (keeps the floor shadows)
      </label>
      <label className="check">
        <input type="checkbox" checked={isShowingGuides} onChange={(event) => setIsShowingGuides(event.target.checked)} />
        Include floor grid and height ruler
      </label>
      <div className="row">
        <button onClick={() => onExport({ scale, isTransparent, isShowingGuides })}>Save PNG</button>
      </div>
    </>
  );
}
// #endregion

// #region Helpers
// Keeps the torso and legs' combined share of the height, so the neck and head stay as they are.
// Imported items join the list without replacing any: a taken name gets " (2)", " (3)"…, and an exact copy of one already kept is skipped.
function keepBoth<Item extends { name: string }>(kept: Item[], incoming: Item[]): Item[] {
  const result = [...kept];
  const withoutName = ({ name: _name, ...rest }: Item) => JSON.stringify(rest);
  for (const item of incoming) {
    const isCopy = result.some((entry) => (entry.name === item.name || entry.name.startsWith(`${item.name} (`)) && withoutName(entry) === withoutName(item));
    if (isCopy) continue;
    let name = item.name;
    for (let number = 2; result.some((entry) => entry.name === name); number++) name = `${item.name} (${number})`;
    result.push({ ...item, name });
  }
  return result;
}

function posePicture(profile: CharacterProfile, joints: Pose['joints']): ThumbnailRequest {
  return { profile, pose: { joints }, lights: DEFAULT_LIGHTS, background: THUMBNAIL_BACKGROUND, view: 'three-quarter', size: THUMBNAIL_PIXELS };
}

// The character as posed now, without its heading, under these lights.
function scenePicture(character: SceneCharacter, lights: SceneLight[], background: string): ThumbnailRequest {
  const { pelvis, ...joints } = character.pose.joints ?? {};
  const { turn: _heading, ...pelvisTilt } = pelvis ?? {};
  return { ...posePicture(character.profile, { ...joints, pelvis: pelvisTilt }), lights, background };
}

interface SliderProps {
  label: string;
  ends?: [string, string];
  isShowingValue?: boolean;
  unit?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

// A place on the stage has no ends: − / + in centimeters, the ruler in 5 cm steps, or tap the number to type one.
function PlaceRuler({ label, min = -MAX_PLACE_METERS, fineStep = 0.01, bigStep = 0.05, value, onChange }: { label: string; min?: number; fineStep?: number; bigStep?: number; value: number; onChange: (value: number) => void }) {
  return (
    <div className="place-ruler">
      <span>{label}</span>
      <AdjustRow
        adjustable={{ key: label, label, chipLabel: label, min, max: MAX_PLACE_METERS, fineStep, bigStep, value, text: `${value.toFixed(2)} m`, onChange }}
        endButton={null}
      />
    </div>
  );
}

function Slider({ label, ends, isShowingValue = true, unit = '', min, max, step, value, onChange }: SliderProps) {
  const decimals = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return (
    <label className="slider">
      <span>
        {label.charAt(0).toUpperCase() + label.slice(1)}
        {isShowingValue && (
          <output>
            {value.toFixed(decimals)}
            {unit}
          </output>
        )}
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      {ends && (
        <div className="slider-ends">
          <small>{ends[0]}</small>
          <small>{ends[1]}</small>
        </div>
      )}
    </label>
  );
}

// An action in the card: an icon with a short word under it; the title says the whole thing and its key.
// isActive is left out for plain actions and given (true or false) for on/off switches like pins.
function Tool({ icon, label, title, isActive, isDanger = false, onClick }: { icon: IconName; label: string; title: string; isActive?: boolean; isDanger?: boolean; onClick: () => void }) {
  return (
    <button className={`tool${isActive ? ' is-active' : ''}${isDanger ? ' danger' : ''}`} onClick={onClick} title={title} aria-pressed={isActive}>
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
}
// #endregion
