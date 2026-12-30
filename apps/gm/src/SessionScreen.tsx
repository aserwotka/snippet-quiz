import { useMemo, useState, useSyncExternalStore } from "react";
import { MAX_PLAYERS, Stage, VolumeSlider, byScore, useSecondsLeft, type Player } from "@snippet-quiz/shared";
import { Confirm } from "./Dialog.tsx";
import { Host, SIGNALING_URL } from "./host.ts";
import { LEVEL_NAMES } from "./levels.ts";

export function SessionScreen({ host, onExit }: { host: Host; onExit: () => void }) {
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
        {host.saveStatus === "failed" && <p className="error" role="alert">Nie udało się zapisać sesji. Sprawdź, czy na dysku jest miejsce. <button onClick={() => host.retrySaving()}>Spróbuj ponownie</button></p>}
        <Invite code={host.code} />
        {game.phase !== "summary" && <EndSession host={host} onExit={onExit} />}
      </header>
      <main>
        <section className="preview" aria-label="Podgląd ekranu graczy">
          <div className="preview-title"><h2>Gracze widzą teraz</h2><VolumeSlider /></div>
          <div className="screen"><Stage view={view} urls={host.prepared.urls} onPick={(cell) => host.act((g) => g.pick(null, cell))} /></div>
        </section>
        {game.phase === "lobby" && game.resumed && <p className="panel">Wznawiasz {game.settings.tournament ? "turniej" : "sesję"} od pytania {game.index + 1} z {game.total}. Gracze wracają tym samym linkiem i swoim kluczem, który widać na liście graczy.</p>}
        {game.phase === "lobby" ? <LobbySettings host={host} /> : game.phase !== "summary" && game.phase !== "choosing" && (
          <section className="panel question">
            <p className="muted">Pytanie {game.index + 1} z {game.total}, poziom {LEVEL_NAMES[game.question.topic.level].toLowerCase()}, {game.question.choice
              ? `punkty za kolejne poprawne odpowiedzi: ${game.question.choice.points.join(", ")}`
              : `za poprawną odpowiedź ${game.question.points} pkt`}{game.question.penalty > 0 && `, za błędną −${game.question.penalty} pkt`}</p>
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

function EndSession({ host, onExit }: { host: Host; onExit: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button onClick={() => (host.game.players.length > 0 ? setAsking(true) : onExit())}>Zakończ sesję</button>
      {asking && (
        <Confirm title="Zakończyć sesję?" text={host.saveStatus === "failed" ? "Gracze zostaną rozłączeni. Sesji nie udało się zapisać, więc ostatnie punkty przepadną."
          : "Gracze zostaną rozłączeni. Sesja jest zapisana i możesz ją później wznowić na stronie głównej. Przerwane pytanie zacznie się wtedy od nowa."} cancel="Graj dalej" confirm="Zakończ"
          onCancel={() => setAsking(false)} onConfirm={onExit} />
      )}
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
      <label>
        <input type="checkbox" checked={settings.countdownAfterWrong} onChange={(e) => host.act(() => { settings.countdownAfterWrong = e.target.checked; })} />
        Odliczanie także po błędnej odpowiedzi
      </label>
      {host.failedConnections > 0 && (
        <p className="error">Nieudane próby połączenia: {host.failedConnections}. Poproś te osoby o wyłączenie VPN albo użycie Chrome lub Edge.</p>
      )}
    </section>
  );
}

function Controls({ host, answering }: { host: Host; answering: Player | undefined }) {
  const { game } = host;
  const last = game.index + 1 >= game.total;
  const waiting = game.players.filter((p) => p.connected && !host.isReady(p.id));
  const waitingNote = (game.phase === "lobby" || game.phase === "preparing" || (game.phase === "reveal" && !last && !game.settings.tournament)) && waiting.length > 0 && (
    <p className="muted" role="status">Pobierają następne pytanie: {waiting.map((p) => p.nick).join(", ")}</p>
  );
  return (
    <section className="controls" aria-label="Sterowanie">
      {game.phase === "lobby" && <button className="primary" disabled={!game.players.some((p) => p.connected)} onClick={() => host.act((g) => g.start())}>{game.resumed ? "Wznów grę" : "Start"}</button>}
      {game.phase === "choosing" && <p>Możesz też wybrać pytanie za gracza: kliknij poziom powyżej.</p>}
      {game.phase === "preparing" && <button onClick={() => host.act((g) => g.begin())}>Nie czekaj na pobranie</button>}
      {game.countingDown && <p className="muted">Odliczanie…</p>}
      {game.phase === "question" && !game.question.choice && <p>Czekamy na zgłoszenie</p>}
      {(game.phase === "question" || game.phase === "closed") && game.question.choice && <p>Odpowiedzi: {game.chosen} z {game.players.length}</p>}
      {answering && (
        <>
          <p className="floor"><span className="avatar">{answering.avatar}</span> Odpowiada <strong>{answering.nick}</strong></p>
          <button className="good" onClick={() => host.act((g) => g.judge(true))}>Poprawna</button>
          <button className="bad" onClick={() => host.act((g) => g.judge(false))}>Błędna</button>
        </>
      )}
      {game.playing && (
        <>
          <button onClick={() => host.act((g) => g.togglePause())}>{game.paused ? "Wznów" : "Zatrzymaj"}</button>
          <button onClick={() => host.act((g) => g.replay())}>Od początku</button>
        </>
      )}
      {(game.phase === "question" || game.phase === "answering" || game.phase === "resuming" || game.phase === "closed") && <button onClick={() => host.act((g) => g.reveal())}>Pokaż odpowiedź</button>}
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
  const ready = host.isReady(player.id);
  const status = !player.connected ? `rozłączony, klucz: ${player.key}` : player.id === game.answering ? "odpowiada" : locked > 0 ? `blokada ${locked} s` : ready ? "gotowy" : "pobiera";
  return (
    <li className={player.id === game.answering ? "answering" : player.connected ? "" : "away"}>
      <span className="avatar">{player.avatar}</span>
      <div><strong>{player.nick}</strong><small className="muted">{status}</small></div>
      {(game.phase !== "lobby" || game.resumed) && (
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
