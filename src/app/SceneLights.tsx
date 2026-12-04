/*
 * Draws the scene lights and their helpers on the stage (hidden in PNG exports). A light is a free object: a ball
 * you drag to slide it at its height, the move handle's arrow (MoveHandle.tsx) to lift it, and for a spot or a sun
 * an aim dot where its middle ray lands: drag the dot over the floor, a prop or a body and the light turns to follow.
 * A selected spot also shows its beam, and every selected light a dotted line down to the floor to judge its place.
 * "Point at…" in the panel sets `aimingLightId`: the next click anywhere on the stage turns that light toward it.
 * Light data and the falloff math live in core/lights.ts; three.js gets brightness × 3² with decay 2 to match.
 */

// #region Setup
import { useEffect, useMemo, useRef, useState } from 'react';
import { Line } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Mesh, Object3D, Plane, Quaternion, Raycaster, Vector2, Vector3, type Group } from 'three';
import { SHADOW_TYPE, type LightEntry } from './App';
import type { Vec3 } from '../core/rig';
import { aimToward, BRIGHTNESS_METERS, floorHit, lightDirection } from '../core/lights';
import { toSourcePointer } from './fisheyeView';
import { MoveHandle, steadyMove } from './MoveHandle';
// #endregion

// #region Config
const MARKER_RADIUS = 0.05;
// The marker is small; a press this far around it still grabs it.
const MARKER_GRAB_RADIUS = 0.12;
const AIM_DOT_RADIUS = 0.04;
const AIM_DOT_GRAB_RADIUS = 0.1;
const DRAG_START_PIXELS = 5;
// How far to the side of the marker its lift arrow stands.
const LIFT_ARROW_OFFSET = 0.25;
// Where the aim dot sits when the light points level or up and its ray never lands on the floor.
const FREE_AIM_METERS = 2;
const UNSELECTED_AIM_METERS = 0.35;
const MAX_BEAM_METERS = 12;
const SUN_DISTANCE = 30;
const SUN_SHADOW_HALF_SIZE = 5;
// Small offsets that stop the mannequin from shadowing its own surface in stripes.
const SHADOW_BIAS = -0.0004;
const SHADOW_NORMAL_BIAS = 0.02;
// Closer than this the camera is looking through the light ("Look through"), and its own marker would fill the view.
const HIDE_MARKER_WITHIN_METERS = 0.3;
const SELECTED_COLOR = '#ff8a3d';
const HELPER_COLOR = '#6b7085';
// #endregion

// #region Main flow
interface SceneLightsProps {
  lights: LightEntry[];
  selectedLightId: string | null;
  isShowingMarkers: boolean;
  aimingLightId: string | null;
  onSelect: (id: string) => void;
  onMove: (id: string, position: Vec3, gestureKey: string) => void;
  onAim: (id: string, aim: { turn: number; tilt: number }, gestureKey: string) => void;
  onStopAiming: () => void;
}

export function SceneLights({ lights, selectedLightId, isShowingMarkers, aimingLightId, onSelect, onMove, onAim, onStopAiming }: SceneLightsProps) {
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const scene = useThree((state) => state.scene);
  const controls = useThree((state) => state.controls) as { enabled: boolean } | null;
  // While the aim dot is dragged it stays under the pointer (on a body, say), not where the ray reaches the floor.
  const [draggedAim, setDraggedAim] = useState<{ id: string; point: Vec3 } | null>(null);

  const pointerRay = (clientX: number, clientY: number) => {
    const raycaster = new Raycaster();
    const bounds = canvas.getBoundingClientRect();
    raycaster.setFromCamera(toSourcePointer(new Vector2(((clientX - bounds.left) / bounds.width) * 2 - 1, -((clientY - bounds.top) / bounds.height) * 2 + 1)), camera);
    return raycaster;
  };

  // The first visible surface under the pointer (a body, a prop, the floor), or the floor itself further out.
  const surfaceUnderPointer = (clientX: number, clientY: number): Vec3 | null => {
    const raycaster = pointerRay(clientX, clientY);
    for (const hit of raycaster.intersectObjects(scene.children, true)) {
      if (!(hit.object instanceof Mesh) || hit.object.userData.isHandle || hit.object.userData.isGrabArea) continue;
      // Editing overlays (rings, arrows) are drawn over everything; they are not surfaces to light.
      if (!Array.isArray(hit.object.material) && hit.object.material.depthTest === false) continue;
      let isVisible = true;
      hit.object.traverseAncestors((ancestor) => (isVisible &&= ancestor.visible));
      if (!isVisible || !hit.object.visible) continue;
      return hit.point.toArray().map((value) => Math.round(value * 1000) / 1000) as Vec3;
    }
    const floor = raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
    return floor ? (floor.toArray() as Vec3) : null;
  };

  // "Point at…": the next press on the stage aims the light there instead of selecting or orbiting. Esc cancels.
  useEffect(() => {
    if (!aimingLightId) return;
    const light = lights.find((entry) => entry.id === aimingLightId);
    if (!light) {
      onStopAiming();
      return;
    }
    const handlePress = (event: PointerEvent) => {
      if (event.target !== canvas) return;
      event.stopPropagation();
      event.preventDefault();
      const point = surfaceUnderPointer(event.clientX, event.clientY);
      if (point) onAim(light.id, aimToward(light.position, point), `aim:point:${performance.now()}`);
      onStopAiming();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onStopAiming();
    };
    window.addEventListener('pointerdown', handlePress, true);
    window.addEventListener('keydown', handleKey);
    canvas.style.cursor = 'crosshair';
    return () => {
      window.removeEventListener('pointerdown', handlePress, true);
      window.removeEventListener('keydown', handleKey);
      canvas.style.cursor = '';
    };
  }, [aimingLightId, lights, canvas]);

  // Shared by the ball and the aim dot: select, take the press from the camera, follow it until it lifts.
  const follow = (light: LightEntry, event: ThreeEvent<PointerEvent>, onDrag: (moveEvent: PointerEvent) => void, onEnd?: () => void) => {
    if (light.isLocked || event.nativeEvent.button !== 0 || event.nativeEvent.altKey) return;
    event.stopPropagation();
    onSelect(light.id);
    const { pointerId, clientX: startX, clientY: startY } = event.nativeEvent;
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
      onEnd?.();
    };
    // OrbitControls also saw this press; switched off, it ignores the moves until the finger lifts.
    if (controls) controls.enabled = false;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
  };

  const startSlide = (light: LightEntry, event: ThreeEvent<PointerEvent>) => {
    const start = new Vector3(...light.position);
    const plane = new Plane(new Vector3(0, 1, 0), -start.y);
    const grabbed = pointerRay(event.nativeEvent.clientX, event.nativeEvent.clientY).ray.intersectPlane(plane, new Vector3()) ?? start.clone();
    const gestureKey = `drag:light:${performance.now()}`;
    follow(light, event, (moveEvent) => {
      const hit = pointerRay(moveEvent.clientX, moveEvent.clientY).ray.intersectPlane(plane, new Vector3());
      if (hit) onMove(light.id, steadyMove(start, hit.sub(grabbed).setY(0), moveEvent), gestureKey);
    });
  };

  const startAim = (light: LightEntry, event: ThreeEvent<PointerEvent>) => {
    const gestureKey = `drag:aim:${performance.now()}`;
    follow(
      light,
      event,
      (moveEvent) => {
        const point = surfaceUnderPointer(moveEvent.clientX, moveEvent.clientY);
        if (!point) return;
        setDraggedAim({ id: light.id, point });
        onAim(light.id, aimToward(light.position, point), gestureKey);
      },
      () => setDraggedAim(null),
    );
  };

  return (
    <>
      {lights.filter((light) => !light.isHidden).map((light) => {
        const isSelected = light.id === selectedLightId;
        const hasHelpers = isShowingMarkers && light.kind !== 'sky';
        return (
          <group key={`${light.id}-${light.kind}`}>
            <Light light={light} />
            {hasHelpers && <LightHelpers light={light} isSelected={isSelected} draggedAim={draggedAim?.id === light.id ? draggedAim.point : null} onPressBall={(event) => startSlide(light, event)} onPressAimDot={(event) => startAim(light, event)} />}
            {hasHelpers && isSelected && !light.isLocked && (
              <MoveHandle position={light.position} base={light.position} radius={LIFT_ARROW_OFFSET} isShowingDisk={false} arrowRise={0} onMove={(position, gestureKey) => onMove(light.id, position, gestureKey)} />
            )}
          </group>
        );
      })}
    </>
  );
}

function Light({ light }: { light: LightEntry }) {
  const target = useMemo(() => new Object3D(), []);
  const direction = new Vector3(...lightDirection(light));

  if (light.kind === 'sky') return <hemisphereLight args={[light.color, light.groundColor ?? light.color, light.brightness]} />;

  if (light.kind === 'sun') {
    // Only the direction counts; the shadow box is centred where the sun's ray through its marker lands.
    const center = new Vector3(...(floorHit(light) ?? [light.position[0], 0, light.position[2]]));
    target.position.copy(center);
    return (
      <>
        <primitive object={target} />
        <directionalLight
          position={center.clone().addScaledVector(direction, -SUN_DISTANCE).toArray()}
          target={target}
          color={light.color}
          intensity={light.brightness}
          castShadow={light.shadows}
          shadow-mapSize={[2048, 2048]}
          shadow-bias={SHADOW_BIAS}
          shadow-normalBias={SHADOW_NORMAL_BIAS}
          shadow-camera-left={-SUN_SHADOW_HALF_SIZE}
          shadow-camera-right={SUN_SHADOW_HALF_SIZE}
          shadow-camera-top={SUN_SHADOW_HALF_SIZE}
          shadow-camera-bottom={-SUN_SHADOW_HALF_SIZE}
          shadow-camera-near={0.1}
          shadow-camera-far={SUN_DISTANCE * 2}
        />
      </>
    );
  }

  // three.js lights fall off as intensity / distance², so this gives `brightness` at 3 m (core/lights.ts lightFalloff).
  const intensity = light.brightness * BRIGHTNESS_METERS * BRIGHTNESS_METERS;

  if (light.kind === 'spot') {
    target.position.copy(new Vector3(...light.position).add(direction));
    return (
      <>
        <primitive object={target} />
        <spotLight
          position={light.position}
          target={target}
          color={light.color}
          intensity={intensity}
          decay={2}
          distance={light.reach}
          angle={((light.cone ?? 30) * Math.PI) / 180}
          penumbra={light.softness ?? 0.4}
          castShadow={light.shadows}
          shadow-mapSize={[2048, 2048]}
          shadow-bias={SHADOW_BIAS}
          shadow-normalBias={SHADOW_NORMAL_BIAS}
        />
      </>
    );
  }

  return (
    <pointLight
      position={light.position}
      color={light.color}
      intensity={intensity}
      decay={2}
      distance={light.reach}
      castShadow={light.shadows && SHADOW_TYPE !== 'variance'}
      shadow-mapSize={[1024, 1024]}
      shadow-bias={SHADOW_BIAS}
      shadow-normalBias={SHADOW_NORMAL_BIAS}
    />
  );
}

// Only the invisible balls around the marker and the aim dot catch the pointer; lines and the beam never do.
function LightHelpers({ light, isSelected, draggedAim, onPressBall, onPressAimDot }: { light: LightEntry; isSelected: boolean; draggedAim: Vec3 | null; onPressBall: (event: ThreeEvent<PointerEvent>) => void; onPressAimDot: (event: ThreeEvent<PointerEvent>) => void }) {
  const isAimed = light.kind === 'spot' || light.kind === 'sun';
  const position = new Vector3(...light.position);
  const direction = new Vector3(...lightDirection(light));
  const landing = floorHit(light);
  const stop = draggedAim ?? landing;
  const beamLength = stop ? Math.min(MAX_BEAM_METERS, position.distanceTo(new Vector3(...stop))) : FREE_AIM_METERS;
  const aimPoint = isSelected ? position.clone().addScaledVector(direction, beamLength) : position.clone().addScaledVector(direction, UNSELECTED_AIM_METERS);
  const lineColor = isSelected ? SELECTED_COLOR : HELPER_COLOR;
  const camera = useThree((state) => state.camera);
  const nearHelpers = useRef<Group>(null);
  useFrame(() => {
    if (nearHelpers.current) nearHelpers.current.visible = camera.position.distanceTo(position) > HIDE_MARKER_WITHIN_METERS;
  });

  // A cone's tip points up (+Y) and its base sits at -height/2, so turn +Y to the beam and push it half its length out.
  const beamRadius = Math.tan(((light.cone ?? 30) * Math.PI) / 180) * beamLength;
  const beamRotation = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction.clone().negate());
  const beamMiddle = position.clone().addScaledVector(direction, beamLength / 2);

  return (
    <>
      {!light.isLocked && (
        <mesh position={light.position} visible={false} userData={{ isHandle: true }} onPointerDown={onPressBall}>
          <sphereGeometry args={[MARKER_GRAB_RADIUS, 8, 6]} />
        </mesh>
      )}
      <group ref={nearHelpers}>
        <mesh position={light.position} scale={isSelected ? 1.8 : 1} raycast={() => null}>
          <sphereGeometry args={[MARKER_RADIUS, 16, 12]} />
          <meshBasicMaterial color={light.color} />
        </mesh>
        <mesh position={light.position} scale={isSelected ? 1.8 : 1} raycast={() => null}>
          <sphereGeometry args={[MARKER_RADIUS * 1.25, 16, 12]} />
          <meshBasicMaterial color={isSelected ? SELECTED_COLOR : '#1d2030'} wireframe />
        </mesh>
        {isSelected && light.kind === 'spot' && (
          <mesh position={beamMiddle.toArray()} quaternion={beamRotation} raycast={() => null}>
            <coneGeometry args={[beamRadius, beamLength, 48, 1, true]} />
            <meshBasicMaterial color={light.color} transparent opacity={0.12} depthWrite={false} side={2} />
          </mesh>
        )}
      </group>

      {isAimed && <Line points={[light.position, aimPoint.toArray()]} color={lineColor} lineWidth={isSelected ? 1.5 : 1} raycast={() => null} />}

      {isSelected && (
        <>
          <Line points={[light.position, [light.position[0], 0, light.position[2]]]} color={HELPER_COLOR} lineWidth={1} dashed dashSize={0.05} gapSize={0.05} raycast={() => null} />
          <mesh position={[light.position[0], 0.003, light.position[2]]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
            <ringGeometry args={[0.03, 0.045, 24]} />
            <meshBasicMaterial color={HELPER_COLOR} />
          </mesh>
        </>
      )}

      {isSelected && isAimed && (
        <>
          <mesh position={aimPoint.toArray()} raycast={() => null} renderOrder={10}>
            <sphereGeometry args={[AIM_DOT_RADIUS, 16, 12]} />
            <meshBasicMaterial color={SELECTED_COLOR} depthTest={false} transparent />
          </mesh>
          {!light.isLocked && (
            <mesh position={aimPoint.toArray()} visible={false} userData={{ isHandle: true }} onPointerDown={onPressAimDot}>
              <sphereGeometry args={[AIM_DOT_GRAB_RADIUS, 8, 6]} />
            </mesh>
          )}
        </>
      )}
    </>
  );
}
// #endregion
