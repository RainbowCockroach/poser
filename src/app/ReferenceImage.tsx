/*
 * A character's reference picture: a flat, see-through image standing just in front of it, facing the flat front
 * view. It starts as tall as the character, then keeps its size in meters, so reshaping the character leaves it alone.
 * While it is being placed, dragging the picture moves it, the mouse wheel or a pinch zooms it around the pointer or
 * fingers, and dragging a corner resizes it from the opposite corner (hold Shift to stretch it freely).
 * The picture is a local blob URL for this visit only, so it is never saved and undo leaves it alone.
 */

// #region Setup
import { useEffect, useRef, useState } from 'react';
import { Line } from '@react-three/drei';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { Plane, Raycaster, SRGBColorSpace, TextureLoader, Vector2, Vector3, type Texture } from 'three';
import { toSourcePointer } from './fisheyeView';
import type { SceneCharacter } from './App';
// #endregion

// #region Config
export interface ReferencePicture {
  url: string;
  opacity: number;
  // Meters from the starting place: centered on the character with its bottom on the floor.
  offset: [number, number];
  // Meters, fixed once chosen, so reshaping the character doesn't move or resize the picture.
  height: number;
  // Width on top of the picture's own proportions; 1 = undistorted.
  stretch: number;
  isAdjusting: boolean;
}

const MIN_HEIGHT_METERS = 0.1;
const MAX_HEIGHT_METERS = 20;
// In front, so the picture lies over the body at its opacity instead of hiding behind it.
const DISTANCE_IN_FRONT_OF_CHARACTER = 0.4;
const WHEEL_ZOOM_SPEED = 0.0015;
const WHEEL_LINE_PIXELS = 16;
const MIN_SIDE_METERS = 0.05;
const CORNER_SIGNS: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const ADJUST_COLOR = '#ff8a3d';
// #endregion

// #region Main flow
interface ReferenceImageProps {
  character: SceneCharacter;
  isVisible: boolean;
  isAdjusting: boolean;
  onChange: (reference: ReferencePicture) => void;
}

export function ReferenceImage({ character, isVisible, isAdjusting, onChange }: ReferenceImageProps) {
  const reference = character.reference!;
  const [texture, setTexture] = useState<Texture | null>(null);
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const controls = useThree((state) => state.controls) as { enabled: boolean } | null;
  // The camera ignores the wheel and drags while the pointer is over the picture, so they adjust the picture instead.
  const isHovering = useRef(false);
  const isDragging = useRef(false);

  useEffect(() => {
    const loaded = new TextureLoader().load(reference.url, (result) => setTexture(result));
    loaded.colorSpace = SRGBColorSpace;
    return () => loaded.dispose();
  }, [reference.url]);

  // Removing the picture while the pointer is over it, or mid-drag, must not leave the camera stuck.
  useEffect(() => () => {
    if (controls) controls.enabled = true;
  }, [controls]);

  useEffect(() => {
    if (isAdjusting || !controls) return;
    isHovering.current = false;
    controls.enabled = true;
  }, [isAdjusting, controls]);

  if (!texture) return null;
  const image = texture.image as HTMLImageElement;
  const aspect = image.width / image.height;
  const height = reference.height;
  const width = height * aspect * reference.stretch;
  const [characterX, , characterZ] = character.pose.position ?? [0, 0, 0];
  const center = new Vector3(characterX + reference.offset[0], height / 2 + reference.offset[1], characterZ + DISTANCE_IN_FRONT_OF_CHARACTER);
  // Fingers need bigger corners than a mouse.
  const handleSize = matchMedia('(pointer: coarse)').matches ? Math.min(0.16, Math.max(0.05, Math.min(width, height) * 0.1)) : Math.min(0.08, Math.max(0.025, Math.min(width, height) * 0.05));

  const plane = new Plane(new Vector3(0, 0, 1), -center.z);
  const raycaster = new Raycaster();
  const pointerAt = (clientX: number, clientY: number) => {
    const bounds = canvas.getBoundingClientRect();
    raycaster.setFromCamera(toSourcePointer(new Vector2(((clientX - bounds.left) / bounds.width) * 2 - 1, -((clientY - bounds.top) / bounds.height) * 2 + 1)), camera);
    return raycaster.ray.intersectPlane(plane, new Vector3());
  };

  const place = (newCenter: Vector3, newWidth: number, newHeight: number) => {
    onChange({
      ...reference,
      offset: [roundToThousandths(newCenter.x - characterX), roundToThousandths(newCenter.y - newHeight / 2)],
      height: roundToThousandths(newHeight),
      stretch: roundToThousandths(newWidth / (newHeight * aspect)),
    });
  };

  const startDrag = (event: ThreeEvent<PointerEvent>, follow: (movement: Vector3, moveEvent: PointerEvent) => void) => {
    if (event.nativeEvent.button !== 0) return;
    event.stopPropagation();
    if (isDragging.current) return;
    const grabbed = pointerAt(event.nativeEvent.clientX, event.nativeEvent.clientY);
    if (!grabbed) return;
    const { pointerId } = event.nativeEvent;

    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const hit = pointerAt(moveEvent.clientX, moveEvent.clientY);
      if (hit) follow(hit.sub(grabbed), moveEvent);
    };
    const handleEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
      isDragging.current = false;
      if (controls) controls.enabled = !isHovering.current;
    };
    isDragging.current = true;
    if (controls) controls.enabled = false;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
  };

  // One finger moves the picture; a second finger anywhere turns it into a pinch that zooms around the fingers.
  const moveOrPinch = (event: ThreeEvent<PointerEvent>) => {
    if (event.nativeEvent.button !== 0) return;
    event.stopPropagation();
    // A second finger landing on the picture joins the gesture already running (its window listener), not a new one.
    if (isDragging.current) return;
    const fingers = new Map([[event.pointerId, { clientX: event.nativeEvent.clientX, clientY: event.nativeEvent.clientY }]]);
    let placed = { center: center.clone(), width, height };
    let start = { ...placed, anchor: center.clone(), spread: 1 };

    const measureFingers = () => {
      const points = [...fingers.values()].slice(0, 2).map((finger) => pointerAt(finger.clientX, finger.clientY));
      if (points.some((point) => !point)) return null;
      const [first, second] = points as Vector3[];
      if (!second) return { anchor: first, spread: 1 };
      return { anchor: first.clone().add(second).multiplyScalar(0.5), spread: Math.max(0.01, first.distanceTo(second)) };
    };
    const restart = () => {
      const measured = measureFingers();
      if (measured) start = { center: placed.center.clone(), width: placed.width, height: placed.height, ...measured };
    };
    restart();

    const handleDown = (downEvent: PointerEvent) => {
      if (fingers.size >= 2) return;
      fingers.set(downEvent.pointerId, { clientX: downEvent.clientX, clientY: downEvent.clientY });
      restart();
    };
    const handleMove = (moveEvent: PointerEvent) => {
      if (!fingers.has(moveEvent.pointerId)) return;
      fingers.set(moveEvent.pointerId, { clientX: moveEvent.clientX, clientY: moveEvent.clientY });
      const measured = measureFingers();
      if (!measured) return;
      const newHeight = Math.min(MAX_HEIGHT_METERS, Math.max(MIN_HEIGHT_METERS, (start.height * measured.spread) / start.spread));
      const factor = newHeight / start.height;
      placed = { center: measured.anchor.clone().add(start.center.clone().sub(start.anchor).multiplyScalar(factor)), width: start.width * factor, height: newHeight };
      place(placed.center, placed.width, placed.height);
    };
    const handleEnd = (endEvent: PointerEvent) => {
      if (!fingers.delete(endEvent.pointerId)) return;
      if (fingers.size > 0) {
        restart();
        return;
      }
      window.removeEventListener('pointerdown', handleDown);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
      isDragging.current = false;
      if (controls) controls.enabled = !isHovering.current;
    };
    isDragging.current = true;
    if (controls) controls.enabled = false;
    window.addEventListener('pointerdown', handleDown);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
  };

  const zoomAround = (event: ThreeEvent<WheelEvent>) => {
    event.stopPropagation();
    const { clientX, clientY, deltaY, deltaMode } = event.nativeEvent;
    const pointer = pointerAt(clientX, clientY) ?? center.clone();
    const pixels = deltaMode === 1 ? deltaY * WHEEL_LINE_PIXELS : deltaY;
    const newHeight = Math.min(MAX_HEIGHT_METERS, Math.max(MIN_HEIGHT_METERS, height * Math.exp(-pixels * WHEEL_ZOOM_SPEED)));
    const factor = newHeight / height;
    place(pointer.clone().add(center.clone().sub(pointer).multiplyScalar(factor)), width * factor, newHeight);
  };

  const resizeFromCorner = (event: ThreeEvent<PointerEvent>, signX: number, signY: number) => {
    const opposite = new Vector3(center.x - (signX * width) / 2, center.y - (signY * height) / 2, center.z);
    startDrag(event, (movement, moveEvent) => {
      let newWidth = Math.max(MIN_SIDE_METERS, width + signX * movement.x);
      let newHeight = Math.min(MAX_HEIGHT_METERS, Math.max(MIN_HEIGHT_METERS, height + signY * movement.y));
      if (!moveEvent.shiftKey) {
        const factor = Math.min(MAX_HEIGHT_METERS / height, Math.max(MIN_HEIGHT_METERS / height, Math.max(newWidth / width, newHeight / height)));
        newWidth = width * factor;
        newHeight = height * factor;
      }
      place(opposite.clone().add(new Vector3((signX * newWidth) / 2, (signY * newHeight) / 2, 0)), newWidth, newHeight);
    });
  };

  const corners = CORNER_SIGNS.map(([signX, signY]) => new Vector3(center.x + (signX * width) / 2, center.y + (signY * height) / 2, center.z + 0.002));

  return (
    <group visible={isVisible}>
      <mesh
        position={center}
        scale={[width, height, 1]}
        onPointerDown={isAdjusting ? moveOrPinch : undefined}
        onWheel={isAdjusting ? zoomAround : undefined}
        onPointerOver={
          isAdjusting
            ? () => {
                isHovering.current = true;
                if (controls) controls.enabled = false;
              }
            : undefined
        }
        onPointerOut={
          isAdjusting
            ? () => {
                isHovering.current = false;
                if (controls && !isDragging.current) controls.enabled = true;
              }
            : undefined
        }
      >
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={texture} transparent opacity={reference.opacity} depthWrite={false} />
      </mesh>
      {isAdjusting && (
        <>
          <Line points={[...corners, corners[0]]} color={ADJUST_COLOR} lineWidth={2} depthTest={false} renderOrder={10} raycast={() => null} />
          {CORNER_SIGNS.map(([signX, signY], index) => (
            <mesh key={index} position={corners[index]} renderOrder={11} onPointerDown={(event) => resizeFromCorner(event, signX, signY)}>
              <planeGeometry args={[handleSize, handleSize]} />
              <meshBasicMaterial color={ADJUST_COLOR} depthTest={false} />
            </mesh>
          ))}
        </>
      )}
    </group>
  );
}
// #endregion

// #region Helpers
function roundToThousandths(value: number) {
  return Math.round(value * 1000) / 1000;
}
// #endregion
