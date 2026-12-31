import { useRef } from "react";

interface Part { id: string; name: string; color: string; weight: number }

const SMALLEST = 1;

/** One bar divided between the sets. Each handle moves the boundary between two neighbours. */
export function Proportions({ parts, disabled, onChange }: { parts: Part[]; disabled: boolean; onChange: (weights: Map<string, number>) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const sum = parts.reduce((all, p) => all + p.weight, 0);
  const percent = parts.map((p) => (p.weight / sum) * 100);
  /** Where each part ends, in percent of the bar. */
  const ends = percent.map((_, i) => percent.slice(0, i + 1).reduce((a, b) => a + b, 0));
  const move = (i: number, to: number) => {
    const from = ends[i - 1] ?? 0, until = ends[i + 1]!;
    const at = Math.max(from + SMALLEST, Math.min(until - SMALLEST, Math.round(to)));
    onChange(new Map(parts.map((p, n) => [p.id, n === i ? at - from : n === i + 1 ? until - at : percent[n]!])));
  };
  return (
    <div className={disabled ? "proportions off" : "proportions"} ref={bar}>
      {parts.map((p, i) => (
        <div key={p.id} className="part" style={{ width: `${percent[i]}%`, background: p.color }} title={`${p.name}: ${Math.round(percent[i]!)}%`}>
          <span>{p.name}</span><strong>{Math.round(percent[i]!)}%</strong>
        </div>
      ))}
      {parts.slice(1).map((next, i) => (
        <div key={next.id} className="boundary" role="slider" tabIndex={disabled ? -1 : 0} aria-disabled={disabled} style={{ left: `${ends[i]}%` }}
          aria-label={`Granica: ${parts[i]!.name} i ${next.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ends[i]!)}
          aria-valuetext={`${parts[i]!.name} ${Math.round(percent[i]!)}%, ${next.name} ${Math.round(percent[i + 1]!)}%`}
          onPointerDown={(e) => { if (!disabled) e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => {
            if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const { left, width } = bar.current!.getBoundingClientRect();
            move(i, ((e.clientX - left) / width) * 100);
          }}
          onKeyDown={(e) => {
            const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key];
            if (disabled || !step) return;
            e.preventDefault();
            move(i, ends[i]! + step);
          }} />
      ))}
    </div>
  );
}
