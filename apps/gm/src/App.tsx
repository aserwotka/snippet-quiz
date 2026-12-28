import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MAX_PLAYERS, Stage, byScore, useSecondsLeft, type Player } from "@snippet-quiz/shared";
import { Host, SIGNALING_URL } from "./host.ts";
import { prepareSamples } from "./samples.ts";

export function App() {
  const [host, setHost] = useState<Host | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const open = async () => {
    setBusy(true);
    setError(false);
    try {
      const created = new Host(await prepareSamples());
      created.open();
      setHost(created);
    } catch (e) { console.error(e); setError(true); }
    setBusy(false);
  };

  if (host) return <SessionScreen host={host} onExit={() => { host.close(); setHost(null); }} />;
  return (
    <main className="start">
      <h1>Snippet Quiz</h1>
      <p className="muted">Prototyp z trzema przykładowymi pytaniami</p>
      <button className="primary" onClick={open} disabled={busy}>Otwórz sesję</button>
      {error && <p className="error" role="alert">Nie udało się przygotować pytań. Uruchom aplikację ponownie.</p>}
    </main>
  );
}

function SessionScreen({ host, onExit }: { host: Host; onExit: () => void }) {
  const version = useSyncExternalStore(host.subscribe, host.getVersion);
  const { game } = host;
  // Players never see this view's owner, so it contains exactly what everyone sees.
  const view = useMemo(() => game.viewFor(""), [game, version]);
  const answering = game.answering ? game.player(game.answering) : undefined;

  return (
    <div className="session">
      <header>
        <h1>Snippet Quiz</h1>
        {!host.online && <p className="error" role="status">Brak połączenia z usługą kojarzącą. Nowi gracze nie mogą teraz dołączyć, próbujemy ponownie…</p>}
        <Invite code={host.code} />
        {game.phase !== "summary" && <EndSession needsConfirmation={game.players.length > 0} onExit={onExit} />}
      </header>
      <main>
        <section className="preview" aria-label="Podgląd ekranu graczy">
          <h2>Gracze widzą teraz</h2>
          <div className="screen"><Stage view={view} urls={host.prepared.urls} /></div>
        </section>
        {game.phase === "lobby" ? <LobbySettings host={host} /> : game.phase !== "summary" && (
          <section className="panel question">
            <p className="muted">Pytanie {game.index + 1} z {game.questions.length}, za poprawną odpowiedź {game.question.points} pkt, za błędną {-game.question.penalty || 0} pkt</p>
            <h2>{game.question.text}</h2>
            <p className="answer">Odpowiedź: <strong>{game.question.answer}</strong></p>
          </section>
        )}
        {game.phase === "summary"
          ? <section className="controls"><button className="primary" onClick={onExit}>Wróć na stronę główną</button></section>
          : <Controls host={host} answering={answering} />}
      </main>
      <Players host={host} />
    </div>
  );
}

function EndSession({ needsConfirmation, onExit }: { needsConfirmation: boolean; onExit: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button onClick={() => (needsConfirmation ? dialog.current?.showModal() : onExit())}>Zakończ sesję</button>
      <dialog ref={dialog} aria-labelledby="end-title">
        <h2 id="end-title">Zakończyć sesję?</h2>
        <p>Gracze zostaną rozłączeni, a punkty przepadną.</p>
        <div className="dialog-buttons">
          <button autoFocus onClick={() => dialog.current?.close()}>Graj dalej</button>
          <button className="bad" onClick={onExit}>Zakończ</button>
        </div>
      </dialog>
    </>
  );
}

function Invite({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const link = `${SIGNALING_URL}/#${code}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the link stays visible for manual copying */ }
  };
  return (
    <div className="invite">
      <span className="muted">Kod gry</span> <strong className="room-code">{code}</strong>
      <input readOnly value={link} aria-label="Link dla graczy" onFocus={(e) => e.target.select()} />
      <button onClick={copy}>{copied ? "Skopiowano" : "Kopiuj link"}</button>
    </div>
  );
}

const COUNTDOWN_OPTIONS = Array.from({ length: 10 }, (_, i) => i + 1);

function LobbySettings({ host }: { host: Host }) {
  const { settings } = host.game;
  return (
    <section className="panel settings">
      <label>Odliczanie
        <select value={settings.countdownSeconds} onChange={(e) => host.act(() => { settings.countdownSeconds = Number(e.target.value); })}>
          {COUNTDOWN_OPTIONS.map((seconds) => <option key={seconds} value={seconds}>od {seconds}</option>)}
        </select>
      </label>
      <label>Blokada po błędnej odpowiedzi (sekundy)
        <input type="number" min={0} max={60} value={settings.lockoutSeconds}
          onChange={(e) => host.act(() => { settings.lockoutSeconds = Math.min(60, Math.max(0, Math.round(Number(e.target.value)))); })} />
      </label>
      {host.failedConnections > 0 && (
        <p className="error">Nieudane próby połączenia: {host.failedConnections}. Poproś te osoby o wyłączenie VPN albo użycie Chrome lub Edge.</p>
      )}
    </section>
  );
}

function Controls({ host, answering }: { host: Host; answering: Player | undefined }) {
  const { game } = host;
  const last = game.index + 1 >= game.questions.length;
  const nextIndex = game.phase === "lobby" ? 0 : game.index + 1;
  const waiting = game.players.filter((p) => p.connected && !host.isReady(p.id, nextIndex));
  const waitingNote = (game.phase === "lobby" || (game.phase === "reveal" && !last)) && waiting.length > 0 && (
    <p className="muted" role="status">Pobierają następne pytanie: {waiting.map((p) => p.nick).join(", ")}</p>
  );
  return (
    <section className="controls" aria-label="Sterowanie">
      {game.phase === "lobby" && <button className="primary" disabled={!game.players.some((p) => p.connected)} onClick={() => host.act((g) => g.start())}>Start</button>}
      {game.phase === "countdown" && <p className="muted">Odliczanie…</p>}
      {game.phase === "question" && <p>Czekamy na zgłoszenie</p>}
      {answering && (
        <>
          <p className="floor"><span className="avatar">{answering.avatar}</span> Odpowiada <strong>{answering.nick}</strong></p>
          <button className="good" onClick={() => host.act((g) => g.judge(true))}>Poprawna</button>
          <button className="bad" onClick={() => host.act((g) => g.judge(false))}>Błędna</button>
        </>
      )}
      {(game.phase === "question" || game.phase === "answering") && <button onClick={() => host.act((g) => g.reveal())}>Pokaż odpowiedź</button>}
      {game.phase === "reveal" && <button className="primary" onClick={() => host.act((g) => g.next())}>{last ? "Zakończ grę" : "Następne pytanie"}</button>}
      {waitingNote}
    </section>
  );
}

function Players({ host }: { host: Host }) {
  const { game } = host;
  return (
    <aside>
      <h2>Gracze ({game.players.length}/{MAX_PLAYERS})</h2>
      {game.players.length === 0 && <p className="muted">Wyślij graczom link. Pojawią się tutaj po dołączeniu.</p>}
      <ul>{byScore(game.players).map((p) => <PlayerRow key={p.id} host={host} player={p} />)}</ul>
    </aside>
  );
}

function PlayerRow({ host, player }: { host: Host; player: Player }) {
  const { game } = host;
  const locked = useSecondsLeft(Math.max(0, player.lockedUntil - Date.now()), player.lockedUntil);
  const ready = host.isReady(player.id, Math.min(game.phase === "lobby" ? 0 : game.index + 1, game.questions.length - 1));
  const status = !player.connected ? "rozłączony" : player.id === game.answering ? "odpowiada" : locked > 0 ? `blokada ${locked} s` : ready ? "gotowy" : "pobiera";
  return (
    <li className={player.id === game.answering ? "answering" : player.connected ? "" : "away"}>
      <span className="avatar">{player.avatar}</span>
      <div><strong>{player.nick}</strong><small className="muted">{status}</small></div>
      {game.phase !== "lobby" && (
        <>
          <button aria-label={`Odejmij punkt: ${player.nick}`} onClick={() => host.act((g) => g.adjustScore(player.id, -1))}>−</button>
          <output aria-label={`Punkty: ${player.nick}`}>{player.score}</output>
          <button aria-label={`Dodaj punkt: ${player.nick}`} onClick={() => host.act((g) => g.adjustScore(player.id, 1))}>+</button>
        </>
      )}
      {(game.phase === "lobby" || !player.connected) && (
        <button aria-label={`Usuń gracza: ${player.nick}`} title="Usuń gracza" onClick={() => host.removePlayer(player.id)}>✕</button>
      )}
    </li>
  );
}
