import { useSyncExternalStore } from "react";

const STORAGE_KEY = "snippet-quiz:volume";
const DEFAULT = 0.6;

function load(): number {
  // Storage may be forbidden in private browsing.
  try {
    const saved = Number(localStorage.getItem(STORAGE_KEY) ?? DEFAULT);
    return saved >= 0 && saved <= 1 ? saved : DEFAULT;
  } catch { return DEFAULT; }
}

let current: number | undefined;
const listeners = new Set<() => void>();
const getVolume = () => (current ??= load());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

function setVolume(volume: number) {
  current = volume;
  try { localStorage.setItem(STORAGE_KEY, String(volume)); } catch { /* see above */ }
  listeners.forEach((l) => l());
}

/** One volume for films, sounds and signals, kept between games. */
export const useVolume = () => [useSyncExternalStore(subscribe, getVolume), setVolume] as const;

/** Hearing is not linear: squaring makes the slider feel even. */
export const loudness = (volume: number) => volume ** 2;

export function VolumeSlider() {
  const [volume, change] = useVolume();
  return <label className="volume">Głośność <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => change(Number(e.target.value))} /></label>;
}

let audio: AudioContext | undefined;

/** Two short rising tones, generated so that no sound file is needed. */
export function playBuzz() {
  const peak = loudness(getVolume()) * 0.5;
  if (peak === 0) return;
  try {
    audio ??= new AudioContext();
    void audio.resume();
    const start = audio.currentTime + 0.02;
    [660, 990].forEach((frequency, i) => {
      const tone = audio!.createOscillator(), gain = audio!.createGain(), at = start + i * 0.13;
      tone.type = "triangle";
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(peak, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
      tone.connect(gain).connect(audio!.destination);
      tone.start(at);
      tone.stop(at + 0.32);
    });
  } catch (error) { console.warn("No sound", error); }
}
