import { LEVELS, LEVEL_NAMES } from "./levels.ts";
import type { Cell, PlayerView } from "./protocol.ts";
import { useSecondsLeft } from "./Stage.tsx";

/** Sets and levels still available in a tournament. `onPick` is present for those who may choose; null means a random question. */
export function Board({ view, onPick }: { view: PlayerView; onPick?: ((cell: Cell | null) => void) | undefined }) {
  const board = view.board!;
  const seconds = useSecondsLeft(board.choosingMs, view);
  const chooser = view.players.find((p) => p.id === board.chooser);
  return (
    <div className="topics">
      {chooser && (
        <p className="topics-chooser" role="status">
          <span className="avatar">{chooser.avatar}</span>{" "}
          {chooser.id === view.you ? <strong>Wybierz następne pytanie!</strong> : <>Następne pytanie wybiera <strong>{chooser.nick}</strong></>}{" "}
          <span className="topics-time">{seconds} s</span>
        </p>
      )}
      <ul>
        {board.sets.map(({ name, left }, set) => (
          <li key={set} className={left.some((n) => n > 0) ? "" : "empty"} aria-label={name}>
            <h3>{name}</h3>
            <div>
              {LEVELS.map((level, i) => {
                const count = left[i]!, content = <>{LEVEL_NAMES[level]} <small>{count}</small></>;
                return onPick && count > 0
                  ? <button key={level} className="topic" onClick={() => onPick({ set, level })}>{content}</button>
                  : <span key={level} className={count > 0 ? "topic" : "topic empty"} aria-disabled={count === 0}>{content}</span>;
              })}
            </div>
          </li>
        ))}
      </ul>
      {onPick && <button className="primary" onClick={() => onPick(null)}>Losowe pytanie</button>}
    </div>
  );
}
