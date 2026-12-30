import { useState } from "react";
import type { Choice, Question } from "./api.ts";

export const MAX_OPTION_LENGTH = 200;
const MAX_WRONG = 5, MAX_PLACES = 8, DEFAULT_LIMIT = 20;
export const DEFAULT_CHOICE: Choice = { wrong: ["", "", ""], timeLimit: DEFAULT_LIMIT, points: [4, 2, 1, 0] };

/** Accepts for example "4, 2, 1, 0" or "4-2-1-0". Null when it is not a list of points. */
export function parsePoints(text: string): number[] | null {
  const parts = text.split(/[\s,;-]+/).filter(Boolean);
  if (parts.length < 1 || parts.length > MAX_PLACES || !parts.every((p) => /^\d{1,4}$/.test(p) && Number(p) <= 1000)) return null;
  return parts.map(Number);
}

interface Props { answer: string; choice: Choice; onChange: (patch: Partial<Question>) => void }

/** Options, time limit and points of a multiple choice question. */
export function ChoiceFields({ answer, choice, onChange }: Props) {
  const { wrong, timeLimit, points } = choice;
  // Kept as text while typing, so that unfinished values are possible for a moment.
  const [pointsText, setPointsText] = useState(points.join(", "));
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
      <label className="field">Punkty za kolejne poprawne odpowiedzi
        <input value={pointsText} aria-invalid={!parsePoints(pointsText)} onBlur={() => setPointsText(points.join(", "))}
          onChange={(e) => { setPointsText(e.target.value); const next = parsePoints(e.target.value); if (next) patch({ points: next }); }} />
        <small className={parsePoints(pointsText) ? "muted" : "error"}>
          {parsePoints(pointsText) ? "Najszybszy gracz dostaje pierwszą wartość, następny drugą itd. Pozostali dostają ostatnią." : "Wpisz od 1 do 8 liczb oddzielonych przecinkami, np. 4, 2, 1, 0."}
        </small>
      </label>
    </>
  );
}
