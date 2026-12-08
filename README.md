# Poser

3D posing app for drawing reference, built for a cast of original characters with very different
bodies. Segmented art mannequins with anatomical joints and real range-of-motion limits.
Runs in the browser on desktop and phones: https://rainbowcockroach.github.io/poser/

```sh
npm install
npm run dev     # open the printed localhost URL
npm test        # rig and joint checks
npm run build   # static site in dist/, ready for GitHub Pages
npm run poser -- help   # CLI for agents: render, touch, check, pose (see AGENTS.md)
```

- Characters: `characters/*.oc.json` load at startup. Share them, or open one with "Import".
- Scenes: the scene and the camera are kept in the browser as you work, so a reload or a later visit opens where
  you left off; "Reset" starts over (undo brings the old one back). Export > File writes one file with the scene,
  My poses and My characters; "Import" brings them all back, here or in another browser. It replaces the scene
  (undo brings yours back) but never a kept pose or character: one with a taken name is added as "Name (2)".
- My characters: "Save to My characters" (Body) keeps a character in the browser; add it again from "Add".
- Export > Link: one link opens the whole scene (or one character, from Body) on a friend's phone or computer.
  Everything is inside the link after `#`, so nothing is uploaded.
- Layout: the ☰ menu resets, imports and exports. The objects list on the left (on phones a sheet opened from the
  layers button or the card's title) has the scene, the camera and every character, prop and light, each with
  show/hide, lock and remove; "Add" adds any of them. Actions are icon buttons with a short word under each. The card
  on the right shows what the selected object can do (a character has Pose, Presets and Model tabs).
- Posing: drag a body part to bend it; drag a hand or foot to move the whole limb; drag the hips to move
  the character ("Pin feet" keeps the feet planted). Undo with Ctrl/Cmd+Z.
- Handles: a ring to twist the selected part and a ring on the floor to turn the character; pinned hands and
  feet are tinted orange. Right-click (or hold a finger) on a part to reset it, copy it to the other side or pin a hand or foot.
- Dragging a hand moves the arm (fingers never bend by accident); a small foot is grabbed whole too. Sliders use
  plain words ("Arm out to the side").
- Hand editing: tap or click a hand to close in on it. The rest of the body fades; drag a finger to bend it, or pick
  a finger and a motion and use the ruler. Hand shapes, "Copy to other hand", and "Save shape…" (kept in Presets ›
  Hands › My hand shapes, downloadable as a `poser.hand/1` file).
- Shaping: "Shape the body" in the Model tab opens the shaping mode on phones and computers alike. Only that
  character shows, standing flat and facing you, next to a height ruler; pick a measure (on phones also by tapping
  the body) and change it with − / +, the ruler (drag it, or turn the mouse wheel over it) or the arrow keys. "Picture" places a reference picture over it.
- Shortcuts: the "?" button lists them (F look closer, 1–4 views, R reset, M mirror, X flip, G drop to floor,
  H hide the controls). Middle-drag or Alt-drag turns the camera even on top of a character.
- Pictures: poses, hand shapes, lenses and light presets are tiles drawn on the selected character.
- Poses: presets in `poses/*.pose.json`, plus "My poses" saved in the browser and shareable as `.pose.json`.
- Hands: one tap for a fist, point, peace sign, grip or pinch, on one hand or both, plus your own saved shapes.
- Touch: press "Touch…" (card or right-click menu) and pick both parts from the lists, on any character, or click
  the part to touch on the stage. Or drag a hand close to a body part until it lights up and let go.
- A hand touching another character's hand holds it: both reach, palms meet and the fingers close (CLI: `hold`).
- Lock any object with its lock in the list (or L) so clicks and drags pass it by; it stays listed and can be
  unlocked or removed there. Remove the selected object with Delete or its card; undo brings it back.
- Lights are free objects: drag a light's ball to move it, its arrow to lift it, and the orange dot at the end of a
  spot's or sun's ray over the floor, a prop or a body to point it there. Its card also has "Point at…" (click
  anything on the stage), "From my view" (the light jumps to the camera), "Look through" and exact numbers;
  "Show on stage" brings an off-screen light into view.
- Groups: Shift-, Ctrl- or ⌘-click rows in the objects list (or "Pick" on phones), then "Group" (Ctrl/⌘ G). The group
  is a folder in the list with its own eye and lock; selected, it gets one move handle to slide, lift and turn all of
  it. Pick a group with other rows to add them to it; "Ungroup" (Ctrl/⌘ Shift G) keeps the objects. CLI: `group`.
- The eye in the objects list hides an object (a hidden light is off). Focus (card button, F, or double-click a row)
  brings the selected object to the middle of the view.
- Camera: "Fisheye" bends the picture like a fisheye lens (strongest up close); its angle slider goes from a mild
  100° to a strong 160° corner to corner. Saved images and CLI renders (`render --fisheye`, `--fisheye-angle 120`,
  `camera --fisheye`) keep it.
- Touch: put a hand on a knee or a foot (the body bends over if it has to), a chest on someone's back; "Fix overlaps" pulls limbs out of bodies.
- Props: basic shapes (cube, cylinder, sphere, cone, pyramid, triangle, ramp, dome) to build furniture from; drag, stretch and stack them, sit or stand on them.
- Camera: pick a lens (wide 24 mm to portrait 85 mm; the characters keep their size) and save views to come back to.
- Lights: presets or your own sun, spot, lamp and sky lights with shadows; spots and lamps dim with distance like
  real ones; saved in the scene.
- Export > Image: PNG of the current view, up to 4× sharper, optionally with a transparent background.
- Agents: `node src/cli/poser.ts` renders scenes to PNG and edits them; also an MCP server (`.mcp.json`).
- Deploy: pushing to `main` tests, builds and publishes to GitHub Pages (`.github/workflows/pages.yml`).
- Spec and roadmap: `docs/SPEC.md`. For AI agents: `AGENTS.md`.
