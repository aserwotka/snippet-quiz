import { useEffect, useRef, useState } from "react";

const VOLUME_KEY = "snippet-quiz:volume";
const DEFAULT_VOLUME = 0.6;

/** Kept between questions and games. Storage may be forbidden in private browsing. */
export function useVolume(): [number, (volume: number) => void] {
  const [volume, setVolume] = useState(() => {
    try { const saved = Number(localStorage.getItem(VOLUME_KEY) ?? DEFAULT_VOLUME); return saved >= 0 && saved <= 1 ? saved : DEFAULT_VOLUME; } catch { return DEFAULT_VOLUME; }
  });
  return [volume, (next) => { setVolume(next); try { localStorage.setItem(VOLUME_KEY, String(next)); } catch { /* see above */ } }];
}

export function VolumeSlider({ volume, onChange }: { volume: number; onChange: (volume: number) => void }) {
  return <label className="volume">Głośność <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => onChange(Number(e.target.value))} /></label>;
}

interface Props { kind: "video" | "audio"; url: string; playing: boolean; replays: number }

/** A film or a sound controlled by the game: it stops while someone is answering. */
export function Clip({ kind, url, playing, replays }: Props) {
  const media = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  const [progress, setProgress] = useState(0);
  const [volume, setVolume] = useVolume();
  const shownReplays = useRef(replays);

  const play = () => {
    media.current!.play().then(() => setBlocked(false), (error: Error) => { if (error.name === "NotAllowedError") setBlocked(true); });
  };
  // Hearing is not linear: squaring makes the slider feel even.
  useEffect(() => { media.current!.volume = volume ** 2; }, [volume]);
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
        onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || 1))} onEnded={() => setProgress(1)} />
      <progress value={progress} max={1} aria-label="Postęp odtwarzania" />
      {blocked && <button className="primary" onClick={play}>Odtwórz</button>}
      <VolumeSlider volume={volume} onChange={setVolume} />
    </div>
  );
}
