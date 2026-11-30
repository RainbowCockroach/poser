/*
 * The Body card for phones. A finger scrolling a list of sliders kept catching one and changing the body, so here
 * nothing in a scrolling list changes a value: tiles only pick a measure, and the one fixed bar under them changes it
 * (− / + in fine steps, hold to repeat; the ruler in big steps, only for a mostly sideways drag; tap the number to type).
 * Tapping a body part on the stage (App) picks its measures too and shrinks the card to just the bar.
 * Computers keep the slider card in Panel.tsx.
 */

// #region Setup
import { useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { DEFAULT_PROFILE, type CharacterProfile } from '../core/rig';
import type { SceneCharacter } from './App';
import type { ReferencePicture } from './ReferenceImage';
import { ColorPicker } from './ColorPicker';
// #endregion

// #region Config
export type MeasureKey = 'heightCm' | keyof CharacterProfile['proportions'] | keyof CharacterProfile['build'];
type Group = 'height' | 'proportions' | 'build';

interface Measure {
  key: MeasureKey;
  group: Group;
  label: string;
  tileLabel: string;
  min: number;
  max: number;
  fineStep: number;
  bigStep: number;
  unit: string;
}

const MEASURES: Measure[] = [
  { key: 'heightCm', group: 'height', label: 'Height', tileLabel: 'Height', min: 50, max: 260, fineStep: 1, bigStep: 5, unit: ' cm' },
  { key: 'headsTall', group: 'proportions', label: 'Heads tall', tileLabel: 'Heads tall', min: 2, max: 9, fineStep: 0.1, bigStep: 0.5, unit: '' },
  { key: 'neckLength', group: 'proportions', label: 'Neck length', tileLabel: 'Neck', min: 0.3, max: 2, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'torsoLength', group: 'proportions', label: 'Torso length', tileLabel: 'Torso', min: 0.6, max: 1.6, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'legLength', group: 'proportions', label: 'Leg length', tileLabel: 'Legs', min: 0.6, max: 1.8, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'armLength', group: 'proportions', label: 'Arm length', tileLabel: 'Arms', min: 0.6, max: 1.6, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'shoulderWidth', group: 'proportions', label: 'Shoulder width', tileLabel: 'Shoulders', min: 0.6, max: 1.8, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'hipWidth', group: 'proportions', label: 'Hip width', tileLabel: 'Hips', min: 0.6, max: 1.8, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'handSize', group: 'proportions', label: 'Hand size', tileLabel: 'Hands', min: 0.6, max: 1.6, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'footSize', group: 'proportions', label: 'Foot size', tileLabel: 'Feet', min: 0.6, max: 1.6, fineStep: 0.01, bigStep: 0.05, unit: '×' },
  { key: 'weight', group: 'build', label: 'Weight (thin – heavy)', tileLabel: 'Weight', min: -1, max: 1, fineStep: 0.05, bigStep: 0.2, unit: '' },
  { key: 'muscle', group: 'build', label: 'Muscle', tileLabel: 'Muscle', min: 0, max: 1, fineStep: 0.05, bigStep: 0.2, unit: '' },
  { key: 'chest', group: 'build', label: 'Chest', tileLabel: 'Chest', min: 0, max: 1, fineStep: 0.05, bigStep: 0.2, unit: '' },
];

// What a tap on each part of the body offers, most likely first. Bone names come from core/rig.ts.
const BODY_PARTS: { bones: RegExp; label: string; measures: MeasureKey[] }[] = [
  { bones: /^head$/, label: 'Head', measures: ['headsTall', 'heightCm'] },
  { bones: /^neck$/, label: 'Neck', measures: ['neckLength', 'headsTall'] },
  { bones: /^(thoracic_upper|clavicle_[lr])$/, label: 'Shoulders', measures: ['shoulderWidth', 'chest', 'muscle'] },
  { bones: /^(thoracic_lower|lumbar_upper)$/, label: 'Chest and belly', measures: ['torsoLength', 'chest', 'weight'] },
  { bones: /^(lumbar_lower|pelvis)$/, label: 'Hips', measures: ['hipWidth', 'torsoLength', 'weight'] },
  { bones: /^(shoulder|elbow)_[lr]$/, label: 'Arm', measures: ['armLength', 'muscle', 'shoulderWidth'] },
  { bones: /^(wrist_[lr]|(thumb|index|middle|ring|pinky)_\d_[lr])$/, label: 'Hand', measures: ['handSize', 'armLength'] },
  { bones: /^(hip|knee)_[lr]$/, label: 'Leg', measures: ['legLength', 'hipWidth', 'weight'] },
  { bones: /^(ankle|toes)_[lr]$/, label: 'Foot', measures: ['footSize', 'legLength'] },
];

const RULER_PIXELS_PER_STEP = 24;
const RULER_START_PIXELS = 10;
const HOLD_REPEAT_DELAY_MILLISECONDS = 400;
const HOLD_REPEAT_EVERY_MILLISECONDS = 90;

type Tab = 'shape' | 'image' | 'about';

interface Adjustable {
  key: string;
  label: string;
  tileLabel: string;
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

interface TouchBodyCardProps {
  selected: SceneCharacter;
  measure: MeasureKey;
  isCompact: boolean;
  onFocusMeasure: (measure: MeasureKey, isCompact: boolean) => void;
  onClearBodyPart: () => void;
  onUpdateCharacter: (id: string, change: Partial<SceneCharacter>) => void;
  onUpdateReference: (id: string, reference: ReferencePicture | undefined) => void;
  onRemoveCharacter: (id: string) => void;
  onShareCharacter: () => void;
  onSaveToMyCharacters: () => void;
  isFrontView: boolean;
  onToggleFrontView: () => void;
}

export function TouchBodyCard(props: TouchBodyCardProps) {
  const { selected, measure, isCompact, onFocusMeasure, onUpdateCharacter, onUpdateReference } = props;
  const [tab, setTab] = useState<Tab>('shape');
  const [pictureKey, setPictureKey] = useState('opacity');
  const { profile } = selected;
  const reference = selected.reference;

  const shapeAdjustables: Adjustable[] = MEASURES.map((entry) => {
    const value = readMeasure(profile, entry);
    return {
      ...entry,
      value,
      text: formatNumber(value, entry.fineStep) + entry.unit,
      onChange: (next) => onUpdateCharacter(selected.id, { profile: writeMeasure(profile, entry, next) }),
      onReset: () => onUpdateCharacter(selected.id, { profile: writeMeasure(profile, entry, readMeasure(DEFAULT_PROFILE, entry)) }),
    };
  });

  const setReference = (change: Partial<ReferencePicture>) => onUpdateReference(selected.id, { ...reference!, ...change });
  const pictureAdjustables: Adjustable[] = reference
    ? [
        { key: 'opacity', label: 'See-through', tileLabel: 'See-through', min: 0.1, max: 1, fineStep: 0.05, bigStep: 0.1, value: reference.opacity, text: `${Math.round(reference.opacity * 100)}%`, onChange: (opacity) => setReference({ opacity }) },
        { key: 'height', label: 'Picture height', tileLabel: 'Height', min: 0.1, max: 20, fineStep: 0.01, bigStep: 0.05, value: reference.height, text: `${Math.round(reference.height * 100)} cm`, onChange: (height) => setReference({ height }), onReset: () => setReference({ height: profile.heightCm / 100 }) },
        { key: 'stretch', label: 'Picture width', tileLabel: 'Width', min: 0.5, max: 2, fineStep: 0.01, bigStep: 0.05, value: reference.stretch, text: `${reference.stretch.toFixed(2)}×`, onChange: (stretch) => setReference({ stretch }), onReset: () => setReference({ stretch: 1 }) },
        { key: 'left', label: 'Left / right', tileLabel: 'Left / right', min: -5, max: 5, fineStep: 0.005, bigStep: 0.05, value: reference.offset[0], text: `${Math.round(reference.offset[0] * 100)} cm`, onChange: (x) => setReference({ offset: [x, reference.offset[1]] }), onReset: () => setReference({ offset: [0, reference.offset[1]] }) },
        { key: 'up', label: 'Up / down', tileLabel: 'Up / down', min: -5, max: 5, fineStep: 0.005, bigStep: 0.05, value: reference.offset[1], text: `${Math.round(reference.offset[1] * 100)} cm`, onChange: (y) => setReference({ offset: [reference.offset[0], y] }), onReset: () => setReference({ offset: [reference.offset[0], 0] }) },
      ]
    : [];

  const activeShape = shapeAdjustables.find((entry) => entry.key === measure) ?? shapeAdjustables[0];

  if (isCompact) {
    return (
      <div className="touch-body">
        <div className="touch-body-compact">
          <button onClick={() => onFocusMeasure(measure, false)}>All measures ⌃</button>
        </div>
        <AdjustBar adjustable={activeShape} />
      </div>
    );
  }

  const pickReference = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (reference) URL.revokeObjectURL(reference.url);
    onUpdateReference(selected.id, { url: URL.createObjectURL(file), opacity: reference?.opacity ?? 0.6, offset: [0, 0], height: profile.heightCm / 100, stretch: 1, isAdjusting: true });
    if (!props.isFrontView) props.onToggleFrontView();
  };

  const downloadProfile = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' }));
    link.download = `${profile.name.toLowerCase().replace(/\s+/g, '-')}.oc.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const activePicture = pictureAdjustables.find((entry) => entry.key === pictureKey) ?? pictureAdjustables[0];
  return (
    <div className="touch-body">
      <div className="segmented" role="tablist">
        {(['shape', 'image', 'about'] as Tab[]).map((name) => (
          <button
            key={name}
            role="tab"
            aria-selected={tab === name}
            className={tab === name ? 'is-active' : ''}
            onClick={() => {
              setTab(name);
              if (name !== 'shape') props.onClearBodyPart();
            }}
          >
            {name === 'shape' ? 'Shape' : name === 'image' ? 'Image' : 'Name & color'}
          </button>
        ))}
      </div>

      {tab === 'shape' && (
        <>
          <div className="touch-body-scroll measure-tiles">
            {shapeAdjustables.map((entry) => (
              <button key={entry.key} className={entry.key === activeShape.key ? 'measure-tile is-active' : 'measure-tile'} aria-pressed={entry.key === activeShape.key} onClick={() => onFocusMeasure(entry.key as MeasureKey, false)}>
                <small>{entry.tileLabel}</small>
                <strong>{entry.text}</strong>
              </button>
            ))}
            <p className="hint measure-hint">Tip: tap a body part on the stage to pick what to change.</p>
          </div>
          <AdjustBar adjustable={activeShape} />
        </>
      )}

      {tab === 'image' && (
        <>
          <div className="touch-body-scroll">
            <div className="row touch-body-actions">
              {reference && (
                <button className={reference.isAdjusting ? 'is-active' : ''} aria-pressed={reference.isAdjusting} onClick={() => setReference({ isAdjusting: !reference.isAdjusting })}>
                  Placing picture: {reference.isAdjusting ? 'on' : 'off'}
                </button>
              )}
              <label className="button">
                {reference ? 'Change…' : 'Choose image'}
                <input type="file" accept="image/*" onChange={pickReference} hidden />
              </label>
              <button className={props.isFrontView ? 'is-active' : ''} aria-pressed={props.isFrontView} onClick={props.onToggleFrontView}>
                Front view
              </button>
            </div>
            {!reference && <p className="hint">A picture to shape the character against. It goes behind the character at its height; then move it with one finger and pinch to zoom.</p>}
            {reference && (
              <>
                {reference.isAdjusting && <p className="hint">One finger moves it · pinch zooms · corners resize</p>}
                <div className="measure-tiles">
                  {pictureAdjustables.map((entry) => (
                    <button key={entry.key} className={entry.key === activePicture.key ? 'measure-tile is-active' : 'measure-tile'} aria-pressed={entry.key === activePicture.key} onClick={() => setPictureKey(entry.key)}>
                      <small>{entry.tileLabel}</small>
                      <strong>{entry.text}</strong>
                    </button>
                  ))}
                </div>
                <div className="row touch-body-actions">
                  <button onClick={() => setReference({ offset: [0, 0], height: profile.heightCm / 100, stretch: 1 })}>Fit to character</button>
                  <button
                    className="danger"
                    onClick={() => {
                      URL.revokeObjectURL(reference.url);
                      onUpdateReference(selected.id, undefined);
                    }}
                  >
                    Remove picture
                  </button>
                </div>
              </>
            )}
          </div>
          {activePicture && <AdjustBar adjustable={activePicture} />}
        </>
      )}

      {tab === 'about' && (
        <div className="touch-body-scroll">
          <label className="field">
            Name
            <input value={profile.name} onChange={(event) => onUpdateCharacter(selected.id, { profile: { ...profile, name: event.target.value } })} />
          </label>
          <ColorPicker label="Color" value={profile.color} onChange={(color) => onUpdateCharacter(selected.id, { profile: { ...profile, color } })} />
          <h3>Keep or share</h3>
          <div className="row touch-body-actions">
            <button onClick={props.onSaveToMyCharacters}>Save to My characters</button>
            <button onClick={downloadProfile}>Download character</button>
            <button onClick={props.onShareCharacter}>Share link</button>
            <button className="danger" onClick={() => props.onRemoveCharacter(selected.id)}>
              Remove {profile.name}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AdjustBar({ adjustable }: { adjustable: Adjustable }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [rulerShift, setRulerShift] = useState(0);
  const holdTimer = useRef(0);
  const wasHeld = useRef(false);
  // The bar outlives a measure while a finger holds −/+, so the repeat must read the newest value, not the first one.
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

  const commitTyped = () => {
    if (typed === null) return;
    const number = Number(typed.replace(',', '.'));
    setTyped(null);
    if (typed.trim() !== '' && Number.isFinite(number)) adjustable.onChange(clampAndRound(number));
  };

  return (
    <div className="adjust-bar">
      <div className="adjust-bar-top">
        <strong>{adjustable.label}</strong>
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
        {adjustable.onReset && (
          <button className="icon-button" onClick={adjustable.onReset} aria-label={`Put ${adjustable.label} back`} title="Put it back">
            ↺
          </button>
        )}
      </div>
      <div className="adjust-bar-controls">
        <button className="adjust-step" aria-label={`Less ${adjustable.label}`} {...stepButtonProps(-1)}>
          −
        </button>
        <div className="adjust-ruler" onPointerDown={startRuler} role="presentation" style={{ backgroundPositionX: `center, ${rulerShift}px` }}>
          <span>drag sideways</span>
        </div>
        <button className="adjust-step" aria-label={`More ${adjustable.label}`} {...stepButtonProps(1)}>
          +
        </button>
      </div>
    </div>
  );
}
// #endregion

// #region Helpers
function readMeasure(profile: CharacterProfile, measure: Measure): number {
  if (measure.group === 'height') return profile.heightCm;
  if (measure.group === 'proportions') return profile.proportions[measure.key as keyof CharacterProfile['proportions']];
  return profile.build[measure.key as keyof CharacterProfile['build']];
}

function writeMeasure(profile: CharacterProfile, measure: Measure, value: number): CharacterProfile {
  if (measure.group === 'height') return { ...profile, heightCm: value };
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
