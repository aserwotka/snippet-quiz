import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MAX_SET_NAME, api, type QuizSetSummary } from "./api.ts";
import { Confirm, Dialog } from "./Dialog.tsx";

interface Props { onEdit: (id: string) => Promise<void>; onPlay: (id: string) => Promise<void> }

/** Polish plural forms: 1 pytanie, 2 pytania, 5 pytań. */
export function questionCount(n: number): string {
  const few = n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
  return `${n} ${n === 1 ? "pytanie" : few ? "pytania" : "pytań"}`;
}

export function Home({ onEdit, onPlay }: Props) {
  const [sets, setSets] = useState<QuizSetSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [creating, setCreating] = useState(false);
  const [incomplete, setIncomplete] = useState<QuizSetSummary | null>(null);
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
  const refresh = useCallback(async () => setSets(await api.list()), []);
  useEffect(() => { void run("Nie udało się wczytać zestawów. Uruchom aplikację ponownie.", refresh); }, [run, refresh]);

  const play = (s: QuizSetSummary) => run("Nie udało się przygotować gry. Otwórz zestaw i sprawdź zdjęcia.", () => onPlay(s.id));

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
                  onClick={() => (s.readyCount < s.questionCount ? setIncomplete(s) : void play(s))}>Graj</button>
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
      {creating && <NewSet onClose={() => setCreating(false)} onCreate={(name) => {
        setCreating(false);
        void run("Nie udało się utworzyć zestawu.", async () => onEdit((await api.create(name)).id));
      }} />}
      {incomplete && (
        <Confirm title="Zestaw ma niedokończone pytania" confirm="Graj mimo to"
          text={`Niedokończone pytania zostaną pominięte (${incomplete.questionCount - incomplete.readyCount} z ${incomplete.questionCount}).`}
          onCancel={() => setIncomplete(null)} onConfirm={() => { setIncomplete(null); void play(incomplete); }} />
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
