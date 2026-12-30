import { useEffect, useRef, useState } from "react";
import { loudness, useVolume } from "./volume.tsx";

interface Props { kind: "video" | "audio"; url: string; playing: boolean; replays: number }

/** A film or a sound controlled by the game: it stops while someone is answering or when the Game Master wants it to. */
export function Clip({ kind, url, playing, replays }: Props) {
  const media = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  const [progress, setProgress] = useState(0);
  const [volume] = useVolume();
  const shownReplays = useRef(replays);
  const position = useRef(0);
  const recoveries = useRef(0);

  const play = () => {
    media.current!.play().then(() => setBlocked(false), (error: Error) => { if (error.name === "NotAllowedError") setBlocked(true); });
  };
  useEffect(() => { media.current!.volume = loudness(volume); }, [volume]);
  useEffect(() => {
    if (!playing) media.current!.pause();
    else if (!media.current!.ended) play();
  }, [playing]);
  useEffect(() => {
    if (shownReplays.current === replays) return;
    shownReplays.current = replays;
    media.current!.currentTime = 0;
    if (playing) play();
  }, [replays, playing]);

  return (
    <div className={`clip ${kind}`}>
      {kind === "audio" && <span className="clip-sound" aria-hidden="true">🎵</span>}
      <video ref={media} className="stage-media" src={url} playsInline preload="auto" aria-label={kind === "audio" ? "Dźwięk" : "Film"}
        onError={(e) => {
          // A momentary failure of the decoder must not take the film away from a player.
          console.warn("Playback error", e.currentTarget.error?.code, e.currentTarget.error?.message);
          if (recoveries.current++ >= 3) return;
          e.currentTarget.load();
          e.currentTarget.currentTime = position.current;
          if (playing) play();
        }}
        onTimeUpdate={(e) => { position.current = e.currentTarget.currentTime; setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || 1)); }} onEnded={() => setProgress(1)} />
      <progress value={progress} max={1} aria-label="Postęp odtwarzania" />
      {blocked && <button className="primary" onClick={play}>Odtwórz</button>}
    </div>
  );
}
