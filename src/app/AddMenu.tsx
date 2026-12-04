/*
 * The "+ Add" menu of the objects list: folders that open into picture tiles, like "Objects › Basic shapes › Cube".
 * A breadcrumb leads back up, and the search box finds an item in any folder (Enter adds the first match).
 * It reopens in the folder it was left in, so adding a few shapes in a row is one click each.
 * A panel beside the list on wide screens, a sheet from the bottom on phones. To offer a new kind of object, add an
 * entry to the tree in AddMenu below (and a picture to PICTURES); folders can hold folders.
 */

// #region Setup
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { THUMBNAIL_PIXELS, useThumbnail } from './Thumbnail';
import { PROP_KINDS, type PropKind } from '../core/props';
import { DEFAULT_LIGHTS, type LightKind } from '../core/lights';
import { DEFAULT_PROFILE, type CharacterProfile } from '../core/rig';
import { randomObjectColor } from './App';
// #endregion

// #region Config
interface AddFolder {
  kind: 'folder';
  id: string;
  label: string;
  picture: ReactNode;
  entries: AddEntry[];
}

interface AddItem {
  kind: 'item';
  id: string;
  label: string;
  picture: ReactNode;
  onAdd: () => void;
  onForget?: () => void;
}

type AddEntry = AddFolder | AddItem;

const BASIC_SHAPES: PropKind[] = ['box', 'cylinder', 'sphere', 'cone', 'pyramid', 'prism', 'ramp', 'dome'];
const LIGHTS: { kind: LightKind; label: string }[] = [
  { kind: 'sun', label: 'Sun' },
  { kind: 'spot', label: 'Spot' },
  { kind: 'point', label: 'Lamp' },
  { kind: 'ambient', label: 'Ambient' },
];
const THUMBNAIL_BACKGROUND = '#eef0f5';

// Drawn on a 48-unit grid as seen from the front right and above; the face classes shade them in styles.css.
const PICTURES: Record<string, ReactNode> = {
  box: (
    <>
      <path className="face-top" d="M20.8 5.6 5.9 14.6 27.2 20.9 42.1 11.9Z" />
      <path className="face-left" d="M5.9 38.1 27.2 44.4 27.2 20.9 5.9 14.6Z" />
      <path className="face-right" d="M27.2 44.4 42.1 35.4 42.1 11.9 27.2 20.9Z" />
    </>
  ),
  cylinder: (
    <>
      <path className="face-left" d="M11 13.2V36.8A13 5.5 0 0 0 37 36.8V13.2Z" />
      <ellipse className="face-top" cx="24" cy="13.2" rx="13" ry="5.5" />
    </>
  ),
  sphere: (
    <>
      <circle className="face-right" cx="24" cy="25" r="14" />
      <path className="face-top" d="M10 25A14 14 0 0 1 38 25A14 5.5 0 0 1 10 25Z" />
    </>
  ),
  cone: <path className="face-left" d="M11 36.8A13 5.5 0 0 0 37 36.8L24 7Z" />,
  pyramid: (
    <>
      <path className="face-left" d="M5.9 38.1 27.2 44.4 24 8Z" />
      <path className="face-right" d="M27.2 44.4 42.1 35.4 24 8Z" />
    </>
  ),
  prism: (
    <>
      <path className="face-left" d="M5.9 38.1 27.2 44.4 16.5 17.7Z" />
      <path className="face-top" d="M27.2 44.4 42.1 35.4 31.5 8.7 16.5 17.7Z" />
    </>
  ),
  ramp: (
    <>
      <path className="face-top" d="M5.9 38.1 27.2 44.4 42.1 11.9 20.8 5.6Z" />
      <path className="face-right" d="M27.2 44.4 42.1 35.4 42.1 11.9Z" />
    </>
  ),
  dome: (
    <>
      <path className="face-right" d="M11 34A13 13 0 0 1 37 34A13 5.5 0 0 1 11 34Z" />
      <path className="face-top" d="M11 34A13 13 0 0 1 37 34A13 3 0 0 0 11 34Z" />
    </>
  ),
  sun: (
    <>
      <circle className="face-light" cx="24" cy="24" r="8" />
      <path className="ray" d="M24 6v6M24 36v6M6 24h6M36 24h6M11.3 11.3l4.2 4.2M32.5 32.5l4.2 4.2M11.3 36.7l4.2-4.2M32.5 15.5l4.2-4.2" />
    </>
  ),
  spot: (
    <>
      <path className="face-glow" d="M19 17 7 42h30L27 17Z" />
      <path className="face-right" d="M17 6h14l-3 11H20Z" />
    </>
  ),
  point: (
    <>
      <path className="face-light" d="M24 7a12 12 0 0 0-7 21.7V33h14v-4.3A12 12 0 0 0 24 7Z" />
      <path className="face-right" d="M18 33h12v4a3 3 0 0 1-3 3h-6a3 3 0 0 1-3-3Z" />
    </>
  ),
  ambient: (
    <>
      <path className="face-light" d="M8 26a16 16 0 0 1 32 0Z" />
      <path className="face-left" d="M8 26h32a16 16 0 0 1-32 0Z" />
    </>
  ),
};

// The folder a closed menu reopens in, for this visit.
let lastPath: string[] = [];
// #endregion

// #region Main flow
interface AddMenuProps {
  myCharacters: CharacterProfile[];
  onAddCharacter: (profile: CharacterProfile) => void;
  onForgetCharacter: (name: string) => void;
  onAddProp: (kind: PropKind) => void;
  onAddLight: (kind: LightKind) => void;
  onClose: () => void;
}

export function AddMenu({ myCharacters, onAddCharacter, onForgetCharacter, onAddProp, onAddLight, onClose }: AddMenuProps) {
  const [path, setPath] = useState(lastPath);
  const [query, setQuery] = useState('');
  const searchBox = useRef<HTMLInputElement>(null);

  const root: AddFolder = {
    kind: 'folder',
    id: 'root',
    label: 'Add',
    picture: null,
    entries: [
      {
        kind: 'folder',
        id: 'characters',
        label: 'Characters',
        picture: <CharacterPicture profile={DEFAULT_PROFILE} />,
        entries: [
          { kind: 'item', id: 'mannequin', label: 'Mannequin', picture: <CharacterPicture profile={DEFAULT_PROFILE} />, onAdd: () => onAddCharacter({ ...DEFAULT_PROFILE, color: randomObjectColor() }) },
          ...myCharacters.map((profile): AddItem => ({
            kind: 'item',
            id: `saved:${profile.name}`,
            label: profile.name,
            picture: <CharacterPicture profile={profile} />,
            onAdd: () => onAddCharacter(profile),
            onForget: () => onForgetCharacter(profile.name),
          })),
        ],
      },
      {
        kind: 'folder',
        id: 'objects',
        label: 'Objects',
        picture: <ShapePicture name="box" />,
        entries: [
          {
            kind: 'folder',
            id: 'basic',
            label: 'Basic shapes',
            picture: <ShapePicture name="cone" />,
            entries: BASIC_SHAPES.map((kind): AddItem => ({ kind: 'item', id: kind, label: PROP_KINDS[kind].label, picture: <ShapePicture name={kind} />, onAdd: () => onAddProp(kind) })),
          },
        ],
      },
      {
        kind: 'folder',
        id: 'lights',
        label: 'Lights',
        picture: <ShapePicture name="sun" />,
        entries: LIGHTS.map(({ kind, label }): AddItem => ({ kind: 'item', id: kind, label, picture: <ShapePicture name={kind} />, onAdd: () => onAddLight(kind) })),
      },
    ],
  };

  // A saved folder that is gone (say the last saved character was forgotten) leaves the path where it stops.
  const trail: AddFolder[] = [root];
  for (const id of path) {
    const next = trail[trail.length - 1].entries.find((entry): entry is AddFolder => entry.kind === 'folder' && entry.id === id);
    if (!next) break;
    trail.push(next);
  }
  const folder = trail[trail.length - 1];

  const words = query.trim().toLowerCase();
  const matches: { item: AddItem; where: string }[] = [];
  const collect = (entries: AddEntry[], where: string) => {
    for (const entry of entries) {
      if (entry.kind === 'folder') collect(entry.entries, where ? `${where} › ${entry.label}` : entry.label);
      else if (`${entry.label} ${where}`.toLowerCase().includes(words)) matches.push({ item: entry, where });
    }
  };
  if (words) collect(root.entries, '');

  const openPath = (next: string[]) => {
    lastPath = next;
    setPath(next);
  };
  const add = (item: AddItem) => {
    item.onAdd();
    onClose();
  };

  // Only a mouse and keyboard get the search box focused: on a phone it would pop the keyboard over the tiles.
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) searchBox.current?.focus();
  }, []);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (query) setQuery('');
      else if (trail.length > 1) openPath(trail.slice(1, -1).map((entry) => entry.id));
      else onClose();
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  });

  const folders = folder.entries.filter((entry): entry is AddFolder => entry.kind === 'folder');
  const items = words ? matches.map((match) => match.item) : folder.entries.filter((entry): entry is AddItem => entry.kind === 'item');

  return (
    <>
      <div className="menu-backdrop add-backdrop" onClick={onClose} />
      <div className="add-panel" role="dialog" aria-label="Add to the scene">
        <div className="add-panel-head">
          <button
            className="add-back"
            onClick={() => (words ? setQuery('') : openPath(trail.slice(1, -1).map((entry) => entry.id)))}
            disabled={!words && trail.length === 1}
            aria-label="Back"
            title="Back (Esc)"
          >
            <Icon name="chevron-left" />
          </button>
          <nav className="add-crumbs" aria-label="Folders">
            {words ? (
              <span>Search</span>
            ) : (
              trail.map((entry, index) => (
                <span key={entry.id} className="add-crumb">
                  {index > 0 && <span className="add-crumb-gap">›</span>}
                  <button onClick={() => openPath(trail.slice(1, index + 1).map((step) => step.id))} aria-current={index === trail.length - 1 ? 'page' : undefined}>
                    {entry.label}
                  </button>
                </span>
              ))
            )}
          </nav>
          <button className="add-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="close" />
          </button>
        </div>

        <label className="add-search">
          <Icon name="search" />
          <input
            ref={searchBox}
            type="search"
            placeholder="Search everything"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && matches.length > 0) add(matches[0].item);
            }}
          />
        </label>

        <div className="add-body">
          {!words &&
            folders.map((entry) => {
              const inside: string[] = [];
              const list = (entries: AddEntry[]) => entries.forEach((child) => (child.kind === 'folder' ? list(child.entries) : inside.push(child.label)));
              list(entry.entries);
              return (
                <button key={entry.id} className="add-folder" onClick={() => openPath([...trail.slice(1).map((step) => step.id), entry.id])}>
                  <span className="add-picture">{entry.picture}</span>
                  <span className="add-folder-text">
                    <strong>{entry.label}</strong>
                    <span>{inside.length > 3 ? `${inside.slice(0, 3).join(', ')} and ${inside.length - 3} more` : inside.join(', ')}</span>
                  </span>
                  <Icon name="chevron-right" />
                </button>
              );
            })}
          {words && matches.length === 0 && <p className="hint">Nothing called “{query.trim()}”.</p>}
          {items.length > 0 && (
            <div className="add-tiles">
              {items.map((item) => (
                <span key={item.id} className="add-tile-wrap">
                  <button className="add-tile" onClick={() => add(item)} title={words ? `${matches.find((match) => match.item === item)?.where} › ${item.label}` : `Add ${item.label.toLowerCase()}`}>
                    <span className="add-picture">{item.picture}</span>
                    <span className="add-tile-label">{item.label}</span>
                  </button>
                  {item.onForget && (
                    <button className="add-tile-forget" onClick={item.onForget} aria-label={`Forget ${item.label}`} title={`Remove ${item.label} from My characters`}>
                      <Icon name="close" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
// #endregion

// #region Helpers
function ShapePicture({ name }: { name: string }) {
  return (
    <svg className="shape-picture" viewBox="0 0 48 48" aria-hidden="true">
      {PICTURES[name]}
    </svg>
  );
}

// The character standing at rest, drawn by the thumbnail workers; its label stands in until the picture arrives.
function CharacterPicture({ profile }: { profile: CharacterProfile }) {
  const url = useThumbnail({ profile, pose: { joints: {} }, lights: DEFAULT_LIGHTS, background: THUMBNAIL_BACKGROUND, view: 'front', size: THUMBNAIL_PIXELS });
  return url ? <img src={url} alt="" draggable={false} /> : null;
}
// #endregion
