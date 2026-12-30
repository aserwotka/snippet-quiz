import { useState } from "react";
import type { Choice, Question } from "./api.ts";
import { PointsListField } from "./NumberInput.tsx";

export const MAX_OPTION_LENGTH = 200;
const MAX_WRONG = 5, DEFAULT_LIMIT = 20;
export const newChoice = (points: number[]): Choice => ({ wrong: ["", "", ""], timeLimit: DEFAULT_LIMIT, points });

interface Props { answer: string; choice: Choice; showPoints: boolean; onChange: (patch: Partial<Question>) => void }

/** Options, time limit and points of a multiple choice question. */
export function ChoiceFields({ answer, choice, showPoints, onChange }: Props) {
  const { wrong, timeLimit, points } = choice;
  // Kept as text while typing, so that unfinished values are possible for a moment.
  const [limitText, setLimitText] = useState(String(timeLimit || DEFAULT_LIMIT));
  const patch = (change: Partial<Choice>) => onChange({ choice: { ...choice, ...change } });
  const setLimit = (text: string) => {
    setLimitText(text);
    const seconds = Number(text);
    if (Number.isInteger(seconds) && seconds >= 5 && seconds <= 600) patch({ timeLimit: seconds });
  };

  return (
    <>
      <label className="field">Poprawna odpowiedź<input className="correct" value={answer} maxLength={MAX_OPTION_LENGTH} onChange={(e) => onChange({ answer: e.target.value })} /></label>
      <fieldset className="wrong-options">
        <legend>Błędne odpowiedzi</legend>
        {wrong.map((text, i) => (
          <div key={i}>
            <input aria-label={`Błędna odpowiedź ${i + 1}`} value={text} maxLength={MAX_OPTION_LENGTH} onChange={(e) => patch({ wrong: wrong.map((w, k) => (k === i ? e.target.value : w)) })} />
            <button aria-label={`Usuń błędną odpowiedź ${i + 1}`} title="Usuń odpowiedź" disabled={wrong.length === 1} onClick={() => patch({ wrong: wrong.filter((_, k) => k !== i) })}>✕</button>
          </div>
        ))}
        {wrong.length < MAX_WRONG && <button onClick={() => patch({ wrong: [...wrong, ""] })}>Dodaj odpowiedź</button>}
      </fieldset>
      <p className="muted">Kolejność odpowiedzi jest losowana w każdej grze.</p>
      <div className="points">
        <label className="field">Limit czasu (5-600 s)
          <input type="number" min={5} max={600} value={timeLimit ? limitText : ""} disabled={!timeLimit} onChange={(e) => setLimit(e.target.value)} onBlur={() => setLimitText(String(timeLimit || DEFAULT_LIMIT))} />
        </label>
        <label className="no-limit"><input type="checkbox" checked={!timeLimit} onChange={(e) => { setLimitText(String(DEFAULT_LIMIT)); patch({ timeLimit: e.target.checked ? 0 : DEFAULT_LIMIT }); }} /> Bez limitu</label>
      </div>
      {showPoints && <PointsListField label="Punkty za kolejne poprawne odpowiedzi" value={points} onChange={(next) => patch({ points: next })} />}
    </>
  );
}
