import { useState } from "react";
import { Dialog } from "./Dialog.tsx";
import { LEVELS, LEVEL_NAMES, type Level } from "./levels.ts";
import { NumberInput, PointsListHint, PointsListInput } from "./NumberInput.tsx";
import { MAX_POINTS } from "./points.ts";
import { readScoring, saveScoring, type LevelScoring, type Scoring } from "./scoring.ts";

/** One scoring for all question sets. Changes are saved at once. */
export function ScoringDialog({ onClose }: { onClose: () => void }) {
  const [scoring, setScoring] = useState(readScoring);
  const [valid, setValid] = useState(true);
  const change = (next: Scoring) => { saveScoring(next); setScoring(next); };
  const patch = (level: Level, values: Partial<LevelScoring>) =>
    change({ ...scoring, levels: { ...scoring.levels, [level]: { ...scoring.levels[level], ...values } } });
  return (
    <Dialog title="Punktacja" wide onClose={onClose}>
      <div className="scoring">
        <label className="uniform"><input type="checkbox" checked={scoring.uniform} onChange={(e) => change({ ...scoring, uniform: e.target.checked })} /> Jednakowa punktacja we wszystkich zestawach</label>
        <p className="muted">{scoring.uniform
          ? "Obowiązuje w każdej nowej sesji. Punkty zapisane wcześniej w pytaniach są pomijane, ale nie zostaną skasowane."
          : "Obowiązują punkty zapisane w pytaniach. Poniższe wartości dostaną tylko nowe pytania, według poziomu swojego zestawu."}</p>
        <table>
          <thead><tr><th>Poziom</th><th>Kto pierwszy</th><th>Głosowanie, kolejne poprawne odpowiedzi</th><th>Kara za błąd (0 = brak)</th></tr></thead>
          <tbody>
            {LEVELS.map((level) => {
              const name = LEVEL_NAMES[level], values = scoring.levels[level];
              return (
                <tr key={level}>
                  <th scope="row">{name}</th>
                  <td><NumberInput label={`${name}: kto pierwszy`} value={values.points} max={MAX_POINTS} onChange={(points) => patch(level, { points })} /></td>
                  <td><PointsListInput label={`${name}: głosowanie`} value={values.orderPoints} onChange={(orderPoints) => patch(level, { orderPoints })} onValid={setValid} /></td>
                  <td><NumberInput label={`${name}: kara`} value={values.penalty} max={MAX_POINTS} onChange={(penalty) => patch(level, { penalty })} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <PointsListHint valid={valid} />
      </div>
      <div className="dialog-buttons"><button className="primary" onClick={onClose}>Gotowe</button></div>
    </Dialog>
  );
}
