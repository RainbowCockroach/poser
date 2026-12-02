/*
 * Shaping a character's body, on phones and computers alike. The Model tab stays short (name, color, keep or share)
 * and its "Shape the body" button opens the shaping mode: only that character, flat colors, framed head to feet,
 * measure chips that only react to taps, and one row that changes the value (− / + in fine steps, hold to repeat;
 * the ruler in big steps for a sideways drag; tap the number to type). "Picture" turns the same controls into
 * placing the reference picture. App hides the rest of the interface, and on phones picks measures from taps on the body.
 * On phones the controls are a bar at the bottom; on wider screens a panel where the card was, like hand editing.
 * Keys: arrows change the value (Shift for big steps), Esc leaves.
 */

// #region Setup
import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { DEFAULT_PROFILE, type CharacterProfile } from '../core/rig';
import type { SceneCharacter } from './App';
import type { ReferencePicture } from './ReferenceImage';
import { ColorPicker } from './ColorPicker';
// #endregion

// #region Config
export type MeasureKey = 'heightCm' | 'torsoLegRatio' | keyof CharacterProfile['proportions'] | keyof CharacterProfile['build'];
type Group = 'height' | 'proportions' | 'build' | 'torsoLegRatio';

interface Measure {
  key: MeasureKey;
  group: Group;
  label: string;
  chipLabel: string;
  min: number;
  max: number;
  fineStep: number;
  bigStep: number;
  unit: string;
}

// In the order a body is usually worked out, from the overall size down to the details.
const MEASURES: Measure[] = [
  { key: 'heightCm', group: 'height', label: 'Height', chipLabel: 'Height', min: 50, max: 260, fineStep: 1, bigStep: 5, unit: ' cm' },
  { key: 'headsTall', group: 'proportions', label: 'Heads tall', chipLabel: 'Head', min: 2, max: 9, fineStep: 0.1, bigStep: 0.5, unit: '' },
  { key: 'neckLength', group: 'proportions', label: 'Neck length', chipLabel: 'Neck', min: 0.3, max: 2, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'shoulderWidth', group: 'proportions', label: 'Shoulder width', chipLabel: 'Shoulders', min: 0.6, max: 1.8, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'torsoLegRatio', group: 'torsoLegRatio', label: 'Torso / legs (more = longer torso)', chipLabel: 'Torso / legs', min: 0.4, max: 2.5, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'hipWidth', group: 'proportions', label: 'Hip width', chipLabel: 'Hips', min: 0.6, max: 1.8, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'armLength', group: 'proportions', label: 'Arm length', chipLabel: 'Arms', min: 0.6, max: 1.6, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'handSize', group: 'proportions', label: 'Hand size', chipLabel: 'Hands', min: 0.6, max: 1.6, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'footSize', group: 'proportions', label: 'Foot size', chipLabel: 'Feet', min: 0.6, max: 1.6, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'weight', group: 'build', label: 'Weight (thin – heavy)', chipLabel: 'Weight', min: -1, max: 1, fineStep: 0.05, bigStep: 0.2, unit: '' },
  { key: 'muscle', group: 'build', label: 'Muscle', chipLabel: 'Muscle', min: 0, max: 1, fineStep: 0.05, bigStep: 0.2, unit: '' },
  { key: 'chest', group: 'build', label: 'Bust', chipLabel: 'Bust', min: 0, max: 1, fineStep: 0.05, bigStep: 0.2, unit: '' },
];

// Must match STANDARD_TORSO_HEADS and STANDARD_LEG_HEADS in core/rig.ts: below the chin, torso, legs and neck share
// the height by these weights, so a longer torso at the same height means shorter legs.
const TORSO_WEIGHT = 2.25;
const LEG_WEIGHT = 3.9;
const TORSO_LIMITS = [0.6, 1.6];
const LEG_LIMITS = [0.6, 1.8];

// What a tap on each part of the body offers, most likely first. Bone names come from core/rig.ts.
const BODY_PARTS: { bones: RegExp; label: string; measures: MeasureKey[] }[] = [
  { bones: /^head$/, label: 'Head', measures: ['headsTall', 'heightCm'] },
  { bones: /^neck$/, label: 'Neck', measures: ['neckLength', 'headsTall'] },
  { bones: /^(thoracic_upper|clavicle_[lr])$/, label: 'Shoulders', measures: ['shoulderWidth', 'chest', 'muscle'] },
  { bones: /^(thoracic_lower|lumbar_upper)$/, label: 'Chest and belly', measures: ['torsoLegRatio', 'chest', 'weight'] },
  { bones: /^(lumbar_lower|pelvis)$/, label: 'Hips', measures: ['hipWidth', 'torsoLegRatio', 'weight'] },
  { bones: /^(shoulder|elbow)_[lr]$/, label: 'Arm', measures: ['armLength', 'muscle', 'shoulderWidth'] },
  { bones: /^(wrist_[lr]|(thumb|index|middle|ring|pinky)_\d_[lr])$/, label: 'Hand', measures: ['handSize', 'armLength'] },
  { bones: /^(hip|knee)_[lr]$/, label: 'Leg', measures: ['torsoLegRatio', 'hipWidth', 'weight'] },
  { bones: /^(ankle|toes)_[lr]$/, label: 'Foot', measures: ['footSize', 'torsoLegRatio'] },
];

const RULER_PIXELS_PER_STEP = 10;
const RULER_START_PIXELS = 10;
// One click of a mouse wheel is about 100 pixels, so it moves four fine steps; a trackpad glides through them.
const WHEEL_PIXELS_PER_STEP = 25;
const WHEEL_SETTLE_MILLISECONDS = 200;
const HOLD_REPEAT_DELAY_MILLISECONDS = 400;
const HOLD_REPEAT_EVERY_MILLISECONDS = 90;

export interface Adjustable {
  key: string;
  label: string;
  chipLabel: string;
  min: number;
  max: number;
  fineStep: number;
  bigStep: number;
  value: number;
  text: string;
  onChange: (value: number) => void;
  onReset?: () => void;
}
// #endregion

// #region Main flow
export function bodyPartOfBone(bone: string, allBones: string[]): { label: string; measures: MeasureKey[]; bones: string[] } | null {
  const part = BODY_PARTS.find((entry) => entry.bones.test(bone));
  if (!part) return null;
  const side = /_[lr]$/.test(bone) ? bone.slice(-2) : null;
  const bones = allBones.filter((name) => part.bones.test(name) && (!side || name.endsWith(side)));
  return { label: part.label, measures: part.measures, bones };
}

export function measureLabel(key: MeasureKey) {
  return MEASURES.find((measure) => measure.key === key)!.label;
}

interface BodyCardProps {
  selected: SceneCharacter;
  onStartShaping: (id: string) => void;
  onUpdateCharacter: (id: string, change: Partial<SceneCharacter>) => void;
  onRemoveCharacter: (id: string) => void;
  onShareCharacter: () => void;
  onSaveToMyCharacters: () => void;
}

export function BodyCard({ selected, onStartShaping, onUpdateCharacter, onRemoveCharacter, onShareCharacter, onSaveToMyCharacters }: BodyCardProps) {
  const { profile } = selected;
  const downloadProfile = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' }));
    link.download = `${profile.name.toLowerCase().replace(/\s+/g, '-')}.oc.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <>
      <button className="shape-body-button" onClick={() => onStartShaping(selected.id)}>
        Shape the body <small>· {profile.heightCm} cm</small>
      </button>
      <label className="field">
        Name
        <input value={profile.name} onChange={(event) => onUpdateCharacter(selected.id, { profile: { ...profile, name: event.target.value } })} />
      </label>
      <ColorPicker label="Color" value={profile.color} onChange={(color) => onUpdateCharacter(selected.id, { profile: { ...profile, color } })} />
      <div className="row phone-body-actions">
        <button onClick={onSaveToMyCharacters}>Save</button>
        <button onClick={downloadProfile}>Download</button>
        <button onClick={onShareCharacter}>Share</button>
        <button className="danger" onClick={() => onRemoveCharacter(selected.id)}>
          Remove
        </button>
      </div>
    </>
  );
}

interface ShapingScreenProps {
  character: SceneCharacter;
  measure: MeasureKey;
  onPickMeasure: (measure: MeasureKey) => void;
  onUpdateCharacter: (id: string, change: Partial<SceneCharacter>) => void;
  onUpdateReference: (id: string, reference: ReferencePicture | undefined) => void;
  canUndo: boolean;
  canRedo: boolean;
  onTravel: (direction: 'undo' | 'redo') => void;
  onDone: () => void;
}

export function ShapingScreen({ character, measure, onPickMeasure, onUpdateCharacter, onUpdateReference, canUndo, canRedo, onTravel, onDone }: ShapingScreenProps) {
  const [pictureKey, setPictureKey] = useState('opacity');
  const filePicker = useRef<HTMLInputElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const { profile } = character;
  const reference = character.reference;
  // The picture side can be open with no picture yet; then it only offers to add one.
  const [isPictureSide, setIsPictureSide] = useState(reference?.isAdjusting === true);
  const isPlacingPicture = isPictureSide && !!reference;
  const isAddingPicture = isPictureSide && !reference;

  const shapeAdjustables: Adjustable[] = MEASURES.map((entry) => {
    const value = readMeasure(profile, entry);
    return {
      ...entry,
      value,
      text: formatNumber(value, entry.fineStep) + entry.unit,
      onChange: (next) => onUpdateCharacter(character.id, { profile: writeMeasure(profile, entry, next) }),
      onReset: () => onUpdateCharacter(character.id, { profile: writeMeasure(profile, entry, readMeasure(DEFAULT_PROFILE, entry)) }),
    };
  });

  const setReference = (change: Partial<ReferencePicture>) => onUpdateReference(character.id, { ...reference!, ...change });
  const pictureAdjustables: Adjustable[] = reference
    ? [
        { key: 'opacity', label: 'Opacity', chipLabel: 'Opacity', min: 0.1, max: 1, fineStep: 0.05, bigStep: 0.1, value: reference.opacity, text: `${Math.round(reference.opacity * 100)}%`, onChange: (opacity) => setReference({ opacity }) },
        { key: 'height', label: 'Picture size (its height)', chipLabel: 'Size', min: 0.1, max: 20, fineStep: 0.01, bigStep: 0.05, value: reference.height, text: `${Math.round(reference.height * 100)} cm`, onChange: (height) => setReference({ height }) },
        { key: 'left', label: 'Left / right', chipLabel: 'Move X', min: -5, max: 5, fineStep: 0.005, bigStep: 0.05, value: reference.offset[0], text: `${Math.round(reference.offset[0] * 100)} cm`, onChange: (x) => setReference({ offset: [x, reference.offset[1]] }) },
        { key: 'up', label: 'Up / down', chipLabel: 'Move Y', min: -5, max: 5, fineStep: 0.005, bigStep: 0.05, value: reference.offset[1], text: `${Math.round(reference.offset[1] * 100)} cm`, onChange: (y) => setReference({ offset: [reference.offset[0], y] }) },
      ]
    : [];

  const activeKey = isPlacingPicture ? pictureKey : measure;
  const adjustables = isPlacingPicture ? pictureAdjustables : shapeAdjustables;
  const active = adjustables.find((entry) => entry.key === activeKey) ?? adjustables[0];

  const latestKeys = useRef({ active, onDone });
  latestKeys.current = { active, onDone };
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'escape') return latestKeys.current.onDone();
      const direction = { arrowup: 1, arrowright: 1, arrowdown: -1, arrowleft: -1 }[key];
      const adjustable = latestKeys.current.active;
      if (!direction || !adjustable) return;
      event.preventDefault();
      const next = adjustable.value + direction * (event.shiftKey ? adjustable.bigStep : adjustable.fineStep);
      adjustable.onChange(roundToStep(Math.min(adjustable.max, Math.max(adjustable.min, next)), adjustable.fineStep));
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  // A measure picked by tapping the body may be off to the side of the chip row.
  useEffect(() => {
    chips.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [activeKey, isPlacingPicture]);

  const switchSide = (toPicture: boolean) => {
    setIsPictureSide(toPicture);
    if (reference && reference.isAdjusting !== toPicture) setReference({ isAdjusting: toPicture });
  };

  const pickPicture = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (reference) URL.revokeObjectURL(reference.url);
    onUpdateReference(character.id, { url: URL.createObjectURL(file), opacity: reference?.opacity ?? 0.6, offset: [0, 0], height: profile.heightCm / 100, isAdjusting: true });
  };

  return (
    <>
      <div className="shaping-topbar">
        <button onClick={onDone}>‹ Done</button>
        <strong className="shaping-title">
          {profile.name} · {profile.heightCm} cm
        </strong>
        <button className="icon-button" onClick={() => onTravel('undo')} disabled={!canUndo} aria-label="Undo">
          ↶
        </button>
        <button className="icon-button" onClick={() => onTravel('redo')} disabled={!canRedo} aria-label="Redo">
          ↷
        </button>
        <input ref={filePicker} type="file" accept="image/*" onChange={pickPicture} hidden />
      </div>
      <div className="shaping-controls body-controls">
        <div className="shaping-switch" role="tablist" aria-label="What to adjust">
          <button role="tab" aria-selected={!isPictureSide} className={isPictureSide ? '' : 'is-active'} onClick={() => switchSide(false)}>
            Body
          </button>
          <button role="tab" aria-selected={isPictureSide} className={isPictureSide ? 'is-active is-picture' : ''} onClick={() => switchSide(true)}>
            Picture
          </button>
        </div>
        {isAddingPicture && (
          <button className="add-picture-button" onClick={() => filePicker.current?.click()}>
            Add reference image
          </button>
        )}
        {isPlacingPicture && (
          <p className="shaping-hint">
            <span className="for-touch">One finger moves the picture · pinch zooms · corners resize</span>
            <span className="for-mouse">Drag the picture to move it · the wheel zooms · corners resize</span>
          </p>
        )}
        {!isPictureSide && (
          <p className="shaping-hint for-mouse">Pick a measure · the wheel or arrow keys change it · Esc leaves</p>
        )}
        {!isAddingPicture && (
          <div className="shaping-chips" ref={chips}>
            {adjustables.map((entry) => (
              <button
                key={entry.key}
                className={entry.key === active?.key ? 'is-active' : ''}
                aria-pressed={entry.key === active?.key}
                onClick={() => (isPlacingPicture ? setPictureKey(entry.key) : onPickMeasure(entry.key as MeasureKey))}
              >
                {entry.chipLabel}
              </button>
            ))}
            {isPlacingPicture && (
              <>
                <button className="is-action" onClick={() => filePicker.current?.click()}>
                  Change…
                </button>
                <button className="is-action" onClick={() => setReference({ offset: [0, 0], height: profile.heightCm / 100 })}>
                  Fit
                </button>
              </>
            )}
          </div>
        )}
        {active && !isAddingPicture && (
          <AdjustRow
            adjustable={active}
            endButton={
              isPlacingPicture ? (
                <button
                  className="adjust-end is-danger"
                  aria-label="Remove the picture"
                  onClick={() => {
                    URL.revokeObjectURL(reference!.url);
                    onUpdateReference(character.id, undefined);
                  }}
                >
                  ✕
                </button>
              ) : (
                <button className="adjust-end" aria-label={`Put ${active.label} back`} onClick={active.onReset}>
                  ↺
                </button>
              )
            }
          />
        )}
      </div>
    </>
  );
}

export function AdjustRow({ adjustable, endButton }: { adjustable: Adjustable; endButton: ReactNode }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [rulerShift, setRulerShift] = useState(0);
  const holdTimer = useRef(0);
  const wasHeld = useRef(false);
  const ruler = useRef<HTMLDivElement>(null);
  // The row outlives a value while a finger holds −/+, so the repeat must read the newest value, not the first one.
  const latest = useRef(adjustable);
  latest.current = adjustable;

  const clampAndRound = (value: number) => {
    const { min, max, fineStep } = latest.current;
    return roundToStep(Math.min(max, Math.max(min, value)), fineStep);
  };
  const step = (direction: number) => latest.current.onChange(clampAndRound(latest.current.value + direction * latest.current.fineStep));

  const startHold = (direction: number) => {
    wasHeld.current = false;
    window.clearTimeout(holdTimer.current);
    const repeat = () => {
      wasHeld.current = true;
      step(direction);
      holdTimer.current = window.setTimeout(repeat, HOLD_REPEAT_EVERY_MILLISECONDS);
    };
    holdTimer.current = window.setTimeout(repeat, HOLD_REPEAT_DELAY_MILLISECONDS);
  };
  const stopHold = () => window.clearTimeout(holdTimer.current);
  const stepButtonProps = (direction: number) => ({
    onPointerDown: () => startHold(direction),
    onPointerUp: stopHold,
    onPointerLeave: stopHold,
    onPointerCancel: stopHold,
    onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),
    onClick: () => {
      if (!wasHeld.current) step(direction);
      wasHeld.current = false;
    },
  });

  // An up-or-down swipe on the ruler never changes anything: it only counts once the finger has clearly gone sideways.
  const startRuler = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button, input')) return;
    const ruler = event.currentTarget;
    ruler.setPointerCapture(event.pointerId);
    const { pointerId, clientX: startX, clientY: startY } = event;
    const startValue = latest.current.value;
    let isSideways = false;
    let isIgnored = false;
    let sidewaysFromX = startX;

    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId || isIgnored) return;
      const movedX = moveEvent.clientX - startX;
      const movedY = moveEvent.clientY - startY;
      if (!isSideways) {
        if (Math.abs(movedY) >= RULER_START_PIXELS && Math.abs(movedY) > Math.abs(movedX)) isIgnored = true;
        if (Math.abs(movedX) < RULER_START_PIXELS || Math.abs(movedX) < Math.abs(movedY) * 1.5) return;
        isSideways = true;
        sidewaysFromX = moveEvent.clientX;
      }
      const dragged = moveEvent.clientX - sidewaysFromX;
      setRulerShift(dragged);
      const steps = Math.trunc(dragged / RULER_PIXELS_PER_STEP);
      const next = clampAndRound(startValue + steps * latest.current.bigStep);
      if (next !== latest.current.value) latest.current.onChange(next);
    };
    const handleEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      ruler.removeEventListener('pointermove', handleMove);
      ruler.removeEventListener('pointerup', handleEnd);
      ruler.removeEventListener('pointercancel', handleEnd);
      setRulerShift(0);
    };
    ruler.addEventListener('pointermove', handleMove);
    ruler.addEventListener('pointerup', handleEnd);
    ruler.addEventListener('pointercancel', handleEnd);
  };

  // The wheel turns the ruler like a sideways drag: up or right is more, Shift for big steps. React's wheel listener
  // can't stop the panel from scrolling, so this one is added by hand.
  useEffect(() => {
    const element = ruler.current;
    if (!element) return;
    let scrolled = 0;
    let settleTimer = 0;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const pixelsPerUnit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
      scrolled -= (event.deltaY + event.deltaX) * pixelsPerUnit;
      const steps = Math.trunc(scrolled / WHEEL_PIXELS_PER_STEP);
      setRulerShift(scrolled % (WHEEL_PIXELS_PER_STEP * 4));
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        scrolled = 0;
        setRulerShift(0);
      }, WHEEL_SETTLE_MILLISECONDS);
      if (steps === 0) return;
      scrolled -= steps * WHEEL_PIXELS_PER_STEP;
      const { value, fineStep, bigStep } = latest.current;
      const next = clampAndRound(value + steps * (event.shiftKey ? bigStep : fineStep));
      if (next !== value) latest.current.onChange(next);
    };
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', handleWheel);
      window.clearTimeout(settleTimer);
    };
  }, []);

  const commitTyped = () => {
    if (typed === null) return;
    const number = Number(typed.replace(',', '.'));
    setTyped(null);
    if (typed.trim() !== '' && Number.isFinite(number)) adjustable.onChange(clampAndRound(number));
  };

  return (
    <div className="adjust-row">
      <button className="adjust-step" aria-label={`Less ${adjustable.label}`} {...stepButtonProps(-1)}>
        −
      </button>
      <div className="adjust-ruler" ref={ruler} onPointerDown={startRuler} style={{ '--ruler-shift': `${rulerShift}px` } as CSSProperties}>
        {typed === null ? (
          <button className="adjust-value" aria-label={`${adjustable.label}: ${adjustable.text}. Type a value`} onClick={() => setTyped(String(roundToStep(adjustable.value, adjustable.fineStep)))}>
            {adjustable.text}
          </button>
        ) : (
          <input
            className="adjust-value"
            type="text"
            inputMode="decimal"
            autoFocus
            value={typed}
            aria-label={`${adjustable.label}, from ${adjustable.min} to ${adjustable.max}`}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={commitTyped}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitTyped();
              if (event.key === 'Escape') setTyped(null);
            }}
          />
        )}
      </div>
      <button className="adjust-step" aria-label={`More ${adjustable.label}`} {...stepButtonProps(1)}>
        +
      </button>
      {endButton}
    </div>
  );
}
// #endregion

// #region Helpers
function readMeasure(profile: CharacterProfile, measure: Measure): number {
  if (measure.group === 'height') return profile.heightCm;
  if (measure.group === 'torsoLegRatio') return roundToStep(profile.proportions.torsoLength / profile.proportions.legLength, measure.fineStep);
  if (measure.group === 'proportions') return profile.proportions[measure.key as keyof CharacterProfile['proportions']];
  return profile.build[measure.key as keyof CharacterProfile['build']];
}

// The torso / legs ratio keeps their combined share of the height, so the neck and head stay as they are.
function writeMeasure(profile: CharacterProfile, measure: Measure, value: number): CharacterProfile {
  if (measure.group === 'height') return { ...profile, heightCm: value };
  if (measure.group === 'torsoLegRatio') {
    const { torsoLength, legLength } = profile.proportions;
    const combined = TORSO_WEIGHT * torsoLength + LEG_WEIGHT * legLength;
    const newLeg = Math.min(LEG_LIMITS[1], Math.max(LEG_LIMITS[0], combined / (TORSO_WEIGHT * value + LEG_WEIGHT)));
    const newTorso = Math.min(TORSO_LIMITS[1], Math.max(TORSO_LIMITS[0], (combined - LEG_WEIGHT * newLeg) / TORSO_WEIGHT));
    return { ...profile, proportions: { ...profile.proportions, torsoLength: Number(newTorso.toFixed(3)), legLength: Number(newLeg.toFixed(3)) } };
  }
  if (measure.group === 'proportions') return { ...profile, proportions: { ...profile.proportions, [measure.key]: value } };
  return { ...profile, build: { ...profile.build, [measure.key]: value } };
}

function roundToStep(value: number, step: number) {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  return Number(value.toFixed(decimals));
}

function formatNumber(value: number, step: number) {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  return value.toFixed(decimals);
}
// #endregion
