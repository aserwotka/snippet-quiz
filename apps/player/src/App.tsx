import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import {
  AVATARS, MAX_NICK_LENGTH, PLAYER_KEY_LENGTH, ROOM_CODE_LENGTH, Stage, VolumeSlider, byScore, normalizeCode, useSecondsLeft, type Cell, type PlayerView,
} from "@snippet-quiz/shared";
import { Session, savedKey, type Problem } from "./session.ts";

const session = new Session();

const PROBLEMS: Record<Problem, string> = {
  no_gm: "Nie znaleziono gry o tym kodzie. Sprawdź kod albo poczekaj, aż Mistrz Gry otworzy sesję.",
  blocked: "Przeglądarka blokuje połączenie bezpośrednie (WebRTC). Wyłącz VPN i blokadę WebRTC albo użyj Chrome lub Edge.",
  unreachable: "Nie udało się połączyć z komputerem Mistrza Gry. Wyłącz VPN, sprawdź zaporę albo spróbuj z innej sieci.",
  offline: "Brak połączenia. Sprawdź internet i spróbuj ponownie.",
  room_full: "Zbyt wiele osób łączy się naraz. Spróbuj ponownie za chwilę.",
  replaced: "Ta gra jest otwarta w innym oknie. Graj tam albo dołącz ponownie tutaj.",
  ended: "Mistrz Gry zakończył sesję.",
  saved: "Mistrz Gry przerwał i zapisał grę. Gdy ją wznowi, wejdź tym samym linkiem i kliknij „Wróć do gry”. Twoje punkty zostaną zachowane.",
  full: "W tej grze jest już komplet graczy.",
  nick_taken: "Ten nick jest zajęty. Wybierz inny albo wróć do gry swoim kluczem.",
  bad_nick: `Podaj nick o długości do ${MAX_NICK_LENGTH} znaków.`,
  unknown_key: "Ta gra nie zna podanego klucza. Sprawdź go albo dołącz jako nowy gracz.",
};

export function App() {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  if (state.view && (state.status === "joined" || state.status === "reconnecting")) {
    return (
      <div className="game">
        {state.status === "reconnecting" && <p className="banner" role="status">Utracono połączenie. Próbujemy wrócić do gry…</p>}
        <GameScreen view={state.view} urls={state.urls} playerKey={state.key!} online={state.status === "joined"} />
      </div>
    );
  }
  return <JoinForm busy={state.status !== "idle"} problem={state.problem} />;
}

function JoinForm({ busy, problem }: { busy: boolean; problem: Problem | null }) {
  const [code, setCode] = useState(() => normalizeCode(decodeURIComponent(location.hash.slice(1))).slice(0, ROOM_CODE_LENGTH));
  const [nick, setNick] = useState("");
  const [avatar, setAvatar] = useState<string>(AVATARS[0]);
  const [returning, setReturning] = useState(false);
  const [key, setKey] = useState("");

  // A player who refreshed the page gets their key filled in.
  useEffect(() => {
    const saved = code.length === ROOM_CODE_LENGTH ? savedKey(code) : null;
    if (saved) { setKey(saved); setReturning(true); }
  }, [code]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    session.join(code, returning ? { key } : { nick, avatar });
  };
  const ready = code.length === ROOM_CODE_LENGTH && (returning ? key.length === PLAYER_KEY_LENGTH : nick.trim() !== "");

  return (
    <main className="join">
      <h1>Snippet Quiz</h1>
      <form className="panel" onSubmit={submit}>
        <label>Kod gry
          <input name="code" className="code" value={code} autoComplete="off" spellCheck={false} maxLength={ROOM_CODE_LENGTH + 2}
            onChange={(e) => setCode(normalizeCode(e.target.value).slice(0, ROOM_CODE_LENGTH))} />
        </label>
        {returning ? (
          <label>Twój klucz gracza
            <input name="key" className="code" value={key} autoComplete="off" spellCheck={false}
              onChange={(e) => setKey(normalizeCode(e.target.value).slice(0, PLAYER_KEY_LENGTH))} />
          </label>
        ) : (
          <>
            <label>Nick
              <input name="nick" value={nick} maxLength={MAX_NICK_LENGTH} autoComplete="nickname" onChange={(e) => setNick(e.target.value)} />
            </label>
            <fieldset>
              <legend>Miniatura</legend>
              {AVATARS.map((a) => (
                <label key={a} className="avatar-option">
                  <input type="radio" name="avatar" checked={a === avatar} onChange={() => setAvatar(a)} /><span className="avatar">{a}</span>
                </label>
              ))}
            </fieldset>
          </>
        )}
        <button className="primary" disabled={!ready || busy}>{busy ? "Łączenie…" : returning ? "Wróć do gry" : "Dołącz"}</button>
        <button type="button" onClick={() => setReturning(!returning)}>{returning ? "Dołącz jako nowy gracz" : "Mam już klucz gracza"}</button>
        {problem && <p className={problem === "saved" ? "" : "error"} role="alert">{PROBLEMS[problem]}</p>}
      </form>
    </main>
  );
}

const choose = (option: number) => session.choose(option);
const pick = (cell: Cell | null) => session.pick(cell);

function GameScreen({ view, urls, playerKey, online }: { view: PlayerView; urls: ReadonlyMap<string, string>; playerKey: string; online: boolean }) {
  return (
    <>
      <main className="board"><Stage view={view} urls={urls} onChoose={online ? choose : undefined}
        onPick={online && view.board?.chooser === view.you ? pick : undefined} /></main>
      <footer>
        {view.phase !== "summary" && view.phase !== "choosing" && view.mode === "voice" && <Buzzer view={view} online={online} />}
        <ul className="players" aria-label="Wyniki">
          {byScore(view.players).map((p) => (
            <li key={p.id} className={[p.id === view.you && "you", p.id === view.answering && "answering", !p.connected && "away"].filter(Boolean).join(" ")}>
              <span className="avatar">{p.avatar}</span><span className="nick">{p.nick}</span><strong>{p.score}</strong>
            </li>
          ))}
        </ul>
        {view.phase === "summary"
          ? <button className="primary" onClick={() => session.leave()}>Wróć na stronę główną</button>
          : (
            <div className="leave">
              <VolumeSlider />
              <p className="muted">Twój klucz gracza: <b>{playerKey}</b>. Zapisz go, żeby wrócić do gry na innym urządzeniu.</p>
              <button onClick={() => session.leave()}>Wyjdź z gry</button>
            </div>
          )}
      </footer>
    </>
  );
}

function Buzzer({ view, online }: { view: PlayerView; online: boolean }) {
  const locked = useSecondsLeft(view.lockedMs, view);
  const [sentFor, setSentFor] = useState<PlayerView | null>(null);
  const answering = view.players.find((p) => p.id === view.answering);
  const enabled = online && view.phase === "question" && locked === 0 && sentFor !== view;
  const buzz = () => { if (enabled) { setSentFor(view); session.buzz(); } };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.code === "Space" && !e.repeat) { e.preventDefault(); buzz(); } };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const label = answering ? (answering.id === view.you ? "Odpowiadasz!" : `Odpowiada ${answering.nick}`)
    : view.phase === "question" && locked > 0 ? `Blokada: ${locked} s` : "Zgłaszam się";
  return <button className={`buzzer ${answering?.id === view.you ? "mine" : ""}`} disabled={!enabled} onClick={buzz} title="Możesz też nacisnąć spację">{label}</button>;
}
