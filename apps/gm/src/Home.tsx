import { useCallback, useEffect, useState, type FormEvent } from "react";
import { byScore } from "@snippet-quiz/shared";
import { MAX_SET_NAME, api, type QuizSetSummary, type SessionSummary } from "./api.ts";
import { Confirm, Dialog } from "./Dialog.tsx";
import { ScoringDialog } from "./ScoringDialog.tsx";
import { loadSession, type SessionPlan } from "./sessions.ts";
import { questionCount } from "./words.ts";

interface Props { onEdit: (id: string) => Promise<void>; onPlay: (id: string) => Promise<void>; onResume: (plan: SessionPlan) => Promise<void> }

/** All questions were played, so only the scores are worth keeping. */
const isFinished = (s: SessionSummary) => s.readable && s.completed >= s.total;

export function Home({ onEdit, onPlay, onResume }: Props) {
  const [sets, setSets] = useState<QuizSetSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [creating, setCreating] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [incomplete, setIncomplete] = useState<{ plan: SessionPlan; missing: number } | null>(null);
  const [removing, setRemoving] = useState<SessionSummary | null>(null);
  const [deleting, setDeleting] = useState<QuizSetSummary | null>(null);

  const run = useCallback(async (failure: string, action: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      if (text) setMessage({ text, error: false });
    } catch (error) {
      console.error(error);
      setMessage({ text: failure, error: true });
    }
    setBusy(false);
  }, []);
  const refresh = useCallback(async () => {
    const [all, saved] = await Promise.all([api.list(), api.listSessions()]);
    setSets(all);
    setSessions(saved);
  }, []);
  useEffect(() => { void run("Nie udało się wczytać zestawów. Uruchom aplikację ponownie.", refresh); }, [run, refresh]);

  const RESUME_FAILED = "Nie udało się wczytać sesji. Sprawdź, czy zestawy z jej pytaniami nadal istnieją i mają swoje zdjęcia i filmy.";
  const resume = (s: SessionSummary) => run(RESUME_FAILED, async () => {
    const loaded = await loadSession(s.id);
    if (loaded.plan.items.length === 0) throw new Error("No questions left to play");
    if (loaded.missing > 0) return setIncomplete(loaded);
    await onResume(loaded.plan);
  });

  const importSet = () => run("Nie udało się zaimportować pliku. Sprawdź, czy to zestaw wyeksportowany ze Snippet Quiz.", async () => {
    const added = await api.import();
    if (!added) return;
    await refresh();
    return `Zaimportowano zestaw „${added.name}”`;
  });

  return (
    <main className="home">
      <header>
        <h1>Snippet Quiz</h1>
        <button className="primary" disabled={busy} onClick={() => setCreating(true)}>Nowy zestaw</button>
        <button disabled={busy} onClick={importSet}>Importuj</button>
        <button disabled={busy} onClick={() => setScoring(true)}>Punktacja</button>
      </header>
      {message && <p className={message.error ? "error" : "muted"} role={message.error ? "alert" : "status"}>{message.text}</p>}
      {sets?.length === 0 && <p className="panel">Nie masz jeszcze żadnych pytań. Utwórz nowy zestaw albo zaimportuj plik od znajomego.</p>}
      <ul>
        {sets?.map((s) => (
          <li key={s.id} className="panel" aria-label={s.name}>
            <div>
              <h2>{s.name}</h2>
              <p className={s.readable ? "muted" : "error"}>
                {!s.readable ? "Nie można odczytać tego zestawu. Plik jest uszkodzony albo pochodzi z innej wersji gry."
                  : questionCount(s.questionCount) + (s.readyCount < s.questionCount ? `, niedokończone: ${s.questionCount - s.readyCount}` : "")}
              </p>
            </div>
            {s.readable && (
              <>
                <button className="primary" disabled={busy || s.readyCount === 0} title={s.readyCount === 0 ? "Zestaw nie ma jeszcze gotowych pytań" : undefined}
                  onClick={() => run("Nie udało się wczytać zestawów.", () => onPlay(s.id))}>Graj</button>
                <button disabled={busy} onClick={() => run("Nie udało się otworzyć zestawu.", () => onEdit(s.id))}>Edytuj</button>
                <button disabled={busy} onClick={() => run("Nie udało się zapisać pliku. Sprawdź, czy na dysku jest miejsce.", async () => {
                  if (await api.export(s.id)) return `Wyeksportowano zestaw „${s.name}”`;
                })}>Eksportuj</button>
              </>
            )}
            <button disabled={busy} onClick={() => setDeleting(s)}>Usuń</button>
          </li>
        ))}
      </ul>
      {[{ title: "Zapisane sesje", list: sessions.filter((s) => !isFinished(s)) }, { title: "Zakończone sesje", list: sessions.filter(isFinished) }].map(({ title, list }) => list.length > 0 && (
        <section key={title} aria-label={title}>
          <h2>{title}</h2>
          <ul>
            {list.map((s) => (
              <li key={s.id} className="panel" aria-label={`Sesja: ${s.name}`}>
                <div>
                  <h3>{s.readable ? s.name : "Uszkodzona sesja"}</h3>
                  <p className={s.readable ? "muted" : "error"}>
                    {!s.readable ? "Nie można odczytać tej sesji. Plik jest uszkodzony albo pochodzi z innej wersji gry."
                      : `${isFinished(s) ? "Zakończona" : `Rozegrane pytania: ${s.completed} z ${s.total}`}, ${new Date(s.savedAt).toLocaleString("pl-PL", { dateStyle: "medium", timeStyle: "short" })}`}
                  </p>
                  <p className="scores">{byScore(s.players).map((p) => <span key={p.nick}><span className="avatar">{p.avatar}</span> {p.nick} <strong>{p.score}</strong></span>)}</p>
                </div>
                {s.readable && !isFinished(s) && <button className="primary" disabled={busy} onClick={() => resume(s)}>Wznów</button>}
                <button disabled={busy} onClick={() => setRemoving(s)}>Usuń</button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {removing && (
        <Confirm title="Usunąć zapisaną sesję?" text="Sesja trafi do Kosza Windows. Zestawy pytań pozostaną bez zmian." confirm="Usuń"
          onCancel={() => setRemoving(null)} onConfirm={() => {
            setRemoving(null);
            void run("Nie udało się usunąć sesji.", async () => { await api.removeSession(removing.id); await refresh(); });
          }} />
      )}
      {scoring && <ScoringDialog onClose={() => setScoring(false)} />}
      {creating && <NewSet onClose={() => setCreating(false)} onCreate={(name) => {
        setCreating(false);
        void run("Nie udało się utworzyć zestawu.", async () => onEdit((await api.create(name)).id));
      }} />}
      {incomplete && (
        <Confirm title="Brakuje części pytań" confirm="Graj bez nich"
          text={`Liczba pytań usuniętych albo niedokończonych od czasu zapisania sesji: ${incomplete.missing}. Znikną z tej sesji, gdy ją wznowisz.`}
          onCancel={() => setIncomplete(null)} onConfirm={() => { setIncomplete(null); void run(RESUME_FAILED, () => onResume(incomplete.plan)); }} />
      )}
      {deleting && (
        <Confirm title={`Usunąć zestaw „${deleting.name}”?`} text="Zestaw trafi do Kosza Windows, skąd można go przywrócić." confirm="Usuń"
          onCancel={() => setDeleting(null)} onConfirm={() => {
            setDeleting(null);
            void run("Nie udało się usunąć zestawu.", async () => { await api.remove(deleting.id); await refresh(); });
          }} />
      )}
    </main>
  );
}

function NewSet({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string) => void }) {
  const [name, setName] = useState("");
  const submit = (event: FormEvent) => { event.preventDefault(); if (name.trim()) onCreate(name.trim()); };
  return (
    <Dialog title="Nowy zestaw pytań" onClose={onClose}>
      <form onSubmit={submit}>
        <label className="field">Nazwa zestawu<input autoFocus value={name} maxLength={MAX_SET_NAME} onChange={(e) => setName(e.target.value)} /></label>
        <div className="dialog-buttons">
          <button type="button" onClick={onClose}>Anuluj</button>
          <button className="primary" disabled={!name.trim()}>Utwórz</button>
        </div>
      </form>
    </Dialog>
  );
}
