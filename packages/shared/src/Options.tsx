import { useEffect, useState } from "react";
import type { PlayerView } from "./protocol.ts";
import { useSecondsLeft } from "./Stage.tsx";

/** Options of a multiple choice question. Without `onChoose` (the Game Master's preview) they are only shown. */
export function Options({ view, onChoose }: { view: PlayerView; onChoose?: ((option: number) => void) | undefined }) {
  const choice = view.choice!;
  const seconds = useSecondsLeft(choice.limitMs ?? 0, view);
  // Blocks a second click until the answer from the Game Master arrives.
  const [sentFor, setSentFor] = useState<PlayerView | null>(null);
  const mine = choice.picks.find((p) => p.id === view.you)?.option;
  const enabled = !!onChoose && view.phase === "question" && mine === undefined && sentFor !== view;
  const choose = (option: number) => { if (enabled && option < choice.options.length) { setSentFor(view); onChoose(option); } };

  useEffect(() => {
    if (!onChoose) return;
    const onKey = (e: KeyboardEvent) => { if (!e.repeat && /^[1-6]$/.test(e.key)) choose(Number(e.key) - 1); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  return (
    <div className="options">
      <p className="options-time" role="status">
        {view.phase === "closed" ? "Koniec wybierania. Za chwilę poprawna odpowiedź"
          : view.phase === "question" && choice.limitMs !== null ? <>Pozostało <strong>{seconds} s</strong></>
          : view.phase === "question" && onChoose ? "Wybierz odpowiedź" : null}
      </p>
      <ol className={choice.options.length === 2 || choice.options.length === 4 ? "two" : "three"}>
        {choice.options.map((text, option) => {
          const state = [option === mine && "mine", choice.correct !== null && (option === choice.correct ? "correct" : "wrong")].filter(Boolean).join(" ");
          return (
            <li key={option}>
              <button className={`option ${state}`} disabled={!enabled} aria-pressed={option === mine} onClick={() => choose(option)}>
                <span className="option-text"><b>{option + 1}.</b> {text}{option === choice.correct && <span aria-label="poprawna"> ✓</span>}</span>
                <span className="option-picks">
                  {choice.picks.filter((p) => p.option === option).map(({ id }) => {
                    const player = view.players.find((p) => p.id === id), gain = choice.gains.find((g) => g.id === id);
                    return player && <span key={id} className="pick"><span className="avatar">{player.avatar}</span>{player.nick}{gain && <strong className={gain.points < 0 ? "loss" : ""}>{gain.points < 0 ? `−${-gain.points}` : `+${gain.points}`}</strong>}</span>;
                  })}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
