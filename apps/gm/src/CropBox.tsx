import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { Crop } from "./api.ts";

const MIN_SIZE = 0.02;
const CORNERS = ["nw", "ne", "sw", "se"] as const;
type Point = { x: number; y: number };
type Drag = { start: Crop; from: Point } & ({ kind: "move" } | { kind: "draw"; anchor: Point });

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function between(a: Point, b: Point): Crop {
  const width = Math.max(MIN_SIZE, Math.abs(a.x - b.x)), height = Math.max(MIN_SIZE, Math.abs(a.y - b.y));
  return { x: clamp(Math.min(a.x, b.x), 0, 1 - width), y: clamp(Math.min(a.y, b.y), 0, 1 - height), width, height };
}

const moved = (crop: Crop, dx: number, dy: number): Crop =>
  ({ ...crop, x: clamp(crop.x + dx, 0, 1 - crop.width), y: clamp(crop.y + dy, 0, 1 - crop.height) });

/** The photo with a selection: drag on the photo to draw it, inside it to move it, or by a corner to resize it. */
export function CropBox({ src, crop, onChange, onError }: { src: string; crop: Crop; onChange: (crop: Crop) => void; onError: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  const point = (event: PointerEvent): Point => {
    const r = box.current!.getBoundingClientRect();
    return { x: clamp((event.clientX - r.left) / r.width, 0, 1), y: clamp((event.clientY - r.top) / r.height, 0, 1) };
  };

  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const from = point(event);
    const corner = (event.target as HTMLElement).dataset.corner;
    const inside = from.x >= crop.x && from.x <= crop.x + crop.width && from.y >= crop.y && from.y <= crop.y + crop.height;
    const whole = crop.width > 0.99 && crop.height > 0.99;
    if (corner) {
      const anchor = { x: corner.includes("w") ? crop.x + crop.width : crop.x, y: corner.includes("n") ? crop.y + crop.height : crop.y };
      drag.current = { kind: "draw", start: crop, from, anchor };
    } else if (inside && !whole) drag.current = { kind: "move", start: crop, from };
    else drag.current = { kind: "draw", start: crop, from, anchor: from };
    box.current!.setPointerCapture(event.pointerId);
  };

  const move = (event: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const to = point(event);
    // A click without dragging must not replace the selection.
    if (d.kind === "draw" && Math.abs(to.x - d.from.x) < 0.005 && Math.abs(to.y - d.from.y) < 0.005) return onChange(d.start);
    onChange(d.kind === "move" ? moved(d.start, to.x - d.from.x, to.y - d.from.y) : between(d.anchor, to));
  };

  const key = (event: KeyboardEvent) => {
    const step = 0.01;
    const direction = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!direction) return;
    event.preventDefault();
    const [dx, dy] = direction as [number, number];
    onChange(event.shiftKey
      ? { ...crop, width: clamp(crop.width + dx, MIN_SIZE, 1 - crop.x), height: clamp(crop.height + dy, MIN_SIZE, 1 - crop.y) }
      : moved(crop, dx, dy));
  };

  return (
    <div ref={box} className="crop-box" onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <img src={src} alt="Całe zdjęcie" draggable={false} onError={onError} />
      <div className="crop-selection" tabIndex={0} role="group" onKeyDown={key}
        aria-label="Zaznaczony fragment. Strzałki przesuwają, Shift i strzałki zmieniają rozmiar."
        style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.width * 100}%`, height: `${crop.height * 100}%` }}>
        {CORNERS.map((c) => <span key={c} data-corner={c} className={`corner ${c}`} />)}
      </div>
    </div>
  );
}
