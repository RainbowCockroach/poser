/*
 * Props on the stage: each prop is drawn from the same solids the core uses (core/props.ts), casts and
 * takes shadows, and can be picked and dragged over the floor with a mouse or one finger.
 * A press that doesn't move is a tap: it only selects the prop. The selected one gets the move handle
 * (MoveHandle.tsx) to lift and turn it too.
 */

// #region Setup
import { useThree } from '@react-three/fiber';
import { BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, ExtrudeGeometry, LatheGeometry, Plane, Raycaster, Shape, SphereGeometry, Vector2, Vector3 } from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { propBoxes, type PropKind, type SceneProp } from '../core/props';
import type { Vec3 } from '../core/rig';
import { toSourcePointer } from './fisheyeView';
import { MoveHandle, steadyMove } from './MoveHandle';
// #endregion

// #region Types and config
export interface PropEntry extends SceneProp {
  id: string;
  // Locked props ignore the pointer, so they can't be picked or dragged by accident.
  isLocked?: boolean;
  isHidden?: boolean;
  groupId?: string;
}

interface PropMeshesProps {
  props: PropEntry[];
  selectedPropId: string | null;
  isExporting: boolean;
  onSelect: (id: string) => void;
  onMove: (id: string, position: Vec3, gestureKey: string) => void;
  onTurn: (id: string, turn: number, gestureKey: string) => void;
}

const DRAG_START_PIXELS = 5;
const SELECTED_GLOW = '#3d4fd6';
const HANDLE_MARGIN_METERS = 0.12;
const ROUND_SEGMENTS = 48;

// Every shape fills the box −1…1 (core/props.ts SHAPE_SOLIDS), and each mesh is scaled to its prop's half-size.
const triangle = new Shape().moveTo(-1, -1).lineTo(1, -1).lineTo(0, 1).closePath();
// The ramp's profile is drawn sideways (x here becomes z) and swept along x, high end at the back.
const rampProfile = new Shape().moveTo(1, -1).lineTo(-1, -1).lineTo(-1, 1).closePath();
const domeProfile = [new Vector2(0, -1), ...Array.from({ length: ROUND_SEGMENTS / 2 + 1 }, (_, index) => {
  const angle = (index / (ROUND_SEGMENTS / 2)) * (Math.PI / 2);
  return new Vector2(Math.max(1e-4, Math.cos(angle)), -1 + 2 * Math.sin(angle));
})];
const SHAPE_GEOMETRIES: Record<PropKind, BufferGeometry> = {
  box: new BoxGeometry(2, 2, 2),
  cylinder: new CylinderGeometry(1, 1, 2, ROUND_SEGMENTS),
  sphere: new SphereGeometry(1, ROUND_SEGMENTS, ROUND_SEGMENTS / 2),
  cone: new ConeGeometry(1, 2, ROUND_SEGMENTS),
  pyramid: new ConeGeometry(Math.SQRT2, 2, 4, 1).rotateY(Math.PI / 4),
  prism: new ExtrudeGeometry(triangle, { depth: 2, bevelEnabled: false }).translate(0, 0, -1),
  ramp: new ExtrudeGeometry(rampProfile, { depth: 2, bevelEnabled: false }).translate(0, 0, -1).rotateY(-Math.PI / 2),
  dome: new LatheGeometry(domeProfile, ROUND_SEGMENTS),
};
// #endregion

// #region Main flow
export function PropMeshes({ props, selectedPropId, isExporting, onSelect, onMove, onTurn }: PropMeshesProps) {
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const controls = useThree((state) => state.controls) as { enabled: boolean } | null;

  const startDrag = (prop: PropEntry, event: ThreeEvent<PointerEvent>) => {
    if (prop.isLocked) return;
    event.stopPropagation();
    // Right and middle buttons, and Alt with the left one, stay with the camera.
    if (event.nativeEvent.button !== 0 || event.nativeEvent.altKey) return;
    onSelect(prop.id);
    // The grabbed point slides over a level plane at its own height, so it stays under the finger.
    const plane = new Plane(new Vector3(0, 1, 0), -event.point.y);
    const grabbed = event.point.clone();
    const startPosition = new Vector3(...prop.position);
    const raycaster = new Raycaster();
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const gestureKey = `drag:prop:${performance.now()}`;
    let isDragging = false;

    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (!isDragging && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < DRAG_START_PIXELS) return;
      isDragging = true;
      const bounds = canvas.getBoundingClientRect();
      const normalized = new Vector2(((moveEvent.clientX - bounds.left) / bounds.width) * 2 - 1, -((moveEvent.clientY - bounds.top) / bounds.height) * 2 + 1);
      raycaster.setFromCamera(toSourcePointer(normalized), camera);
      const hit = raycaster.ray.intersectPlane(plane, new Vector3());
      if (!hit) return;
      onMove(prop.id, steadyMove(startPosition, hit.sub(grabbed).setY(0), moveEvent), gestureKey);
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

  return (
    <>
      {props.filter((prop) => !prop.isHidden).map((prop) => {
        const isSelected = prop.id === selectedPropId && !isExporting;
        return (
          <group key={prop.id}>
            <group onPointerDown={(event) => startDrag(prop, event)}>
              {propBoxes(prop).map((box, index) => (
                <mesh key={index} geometry={SHAPE_GEOMETRIES[box.shape]} position={box.center} rotation={[0, (box.turnDegrees * Math.PI) / 180, 0]} scale={box.halfSize} castShadow receiveShadow>
                  <meshStandardMaterial color={prop.color} roughness={0.85} emissive={isSelected ? SELECTED_GLOW : '#000000'} emissiveIntensity={isSelected ? 0.12 : 0} />
                </mesh>
              ))}
            </group>
            {isSelected && !prop.isLocked && (
              <MoveHandle
                position={prop.position}
                base={prop.position}
                radius={Math.hypot(prop.size[0], prop.size[2]) / 2 + HANDLE_MARGIN_METERS}
                isShowingDisk
                arrowRise={prop.size[1] / 2}
                heading={prop.turn}
                onMove={(position, gestureKey) => onMove(prop.id, position, gestureKey)}
                onTurn={(turn, gestureKey) => onTurn(prop.id, turn, gestureKey)}
              />
            )}
          </group>
        );
      })}
    </>
  );
}
// #endregion
