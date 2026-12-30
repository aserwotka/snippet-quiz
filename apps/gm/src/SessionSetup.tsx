import { useState } from "react";
import { randomCode } from "@snippet-quiz/shared";
import { api, type Question, type QuizSetSummary } from "./api.ts";
import { LEVEL_NAMES } from "./levels.ts";
import { NumberInput, PointsListInput } from "./NumberInput.tsx";
import { MAX_POINTS } from "./points.ts";
import { readScoring, scored } from "./scoring.ts";
import { distribute, draw, type Item, type SessionPlan } from "./sessions.ts";
import { questionCount } from "./words.ts";

interface Props { sets: QuizSetSummary[]; first: string; onBack: () => void; onOpen: (plan: SessionPlan) => Promise<void> }

/** Choosing questions for a new session and, optionally, changing their scoring. */
export function SessionSetup({ sets, first, onBack, onOpen }: Props) {
  const usable = sets.filter((s) => s.readable);
  const available = (id: string) => usable.find((s) => s.id === id)!.readyCount;
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(() => new Map([[first, available(first)]]));
  // Until the Game Master chooses a number, all questions are played.
  const [limited, setLimited] = useState(false);
  const [random, setRandom] = useState(true);
  /** Drawn for the review; forgotten when the choice of questions changes. */
  const [items, setItems] = useState<Item[] | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [scoring] = useState(readScoring);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const most = [...counts.keys()].reduce((sum, id) => sum + available(id), 0);
  const change = (next: ReadonlyMap<string, number>) => { setCounts(next); setItems(null); };
  const split = (ids: string[], wanted: number) => {
    const shares = distribute(wanted, ids.map(available));
    change(new Map(ids.map((id, i) => [id, shares[i]!])));
  };
  const toggle = (id: string) => {
    // Without shuffling the sets are played in the order in which they were chosen.
    const ids = counts.has(id) ? [...counts.keys()].filter((other) => other !== id) : [...counts.keys(), id];
    split(ids, limited && total > 0 ? total : Infinity);
  };

  const drawItems = async () => (await drawQuestions()).map((item) => ({ ...item, question: scored(item.question, item.level, scoring) }));
  const drawQuestions = async () => draw(await Promise.all([...counts].map(async ([id, count]) => ({ id, count, set: await api.open(id) }))), random);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try { await action(); } catch (error) { console.error(error); setFailed(true); }
    setBusy(false);
  };
  const review = () => run(async () => { setItems(items ?? await drawItems()); setReviewing(true); });
  const open = () => run(async () => {
    const name = [...counts].filter(([, count]) => count > 0).map(([id]) => usable.find((s) => s.id === id)!.name).join(", ").slice(0, 200);
    await onOpen({ id: randomCode(16), name, items: items ?? await drawItems(), previous: null });
  });
  const openButton = <button className="primary" disabled={busy || total === 0} onClick={open}>{busy ? "Przygotowywanie…" : "Otwórz sesję"}</button>;
  const failure = failed && <p className="error" role="alert">Nie udało się przygotować gry. Sprawdź w edytorze, czy pytania mają swoje zdjęcia i filmy.</p>;

  if (reviewing && items) return (
    <main className="home setup">
      <header><button disabled={busy} onClick={() => setReviewing(false)}>Wstecz</button><h1>Punktacja w tej sesji</h1>{openButton}</header>
      {failure}
      <Review items={items} names={new Map(sets.map((s) => [s.id, s.name]))} onChange={setItems} />
    </main>
  );
  return (
    <main className="home setup">
      <header><button disabled={busy} onClick={onBack}>Wróć do zestawów</button><h1>Nowa sesja</h1></header>
      <section className="panel" aria-label="Zestawy pytań">
        <h2>Zestawy pytań</h2>
        <ul>
          {usable.map((s) => (
            <li key={s.id}>
              <label>
                <input type="checkbox" checked={counts.has(s.id)} disabled={s.readyCount === 0} onChange={() => toggle(s.id)} />
                <span>{s.name}{s.readyCount < s.questionCount && <small className="muted">Niedokończone pytania zostaną pominięte ({s.questionCount - s.readyCount} z {s.questionCount})</small>}</span>
              </label>
              {counts.has(s.id) && (
                <><NumberInput label={`Liczba pytań: ${s.name}`} value={counts.get(s.id)!} max={s.readyCount}
                  onChange={(count) => { setLimited(true); change(new Map(counts).set(s.id, count)); }} /> <span className="muted">z {s.readyCount}</span></>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="panel setup-options">
        <label>Razem pytań <NumberInput value={total} min={1} max={Math.max(1, most)} disabled={counts.size === 0} onChange={(wanted) => { setLimited(true); split([...counts.keys()], wanted); }} /></label>
        {counts.size > 1 && <p className="muted">Zmiana tej liczby dzieli pytania po równo między zestawy. Inne proporcje ustawisz przy zestawach.</p>}
        <fieldset className="kind">
          <legend>Kolejność</legend>
          <label><input type="radio" name="order" checked={random} onChange={() => { setRandom(true); setItems(null); }} /> Losowa</label>
          <label><input type="radio" name="order" checked={!random} onChange={() => { setRandom(false); setItems(null); }} /> Jak w zestawie, od pierwszego pytania</label>
        </fieldset>
        <p className="muted">{scoring.uniform
          ? "Punktacja jednakowa we wszystkich zestawach, zależna od poziomu trudności pytania. Wartości ustawisz na stronie głównej, przycisk „Punktacja”."
          : "Punktacja zapisana w pytaniach."}</p>
      </section>
      {failure}
      <div className="setup-buttons">{openButton}<button disabled={busy || total === 0} onClick={review}>Zmień punktację</button></div>
    </main>
  );
}

function Review({ items, names, onChange }: { items: Item[]; names: ReadonlyMap<string, string>; onChange: (items: Item[]) => void }) {
  const [penalty, setPenalty] = useState(0);
  const patch = (at: number, change: Partial<Question>) => onChange(items.map((item, i) => (i === at ? { ...item, question: { ...item.question, ...change } } : item)));
  const several = new Set(items.map((i) => i.setId)).size > 1;
  return (
    <>
      <p className="muted">{questionCount(items.length)}. Zmiany dotyczą tylko tej sesji, zestawy pozostaną bez zmian.</p>
      <div className="setup-buttons">
        <label>Kara za błąd we wszystkich pytaniach <NumberInput value={penalty} max={MAX_POINTS} onChange={setPenalty} /></label>
        <button onClick={() => onChange(items.map((i) => ({ ...i, question: { ...i.question, penalty } })))}>Ustaw</button>
      </div>
      <table className="panel">
        <thead><tr><th>Nr</th><th>Pytanie</th><th>Poziom</th><th>Punkty</th><th>Kara</th></tr></thead>
        <tbody>
          {items.map(({ setId, level, question: q }, i) => (
            <tr key={`${setId} ${q.id}`}>
              <td>{i + 1}</td>
              <td>{q.name || q.answer}<small className="muted">{several && `${names.get(setId)}: `}{q.text}</small></td>
              <td>{LEVEL_NAMES[level]}</td>
              <td>{q.choice
                ? <PointsListInput label={`Punkty, pytanie ${i + 1}`} value={q.choice.points} onChange={(points) => patch(i, { choice: { ...q.choice!, points } })} />
                : <NumberInput label={`Punkty, pytanie ${i + 1}`} value={q.points} max={MAX_POINTS} onChange={(points) => patch(i, { points })} />}</td>
              <td><NumberInput label={`Kara, pytanie ${i + 1}`} value={q.penalty} max={MAX_POINTS} onChange={(value) => patch(i, { penalty: value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
