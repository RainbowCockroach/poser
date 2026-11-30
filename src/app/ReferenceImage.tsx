/*
 * A character's reference picture: a flat image standing behind it, facing the flat front view, as tall as the
 * character at first. With "Adjust on canvas" on, dragging the picture moves it, the mouse wheel over it zooms around
 * the pointer, and dragging a corner resizes it from the opposite corner (hold Shift to stretch it freely).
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
  // 1 = as tall as the character.
  scale: number;
  // Width on top of the picture's own proportions; 1 = undistorted.
  stretch: number;
  isAdjusting: boolean;
}

const MIN_REFERENCE_SCALE = 0.1;
const MAX_REFERENCE_SCALE = 10;
const DISTANCE_BEHIND_CHARACTER = 0.4;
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
  const characterHeight = character.profile.heightCm / 100;
  const height = characterHeight * reference.scale;
  const width = characterHeight * aspect * reference.scale * reference.stretch;
  const [characterX, , characterZ] = character.pose.position ?? [0, 0, 0];
  const center = new Vector3(characterX + reference.offset[0], height / 2 + reference.offset[1], characterZ - DISTANCE_BEHIND_CHARACTER);
  const minHeight = characterHeight * MIN_REFERENCE_SCALE;
  const maxHeight = characterHeight * MAX_REFERENCE_SCALE;
  const handleSize = Math.min(0.08, Math.max(0.025, Math.min(width, height) * 0.05));

  const plane = new Plane(new Vector3(0, 0, 1), -center.z);
  const raycaster = new Raycaster();
  const pointerAt = (clientX: number, clientY: number) => {
    const bounds = canvas.getBoundingClientRect();
    raycaster.setFromCamera(toSourcePointer(new Vector2(((clientX - bounds.left) / bounds.width) * 2 - 1, -((clientY - bounds.top) / bounds.height) * 2 + 1)), camera);
    return raycaster.ray.intersectPlane(plane, new Vector3());
  };

  const place = (newCenter: Vector3, newWidth: number, newHeight: number) => {
    const scale = newHeight / characterHeight;
    onChange({
      ...reference,
      offset: [roundToThousandths(newCenter.x - characterX), roundToThousandths(newCenter.y - newHeight / 2)],
      scale: roundToThousandths(scale),
      stretch: roundToThousandths(newWidth / (characterHeight * aspect * scale)),
    });
  };

  const startDrag = (event: ThreeEvent<PointerEvent>, follow: (movement: Vector3, moveEvent: PointerEvent) => void) => {
    if (event.nativeEvent.button !== 0) return;
    event.stopPropagation();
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

  const zoomAround = (event: ThreeEvent<WheelEvent>) => {
    event.stopPropagation();
    const { clientX, clientY, deltaY, deltaMode } = event.nativeEvent;
    const pointer = pointerAt(clientX, clientY) ?? center.clone();
    const pixels = deltaMode === 1 ? deltaY * WHEEL_LINE_PIXELS : deltaY;
    const newHeight = Math.min(maxHeight, Math.max(minHeight, height * Math.exp(-pixels * WHEEL_ZOOM_SPEED)));
    const factor = newHeight / height;
    place(pointer.clone().add(center.clone().sub(pointer).multiplyScalar(factor)), width * factor, newHeight);
  };

  const resizeFromCorner = (event: ThreeEvent<PointerEvent>, signX: number, signY: number) => {
    const opposite = new Vector3(center.x - (signX * width) / 2, center.y - (signY * height) / 2, center.z);
    startDrag(event, (movement, moveEvent) => {
      let newWidth = Math.max(MIN_SIDE_METERS, width + signX * movement.x);
      let newHeight = Math.min(maxHeight, Math.max(minHeight, height + signY * movement.y));
      if (!moveEvent.shiftKey) {
        const factor = Math.min(maxHeight / height, Math.max(minHeight / height, Math.max(newWidth / width, newHeight / height)));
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
        renderOrder={-1}
        onPointerDown={isAdjusting ? (event) => startDrag(event, (movement) => place(center.clone().add(movement.setZ(0)), width, height)) : undefined}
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
