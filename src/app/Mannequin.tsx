/*
 * Draws one character as a segmented art mannequin: rounded segments with ball joints.
 * The bone tree comes from buildRig(profile); the pose is applied with solvePose(pose).
 * Pressing a segment reports the bone and the exact point grabbed, for selecting and drag posing.
 * A press on a finger grabs the whole hand, so pulling a hand moves the arm; fingers are posed only in hand editing,
 * where the rest of the body fades and lets presses through to the camera. A toe grabs the whole foot while the foot
 * is small on screen.
 * Pressing the same part twice quickly asks for a closer look at it.
 */

// #region Setup
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Color, Group, LatheGeometry, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, Quaternion, SphereGeometry, Vector2, Vector3, type BufferGeometry, type Object3D } from 'three';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { buildRig, type CharacterProfile, type Shape } from '../core/rig';
import { CONTROL_FOR_BONE, restRotation, solvePose, type Pose } from '../core/pose';
import type { Grab } from './useDragPosing';
// #endregion

// #region Config
const IS_TOUCH_SCREEN = matchMedia('(pointer: coarse)').matches;
const TOUCH_GRAB_RADIUS = 0.08;
// A foot shorter than this on screen is grabbed whole; its toes are too thin to aim at.
const WHOLE_FOOT_BELOW_PIXELS = 110;
const FADED_OPACITY = 0.15;
const DOUBLE_PRESS_MILLISECONDS = 350;
const DOUBLE_PRESS_PIXELS = 24;
const TAP_MILLISECONDS = 500;
const TAP_PIXELS = 10;
// #endregion

// #region Main flow
interface MannequinProps {
  profile: CharacterProfile;
  pose: Pose;
  characterId: string;
  highlightedBones: string[];
  targetBone: string | null;
  pinnedBones: string[];
  isPencilOnly: boolean;
  isLocked: boolean;
  isPicking: boolean;
  onPick: (object: Object3D, point: Vector3) => void;
  onGrab: (grab: Grab) => void;
  onLookCloser: (bone: string) => void;
  onMenu: (bone: string, clientX: number, clientY: number) => void;
  // When set, a tap picks the part instead of posing it, and drags stay with the camera.
  onTapPart?: ((bone: string, clientX: number, clientY: number) => void) | null;
  // Plain colors with no light or shading, for shaping against a picture.
  isFlat?: boolean;
  // Shaping on a computer: the body neither lights up under the pointer nor reacts to presses.
  isInert?: boolean;
  // Hand editing: only this hand is solid and can be grabbed, one finger at a time.
  handFocus?: 'l' | 'r' | null;
}

export function Mannequin({ characterId, profile, pose, highlightedBones, targetBone, pinnedBones, isPencilOnly, isLocked, isPicking, onPick, onGrab, onLookCloser, onMenu, onTapPart, isFlat = false, isInert = false, handFocus = null }: MannequinProps) {
  const rig = useMemo(() => buildRig(profile), [profile]);
  const camera = useThree((state) => state.camera);
  const viewportHeight = useThree((state) => state.size.height);
  const canvas = useThree((state) => state.gl.domElement);
  const invalidate = useThree((state) => state.invalidate);
  const [hoveredControl, setHoveredControl] = useState<string | null>(null);
  const lastPress = useRef({ bone: '', time: 0, clientX: 0, clientY: 0 });

  const materials = useMemo(() => {
    const base = new Color(profile.color);
    if (isFlat) {
      return {
        body: new MeshBasicMaterial({ color: base }),
        joint: new MeshBasicMaterial({ color: base.clone().multiplyScalar(0.82) }),
        accent: new MeshBasicMaterial({ color: base.clone().multiplyScalar(0.35) }),
        highlight: new MeshBasicMaterial({ color: '#ff8a3d' }),
        target: new MeshBasicMaterial({ color: '#7d79f0' }),
        pinned: new MeshBasicMaterial({ color: base.clone().lerp(new Color('#ff8a3d'), 0.45) }),
        hover: new MeshBasicMaterial({ color: base.clone().lerp(new Color('#ffffff'), 0.3) }),
        faded: new MeshBasicMaterial({ color: base, transparent: true, opacity: FADED_OPACITY, depthWrite: false }),
      };
    }
    return {
      body: new MeshStandardMaterial({ color: base, roughness: 0.65 }),
      joint: new MeshStandardMaterial({ color: base.clone().multiplyScalar(0.82), roughness: 0.5 }),
      accent: new MeshStandardMaterial({ color: base.clone().multiplyScalar(0.35), roughness: 0.6 }),
      highlight: new MeshStandardMaterial({ color: '#ff8a3d', emissive: '#ff6a00', emissiveIntensity: 0.25, roughness: 0.5 }),
      target: new MeshStandardMaterial({ color: '#7d79f0', emissive: '#3d4fd6', emissiveIntensity: 0.35, roughness: 0.5 }),
      pinned: new MeshStandardMaterial({ color: base.clone().lerp(new Color('#ff8a3d'), 0.45), roughness: 0.6 }),
      hover: new MeshStandardMaterial({ color: base.clone().lerp(new Color('#ffffff'), 0.3), emissive: '#ff6a00', emissiveIntensity: 0.12, roughness: 0.6 }),
      faded: new MeshStandardMaterial({ color: base, roughness: 0.65, transparent: true, opacity: FADED_OPACITY, depthWrite: false }),
    };
  }, [profile.color, isFlat]);

  const model = useMemo(() => {
    const root = new Group();
    const boneGroups: Record<string, Group> = {};
    const meshes: Mesh[] = [];
    const grabAreas: Mesh[] = [];

    for (const bone of rig.bones) {
      const group = new Group();
      group.name = bone.name;
      group.position.set(...bone.offset);
      boneGroups[bone.name] = group;
      (bone.parent ? boneGroups[bone.parent] : root).add(group);

      // Fingers can't hit a hand a few pixels wide; on touch screens an invisible ball around each hand and foot catches the press.
      // It covers the fingers and toes too; fingers are posed in hand editing, which looks past it.
      if (IS_TOUCH_SCREEN && /^(wrist|ankle)_/.test(bone.name)) {
        const palmOrFoot = bone.shapes.find((shape) => shape.kind === 'capsule');
        if (palmOrFoot?.kind === 'capsule') {
          // A hand is about twice its palm, so its middle is the knuckles, near the palm's far end; a foot's middle is
          // the middle of its sole. The palm's length counts its round ends, which make up most of it.
          const start = new Vector3(...palmOrFoot.start);
          const end = new Vector3(...palmOrFoot.end);
          const isHand = bone.name.startsWith('wrist_');
          const palmLength = start.distanceTo(end) + palmOrFoot.radiusStart + palmOrFoot.radiusEnd;
          const center = isHand ? end.clone().addScaledVector(end.clone().sub(start).normalize(), palmOrFoot.radiusEnd * 0.6) : start.clone().add(end).multiplyScalar(0.5);
          const radius = Math.max(TOUCH_GRAB_RADIUS, isHand ? palmLength : start.distanceTo(end) * 0.8);
          const grabArea = new Mesh(new SphereGeometry(radius, 12, 8).translate(center.x, center.y, center.z), materials.body);
          grabArea.visible = false;
          grabArea.userData = { bone: bone.name, isGrabArea: true };
          group.add(grabArea);
          grabAreas.push(grabArea);
        }
      }

      for (const shape of bone.shapes) {
        const material = shape.kind === 'ball' ? materials.joint : shape.kind === 'ellipsoid' && shape.isAccent ? materials.accent : materials.body;
        const mesh = new Mesh(shapeGeometry(shape), material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData = { bone: bone.name, material, isJoint: shape.kind === 'ball' };
        group.add(mesh);
        meshes.push(mesh);
      }
    }
    return { root, boneGroups, meshes, grabAreas };
  }, [rig, materials]);

  useEffect(() => () => [...model.meshes, ...model.grabAreas].forEach((mesh) => mesh.geometry.dispose()), [model]);
  useEffect(() => () => Object.values(materials).forEach((material) => material.dispose()), [materials]);

  useLayoutEffect(() => {
    const solved = solvePose(pose);
    for (const bone of rig.bones) {
      const group = model.boneGroups[bone.name];
      group.quaternion.copy(restRotation(bone.restRotationDegrees).multiply(solved.rotations[bone.name] ?? new Quaternion()));
    }
    model.root.position.set(...solved.position);
  }, [rig, model, pose]);

  useLayoutEffect(() => {
    for (const mesh of model.meshes) {
      const bone: string = mesh.userData.bone;
      const isHovered = hoveredControl !== null && CONTROL_FOR_BONE[bone] === hoveredControl;
      const isPinned = pinnedBones.includes(bone);
      const isFaded = handFocus !== null && !isHandBone(bone, handFocus);
      mesh.castShadow = !isFaded;
      mesh.material = isFaded ? materials.faded : bone === targetBone ? materials.target : highlightedBones.includes(bone) ? materials.highlight : isHovered ? materials.hover : isPinned ? materials.pinned : mesh.userData.material;
    }
    invalidate();
  }, [model, materials, highlightedBones, hoveredControl, targetBone, pinnedBones.join(), handFocus]);

  useLayoutEffect(() => {
    model.root.userData.characterId = characterId;
  }, [model, characterId]);

  // The camera can move a part out from under a pointer that stays still (a view key, a closer look), so moving it drops the hover.
  const controls = useThree((state) => state.controls);
  useEffect(() => {
    if (!hoveredControl) return;
    const clearHover = () => setHoveredControl(null);
    canvas.style.cursor = 'grab';
    controls?.addEventListener('change' as never, clearHover);
    return () => {
      canvas.style.cursor = '';
      controls?.removeEventListener('change' as never, clearHover);
    };
  }, [hoveredControl, canvas, controls]);

  const grabbedBoneGroup = (object: Object3D, point: Vector3): Object3D => {
    const boneGroup = object.parent!;
    const side = boneGroup.name.slice(-1);
    if (handFocus) return boneGroup;
    if (/^(thumb|index|middle|ring|pinky)_\d_[lr]$/.test(boneGroup.name)) return model.boneGroups[`wrist_${side}`];
    if (!/^toes_[lr]$/.test(boneGroup.name)) return boneGroup;
    const foot = rig.bones.find((bone) => bone.name === `ankle_${side}`)?.shapes.find((shape) => shape.kind === 'capsule');
    if (foot?.kind !== 'capsule') return boneGroup;
    // A foot is a little longer than its capsule because of the toes.
    const length = new Vector3(...foot.start).distanceTo(new Vector3(...foot.end)) * 1.3;
    const metersPerPixel = camera instanceof PerspectiveCamera ? (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.position.distanceTo(point)) / viewportHeight : 1 / camera.zoom;
    return length / metersPerPixel < WHOLE_FOOT_BELOW_PIXELS ? model.boneGroups[`ankle_${side}`] : boneGroup;
  };

  const handlePointerDown = (event: ThreeEvent<PointerEvent>) => {
    if (isInert) return;
    // Picking what to touch takes any character, locked ones too.
    if (isPicking) {
      if (event.nativeEvent.button !== 0) return;
      event.stopPropagation();
      onPick(event.object, event.point);
      return;
    }
    // A locked character lets the press through to whatever is behind it, or to the camera.
    if (isLocked) return;
    const boneGroup = grabbedBoneGroup(event.object, event.point);
    const { clientX, clientY } = event.nativeEvent;

    // The faded body and the big touch ball let the press through to the fingers behind them, or to the camera.
    if (handFocus) {
      if (event.object.userData.isGrabArea || !isHandBone(boneGroup.name, handFocus)) return;
      if (event.nativeEvent.button !== 0 || event.nativeEvent.altKey) return;
      if (isPencilOnly && event.nativeEvent.pointerType === 'touch') return;
      event.stopPropagation();
      onGrab({ bone: boneGroup.name, localPoint: boneGroup.worldToLocal(event.point.clone()).toArray(), worldPoint: event.point.clone(), pointerId: event.pointerId, pointerType: event.nativeEvent.pointerType, clientX, clientY });
      return;
    }

    if (onTapPart) {
      if (event.nativeEvent.button !== 0) return;
      // Keeps props and lights behind it from being grabbed; the camera listens to the page itself and still gets the drag.
      event.stopPropagation();
      const pressedAt = performance.now();
      const handleUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== event.pointerId) return;
        window.removeEventListener('pointerup', handleUp);
        const isTap = performance.now() - pressedAt < TAP_MILLISECONDS && Math.hypot(upEvent.clientX - clientX, upEvent.clientY - clientY) < TAP_PIXELS;
        if (isTap) onTapPart(boneGroup.name, clientX, clientY);
      };
      window.addEventListener('pointerup', handleUp);
      return;
    }
    event.stopPropagation();

    // A right-click that doesn't move opens the part's menu; a right-drag still slides the camera.
    if (event.nativeEvent.button === 2) {
      const handleUp = (upEvent: PointerEvent) => {
        window.removeEventListener('pointerup', handleUp);
        if (Math.hypot(upEvent.clientX - clientX, upEvent.clientY - clientY) < DOUBLE_PRESS_PIXELS / 4) onMenu(boneGroup.name, clientX, clientY);
      };
      window.addEventListener('pointerup', handleUp);
      return;
    }
    // The middle button, Alt with the left one, and fingers when only the pencil poses, stay with the camera.
    if (event.nativeEvent.button !== 0 || event.nativeEvent.altKey) return;
    if (isPencilOnly && event.nativeEvent.pointerType === 'touch') return;

    const previous = lastPress.current;
    const now = performance.now();
    lastPress.current = { bone: boneGroup.name, time: now, clientX, clientY };
    if (previous.bone === boneGroup.name && now - previous.time < DOUBLE_PRESS_MILLISECONDS && Math.hypot(clientX - previous.clientX, clientY - previous.clientY) < DOUBLE_PRESS_PIXELS) {
      lastPress.current.time = 0;
      onLookCloser(boneGroup.name);
      return;
    }

    onGrab({
      bone: boneGroup.name,
      localPoint: boneGroup.worldToLocal(event.point.clone()).toArray(),
      worldPoint: event.point.clone(),
      pointerId: event.pointerId,
      pointerType: event.nativeEvent.pointerType,
      clientX,
      clientY,
    });
  };

  // Fingers have no hover: a tap would leave the highlight stuck on.
  const handlePointerMove = (event: ThreeEvent<PointerEvent>) => {
    if (isInert) return;
    if (event.nativeEvent.pointerType === 'touch' || (isLocked && !isPicking)) return;
    const bone = grabbedBoneGroup(event.object, event.point).name;
    if (handFocus && (event.object.userData.isGrabArea || !isHandBone(bone, handFocus))) return;
    event.stopPropagation();
    const control = CONTROL_FOR_BONE[bone] ?? null;
    if (control !== hoveredControl) setHoveredControl(control);
  };

  return <primitive object={model.root} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerOut={() => setHoveredControl(null)} />;
}
// #endregion

// #region Helpers
function isHandBone(bone: string, side: 'l' | 'r') {
  return bone === `wrist_${side}` || new RegExp(`^(thumb|index|middle|ring|pinky)_\\d_${side}$`).test(bone);
}

function shapeGeometry(shape: Shape): BufferGeometry {
  if (shape.kind === 'ball') return new SphereGeometry(shape.radius, 20, 14).translate(...shape.center);
  if (shape.kind === 'ellipsoid') return new SphereGeometry(1, 28, 18).scale(...shape.radii).translate(...shape.center);

  // Tapered capsule: a lathe outline with a half circle at each end, built along +Y then turned toward the end point.
  const start = new Vector3(...shape.start);
  const direction = new Vector3(...shape.end).sub(start);
  const length = direction.length();
  const outline: Vector2[] = [];
  for (let step = 0; step <= 8; step++) {
    const angle = -Math.PI / 2 + (step / 8) * (Math.PI / 2);
    outline.push(new Vector2(shape.radiusStart * Math.cos(angle), shape.radiusStart * Math.sin(angle)));
  }
  for (let step = 0; step <= 8; step++) {
    const angle = (step / 8) * (Math.PI / 2);
    outline.push(new Vector2(Math.max(1e-5, shape.radiusEnd * Math.cos(angle)), length + shape.radiusEnd * Math.sin(angle)));
  }
  const geometry = new LatheGeometry(outline, 24);
  geometry.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction.normalize())));
  // Squash is in bone space around the start point, e.g. a flat palm or a low foot.
  if (shape.squash) geometry.scale(...shape.squash);
  return geometry.translate(...shape.start);
}
// #endregion
