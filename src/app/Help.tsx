/*
 * The shortcut sheet: what the mouse, a finger or pencil, and the keyboard do on the stage.
 * Opened with the "?" button or the ? key. The keys themselves are handled in App.tsx (handleKey).
 */

// #region Setup
import { Icon } from './Icon';
// #endregion

// #region Config
const POINTER_ROWS: { action: string; mouse: string; touch: string }[] = [
  { action: 'Bend or move a part', mouse: 'Drag it', touch: 'Drag it with a finger or the pencil' },
  { action: 'Pose the fingers', mouse: 'Click a hand, then drag a finger', touch: 'Tap a hand, then drag a finger' },
  { action: 'Twist a part', mouse: 'Drag along the ring around it', touch: 'Drag along the ring around it' },
  { action: 'Move a character, prop or light', mouse: 'Drag the disk on the floor (or the hips, the prop, the light\'s ball); Shift keeps one direction, ⌘ or Ctrl snaps to 10 cm', touch: 'Drag the disk on the floor' },
  { action: 'Lift or lower it', mouse: 'Drag the up-down arrow beside it', touch: 'Drag the up-down arrow beside it' },
  { action: 'Point a spot or the sun', mouse: 'Drag the orange dot at the end of its ray onto the floor, a prop or a body; or "Point at…" on its card', touch: 'The same' },
  { action: 'Turn a character or prop', mouse: 'Drag along the ring on the floor; ⌘ or Ctrl snaps to 15°', touch: 'Drag along the ring on the floor' },
  { action: 'Group objects', mouse: 'Shift-, Ctrl- or ⌘-click rows in the objects list, then "Group"; select the group to move, turn, hide or lock all of it', touch: '"Pick" in the objects list, tap rows, then "Group"' },
  { action: 'Reset, copy, pin a part', mouse: 'Right-click it', touch: 'Hold it still for a moment' },
  { action: 'Make a part touch another', mouse: 'Select it, press "Touch…", pick the other part from the list or click it', touch: 'The same, or drag a hand close until the part lights up' },
  { action: 'Hold hands', mouse: 'Touch a hand to another character\'s hand', touch: 'The same' },
  { action: 'Turn the camera', mouse: 'Drag empty space, or hold Space and drag anywhere (or middle-drag, Alt-drag)', touch: 'Drag empty space, or drag the camera button' },
  { action: 'Slide the camera', mouse: 'Right-drag (Space too)', touch: 'Drag with two fingers, even over a character' },
  { action: 'Zoom', mouse: 'Scroll wheel, toward the pointer', touch: 'Pinch' },
  { action: 'Only move the camera, never the scene', mouse: 'Hold Space, or press C or the camera button (bottom left) to stay in camera mode', touch: 'Tap the camera button; or hold it with a thumb while dragging with another finger' },
  { action: 'Look closer at a part', mouse: 'Double-click it', touch: 'Double-tap it' },
  { action: 'See everyone', mouse: 'Double-click empty space', touch: 'Double-tap empty space' },
];

const KEY_ROWS: { keys: string[]; action: string }[] = [
  { keys: ['Ctrl/⌘ Z'], action: 'Undo (add Shift to redo)' },
  { keys: ['Ctrl/⌘ G'], action: 'Group the picked rows (Shift: ungroup the selected group, or take the selected object out of its group)' },
  { keys: ['F'], action: 'Focus: bring the selected part, character, prop or light to the middle (Shift F: see everyone)' },
  { keys: ['Space'], action: 'Hold for camera mode: drags only move the camera' },
  { keys: ['C'], action: 'Camera mode on or off' },
  { keys: ['W', 'A', 'S', 'D'], action: 'Tilt and turn the camera 15° around what it looks at (hold to keep turning; Shift: slide it)' },
  { keys: ['Q', 'E'], action: 'Camera back and closer' },
  { keys: ['1', '2', '3', '4'], action: 'See the character from its front, side, back, three-quarter' },
  { keys: ['R'], action: 'Reset the selected part (Shift R: the whole pose)' },
  { keys: ['M'], action: 'Copy the arm or leg of the selected part onto the other side' },
  { keys: ['X'], action: 'Flip the pose left to right' },
  { keys: ['G'], action: 'Drop to the floor' },
  { keys: ['←', '→', '↑', '↓'], action: 'Move the selected character, prop, light or group 1 cm as the camera sees it (Shift: 10 cm)' },
  { keys: ['Page Up', 'Page Down'], action: 'Lift or lower it' },
  { keys: ['P'], action: 'Pin the selected hand or foot (or both feet); pinned ones stay put while the rest moves' },
  { keys: ['N'], action: 'Next character' },
  { keys: ['L'], action: 'Lock the selected character, prop, light or group (unlock it in the objects list)' },
  { keys: ['Delete'], action: 'Remove the selected character, prop, light or group (undo brings it back)' },
  { keys: ['H'], action: 'Hide the controls for a clean view to draw from' },
  { keys: ['Esc'], action: 'Deselect' },
  { keys: ['0', '1–5', 'W'], action: 'Editing a hand: all fingers, thumb to pinky, wrist; arrows change the value, Esc leaves' },
];
// #endregion

// #region Main flow
interface HelpProps {
  isPencilOnly: boolean;
  onChangePencilOnly: (isOn: boolean) => void;
  isTrackpadSwipe: boolean;
  onChangeTrackpadSwipe: (isOn: boolean) => void;
  onClose: () => void;
  onHideControls: () => void;
}

export function Help({ isPencilOnly, onChangePencilOnly, isTrackpadSwipe, onChangeTrackpadSwipe, onClose, onHideControls }: HelpProps) {
  return (
    <div className="help-backdrop" onClick={onClose}>
      <div className="help" role="dialog" aria-label="Shortcuts" onClick={(event) => event.stopPropagation()}>
        <header>
          <strong>Shortcuts</strong>
          <button className="icon-button" onClick={onClose} aria-label="Close" title="Close">
            <Icon name="close" />
          </button>
        </header>
        <p className="hint">Dragging a hand moves the whole arm. Click or tap a hand to pose its fingers, one at a time.</p>
        <table>
          <thead>
            <tr>
              <th></th>
              <th>Mouse</th>
              <th>Finger or pencil</th>
            </tr>
          </thead>
          <tbody>
            {POINTER_ROWS.map((row) => (
              <tr key={row.action}>
                <th>{row.action}</th>
                <td>{row.mouse}</td>
                <td>{row.touch}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table>
          <tbody>
            {KEY_ROWS.map((row) => (
              <tr key={row.action}>
                <th>
                  {row.keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </th>
                <td>{row.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <label className="check">
          <input type="checkbox" checked={isPencilOnly} onChange={(event) => onChangePencilOnly(event.target.checked)} />
          Only the pencil poses; fingers just move the camera (for a tablet with a pen)
        </label>
        <label className="check">
          <input type="checkbox" checked={isTrackpadSwipe} onChange={(event) => onChangeTrackpadSwipe(event.target.checked)} />
          Trackpad: a two-finger swipe turns the camera (Shift: slides it), a pinch zooms; a mouse wheel then turns it too
        </label>
        <div className="row">
          <button onClick={onHideControls}>Hide the controls</button>
        </div>
      </div>
    </div>
  );
}
// #endregion
