import { useEffect, useMemo, useRef, useState } from "react";
import { randomCode } from "@snippet-quiz/shared";
import { MAX_QUESTION_NAME, MAX_SET_NAME, api, isReady, mediaUrl, type Crop, type Question, type QuizSet } from "./api.ts";
import { Autosave, type SaveStatus } from "./autosave.ts";
import { CropBox } from "./CropBox.tsx";
import { Confirm } from "./Dialog.tsx";
import { shrinkPhoto } from "./questions.ts";

const WHOLE: Crop = { x: 0, y: 0, width: 1, height: 1 };
// Not the whole photo: forgetting to select a fragment must not give the answer away.
const INITIAL_CROP: Crop = { x: 1 / 3, y: 1 / 3, width: 1 / 3, height: 1 / 3 };
const STATUS: Record<SaveStatus, string> = { saved: "Zapisano", saving: "Zapisywanie…", failed: "Nie udało się zapisać zmian" };

const newQuestion = (previous?: Question): Question => ({
  id: randomCode(16), type: "photo", name: "", text: "", answer: "", points: previous?.points ?? 1, penalty: previous?.penalty ?? 0, photo: null, crop: INITIAL_CROP,
});

export function Editor({ id, initial, onExit }: { id: string; initial: QuizSet; onExit: () => void }) {
  const [set, setSet] = useState<QuizSet>(() => (initial.questions.length ? initial : { ...initial, questions: [newQuestion()] }));
  const [selectedId, setSelectedId] = useState(set.questions[0]!.id);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [deleting, setDeleting] = useState<Question | null>(null);
  const autosave = useMemo(() => new Autosave<QuizSet>((value) => api.save(id, { ...value, name: value.name.trim() || initial.name }), setStatus), [id, initial.name]);

  const first = useRef(true);
  useEffect(() => { if (first.current) first.current = false; else autosave.schedule(set); }, [set, autosave]);

  const { questions } = set;
  const index = Math.max(0, questions.findIndex((q) => q.id === selectedId));
  const selected = questions[index]!;
  const selectedItem = useRef<HTMLLIElement>(null);
  // Also after adding or moving a question, when it may be outside the visible part of the list.
  useEffect(() => { selectedItem.current?.scrollIntoView({ block: "nearest" }); }, [selected.id, index]);
  const change = (questionId: string, patch: Partial<Question>) =>
    setSet((s) => ({ ...s, questions: s.questions.map((q) => (q.id === questionId ? { ...q, ...patch } : q)) }));
  const add = () => { const q = newQuestion(questions.at(-1)); setSet((s) => ({ ...s, questions: [...s.questions, q] })); setSelectedId(q.id); };
  const move = (by: -1 | 1) => setSet((s) => {
    const list = [...s.questions];
    [list[index], list[index + by]] = [list[index + by]!, list[index]!];
    return { ...s, questions: list };
  });
  const remove = (question: Question) => {
    setDeleting(null);
    const rest = questions.filter((q) => q.id !== question.id);
    const next = rest.length ? rest : [newQuestion()];
    setSet((s) => ({ ...s, questions: next }));
    setSelectedId(next[Math.min(index, next.length - 1)]!.id);
  };
  const isEmpty = (q: Question) => !q.photo && !q.name && !q.text && !q.answer;

  return (
    <div className="editor">
      <header>
        <button onClick={async () => { if (await autosave.flush()) onExit(); }}>Wróć do zestawów</button>
        <input className="set-name" aria-label="Nazwa zestawu" value={set.name} maxLength={MAX_SET_NAME} onChange={(e) => setSet((s) => ({ ...s, name: e.target.value }))} />
        <p role="status" className={status === "failed" ? "error" : "muted"}>{STATUS[status]}</p>
        {status === "failed" && <button onClick={() => void autosave.flush()}>Spróbuj ponownie</button>}
      </header>
      <nav aria-label="Pytania">
        <ol>
          {questions.map((q, i) => (
            <li key={q.id} ref={q.id === selected.id ? selectedItem : undefined}>
              <button className={q.id === selected.id ? "selected" : ""} aria-current={q.id === selected.id} onClick={() => setSelectedId(q.id)}>
                <span>{i + 1}.</span>
                <span className="title">{q.name.trim() || q.answer || q.text || "Nowe pytanie"}</span>
                {!isReady(q) && <small>niedokończone</small>}
              </button>
            </li>
          ))}
        </ol>
        <button className="primary" onClick={add}>Dodaj pytanie</button>
      </nav>
      <QuestionForm key={selected.id} setId={id} question={selected} onChange={(patch) => change(selected.id, patch)} />
      <footer>
        <button disabled={index === 0} onClick={() => move(-1)}>Przesuń wyżej</button>
        <button disabled={index === questions.length - 1} onClick={() => move(1)}>Przesuń niżej</button>
        <button onClick={() => (isEmpty(selected) ? remove(selected) : setDeleting(selected))}>Usuń pytanie</button>
      </footer>
      {deleting && <Confirm title="Usunąć pytanie?" text="Tego nie można cofnąć." confirm="Usuń" onCancel={() => setDeleting(null)} onConfirm={() => remove(deleting)} />}
    </div>
  );
}

function QuestionForm({ setId, question, onChange }: { setId: string; question: Question; onChange: (patch: Partial<Question>) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const choose = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      const small = await shrinkPhoto(file).catch((cause) => { throw new Error("unreadable", { cause }); });
      onChange({ photo: await api.addPhoto(setId, small), crop: INITIAL_CROP });
    } catch (e) {
      console.error(e);
      setError((e as Error).message === "unreadable" ? "Nie można odczytać tego pliku. Wybierz zdjęcie JPG, PNG lub WebP." : "Nie udało się zapisać zdjęcia. Sprawdź, czy na dysku jest miejsce.");
    }
    setBusy(false);
  };
  const missing = [!question.photo && "zdjęcie", !question.text.trim() && "treść pytania", !question.answer.trim() && "odpowiedź"].filter(Boolean);
  const src = question.photo && mediaUrl(setId, question.photo);

  return (
    <main className={dropping ? "dropping" : ""}
      onDragOver={(e) => { e.preventDefault(); setDropping(true); }} onDragLeave={() => setDropping(false)}
      onDrop={(e) => { e.preventDefault(); setDropping(false); void choose(e.dataTransfer.files[0]); }}>
      <section className="photo" aria-label="Zdjęcie">
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} />
        {src ? (
          <>
            <CropBox src={src} crop={question.crop} onChange={(crop) => onChange({ crop })} onError={() => setError("Brakuje pliku zdjęcia. Wybierz je ponownie.")} />
            <div className="photo-buttons">
              <button disabled={busy} onClick={() => input.current?.click()}>Zmień zdjęcie</button>
              <button onClick={() => onChange({ crop: WHOLE })}>Zaznacz całe zdjęcie</button>
              <span className="muted">Przeciągnij myszką po zdjęciu, żeby zaznaczyć fragment</span>
            </div>
          </>
        ) : (
          <button className="photo-empty" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Wczytywanie zdjęcia…" : "Wybierz zdjęcie albo upuść je tutaj"}</button>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      <section className="fields" aria-label="Pytanie">
        <label className="field">Nazwa pytania (opcjonalna, tylko dla Ciebie)<input value={question.name} maxLength={MAX_QUESTION_NAME} onChange={(e) => onChange({ name: e.target.value })} /></label>
        <label className="field">Treść pytania<input value={question.text} maxLength={500} onChange={(e) => onChange({ text: e.target.value })} /></label>
        <label className="field">Odpowiedź<input value={question.answer} maxLength={500} onChange={(e) => onChange({ answer: e.target.value })} /></label>
        <div className="points">
          <PointsField label="Punkty" value={question.points} onChange={(points) => onChange({ points })} />
          <PointsField label="Kara za błąd" value={question.penalty} onChange={(penalty) => onChange({ penalty })} />
        </div>
        {missing.length > 0 && <p className="muted">Do dokończenia: {missing.join(", ")}. Niedokończone pytania nie pojawią się w grze.</p>}
        {src && <><h3>Gracze zobaczą</h3><Preview src={src} crop={question.crop} text={question.text} /></>}
      </section>
    </main>
  );
}

function PointsField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  // Kept as text while typing, so the field can be empty for a moment.
  const [text, setText] = useState(String(value));
  return (
    <label className="field">{label}
      <input type="number" min={0} max={1000} value={text} onBlur={() => setText(String(value))}
        onChange={(e) => {
          setText(e.target.value);
          const number = Number(e.target.value);
          if (e.target.value !== "" && Number.isInteger(number) && number >= 0 && number <= 1000) onChange(number);
        }} />
    </label>
  );
}

function Preview({ src, crop, text }: { src: string; crop: Crop; text: string }) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const ratio = size ? (size.width * crop.width) / (size.height * crop.height) : 1;
  return (
    <div className="fragment-preview">
      <p>{text}</p>
      <div style={{ aspectRatio: ratio, width: `min(100%, ${14 * ratio}rem)` }}>
        <img src={src} alt="Fragment widoczny dla graczy" onLoad={(e) => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
          style={{ width: `${100 / crop.width}%`, left: `${(-crop.x / crop.width) * 100}%`, top: `${(-crop.y / crop.height) * 100}%` }} />
      </div>
    </div>
  );
}
