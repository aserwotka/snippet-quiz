import { useEffect, useRef, useState } from "react";
import { Board } from "./Board.tsx";
import { Clip } from "./Clip.tsx";
import { LEVEL_NAMES } from "./levels.ts";
import { Options } from "./Options.tsx";
import type { Cell, MediaKind, PlayerView } from "./protocol.ts";
import { playBuzz } from "./volume.tsx";

/** Whole seconds left, counted locally from the moment `ms` was received. */
export function useSecondsLeft(ms: number, receivedAt: unknown): number {
  const [left, setLeft] = useState(ms);
  useEffect(() => {
    const end = performance.now() + ms;
    setLeft(ms);
    if (ms <= 0) return;
    const timer = setInterval(() => {
      const rest = Math.max(0, end - performance.now());
      setLeft(rest);
      if (rest === 0) clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
  }, [ms, receivedAt]);
  return Math.ceil(left / 1000);
}

const LOADING: Record<MediaKind, string> = { photo: "Pobieranie zdjęcia…", video: "Pobieranie filmu…", audio: "Pobieranie dźwięku…" };

/**
 * What players see in the middle of the screen. The Game Master's preview renders the same component.
 * `urls` maps media ids to object URLs of already decrypted items.
 * `onChoose` is present only where multiple choice questions can be answered,
 * `onPick` where the next question of a tournament can be chosen.
 */
export function Stage({ view, urls, onChoose, onPick }: {
  view: PlayerView; urls: ReadonlyMap<string, string>;
  onChoose?: ((option: number) => void) | undefined; onPick?: ((cell: Cell | null) => void) | undefined;
}) {
  const seconds = useSecondsLeft(view.countdownMs, view);
  useBuzzSound(view.answering);
  if (view.phase === "lobby") return <div className="stage"><p className="stage-note">Czekamy, aż Mistrz Gry rozpocznie grę</p>{view.board && <Board view={view} />}</div>;
  if (view.phase === "choosing") return <div className="stage"><Board view={view} onPick={onPick} /></div>;
  const topic = view.topic && <p className="stage-topic">{view.topic.set}, <strong>{LEVEL_NAMES[view.topic.level].toLowerCase()}</strong></p>;
  if (view.phase === "preparing") return <div className="stage">{topic}<p className="stage-note" role="status">Pobieranie pytania…</p></div>;
  if (view.phase === "summary") return <Summary view={view} />;
  if (view.phase === "countdown") return <div className="stage">{topic}<div className="countdown" key={seconds}>{seconds}</div></div>;
  const shown = view.answer ?? view.question;
  if (!shown) return null;
  const { media } = shown;
  const url = media && urls.get(media.id);
  const answering = view.phase === "answering" ? view.players.find((p) => p.id === view.answering) : undefined;
  const covered = view.phase === "answering" || view.phase === "resuming";
  return (
    <div className={["stage", covered && "covered", view.choice && "choice"].filter(Boolean).join(" ")}>
      {topic}
      <h2 className="stage-question">{view.question?.text}</h2>
      {!media ? null : !url ? <p className="stage-note" role="status">{LOADING[media.kind]}</p>
        // The key restarts a fragment used both as the question and the answer.
        : media.kind !== "photo" ? <Clip key={`${view.answer ? "answer" : "question"} ${media.id}`} kind={media.kind} url={url} playing={!covered && !view.paused} replays={view.replays} />
        : <img className="stage-media" src={url} alt={view.answer ? view.answer.text : "Fragment zdjęcia do odgadnięcia"} />}
      {view.choice && <Options key={view.number} view={view} onChoose={onChoose} />}
      {view.answer && !view.choice && <p className="stage-answer">{view.answer.text}</p>}
      {covered && (
        <div className="stage-cover">
          {view.phase === "resuming" ? <div className="countdown" key={seconds}>{seconds}</div> : answering && (
            <div className="stage-floor" role="status">
              <span className="avatar">{answering.avatar}</span>
              {answering.id === view.you ? <strong>Odpowiadasz!</strong> : <p>Odpowiada: <strong>{answering.nick}</strong></p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Plays a short sound when someone gets the floor, but not when the page is opened in the middle of an answer. */
function useBuzzSound(answering: string | null) {
  const previous = useRef(answering);
  useEffect(() => {
    if (answering && answering !== previous.current) playBuzz();
    previous.current = answering;
  }, [answering]);
}

export const byScore = <T extends { score: number }>(players: readonly T[]) => [...players].sort((a, b) => b.score - a.score);

function Summary({ view }: { view: PlayerView }) {
  const players = byScore(view.players);
  return (
    <div className="stage">
      <h2 className="stage-question">Koniec gry</h2>
      <ol className="summary">
        {players.map((p) => (
          // Players with equal scores share a place.
          <li key={p.id}><b>{players.findIndex((x) => x.score === p.score) + 1}.</b> <span className="avatar">{p.avatar}</span> {p.nick} <strong>{p.score}</strong></li>
        ))}
      </ol>
    </div>
  );
}
