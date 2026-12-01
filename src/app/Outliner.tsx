/*
 * The objects list, like the layers panel of a drawing app: the scene and the camera, then every character, prop and
 * light, each with an eye (hide), a lock and a bin (remove; undo brings it back). Holding or double-clicking a character's
 * or prop's eye shows only that one (lights stay on); doing it again brings the others back. Picking a row selects that
 * object and the card shows what it can do. "Add" adds any kind of object, and the characters saved in My characters (the
 * cross forgets one); double-clicking a row frames it on the stage.
 * A column on the left on wide screens; on phones a sheet over the stage that opens from the top bar or the card's
 * title and closes once a row is picked.
 */

// #region Setup
import { useRef, useState } from 'react';
import { Icon } from './Icon';
import { PROP_KINDS, type PropKind } from '../core/props';
import type { LightKind } from '../core/lights';
import { DEFAULT_PROFILE, type CharacterProfile } from '../core/rig';
import { randomObjectColor, type LightEntry, type SceneCharacter } from './App';
import type { PropEntry } from './Props';
// #endregion

// #region Config
export type ObjectKind = 'scene' | 'camera' | 'character' | 'prop' | 'light';

export interface ObjectRef {
  kind: ObjectKind;
  id: string;
}

const HOLD_MILLISECONDS = 500;
const LIGHT_LABELS: Record<LightKind, string> = { sun: 'Sun', spot: 'Spot', point: 'Lamp', ambient: 'Ambient' };
// #endregion

// #region Main flow
interface OutlinerProps {
  characters: SceneCharacter[];
  sceneProps: PropEntry[];
  lights: LightEntry[];
  selected: ObjectRef;
  onSelect: (object: ObjectRef) => void;
  onToggleLock: (object: ObjectRef) => void;
  onToggleHidden: (object: ObjectRef) => void;
  onToggleSolo: (object: ObjectRef) => void;
  onRemove: (object: ObjectRef) => void;
  onFocus: (object: ObjectRef) => void;
  isOpen: boolean;
  onClose: () => void;
  myCharacters: CharacterProfile[];
  onAddCharacter: (profile: CharacterProfile) => void;
  onForgetCharacter: (name: string) => void;
  onAddProp: (kind: PropKind) => void;
  onAddLight: (kind: LightKind) => void;
}

export function Outliner({ characters, sceneProps, lights, selected, onSelect, onToggleLock, onToggleHidden, onToggleSolo, onRemove, onFocus, isOpen, onClose, myCharacters, onAddCharacter, onForgetCharacter, onAddProp, onAddLight }: OutlinerProps) {
  const [isAddOpen, setIsAddOpen] = useState(false);
  const holdTimer = useRef(0);
  // A hold ends with a click when the finger lifts; that click must not hide the object again.
  const wasHeld = useRef(false);
  const isSelected = (object: ObjectRef) => object.kind === selected.kind && (object.id === selected.id || object.kind === 'scene' || object.kind === 'camera');

  // Two props of the same kind read "Chair", "Chair 2".
  const propLabels = new Map<string, string>();
  const seenKinds = new Map<string, number>();
  for (const prop of sceneProps) {
    const count = (seenKinds.get(prop.kind) ?? 0) + 1;
    seenKinds.set(prop.kind, count);
    propLabels.set(prop.id, count === 1 ? PROP_KINDS[prop.kind].label : `${PROP_KINDS[prop.kind].label} ${count}`);
  }
  const lightLabels = new Map<string, string>();
  const seenLights = new Map<string, number>();
  for (const light of lights) {
    const count = (seenLights.get(light.kind) ?? 0) + 1;
    seenLights.set(light.kind, count);
    lightLabels.set(light.id, count === 1 ? LIGHT_LABELS[light.kind] : `${LIGHT_LABELS[light.kind]} ${count}`);
  }

  const row = (object: ObjectRef, label: string, swatch: string | null, isLocked: boolean | null, isHidden = false) => (
    <div key={`${object.kind}:${object.id}`} className={`outliner-row${isSelected(object) ? ' is-selected' : ''}${isLocked ? ' is-locked' : ''}${isHidden ? ' is-hidden' : ''}`}>
      <button className="outliner-name" onClick={() => onSelect(object)} onDoubleClick={() => onFocus(object)} aria-pressed={isSelected(object)}>
        {swatch && <span className="outliner-swatch" style={{ background: swatch }} />}
        <span>{label}</span>
      </button>
      {isLocked !== null && (
        <>
          <button
            className="outliner-tool outliner-eye"
            onClick={() => {
              if (wasHeld.current) wasHeld.current = false;
              else onToggleHidden(object);
            }}
            onDoubleClick={() => onToggleSolo(object)}
            onPointerDown={() => {
              wasHeld.current = false;
              window.clearTimeout(holdTimer.current);
              holdTimer.current = window.setTimeout(() => {
                wasHeld.current = true;
                onToggleSolo(object);
              }, HOLD_MILLISECONDS);
            }}
            onPointerUp={() => window.clearTimeout(holdTimer.current)}
            onPointerLeave={() => window.clearTimeout(holdTimer.current)}
            onPointerCancel={() => window.clearTimeout(holdTimer.current)}
            onContextMenu={(event) => event.preventDefault()}
            aria-pressed={isHidden}
            aria-label={isHidden ? `Show ${label}` : `Hide ${label}`}
            title={isHidden ? `${label} is hidden. Click to show it.` : object.kind === 'light' ? `Hide ${label}` : `Hide ${label}. Double-click or hold: show only ${label}, again to show everything.`}
          >
            <Icon name={isHidden ? 'eye-off' : 'eye'} />
          </button>
          <button
            className="outliner-tool outliner-lock"
            onClick={() => onToggleLock(object)}
            aria-pressed={isLocked}
            aria-label={isLocked ? `Unlock ${label}` : `Lock ${label}`}
            title={isLocked ? `${label} is locked: it can't be clicked or moved. Click to unlock.` : `Lock ${label} so clicks and drags pass it by`}
          >
            <Icon name={isLocked ? 'lock' : 'unlock'} />
          </button>
          <button className="outliner-tool outliner-remove" onClick={() => onRemove(object)} aria-label={`Remove ${label}`} title={`Remove ${label} (undo brings it back)`}>
            <Icon name="trash" />
          </button>
        </>
      )}
    </div>
  );

  return (
    <>
      {isOpen && <div className="outliner-backdrop" onClick={onClose} />}
      <nav className={isOpen ? 'outliner is-open' : 'outliner'} aria-label="Objects">
        <div className="outliner-head">
          <strong>Objects</strong>
          <div className="menu">
            <button className="add-button" onClick={() => setIsAddOpen(!isAddOpen)} aria-expanded={isAddOpen}>
              <Icon name="plus" /> Add
            </button>
            {isAddOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setIsAddOpen(false)} />
                <div className="menu-list add-menu" onClick={() => setIsAddOpen(false)}>
                  <button onClick={() => onAddCharacter({ ...DEFAULT_PROFILE, color: randomObjectColor() })}>Mannequin</button>
                  {myCharacters.map((profile) => (
                    <span key={profile.name} className="add-saved">
                      <button onClick={() => onAddCharacter(profile)}>
                        <span className="outliner-swatch" style={{ background: profile.color }} />
                        {profile.name}
                      </button>
                      <button className="outliner-tool" onClick={() => onForgetCharacter(profile.name)} aria-label={`Forget ${profile.name}`} title={`Remove ${profile.name} from My characters`}>
                        <Icon name="close" />
                      </button>
                    </span>
                  ))}
                  <hr />
                  {(Object.keys(PROP_KINDS) as PropKind[]).map((kind) => (
                    <button key={kind} onClick={() => onAddProp(kind)}>
                      {PROP_KINDS[kind].label}
                    </button>
                  ))}
                  <hr />
                  {(Object.keys(LIGHT_LABELS) as LightKind[]).map((kind) => (
                    <button key={kind} onClick={() => onAddLight(kind)}>
                      {LIGHT_LABELS[kind]} light
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <button className="icon-button outliner-close" onClick={onClose} aria-label="Close the objects list" title="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="outliner-rows">
          {row({ kind: 'scene', id: '' }, 'Scene', null, null)}
          {row({ kind: 'camera', id: '' }, 'Camera', null, null)}
          {characters.length > 0 && <span className="outliner-group">Characters</span>}
          {characters.map((character) => row({ kind: 'character', id: character.id }, character.profile.name, character.profile.color, character.isLocked === true, character.isHidden === true))}
          {sceneProps.length > 0 && <span className="outliner-group">Props</span>}
          {sceneProps.map((prop) => row({ kind: 'prop', id: prop.id }, propLabels.get(prop.id)!, prop.color, prop.isLocked === true, prop.isHidden === true))}
          {lights.length > 0 && <span className="outliner-group">Lights</span>}
          {lights.map((light) => row({ kind: 'light', id: light.id }, lightLabels.get(light.id)!, light.color, light.isLocked === true, light.isHidden === true))}
        </div>
      </nav>
    </>
  );
}
// #endregion
