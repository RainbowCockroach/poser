# Working with Poser as an AI agent

Poser scenes and characters are plain JSON. Edit them by hand, or with the `poser` CLI / MCP server below,
then look at the result with `render` (or open the file in the app: `npm run dev`, "Import" in the ☰ menu).

## CLI and MCP server

Needs Node 22.18+ (it runs the TypeScript directly). `scenes/sample.scene.json` is a scene to start from.

```sh
node src/cli/poser.ts help                                     # every command and argument
node src/cli/poser.ts render scenes/sample.scene.json --view front --out front.png
node src/cli/poser.ts render scenes/sample.scene.json --focus hand_r --character Bush   # close-up of one part
node src/cli/poser.ts hand   scenes/sample.scene.json Potat fist --hand r               # whole hand shape
node src/cli/poser.ts prop   scenes/sample.scene.json box --x 0.5 --z 0.2 --size 0.45,0.45,0.45   # a seat; then pose Bush "Sit on a chair"
node src/cli/poser.ts camera scenes/sample.scene.json --position 1.5,0.5,2 --look-at 0,0.9,0 --lens 24 --name "low"
node src/cli/poser.ts light  scenes/sample.scene.json spot --add --position 0,3.2,0.3 --point-at 0,0,0.3 --cone 22
node src/cli/poser.ts light  scenes/sample.scene.json Sun --turn 120 --tilt -15      # low evening sun
node src/cli/poser.ts render scenes/sample.scene.json --view low          # or --view three-quarter --lens 85
node src/cli/poser.ts pose   scenes/sample.scene.json Bush "Sit on a chair"
node src/cli/poser.ts touch  scenes/sample.scene.json Potat hand_r head --target Bush
node src/cli/poser.ts hold   scenes/sample.scene.json Potat Bush        # both reach, palms meet, fingers close
node src/cli/poser.ts check  scenes/sample.scene.json          # body parts sinking into each other
node src/cli/poser.ts separate scenes/sample.scene.json Potat  # push them back out
node src/cli/poser.ts group  scenes/sample.scene.json "Pair" --join Bush,Potat,prop:0   # make a group
node src/cli/poser.ts group  scenes/sample.scene.json "Pair" --turn 90 --move 0,0,0.5   # turn and slide all of it
node src/cli/poser.ts link   scenes/sample.scene.json          # a link that opens the scene in the app
```

Commands that change a scene overwrite the file unless `--out` is given. `render` uses the scene's saved camera when
it has one (the angle the app was left at when the scene was saved or shared), else `three-quarter`. Characters are named by
`profile.name` or by their number in the scene (first is 0). `render` views: `front`, `three-quarter`,
`side` (from the character's left), `back`, `top`. The render is a ray-traced stand-in for the app's
look (same shapes, lights and shadows), about 1–2 s at the default 1200×900.

The same commands are MCP tools (`render` returns the image): `.mcp.json` registers `node src/cli/poser.ts mcp`
for Claude Code in this repo. A good loop: change the pose, `render`, look, `check`, adjust.

Hand shapes for `hand`: `relaxed`, `fist`, `flat`, `spread`, `point`, `peace`, `grip`, `pinch`, or a `.hand.json`
file saved in the app (`{ "format": "poser.hand/1", "name": "...", "fingers": { "index": { "base_flexion": 40 } } }`,
left-hand terms that mean the same on the right) (`--hand l|r|both`, default both). They set only the finger and thumb controls; `HAND_SHAPES` in `src/core/hands.ts` has the angles.

Body parts for `touch`, `check` and `render --focus`: `head`, `neck`, `chest`, `belly`, `hips`, and per side (`_l`/`_r`)
`shoulder`, `upper_arm`, `elbow`, `forearm`, `hand`, `thigh`, `knee`, `shin`, `foot`. `touch` bends the
limb that owns the part (a torso part slides the whole character over the floor instead) and keeps the
rest of the limb out of the body; when an arm or the head can't reach, it bends over at the hips with the
feet kept in place (a standing hand reaches its own foot); `--side front|back|left|right` picks a side of the target part in its
own frame (the front of a seated thigh faces up). If a target is out of reach it gets as close as the
joint limits allow and says how far is left; move the character closer and run it again.

## Coordinates

Meters. Y is up, the ground is y = 0. A character at rest faces +Z; its left side is +X.
Rest pose: standing, arms hanging, palms facing the thighs, thumbs forward. Every angle 0 = rest.

## Character file (`characters/*.oc.json`)

```json
{
  "format": "poser.character/1",
  "name": "Bush",
  "heightCm": 110,
  "color": "#8fc48a",
  "proportions": { "headsTall": 3.6, "neckLength": 0.6, "torsoLength": 1, "legLength": 0.85, "armLength": 0.85,
                   "handSize": 0.9, "footSize": 0.9, "shoulderWidth": 0.9, "hipWidth": 1 },
  "build": { "weight": 0.1, "muscle": 0, "chest": 0 }
}
```

Multipliers are relative to a realistic adult (1 = average). `weight` is −1 (thin) to 1 (heavy). Hands follow the
height (about 11% of it, `handSize` 1), not the head, so a chibi or a child gets real-sized hands; at 5.5 heads and
below they turn into a toddler's, a little bigger and wider.

## Scene file (`*.scene.json`)

```json
{
  "format": "poser.scene/1",
  "characters": [
    { "profile": { "...": "a character file, inline" },
      "pose": { "position": [0, 0, 0],
                "joints": { "pelvis": { "turn": 90 }, "elbow_l": { "flexion": 90 }, "knee_r": { "flexion": 45 } } } }
  ],
  "lights": [
    { "kind": "sky", "color": "#ffffff", "groundColor": "#b9a99a", "brightness": 1.2 },
    { "kind": "spot", "color": "#fff4e5", "brightness": 4, "position": [0, 3.2, 0.3], "turn": 0, "tilt": -90, "shadows": true,
      "reach": 10, "cone": 22, "softness": 0.4 }
  ],
  "background": "#eef0f5"
}
```

`position` moves the whole character (x/z on the floor, y up). `"locked": true` on a character entry means the app
won't let it be clicked or moved until it is unlocked (props and lights take `"locked": true` too; `"hidden": true` on any of them leaves it out of the picture, a hidden
light is off); `hold` and `touch` targets still work on it, and `hold` leaves it still.

Camera (optional): `"camera": { "position": [1.5, 0.5, 2], "target": [0, 0.9, 0], "lensMm": 24 }` (add `"fisheye": true`
for a fisheye picture, and `"fisheyeDegrees": 100`–`160` corner to corner for a milder or stronger bend, 150 if left out;
`render --fisheye` or `--fisheye-angle 120` does it for one render) is the view the app
opens with; `"views"` is a list of the same with a `"name"`. `lensMm` is a full-frame lens (24 wide, 50 normal,
85 portrait); wide lenses exaggerate depth, which artists use for dramatic poses.

Props (optional `props` list): `{ "kind": "box", "position": [0.5, 0, 0.2], "turn": 0, "size": [0.45, 0.45, 0.45], "color": "#c9b79c" }`.
`kind` is a basic shape: `box` (a cube), `cylinder`, `sphere`, `cone`, `pyramid`, `prism` (a triangle, ridge front to
back), `ramp` (high end at the back) or `dome`; build furniture from several (a cube for a seat, a thin wide one for a
wall). An unknown kind opens as a box. `size` is width, height, depth in meters, the box the shape fills; `turn` is
degrees like a character's. A prop faces +Z, so a ramp's high end is on its −Z side. `drop` and `pose` land a character on a prop top that is at most 25 cm above its lowest point,
so put the seat under the character first, then apply a sitting pose. `PROP_KINDS` in `src/core/props.ts`. Angles are degrees and are clamped to
the real human range, so asking for more than a body can do just stops at the limit.

Lights are free objects like props, tied to nothing: a `position` and a direction. `kind` is `spot`, `lamp` (shines
all around), `sun` or `sky` (soft light from everywhere). `turn` works like a prop's (0 points toward +Z, 90 toward +X)
and `tilt` is 0 level, −90 straight down, 90 up; a lamp has no direction and a sky has neither. A sun only has a
direction: its `position` is where its marker sits, and its shadows are centred where its ray through the marker
lands, so keep the marker over the scene. Spots and lamps dim with distance like real ones: `brightness` (0–10) is
what they give at 3 m, four times that at 1.5 m, and they fade out by `reach` meters. `cone` (5–80, half the beam)
and `softness` (0–1) are spot only; `groundColor` is sky only; `shadows` is true or false. The `light` command (or
"Point at…" in the app) turns a light toward a point once, nothing is remembered. `lights` and `background` are
optional; leaving them out gives the default soft daylight. Presets are `LIGHT_PRESETS` in `src/core/lights.ts`.

Groups (optional): `"group": "Pair"` on characters, props and lights (not the sky) puts them in that group, and
`"groups": [{ "name": "Pair", "hidden": true, "locked": true }]` holds the group's own eye and lock, which cover its
members on top of their own `hidden` / `locked`. One group per object, no nesting. Members keep their own positions;
`group <scene> <name>` with `--join` / `--leave` (comma-separated `Bush`, `character:1`, `prop:0`, `light:Sun`),
`--move dx,dy,dz`, `--turn` (around the average of the members' spots, every heading turns too), `--hide`, `--lock`,
`--rename`, `--ungroup`; with no option it lists the members. `src/core/groups.ts` has the math.

## Pose file (`poses/*.pose.json`)

```json
{ "format": "poser.pose/1", "name": "Walk", "joints": { "hip_l": { "flexion": 25 }, "knee_r": { "flexion": 25 } } }
```

Just the joint angles, no position or heading. The presets in `poses/` are good starting points: copy their
`joints` into a scene character and adjust. In the app, applying a pose keeps the character's place and
heading, then drops it to the floor.

## Joints

The full list with limits is `LEFT_AND_MIDLINE_CONTROLS` in `src/core/pose.ts`; every `_l` control has an `_r` twin
with the same meaning (abduction is always "away from the body").

| Control | Motions (positive direction) |
|---|---|
| `pelvis` | `turn` (toward the character's left), `forward_tilt`, `side_tilt` (to its left) — moves the whole body |
| `lumbar`, `thoracic` | `flexion` (bend forward), `side_bend` (to its left), `rotation` (to its left) |
| `neck` | `flexion` (look down), `side_bend`, `rotation` (look left) |
| `shoulder_girdle_l` | `elevation` (shrug), `protraction` (shoulder forward) |
| `shoulder_l` | `flexion` (arm forward/up), `abduction` (arm out to the side/up), `internal_rotation` |
| `elbow_l` | `flexion`, `pronation` (palm turns back/down) |
| `wrist_l` | `flexion` (toward the palm), `radial_deviation` (toward the thumb) |
| `thumb_l` | `cmc_flexion` (across the palm), `cmc_abduction` (away from the palm), `cmc_opposition` (turns the pad toward the fingers), `mcp_flexion`, `ip_flexion` |
| `index_l`, `middle_l`, `ring_l`, `pinky_l` | `base_flexion`, `spread`, `middle_flexion` (fingertip follows) |
| `hip_l` | `flexion` (thigh forward/up), `abduction` (leg out), `internal_rotation` |
| `knee_l` | `flexion` |
| `ankle_l` | `dorsiflexion` (toes up), `inversion` (sole inward) |
| `toes_l` | `flexion` (curl down) |

Hands couple like real ones: a finger's `spread` fades as its `base_flexion` grows (none at 90), bent fingers lean
toward the thumb, the ring and little finger palm bones curl with their fingers (a fist cups the palm), and the wrist's
`flexion` and `radial_deviation` shrink together near their limits.

Tips: flexion and abduction on the shoulder blend (90 + 90 = horizontal, diagonal). The hip turns them in order
instead (flexion, then abduction, then rotation about the raised thigh), like a clinical measurement: cross-legged
is about `{ "flexion": 95, "abduction": 20, "internal_rotation": -75 }` per hip, the front shin at a 110 knee and the
back one at 135 so they stack (preset "Meditate"). Raising an
arm lifts the shoulder by itself, so don't add `elevation` for that. A character that sits or kneels
needs `position[1]` lowered; in the app "Drop to floor" (Pose mode, key G) does it. Code that runs the core library
can call `dropToFloor(rig, pose)` and `reach(rig, pose, goals, motions)` from `src/core/reach.ts`, and
`touch`, `separate`, `findOverlaps` from `src/core/body.ts`.
