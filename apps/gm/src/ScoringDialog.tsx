import { useState } from "react";
import { Dialog } from "./Dialog.tsx";
import { NumberInput, PointsListField } from "./NumberInput.tsx";
import { MAX_POINTS } from "./points.ts";
import { readScoring, saveScoring, type Scoring } from "./scoring.ts";

/** One scoring for all question sets. Changes are saved at once. */
export function ScoringDialog({ onClose }: { onClose: () => void }) {
  const [scoring, setScoring] = useState(readScoring);
  const change = (patch: Partial<Scoring>) => { const next = { ...scoring, ...patch }; saveScoring(next); setScoring(next); };
  return (
    <Dialog title="Punktacja" onClose={onClose}>
      <div className="scoring">
        <label className="uniform"><input type="checkbox" checked={scoring.uniform} onChange={(e) => change({ uniform: e.target.checked })} /> Jednakowa punktacja we wszystkich zestawach</label>
        <p className="muted">{scoring.uniform
          ? "Obowiązuje w każdej nowej sesji. Punkty zapisane wcześniej w pytaniach są pomijane, ale nie zostaną skasowane."
          : "Obowiązują punkty zapisane w pytaniach. Poniższe wartości dostaną tylko nowe pytania."}</p>
        <label className="field">Kto pierwszy: punkty za poprawną odpowiedź<NumberInput value={scoring.points} max={MAX_POINTS} onChange={(points) => change({ points })} /></label>
        <PointsListField label="Głosowanie: punkty za kolejne poprawne odpowiedzi" value={scoring.orderPoints} onChange={(orderPoints) => change({ orderPoints })} />
        <label className="field">Kara za błąd (0 = brak)<NumberInput value={scoring.penalty} max={MAX_POINTS} onChange={(penalty) => change({ penalty })} /></label>
      </div>
      <div className="dialog-buttons"><button className="primary" onClick={onClose}>Gotowe</button></div>
    </Dialog>
  );
}
