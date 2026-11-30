/*
 * A color field that works the same everywhere: a swatch that opens a color wheel (hue around, strength outward),
 * a brightness slider and a hex box. Android's built-in color input only offers a short list of swatches.
 * Colors go in and out as "#rrggbb", like the native input did.
 */

// #region Setup
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
// #endregion

// #region Config
const WHEEL_PIXELS = 200;
interface Hsv {
  hue: number;
  saturation: number;
  value: number;
}
// #endregion

// #region Main flow
export function ColorPicker({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  const [isOpen, setIsOpen] = useState(false);
  // Kept apart from the hex so the hue survives going through grey or black.
  const [hsv, setHsv] = useState(() => hexToHsv(value));
  const [typed, setTyped] = useState(value);
  const wheel = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (hsvToHex(hsv) !== value.toLowerCase()) setHsv(hexToHsv(value));
    setTyped(value);
  }, [value]);

  useEffect(() => {
    const canvas = wheel.current;
    if (!isOpen || !canvas) return;
    const context = canvas.getContext('2d')!;
    const pixels = context.createImageData(WHEEL_PIXELS, WHEEL_PIXELS);
    const radius = WHEEL_PIXELS / 2;
    for (let y = 0; y < WHEEL_PIXELS; y++) {
      for (let x = 0; x < WHEEL_PIXELS; x++) {
        const distance = Math.hypot(x + 0.5 - radius, y + 0.5 - radius) / radius;
        if (distance > 1) continue;
        const hue = (Math.atan2(y + 0.5 - radius, x + 0.5 - radius) * 180) / Math.PI;
        const [red, green, blue] = hsvToRgb({ hue: (hue + 360) % 360, saturation: distance, value: hsv.value });
        const index = (y * WHEEL_PIXELS + x) * 4;
        pixels.data[index] = red;
        pixels.data[index + 1] = green;
        pixels.data[index + 2] = blue;
        pixels.data[index + 3] = 255;
      }
    }
    context.putImageData(pixels, 0, 0);
  }, [isOpen, hsv.value]);

  const choose = (next: Hsv) => {
    setHsv(next);
    onChange(hsvToHex(next));
  };

  const pickOnWheel = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.type === 'pointerdown') event.currentTarget.setPointerCapture(event.pointerId);
    else if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;
    const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    choose({ ...hsv, hue, saturation: Math.min(1, Math.hypot(x, y) * 2) });
  };

  const markerAngle = (hsv.hue * Math.PI) / 180;
  return (
    <div className="field color-field">
      <span>{label}</span>
      <button type="button" className="color-swatch" style={{ background: value }} aria-expanded={isOpen} aria-label={`${label}: ${value}. Change`} onClick={() => setIsOpen(!isOpen)} />
      {isOpen && (
        <div className="color-picker">
          <div className="color-wheel">
            <canvas ref={wheel} width={WHEEL_PIXELS} height={WHEEL_PIXELS} onPointerDown={pickOnWheel} onPointerMove={pickOnWheel} />
            <span className="color-wheel-marker" style={{ left: `${50 + Math.cos(markerAngle) * hsv.saturation * 50}%`, top: `${50 + Math.sin(markerAngle) * hsv.saturation * 50}%`, background: value }} />
          </div>
          <label className="slider">
            <span>Brightness</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={hsv.value}
              style={{ background: `linear-gradient(to right, #000, ${hsvToHex({ ...hsv, value: 1 })})` }}
              className="color-brightness"
              onChange={(event) => choose({ ...hsv, value: Number(event.target.value) })}
            />
          </label>
          <div className="row">
            <input
              className="color-hex"
              value={typed}
              aria-label={`${label} as hex`}
              spellCheck={false}
              onChange={(event) => {
                setTyped(event.target.value);
                const hex = event.target.value.trim().replace(/^#?/, '#').toLowerCase();
                if (/^#[0-9a-f]{6}$/.test(hex)) choose(hexToHsv(hex));
              }}
            />
            <button type="button" onClick={() => setIsOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
// #endregion

// #region Helpers
function hexToHsv(hex: string): Hsv {
  const number = parseInt(hex.slice(1, 7), 16) || 0;
  const red = ((number >> 16) & 255) / 255;
  const green = ((number >> 8) & 255) / 255;
  const blue = (number & 255) / 255;
  const max = Math.max(red, green, blue);
  const range = max - Math.min(red, green, blue);
  let hue = 0;
  if (range > 0 && max === red) hue = 60 * (((green - blue) / range + 6) % 6);
  else if (range > 0 && max === green) hue = 60 * ((blue - red) / range + 2);
  else if (range > 0) hue = 60 * ((red - green) / range + 4);
  return { hue, saturation: max === 0 ? 0 : range / max, value: max };
}

function hsvToRgb({ hue, saturation, value }: Hsv): [number, number, number] {
  const channel = (offset: number) => {
    const k = (offset + hue / 60) % 6;
    return Math.round(255 * (value - value * saturation * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [channel(5), channel(3), channel(1)];
}

function hsvToHex(hsv: Hsv) {
  return `#${hsvToRgb(hsv).map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}
// #endregion
