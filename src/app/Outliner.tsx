/*
 * The objects list, like the layers panel of a drawing app: the scene and the camera, then the groups (folders with
 * their members inside), then every other character, prop and light, each with an eye (hide), a lock and a bin
 * (remove; undo brings it back). A group's eye and lock cover its members without changing their own. Holding or
 * double-clicking a character's, prop's or group's eye shows only that one (lights stay on); doing it again brings the
 * others back. Picking a row selects that object and the card shows what it can do. Shift-, Ctrl- or ⌘-click (or
 * "Pick" on phones) picks several rows; "Group" puts them in a group, or adds them to a group that is picked too.
 * "Add" opens the add menu (AddMenu.tsx); double-clicking a row frames it on the stage.
 * A column on the left on wide screens; on phones a sheet over the stage that opens from the top bar or the card's
 * title and closes once a row is picked.
 */

// #region Setup
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { AddMenu } from './AddMenu';
import { PROP_KINDS, type PropKind } from '../core/props';
import type { LightKind } from '../core/lights';
import type { CharacterProfile } from '../core/rig';
import type { GroupEntry, LightEntry, SceneCharacter } from './App';
import type { PropEntry } from './Props';
// #endregion

// #region Config
export type ObjectKind = 'scene' | 'camera' | 'character' | 'prop' | 'light' | 'group';

export interface ObjectRef {
  kind: ObjectKind;
  id: string;
}

const HOLD_MILLISECONDS = 500;
const LIGHT_LABELS: Record<LightKind, string> = { sun: 'Sun', spot: 'Spot', lamp: 'Lamp', sky: 'Sky' };
// #endregion

// #region Main flow
interface OutlinerProps {
  characters: SceneCharacter[];
  sceneProps: PropEntry[];
  lights: LightEntry[];
  groups: GroupEntry[];
  selected: ObjectRef;
  picked: ObjectRef[];
  onChangePicked: (objects: ObjectRef[]) => void;
  onGroup: (objects: ObjectRef[]) => void;
  onSelect: (object: ObjectRef) => void;
  onToggleLock: (object: ObjectRef, isOwnFlagOnly?: boolean) => void;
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

export function Outliner({ characters, sceneProps, lights, groups, selected, picked, onChangePicked, onGroup, onSelect, onToggleLock, onToggleHidden, onToggleSolo, onRemove, onFocus, isOpen, onClose, myCharacters, onAddCharacter, onForgetCharacter, onAddProp, onAddLight }: OutlinerProps) {
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isPickMode, setIsPickMode] = useState(false);
  // Grouping (Ctrl/⌘ G) or Esc empties the picks from outside; then picking is over.
  const hasNoPicks = picked.length === 0;
  useEffect(() => {
    if (hasNoPicks) setIsPickMode(false);
  }, [hasNoPicks]);
  const [closedGroupIds, setClosedGroupIds] = useState<Set<string>>(() => new Set());
  const holdTimer = useRef(0);
  // A hold ends with a click when the finger lifts; that click must not hide the object again.
  const wasHeld = useRef(false);
  const isSelected = (object: ObjectRef) => object.kind === selected.kind && (object.id === selected.id || object.kind === 'scene' || object.kind === 'camera');
  const isPicked = (object: ObjectRef) => picked.some((entry) => entry.kind === object.kind && entry.id === object.id);
  const isPicking = isPickMode || picked.length > 0;
  // The sky has no place in the scene, so it can't move with a group.
  const canPick = (object: ObjectRef) => object.kind !== 'scene' && object.kind !== 'camera' && !(object.kind === 'light' && lights.find((light) => light.id === object.id)?.kind === 'sky');
  const stopPicking = () => {
    setIsPickMode(false);
    onChangePicked([]);
  };
  // Like a file manager: the first Shift- or ⌘-click picks the selected row along with the clicked one.
  const pick = (object: ObjectRef) => {
    if (!canPick(object)) return;
    if (isPicked(object)) return onChangePicked(picked.filter((entry) => entry.kind !== object.kind || entry.id !== object.id));
    const seed = picked.length === 0 && !isPickMode && selected.id && canPick(selected) && !isSelected(object) ? [selected] : [];
    onChangePicked([...picked, ...seed, object]);
  };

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

  const row = (object: ObjectRef, label: string, swatch: string | null, isLocked: boolean | null, isHidden = false, isMember = false) => (
    <div
      key={`${object.kind}:${object.id}`}
      className={['outliner-row', isSelected(object) && 'is-selected', isLocked && 'is-locked', isHidden && 'is-hidden', isMember && 'is-member', isPicked(object) && 'is-picked'].filter(Boolean).join(' ')}
    >
      {object.kind === 'group' && (
        <button
          className="outliner-tool outliner-fold"
          onClick={() => setClosedGroupIds((current) => (current.has(object.id) ? new Set([...current].filter((id) => id !== object.id)) : new Set([...current, object.id])))}
          aria-expanded={!closedGroupIds.has(object.id)}
          aria-label={closedGroupIds.has(object.id) ? `Open ${label}` : `Fold ${label}`}
        >
          <Icon name={closedGroupIds.has(object.id) ? 'chevron-right' : 'chevron-down'} />
        </button>
      )}
      <button
        className="outliner-name"
        onClick={(event) => {
          if (isPicking || event.shiftKey || event.metaKey || event.ctrlKey) return pick(object);
          onSelect(object);
        }}
        onDoubleClick={() => !isPicking && onFocus(object)}
        aria-pressed={isPicking ? isPicked(object) : isSelected(object)}
      >
        {isPicking && canPick(object) && <span className="outliner-check">{isPicked(object) && <Icon name="check" />}</span>}
        {object.kind === 'group' && <Icon name="folder" />}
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
            onClick={() => onToggleLock(object, true)}
            aria-pressed={isLocked}
            aria-label={isLocked ? `Unlock ${label}` : `Lock ${label}`}
            title={isLocked ? `${label} is locked: it can't be clicked or moved. Click to unlock.` : `Lock ${label} so clicks and drags pass it by`}
          >
            <Icon name={isLocked ? 'lock' : 'unlock'} />
          </button>
          <button
            className="outliner-tool outliner-remove"
            onClick={() => onRemove(object)}
            aria-label={`Remove ${label}`}
            title={object.kind === 'group' ? `Remove ${label} and everything in it (undo brings it back; "Ungroup" in its card keeps them)` : `Remove ${label} (undo brings it back)`}
          >
            <Icon name="trash" />
          </button>
        </>
      )}
    </div>
  );

  const characterRow = (isMember: boolean) => (character: SceneCharacter) =>
    row({ kind: 'character', id: character.id }, character.profile.name, character.profile.color, character.isLocked === true, character.isHidden === true, isMember);
  const propRow = (isMember: boolean) => (prop: PropEntry) => row({ kind: 'prop', id: prop.id }, propLabels.get(prop.id)!, prop.color, prop.isLocked === true, prop.isHidden === true, isMember);
  const lightRow = (isMember: boolean) => (light: LightEntry) => row({ kind: 'light', id: light.id }, lightLabels.get(light.id)!, light.color, light.isLocked === true, light.isHidden === true, isMember);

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
              <AddMenu
                myCharacters={myCharacters}
                onAddCharacter={onAddCharacter}
                onForgetCharacter={onForgetCharacter}
                onAddProp={onAddProp}
                onAddLight={onAddLight}
                onClose={() => setIsAddOpen(false)}
              />
            )}
          </div>
          <button
            className={isPicking ? 'outliner-pick is-active' : 'outliner-pick'}
            onClick={() => (isPicking ? stopPicking() : setIsPickMode(true))}
            aria-pressed={isPicking}
            title="Pick several objects to group them (or Shift-, Ctrl- or ⌘-click rows)"
          >
            Pick
          </button>
          <button className="icon-button outliner-close" onClick={onClose} aria-label="Close the objects list" title="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="outliner-rows">
          {row({ kind: 'scene', id: '' }, 'Scene', null, null)}
          {row({ kind: 'camera', id: '' }, 'Camera', null, null)}
          {groups.length > 0 && <span className="outliner-group">Groups</span>}
          {groups.map((group) => (
            <div key={group.id} className={group.isHidden ? 'outliner-folder is-hidden' : 'outliner-folder'}>
              {row({ kind: 'group', id: group.id }, group.name, null, group.isLocked === true, group.isHidden === true)}
              {!closedGroupIds.has(group.id) && (
                <>
                  {characters.filter((character) => character.groupId === group.id).map(characterRow(true))}
                  {sceneProps.filter((prop) => prop.groupId === group.id).map(propRow(true))}
                  {lights.filter((light) => light.groupId === group.id).map(lightRow(true))}
                </>
              )}
            </div>
          ))}
          {characters.some((character) => !character.groupId) && <span className="outliner-group">Characters</span>}
          {characters.filter((character) => !character.groupId).map(characterRow(false))}
          {sceneProps.some((prop) => !prop.groupId) && <span className="outliner-group">Props</span>}
          {sceneProps.filter((prop) => !prop.groupId).map(propRow(false))}
          {lights.some((light) => !light.groupId) && <span className="outliner-group">Lights</span>}
          {lights.filter((light) => !light.groupId).map(lightRow(false))}
        </div>
        {isPicking && (
          <div className="outliner-picks">
            <span>{picked.length === 0 ? 'Pick rows to group' : `${picked.length} picked`}</span>
            <button
              className="is-active"
              disabled={picked.length === 0}
              onClick={() => {
                onGroup(picked);
                setIsPickMode(false);
              }}
              title="Put the picked objects in a new group, or add them to a picked group (Ctrl/⌘ G)"
            >
              Group
            </button>
            <button onClick={stopPicking}>Cancel</button>
          </div>
        )}
      </nav>
    </>
  );
}
// #endregion
