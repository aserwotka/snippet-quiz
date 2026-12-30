import { useEffect, useMemo, useRef, useState } from "react";
import { randomCode } from "@snippet-quiz/shared";
import { ApiError, MAX_QUESTION_NAME, MAX_SET_NAME, api, isReady, mediaUrl, missingParts, type Clip, type Crop, type Fragment, type MediaSource, type Question, type QuizSet } from "./api.ts";
import { Autosave, type SaveStatus } from "./autosave.ts";
import { ChoiceFields, MAX_OPTION_LENGTH, newChoice } from "./ChoiceFields.tsx";
import { ClipEditor, formatTime, type Choice as Fragments } from "./ClipEditor.tsx";
import { CropBox } from "./CropBox.tsx";
import { Confirm } from "./Dialog.tsx";
import { NumberInput } from "./NumberInput.tsx";
import { LEVELS, LEVEL_NAMES, levelOf, type Level } from "./levels.ts";
import { MAX_POINTS } from "./points.ts";
import { readScoring } from "./scoring.ts";
import { pathOf } from "./dropped.ts";
import { shrinkPhoto } from "./questions.ts";

const WHOLE: Crop = { x: 0, y: 0, width: 1, height: 1 };
// Not the whole photo: forgetting to select a fragment must not give the answer away.
const INITIAL_CROP: Crop = { x: 1 / 3, y: 1 / 3, width: 1 / 3, height: 1 / 3 };
const STATUS: Record<SaveStatus, string> = { saved: "Zapisano", saving: "Zapisywanie…", failed: "Nie udało się zapisać zmian" };

type Job = "cutting" | "failed";

/** Cuts the chosen fragments. One that has not changed is used again. */
async function cutClip(setId: string, source: MediaSource, { question, answer }: Fragments, previous: Clip | null): Promise<Clip> {
  const cut = async (range: { start: number; end: number }, old?: Fragment): Promise<Fragment> =>
    old && old.start === range.start && old.end === range.end ? old : { ...range, file: await api.cut(setId, source.id, range.start, range.end) };
  const first = await cut(question, previous?.question);
  return { question: first, answer: answer ? await cut(answer, previous?.answer) : first, source: source.path };
}

const newQuestion = (setLevel: Level, previous?: Question, scoring = readScoring().levels[setLevel]): Question => ({
  id: randomCode(16), type: "photo", name: "", text: "", answer: "", points: scoring.points, penalty: scoring.penalty, photo: null, crop: INITIAL_CROP, clip: null,
  // The next question is usually of the same kind.
  choice: previous?.choice ? { ...previous.choice, wrong: previous.choice.wrong.map(() => ""), points: scoring.orderPoints } : null,
  level: null,
});

export function Editor({ id, initial, onExit }: { id: string; initial: QuizSet; onExit: () => void }) {
  const [set, setSet] = useState<QuizSet>(() => (initial.questions.length ? initial : { ...initial, questions: [newQuestion(initial.level)] }));
  const [selectedId, setSelectedId] = useState(set.questions[0]!.id);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [deleting, setDeleting] = useState<Question | null>(null);
  const autosave = useMemo(() => new Autosave<QuizSet>((value) => api.save(id, { ...value, name: value.name.trim() || initial.name }), setStatus), [id, initial.name]);

  const first = useRef(true);
  useEffect(() => { if (first.current) first.current = false; else autosave.schedule(set); }, [set, autosave]);

  /** Fragments are cut in the background, one question at a time, so the next one can be edited meanwhile. */
  const [jobs, setJobs] = useState<ReadonlyMap<string, Job>>(new Map());
  const queue = useRef(Promise.resolve());
  const cutting = [...jobs.values()].filter((job) => job === "cutting").length;
  const setJob = (questionId: string, job: Job | null) => setJobs((all) => {
    const next = new Map(all);
    if (job) next.set(questionId, job); else next.delete(questionId);
    return next;
  });
  const startCutting = (question: Question, source: MediaSource, choice: Fragments) => {
    const previous = question.clip?.source === source.path ? question.clip : null;
    setJob(question.id, "cutting");
    queue.current = queue.current.then(async () => {
      try {
        const clip = await cutClip(id, source, choice, previous);
        change(question.id, { type: source.kind, photo: null, clip });
        setJob(question.id, null);
      } catch (error) {
        console.error(error);
        setJob(question.id, "failed");
      }
      await api.closeSource(source.id).catch(console.error);
    });
  };
  // Read by the window before closing. Must stay below the effect that schedules saving.
  useEffect(() => { document.documentElement.dataset.cutting = cutting ? "yes" : ""; }, [cutting]);

  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!leaving || cutting) return;
    const failed = [...jobs].find(([questionId, job]) => job === "failed" && set.questions.some((q) => q.id === questionId));
    if (failed) { setLeaving(false); setSelectedId(failed[0]); return; }
    void autosave.flush().then((saved) => { if (saved) onExit(); else setLeaving(false); });
  }, [leaving, cutting]);

  const { questions } = set;
  const index = Math.max(0, questions.findIndex((q) => q.id === selectedId));
  const selected = questions[index]!;
  const selectedItem = useRef<HTMLLIElement>(null);
  // Also after adding or moving a question, when it may be outside the visible part of the list.
  useEffect(() => { selectedItem.current?.scrollIntoView({ block: "nearest" }); }, [selected.id, index]);
  const change = (questionId: string, patch: Partial<Question>) =>
    setSet((s) => ({ ...s, questions: s.questions.map((q) => (q.id === questionId ? { ...q, ...patch } : q)) }));
  const add = () => { const q = newQuestion(set.level, questions.at(-1)); setSet((s) => ({ ...s, questions: [...s.questions, q] })); setSelectedId(q.id); };
  const move = (by: -1 | 1) => setSet((s) => {
    const list = [...s.questions];
    [list[index], list[index + by]] = [list[index + by]!, list[index]!];
    return { ...s, questions: list };
  });
  const remove = (question: Question) => {
    setDeleting(null);
    const rest = questions.filter((q) => q.id !== question.id);
    const next = rest.length ? rest : [newQuestion(set.level)];
    setSet((s) => ({ ...s, questions: next }));
    setSelectedId(next[Math.min(index, next.length - 1)]!.id);
  };
  const isEmpty = (q: Question) => !q.photo && !q.clip && !q.name && !q.text && !q.answer;

  return (
    <div className="editor">
      <header>
        <button disabled={leaving} onClick={() => {
          // Known failures were already shown; only new ones should stop the user from leaving.
          setJobs((all) => new Map([...all].filter(([, job]) => job === "cutting")));
          setLeaving(true);
        }}>{leaving && cutting ? "Kończę wycinanie…" : "Wróć do zestawów"}</button>
        <input className="set-name" aria-label="Nazwa zestawu" value={set.name} maxLength={MAX_SET_NAME} onChange={(e) => setSet((s) => ({ ...s, name: e.target.value }))} />
        <label className="set-level">Poziom zestawu
          <select value={set.level} onChange={(e) => setSet((s) => ({ ...s, level: Number(e.target.value) as Level }))}>
            {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_NAMES[l]}</option>)}
          </select>
        </label>
        <p role="status" className={status === "failed" ? "error" : "muted"}>{cutting && status !== "failed" ? `Wycinanie fragmentów (${cutting})…` : STATUS[status]}</p>
        {status === "failed" && <button onClick={() => void autosave.flush()}>Spróbuj ponownie</button>}
      </header>
      <nav aria-label="Pytania">
        <ol>
          {questions.map((q, i) => (
            <li key={q.id} ref={q.id === selected.id ? selectedItem : undefined}>
              <button className={q.id === selected.id ? "selected" : ""} aria-current={q.id === selected.id} onClick={() => setSelectedId(q.id)}>
                <span>{i + 1}.</span>
                <span className="title">{q.name.trim() || q.answer || q.text || "Nowe pytanie"}</span>
                {jobs.has(q.id) ? <small className={jobs.get(q.id) === "failed" ? "error" : ""}>{jobs.get(q.id) === "failed" ? "nie udało się wyciąć" : "wycinanie…"}</small>
                  : !isReady(q) ? <small>niedokończone</small>
                  : levelOf(q, set) !== set.level && <small>{LEVEL_NAMES[q.level!].toLowerCase()}</small>}
              </button>
            </li>
          ))}
        </ol>
        <button className="primary" onClick={add}>Dodaj pytanie</button>
      </nav>
      <QuestionForm key={selected.id} setId={id} setLevel={set.level} level={levelOf(selected, set)} question={selected} job={jobs.get(selected.id)} onChange={(patch) => change(selected.id, patch)}
        onCut={(source, choice) => startCutting(selected, source, choice)} onMediaChosen={() => setJob(selected.id, null)} />
      <footer>
        <button disabled={index === 0} onClick={() => move(-1)}>Przesuń wyżej</button>
        <button disabled={index === questions.length - 1} onClick={() => move(1)}>Przesuń niżej</button>
        <button onClick={() => (isEmpty(selected) ? remove(selected) : setDeleting(selected))}>Usuń pytanie</button>
      </footer>
      {deleting && <Confirm title="Usunąć pytanie?" text="Tego nie można cofnąć." confirm="Usuń" onCancel={() => setDeleting(null)} onConfirm={() => remove(deleting)} />}
    </div>
  );
}

interface FormProps {
  setId: string; setLevel: Level; question: Question; job: Job | undefined;
  /** Of the question, or of the set when the question has no own level. */
  level: Level;
  onChange: (patch: Partial<Question>) => void;
  onCut: (source: MediaSource, fragments: Fragments) => void;
  /** Another file replaces the one that could not be cut. */
  onMediaChosen: () => void;
}

function QuestionForm({ setId, setLevel, level, question, job, onChange, onCut, onMediaChosen }: FormProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const [source, setSource] = useState<MediaSource | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // Switching the kind there and back must not lose the options.
  const lastChoice = useRef(question.choice ?? newChoice(readScoring().levels[level].orderPoints));
  const [scoring] = useState(readScoring);
  if (question.choice) lastChoice.current = question.choice;
  const removeMedia = () => { setError(null); onChange({ type: "photo", photo: null, clip: null }); };

  const choose = async (file: File | undefined) => {
    if (!file || busy || job === "cutting") return;
    // Windows does not know the type of some films, so everything except pictures is tried as a film or a sound.
    if (!file.type.startsWith("image/")) return openSource(async () => api.openSource(await pathOf(file)));
    setBusy(true);
    setError(null);
    try {
      const small = await shrinkPhoto(file).catch((cause) => { throw new Error("unreadable", { cause }); });
      onChange({ type: "photo", photo: await api.addPhoto(setId, small), crop: INITIAL_CROP, clip: null });
      onMediaChosen();
    } catch (e) {
      console.error(e);
      setError((e as Error).message === "unreadable" ? "Nie można odczytać tego pliku. Wybierz zdjęcie JPG, PNG lub WebP." : "Nie udało się zapisać zdjęcia. Sprawdź, czy na dysku jest miejsce.");
    }
    setBusy(false);
  };
  /** Opens the original file; the question changes only after the fragments are cut. */
  const openSource = async (open: () => Promise<MediaSource | null>) => {
    setBusy(true);
    setError(null);
    try { setSource(await open()); } catch (e) {
      console.error(e);
      const status = e instanceof ApiError ? e.status : 0;
      setError(status === 501 ? "Brakuje programu FFmpeg, który wycina fragmenty. Zainstaluj go i uruchom grę ponownie."
        : status === 404 ? "Nie znaleziono oryginalnego pliku. Mógł zostać przeniesiony albo usunięty. Obecne fragmenty nadal działają."
        : "Nie można odczytać tego pliku. Wybierz zdjęcie, film albo nagranie.");
    }
    setBusy(false);
  };
  const { clip } = question;
  // Fragments being cut are not missing.
  const missing = missingParts(job === "cutting" ? { ...question, photo: "cutting" } : question);
  const src = question.photo && mediaUrl(setId, question.photo);

  return (
    <main className={dropping ? "dropping" : ""}
      onDragOver={(e) => { e.preventDefault(); setDropping(true); }} onDragLeave={() => setDropping(false)}
      onDrop={(e) => { e.preventDefault(); setDropping(false); if (!source) void choose(e.dataTransfer.files[0]); }}>
      <section className="photo" aria-label="Zdjęcie, film lub dźwięk">
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} />
        {job === "cutting" ? <p className="photo-empty cutting" role="status">Wycinanie fragmentów… Możesz już edytować następne pytanie.</p> : src ? (
          <>
            <CropBox src={src} crop={question.crop} onChange={(crop) => onChange({ crop })} onError={() => setError("Brakuje pliku zdjęcia. Wybierz je ponownie.")} />
            <div className="photo-buttons">
              <button disabled={busy} onClick={() => input.current?.click()}>Zmień zdjęcie</button>
              <button onClick={() => onChange({ crop: WHOLE })}>Zaznacz całe zdjęcie</button>
              <button disabled={busy} onClick={() => openSource(api.chooseSource)}>Zamień na film lub dźwięk</button>
              {question.choice && <button onClick={removeMedia}>Usuń zdjęcie</button>}
              <span className="muted">Przeciągnij myszką po zdjęciu, żeby zaznaczyć fragment</span>
            </div>
          </>
        ) : clip ? (
          <>
            <ClipPreview title="Gracze zobaczą" kind={question.type} setId={setId} fragment={clip.question} />
            {clip.answer.file === clip.question.file ? <p className="muted">Po odpowiedzi gracze zobaczą ten sam fragment.</p>
              : <ClipPreview title="Po odpowiedzi" kind={question.type} setId={setId} fragment={clip.answer} />}
            <div className="photo-buttons">
              {clip.source && <button disabled={busy} onClick={() => openSource(() => api.openSource(clip.source!))}>Zmień fragmenty</button>}
              <button disabled={busy} onClick={() => openSource(api.chooseSource)}>Wybierz inny film lub dźwięk</button>
              <button disabled={busy} onClick={() => input.current?.click()}>Zamień na zdjęcie</button>
              {question.choice && <button onClick={removeMedia}>Usuń fragmenty</button>}
            </div>
          </>
        ) : (
          <>
          <button className="photo-empty" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Wczytywanie zdjęcia…" : "Wybierz zdjęcie albo upuść tutaj zdjęcie, film lub dźwięk"}</button>
          <button disabled={busy} onClick={() => openSource(api.chooseSource)}>Wybierz film lub dźwięk</button>
          {question.choice && <p className="muted">Głosowanie może też mieć samą treść, bez zdjęcia i filmu.</p>}
          </>
        )}
        {(error || job === "failed") && (
          <p className="error" role="alert">{error ?? "Nie udało się wyciąć fragmentów. Sprawdź, czy na dysku jest miejsce, i wybierz plik ponownie."}</p>
        )}
      </section>
      <section className="fields" aria-label="Pytanie">
        <fieldset className="kind">
          <legend>Rodzaj pytania</legend>
          <label><input type="radio" name="kind" checked={!question.choice} onChange={() => onChange({ choice: null })} /> Kto pierwszy</label>
          <label><input type="radio" name="kind" checked={!!question.choice} onChange={() => onChange({ choice: lastChoice.current, answer: question.answer.slice(0, MAX_OPTION_LENGTH) })} /> Głosowanie</label>
        </fieldset>
        <label className="field">Nazwa pytania (opcjonalna, tylko dla Ciebie)<input value={question.name} maxLength={MAX_QUESTION_NAME} onChange={(e) => onChange({ name: e.target.value })} /></label>
        <label className="field">Treść pytania<input value={question.text} maxLength={500} onChange={(e) => onChange({ text: e.target.value })} /></label>
        {question.choice ? <ChoiceFields answer={question.answer} choice={question.choice} showPoints={!scoring.uniform} onChange={onChange} /> : (
          <label className="field">Odpowiedź<input value={question.answer} maxLength={500} onChange={(e) => onChange({ answer: e.target.value })} /></label>
        )}
        <label className="field">Poziom trudności
          <select value={question.level ?? ""} onChange={(e) => onChange({ level: e.target.value ? (Number(e.target.value) as Level) : null })}>
            <option value="">Jak zestaw ({LEVEL_NAMES[setLevel].toLowerCase()})</option>
            {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_NAMES[l]}</option>)}
          </select>
        </label>
        {scoring.uniform ? (
          <p className="muted">Punktacja jest jednakowa we wszystkich zestawach i zależy od poziomu trudności. To pytanie: {question.choice ? scoring.levels[level].orderPoints.join(", ") : scoring.levels[level].points} pkt, kara za błąd: {scoring.levels[level].penalty}. Zmienisz ją na stronie głównej, przycisk „Punktacja”.</p>
        ) : <div className="points">
          {!question.choice && <PointsField label="Punkty" value={question.points} onChange={(points) => onChange({ points })} />}
          <PointsField label="Kara za błąd (0 = brak)" value={question.penalty} onChange={(penalty) => onChange({ penalty })} />
        </div>}
        {missing.length > 0 && <p className="muted">Do dokończenia: {missing.join(", ")}. Niedokończone pytania nie pojawią się w grze.</p>}
        {src && <><h3>Gracze zobaczą</h3><Preview src={src} crop={question.crop} text={question.text} /></>}
      </section>
      {source && (
        <ClipEditor key={source.id} source={source} initial={clip?.source === source.path ? clip : null} onClose={() => setSource(null)}
          onSave={(choice) => { setSource(null); onCut(source, choice); }} />
      )}
    </main>
  );
}

function ClipPreview({ title, kind, setId, fragment }: { title: string; kind: Question["type"]; setId: string; fragment: Fragment }) {
  const src = mediaUrl(setId, fragment.file);
  return (
    <section className="clip-preview" aria-label={title}>
      <h3>{title} <span className="muted">{formatTime(fragment.start)} – {formatTime(fragment.end)}</span></h3>
      {kind === "audio" ? <audio controls src={src} /> : <video controls src={src} />}
    </section>
  );
}

function PointsField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return <label className="field">{label}<NumberInput value={value} max={MAX_POINTS} onChange={onChange} /></label>;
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
