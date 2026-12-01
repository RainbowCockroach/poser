/*
 * The move handle on a selected character, prop or light, for placing it anywhere (Clip Studio's root manipulator
 * and Magic Poser's move arrows work the same way):
 *   - a disk on the floor: drag it to slide the object over the floor
 *   - an up-down arrow beside it, kept on the camera's right: drag it to lift or lower the object
 *   - a ring around the disk: drag along it to turn the object, like a dial
 * While dragging, Shift keeps a slide to one direction and ⌘ or Ctrl snaps to the 10 cm floor grid and 15° turns.
 * steadyMove() does that for every other drag that moves a whole object too (Props, SceneLights, useDragPosing).
 */

// #region Setup
import { useRef } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Plane, Raycaster, Vector2, Vector3, type Group } from 'three';
import type { Vec3 } from '../core/rig';
import { toScreenPoint, toSourcePointer } from './fisheyeView';
// #endregion

// #region Config
// The same orange as a selected body part.
const HANDLE_COLOR = '#ff8a3d';
// Handles are drawn over everything so they never hide inside a body or a prop.
const HANDLE_RENDER_ORDER = 10;
const RING_LINE_METERS = 0.006;
const RING_HIT_METERS = 0.05;
const DISK_SHARE_OF_RING = 0.8;
// Just above the floor and the grid, so the disk doesn't flicker into them.
const DISK_LIFT_METERS = 0.004;
const DRAG_START_PIXELS = 5;
// The arrow keeps about the same size on screen: this long seen from ARROW_CAMERA_METERS away.
const ARROW_METERS = 0.45;
const ARROW_CAMERA_METERS = 4;
const ARROW_HIT_RADIUS = 0.07;
const SNAP_METERS = 0.1;
const SNAP_DEGREES = 15;

interface MoveHandleProps {
  // The object's own position; a drag hands back where it moved to.
  position: Vec3;
  // Where the disk and ring sit: the middle of the object's lowest point.
  base: Vec3;
  radius: number;
  isShowingDisk: boolean;
  // How far above the base the middle of the arrow is.
  arrowRise: number;
  isPencilOnly?: boolean;
  heading?: number;
  onMove: (position: Vec3, gestureKey: string) => void;
  onTurn?: (degrees: number, gestureKey: string) => void;
}
// #endregion

// #region Main flow
export function MoveHandle({ position, base, radius, isShowingDisk, arrowRise, isPencilOnly = false, heading = 0, onMove, onTurn }: MoveHandleProps) {
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const controls = useThree((state) => state.controls) as { enabled: boolean } | null;
  const arrow = useRef<Group>(null);

  useFrame(() => {
    if (!arrow.current) return;
    const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion).setY(0);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize().multiplyScalar(radius);
    arrow.current.position.set(base[0] + right.x, base[1] + arrowRise, base[2] + right.z);
    arrow.current.scale.setScalar(Math.max(0.5, camera.position.distanceTo(arrow.current.position) / ARROW_CAMERA_METERS));
  });

  const pointerRay = (clientX: number, clientY: number, raycaster: Raycaster) => {
    const bounds = canvas.getBoundingClientRect();
    raycaster.setFromCamera(toSourcePointer(new Vector2(((clientX - bounds.left) / bounds.width) * 2 - 1, -((clientY - bounds.top) / bounds.height) * 2 + 1)), camera);
    return raycaster.ray;
  };

  // Shared by the three handles: ignore other buttons, take the press from the camera, follow it until it lifts.
  const follow = (event: ThreeEvent<PointerEvent>, onDrag: (moveEvent: PointerEvent) => void) => {
    const { button, pointerType, pointerId, clientX: startX, clientY: startY } = event.nativeEvent;
    if (button !== 0 || event.nativeEvent.altKey || (isPencilOnly && pointerType === 'touch')) return;
    event.stopPropagation();
    let isDragging = false;
    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (!isDragging && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < DRAG_START_PIXELS) return;
      isDragging = true;
      onDrag(moveEvent);
    };
    const handleEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
      if (controls) controls.enabled = true;
    };
    // OrbitControls also saw this press; switched off, it ignores the moves until the finger lifts.
    if (controls) controls.enabled = false;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
  };

  const startSlide = (event: ThreeEvent<PointerEvent>) => {
    const raycaster = new Raycaster();
    const plane = new Plane(new Vector3(0, 1, 0), -base[1]);
    const grabbed = pointerRay(event.nativeEvent.clientX, event.nativeEvent.clientY, raycaster).intersectPlane(plane, new Vector3());
    if (!grabbed) return;
    const start = new Vector3(...position);
    const gestureKey = `drag:slide:${performance.now()}`;
    follow(event, (moveEvent) => {
      const hit = pointerRay(moveEvent.clientX, moveEvent.clientY, raycaster).intersectPlane(plane, new Vector3());
      if (hit) onMove(steadyMove(start, hit.sub(grabbed).setY(0), moveEvent), gestureKey);
    });
  };

  // An upright plane facing the camera through the arrow, so dragging up on screen lifts straight up.
  const startLift = (event: ThreeEvent<PointerEvent>) => {
    const raycaster = new Raycaster();
    const facing = camera.getWorldDirection(new Vector3()).setY(0);
    if (facing.lengthSq() < 1e-6) facing.set(0, 0, 1);
    const plane = new Plane().setFromNormalAndCoplanarPoint(facing.normalize(), event.point);
    const grabbed = event.point.clone();
    const start = new Vector3(...position);
    const gestureKey = `drag:lift:${performance.now()}`;
    follow(event, (moveEvent) => {
      const hit = pointerRay(moveEvent.clientX, moveEvent.clientY, raycaster).intersectPlane(plane, new Vector3());
      if (hit) onMove(steadyMove(start, new Vector3(0, hit.y - grabbed.y, 0), moveEvent), gestureKey);
    });
  };

  // Turning follows the pointer's angle around the middle on screen; seen from above a positive turn is anticlockwise.
  const startTurn = (event: ThreeEvent<PointerEvent>) => {
    if (!onTurn) return;
    const bounds = canvas.getBoundingClientRect();
    const center = new Vector3(...base).project(camera);
    const projected = toScreenPoint(new Vector2(center.x, center.y));
    const centerX = bounds.left + ((projected.x + 1) / 2) * bounds.width;
    const centerY = bounds.top + ((1 - projected.y) / 2) * bounds.height;
    const angleOf = (x: number, y: number) => Math.atan2(y - centerY, x - centerX);
    const direction = camera.position.y > base[1] ? -1 : 1;
    const gestureKey = `drag:turn:${performance.now()}`;
    let previousAngle = angleOf(event.nativeEvent.clientX, event.nativeEvent.clientY);
    let turnedRadians = 0;
    follow(event, (moveEvent) => {
      const angle = angleOf(moveEvent.clientX, moveEvent.clientY);
      let step = angle - previousAngle;
      if (step > Math.PI) step -= 2 * Math.PI;
      if (step < -Math.PI) step += 2 * Math.PI;
      previousAngle = angle;
      turnedRadians += step;
      let degrees = heading + (direction * turnedRadians * 180) / Math.PI;
      degrees = moveEvent.metaKey || moveEvent.ctrlKey ? Math.round(degrees / SNAP_DEGREES) * SNAP_DEGREES : Math.round(degrees);
      onTurn((((degrees + 180) % 360) + 360) % 360 - 180, gestureKey);
    });
  };

  return (
    <>
      <group position={base}>
        {isShowingDisk && (
          <mesh position={[0, DISK_LIFT_METERS, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={HANDLE_RENDER_ORDER} onPointerDown={startSlide}>
            <circleGeometry args={[radius * DISK_SHARE_OF_RING, 48]} />
            <meshBasicMaterial color={HANDLE_COLOR} transparent opacity={0.12} depthWrite={false} />
          </mesh>
        )}
        {onTurn && (
          <group rotation={[Math.PI / 2, 0, 0]}>
            <mesh renderOrder={HANDLE_RENDER_ORDER}>
              <torusGeometry args={[radius, RING_LINE_METERS, 8, 64]} />
              <meshBasicMaterial color={HANDLE_COLOR} depthTest={false} transparent opacity={0.85} />
            </mesh>
            <mesh visible={false} userData={{ isHandle: true }} onPointerDown={startTurn}>
              <torusGeometry args={[radius, Math.min(radius * 0.3, RING_HIT_METERS), 6, 48]} />
            </mesh>
          </group>
        )}
      </group>

      <group ref={arrow}>
        <mesh renderOrder={HANDLE_RENDER_ORDER}>
          <cylinderGeometry args={[0.008, 0.008, ARROW_METERS * 0.7, 8]} />
          <meshBasicMaterial color={HANDLE_COLOR} depthTest={false} transparent />
        </mesh>
        {[1, -1].map((end) => (
          <mesh key={end} position={[0, (end * ARROW_METERS) / 2 - end * 0.04, 0]} rotation={[end > 0 ? 0 : Math.PI, 0, 0]} renderOrder={HANDLE_RENDER_ORDER}>
            <coneGeometry args={[0.035, 0.08, 16]} />
            <meshBasicMaterial color={HANDLE_COLOR} depthTest={false} transparent />
          </mesh>
        ))}
        <mesh visible={false} userData={{ isHandle: true }} onPointerDown={startLift}>
          <cylinderGeometry args={[ARROW_HIT_RADIUS, ARROW_HIT_RADIUS, ARROW_METERS, 8]} />
        </mesh>
      </group>
    </>
  );
}

// Shift keeps only the bigger of the two floor directions; ⌘ or Ctrl snaps whatever moved to the floor grid.
export function steadyMove(start: Vector3, offset: Vector3, event: Pick<PointerEvent, 'shiftKey' | 'metaKey' | 'ctrlKey'>): Vec3 {
  const steady = offset.clone();
  if (event.shiftKey) {
    if (Math.abs(steady.x) > Math.abs(steady.z)) steady.z = 0;
    else steady.x = 0;
  }
  const moved = start.clone().add(steady);
  if (event.metaKey || event.ctrlKey) {
    const snap = (value: number) => Math.round(value / SNAP_METERS) * SNAP_METERS;
    if (steady.x !== 0) moved.x = snap(moved.x);
    if (steady.y !== 0) moved.y = snap(moved.y);
    if (steady.z !== 0) moved.z = snap(moved.z);
  }
  return moved.toArray().map((value) => Math.round(value * 1000) / 1000) as Vec3;
}
// #endregion
