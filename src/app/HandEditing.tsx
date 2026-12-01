/*
 * Hand editing: the one place fingers are posed. Tapping a hand on the stage (or "Hand" in the Pose card) opens it;
 * App closes in on that hand, fades the rest of the body and lets fingers be dragged one at a time.
 * This screen has the controls: a strip of hand shapes (built in, then the user's own), the part (all fingers, one
 * finger, the wrist) and its motion, the same − / ruler / + row as body shaping, and "Copy to other hand" and
 * "Save shape". Saved shapes go to Presets › Hands › My hand shapes, and download as "poser.hand/1" files.
 * Keys: 0 all fingers, 1–5 thumb to pinky, W wrist, arrows change the value (Shift for big steps), Esc leaves.
 */

// #region Setup
import { useEffect, useRef, useState } from 'react';
import { CONTROLS, type Pose } from '../core/pose';
import type { CharacterProfile } from '../core/rig';
import { DEFAULT_LIGHTS } from '../core/lights';
import { applyFingers, copyHandToOtherSide, curlFingers, fingersCurl, fingersSpread, HAND_SHAPES, readFingers, spreadFingers, type FingerAngles, type HandShapeFile } from '../core/hands';
import { Tile, THUMBNAIL_PIXELS, type ThumbnailRequest } from './Thumbnail';
import { AdjustRow, type Adjustable } from './PhoneShaping';
import type { SceneCharacter } from './App';
// #endregion

// #region Config
export type HandPart = 'all' | 'thumb' | 'index' | 'middle' | 'ring' | 'pinky' | 'wrist';

const PARTS: { key: HandPart; label: string; shortcut: string }[] = [
  { key: 'all', label: 'All fingers', shortcut: '0' },
  { key: 'thumb', label: 'Thumb', shortcut: '1' },
  { key: 'index', label: 'Index', shortcut: '2' },
  { key: 'middle', label: 'Middle', shortcut: '3' },
  { key: 'ring', label: 'Ring', shortcut: '4' },
  { key: 'pinky', label: 'Pinky', shortcut: '5' },
  { key: 'wrist', label: 'Wrist', shortcut: 'w' },
];

// Motion names are the joint motions in core/pose.ts; "curl" and "spread" on all fingers move the four together.
const MOTIONS: Record<'all' | 'thumb' | 'finger' | 'wrist', { key: string; label: string; chipLabel: string }[]> = {
  all: [
    { key: 'curl', label: 'Curl all fingers', chipLabel: 'Curl' },
    { key: 'spread', label: 'Spread all fingers', chipLabel: 'Spread' },
  ],
  thumb: [
    { key: 'cmc_flexion', label: 'Thumb across the palm', chipLabel: 'Across' },
    { key: 'cmc_abduction', label: 'Thumb away from the palm', chipLabel: 'Out' },
    { key: 'cmc_opposition', label: 'Thumb turn toward the fingers', chipLabel: 'Turn' },
    { key: 'mcp_flexion', label: 'Thumb middle bend', chipLabel: 'Bend' },
    { key: 'ip_flexion', label: 'Thumb tip bend', chipLabel: 'Tip' },
  ],
  finger: [
    { key: 'base_flexion', label: 'Curl at the knuckle', chipLabel: 'Curl' },
    { key: 'middle_flexion', label: 'Bend the middle joints', chipLabel: 'Bend' },
    { key: 'spread', label: 'Spread away from the middle finger', chipLabel: 'Spread' },
  ],
  wrist: [
    { key: 'flexion', label: 'Wrist bend toward the palm', chipLabel: 'Bend' },
    { key: 'radial_deviation', label: 'Wrist tilt toward the thumb', chipLabel: 'Tilt' },
  ],
};

const ALL_FINGERS_LIMITS = { curl: { min: -30, max: 90 }, spread: { min: -15, max: 20 } };
// The right arm raised toward the camera, so a hand shape reads in a small picture (same as the Presets tiles).
const HAND_PICTURE_JOINTS: Pose['joints'] = { shoulder_r: { flexion: 80 }, elbow_r: { flexion: 70 } };
const THUMBNAIL_BACKGROUND = '#eef0f5';
// #endregion

// #region Main flow
interface HandScreenProps {
  character: SceneCharacter;
  side: 'l' | 'r';
  part: HandPart;
  onPickPart: (part: HandPart) => void;
  onChangeSide: (side: 'l' | 'r') => void;
  onUpdateCharacter: (id: string, change: Partial<SceneCharacter>) => void;
  myHandShapes: HandShapeFile[];
  onSaveMyHandShapes: (shapes: HandShapeFile[]) => void;
  canUndo: boolean;
  canRedo: boolean;
  onTravel: (direction: 'undo' | 'redo') => void;
  onDone: () => void;
}

export function HandScreen({ character, side, part, onPickPart, onChangeSide, onUpdateCharacter, myHandShapes, onSaveMyHandShapes, canUndo, canRedo, onTravel, onDone }: HandScreenProps) {
  const { profile, pose } = character;
  const joints = pose.joints ?? {};
  const [motionByPart, setMotionByPart] = useState<Partial<Record<HandPart, string>>>({});
  const [shapeName, setShapeName] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const chips = useRef<HTMLDivElement>(null);

  const setPose = (next: Pose) => onUpdateCharacter(character.id, { pose: next });
  const motions = MOTIONS[part === 'all' || part === 'thumb' || part === 'wrist' ? part : 'finger'];
  const motion = motions.find((entry) => entry.key === motionByPart[part]) ?? motions[0];

  let adjustable: Adjustable;
  if (part === 'all') {
    const isCurl = motion.key === 'curl';
    const value = isCurl ? fingersCurl(pose, side) : fingersSpread(pose, side);
    adjustable = {
      ...motion,
      ...ALL_FINGERS_LIMITS[isCurl ? 'curl' : 'spread'],
      fineStep: 1,
      bigStep: 5,
      value,
      text: `${Math.round(value)}°`,
      onChange: (next) => setPose(isCurl ? curlFingers(pose, side, next - value) : spreadFingers(pose, side, next - value)),
      onReset: () => setPose(applyFingers(pose, side, {})),
    };
  } else {
    const control = `${part}_${side}`;
    const limits = CONTROLS[control].motions[motion.key];
    const value = joints[control]?.[motion.key] ?? 0;
    adjustable = {
      ...motion,
      min: limits.min,
      max: limits.max,
      fineStep: 1,
      bigStep: 5,
      value,
      text: `${Math.round(value)}°`,
      onChange: (next) => setPose({ ...pose, joints: { ...joints, [control]: { ...joints[control], [motion.key]: next } } }),
      onReset: () => {
        const { [motion.key]: _removed, ...rest } = joints[control] ?? {};
        setPose({ ...pose, joints: { ...joints, [control]: rest } });
      },
    };
  }

  const latestAdjustable = useRef(adjustable);
  latestAdjustable.current = adjustable;
  const latestKeys = useRef({ onDone, onPickPart });
  latestKeys.current = { onDone, onPickPart };
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'escape') return latestKeys.current.onDone();
      const picked = PARTS.find((entry) => entry.shortcut === key);
      if (picked) return latestKeys.current.onPickPart(picked.key);
      const direction = { arrowup: 1, arrowright: 1, arrowdown: -1, arrowleft: -1 }[key];
      if (!direction) return;
      event.preventDefault();
      const { value, min, max, fineStep, bigStep, onChange } = latestAdjustable.current;
      onChange(Math.min(max, Math.max(min, value + direction * (event.shiftKey ? bigStep : fineStep))));
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  // A finger picked by tapping it on the stage may be off to the side of the chip row.
  useEffect(() => {
    chips.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [part]);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 2500);
    return () => clearTimeout(timer);
  }, [message]);

  const currentShape = (name: string): HandShapeFile => ({ format: 'poser.hand/1', name, fingers: readFingers(pose, side) });

  const saveShape = () => {
    const name = shapeName?.trim() || `${profile.name} hand`;
    onSaveMyHandShapes([...myHandShapes.filter((entry) => entry.name !== name), currentShape(name)]);
    setShapeName(null);
    setMessage(`Saved "${name}" to Presets › Hands`);
  };

  const downloadShape = () => {
    const file = currentShape(shapeName?.trim() || `${profile.name} hand`);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    link.download = `${file.name.toLowerCase().replace(/\s+/g, '-')}.hand.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const sideWord = side === 'l' ? 'Left' : 'Right';

  return (
    <>
      <div className="shaping-topbar">
        <button onClick={onDone}>‹ Done</button>
        <strong className="shaping-title">
          {profile.name} · {sideWord} hand
        </strong>
        <button className="icon-button" onClick={() => onChangeSide(side === 'l' ? 'r' : 'l')} aria-label={`Switch to the ${side === 'l' ? 'right' : 'left'} hand`} title={`Switch to the ${side === 'l' ? 'right' : 'left'} hand`}>
          ⇄
        </button>
        <button className="icon-button" onClick={() => onTravel('undo')} disabled={!canUndo} aria-label="Undo">
          ↶
        </button>
        <button className="icon-button" onClick={() => onTravel('redo')} disabled={!canRedo} aria-label="Redo">
          ↷
        </button>
      </div>
      <div className="shaping-controls hand-controls">
        <p className="shaping-hint">{message || 'Drag a finger to bend it · tap one to pick it · drag around it to turn the view'}</p>
        <div className="hand-shape-strip" aria-label="Hand shapes">
          {Object.entries(HAND_SHAPES).map(([name, shape]) => (
            <Tile key={name} label={shape.label} request={handShapePicture(profile, shape.fingers)} onClick={() => setPose(applyFingers(pose, side, shape.fingers))} />
          ))}
          {myHandShapes.map((shape) => (
            <Tile key={`my-${shape.name}`} label={shape.name} title={`${shape.name} (yours)`} request={handShapePicture(profile, shape.fingers)} onClick={() => setPose(applyFingers(pose, side, shape.fingers))} />
          ))}
        </div>
        <div className="shaping-chips" ref={chips} role="radiogroup" aria-label="Which part">
          {PARTS.map((entry) => (
            <button key={entry.key} role="radio" aria-checked={entry.key === part} className={entry.key === part ? 'is-active' : ''} title={`${entry.label} (key ${entry.shortcut.toUpperCase()})`} onClick={() => onPickPart(entry.key)}>
              {entry.label}
            </button>
          ))}
        </div>
        <div className="shaping-chips is-motions" role="radiogroup" aria-label="Which motion">
          {motions.map((entry) => (
            <button key={entry.key} role="radio" aria-checked={entry.key === motion.key} className={entry.key === motion.key ? 'is-active' : ''} title={entry.label} onClick={() => setMotionByPart({ ...motionByPart, [part]: entry.key })}>
              {entry.chipLabel}
            </button>
          ))}
        </div>
        <AdjustRow
          adjustable={adjustable}
          endButton={
            <button className="adjust-end" aria-label={part === 'all' ? 'Straighten all fingers' : `Put ${adjustable.label} back`} title={part === 'all' ? 'Straighten all fingers' : 'Put it back'} onClick={adjustable.onReset}>
              ↺
            </button>
          }
        />
        {shapeName === null ? (
          <div className="hand-actions">
            <button onClick={() => setPose(copyHandToOtherSide(pose, side))}>Copy to {side === 'l' ? 'right' : 'left'} hand</button>
            <button onClick={() => setShapeName('')}>Save shape…</button>
          </div>
        ) : (
          <div className="hand-actions">
            <input value={shapeName} autoFocus placeholder={`${profile.name} hand`} aria-label="Hand shape name" onChange={(event) => setShapeName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && saveShape()} />
            <button onClick={saveShape}>
              Save
            </button>
            <button onClick={downloadShape} title="Download this hand shape as a file">
              Download
            </button>
            <button onClick={() => setShapeName(null)}>Cancel</button>
          </div>
        )}
      </div>
    </>
  );
}
// #endregion

// #region Helpers
export function handShapePicture(profile: CharacterProfile, fingers: FingerAngles): ThumbnailRequest {
  return { profile, pose: { joints: applyFingers({ joints: HAND_PICTURE_JOINTS }, 'r', fingers).joints }, lights: DEFAULT_LIGHTS, background: THUMBNAIL_BACKGROUND, view: 'three-quarter', size: THUMBNAIL_PIXELS, focus: 'hand_r' };
}
// #endregion
