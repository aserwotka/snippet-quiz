import { useState } from "react";
import { parsePoints } from "./points.ts";

interface Props { label?: string; value: number; min?: number; max: number; disabled?: boolean; onChange: (value: number) => void }

/** Kept as text while typing, so the field can be empty for a moment. Values above the maximum are lowered to it. */
export function NumberInput({ label, value, min = 0, max, disabled = false, onChange }: Props) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input type="number" aria-label={label} min={min} max={max} disabled={disabled} value={text ?? value} onBlur={() => setText(null)}
      onChange={(e) => {
        const number = Number(e.target.value);
        setText(number > max ? String(max) : e.target.value);
        if (e.target.value !== "" && Number.isInteger(number) && number >= min) onChange(Math.min(number, max));
      }} />
  );
}

/** Points for the first, second... correct answer. `onValid` tells whether the text typed so far makes sense. */
export function PointsListInput({ label, value, onChange, onValid }: { label?: string; value: number[]; onChange: (value: number[]) => void; onValid?: (valid: boolean) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input aria-label={label} value={text ?? value.join(", ")} aria-invalid={text !== null && !parsePoints(text)}
      onBlur={() => { setText(null); onValid?.(true); }}
      onChange={(e) => { setText(e.target.value); const next = parsePoints(e.target.value); onValid?.(!!next); if (next) onChange(next); }} />
  );
}

export const PointsListHint = ({ valid }: { valid: boolean }) => (
  <small className={valid ? "muted" : "error"}>
    {valid ? "Najszybszy gracz dostaje pierwszą wartość, następny drugą itd. Pozostali dostają ostatnią." : "Wpisz od 1 do 8 liczb oddzielonych przecinkami, np. 10, 5, 3, 2, 1, 0."}
  </small>
);

/** The same with a label and an explanation. */
export function PointsListField({ label, value, onChange }: { label: string; value: number[]; onChange: (value: number[]) => void }) {
  const [valid, setValid] = useState(true);
  return (
    <label className="field">{label}
      <PointsListInput value={value} onChange={onChange} onValid={setValid} />
      <PointsListHint valid={valid} />
    </label>
  );
}
