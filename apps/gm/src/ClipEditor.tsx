import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { VolumeSlider, loudness, useVolume } from "@snippet-quiz/shared";
import { MAX_FRAGMENT_SECONDS, api, type Clip, type Fragment, type MediaSource } from "./api.ts";
import { Dialog } from "./Dialog.tsx";

const DEFAULT_SECONDS = 10;
const MIN_SECONDS = 0.5;
const MAX_RECOVERIES = 5;

interface Range { start: number; end: number }
/** What the user wants cut. No answer means the same fragment as in the question. */
export interface Choice { question: Range; answer: Range | null }
type Which = "question" | "answer";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number) => Math.round(value * 100) / 100;

/** For example 1:02:03.4 or 2:03.4. */
export function formatTime(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const h = Math.floor(tenths / 36000), m = Math.floor(tenths / 600) % 60, s = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

interface Props {
  source: MediaSource; initial: Clip | null;
  /** From now on the caller closes the source. */
  onSave: (choice: Choice) => void;
  onClose: () => void;
}

/** Chooses the fragments of a film or a recording shown as the question and as the answer. */
export function ClipEditor({ source, initial, onSave, onClose }: Props) {
  const { duration } = source;
  const shortest = Math.min(MIN_SECONDS, duration);
  const [ranges, setRanges] = useState<Record<Which, Range>>(() => {
    const range = (f?: Fragment): Range => (f ? { start: f.start, end: Math.min(f.end, duration) } : { start: 0, end: Math.min(DEFAULT_SECONDS, duration) });
    return { question: range(initial?.question), answer: range(initial?.answer) };
  });
  const [same, setSame] = useState(!initial || initial.answer.file === initial.question.file);
  const [state, setState] = useState<"ready" | "converting" | "failed">(source.playable ? "ready" : "converting");
  const [progress, setProgress] = useState(0);
  const [position, setPosition] = useState(ranges.question.start);
  const [playing, setPlaying] = useState(false);
  const [volume] = useVolume();
  const media = useRef<HTMLVideoElement>(null);
  const stopAt = useRef(Infinity);
  /** Where to go after the current seek ends. */
  const nextSeek = useRef<number | null>(null);
  const lastPosition = useRef(position);
  const [converted, setConverted] = useState(false);
  const [problem, setProblem] = useState("");
  const recovery = useRef({ loaded: false, count: 0, last: 0 });

  const handedOver = useRef(false);
  useEffect(() => () => { if (!handedOver.current) void api.closeSource(source.id).catch(console.error); }, [source.id]);

  useEffect(() => {
    if (state !== "converting") return;
    let current = true;
    const timer = setInterval(() => { api.progress(source.id).then((p) => { if (current) setProgress(p); }, () => {}); }, 500);
    api.convertSource(source.id).then(() => { if (current) { setConverted(true); recovery.current = { loaded: false, count: 0, last: 0 }; setState("ready"); } }, (e) => { if (current) { console.error(e); setState("failed"); } });
    return () => { current = false; clearInterval(timer); };
  }, [state, source.id]);

  useEffect(() => { if (media.current) media.current.volume = loudness(volume); }, [volume, state]);

  // The media element reports its position only a few times a second, too rarely to stop precisely.
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      const el = media.current;
      if (el && !el.error && el.readyState > 0 && !el.seeking && nextSeek.current === null) {
        if (el.currentTime >= stopAt.current) { el.pause(); stopAt.current = Infinity; }
        setPosition(lastPosition.current = el.currentTime);
      }
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  /** While dragging, positions arrive faster than the player can show them: only the newest one waits. */
  const seek = (to: number) => {
    const time = clamp(to, 0, duration), el = media.current;
    setPosition(lastPosition.current = time);
    stopAt.current = Infinity;
    if (!el || el.readyState === 0) return; // Applied when the file is loaded.
    if (el.seeking) nextSeek.current = time; else el.currentTime = time;
  };
  const seeked = (el: HTMLVideoElement) => {
    if (nextSeek.current !== null) { el.currentTime = nextSeek.current; nextSeek.current = null; }
    else if (!playing) setPosition(lastPosition.current = el.currentTime);
  };
  const loaded = (el: HTMLVideoElement) => {
    recovery.current.loaded = true;
    nextSeek.current = null;
    el.volume = loudness(volume);
    el.currentTime = lastPosition.current;
  };
  /** A film that already played is loaded again at the same place: a single error must not close the editor. */
  const failed = (el: HTMLVideoElement) => {
    const details = `${el.error?.code ?? "?"} ${el.error?.message ?? ""}`.trim(), r = recovery.current, now = performance.now();
    console.warn("Playback error", details);
    setPlaying(false);
    if (now - r.last > 30_000) r.count = 0;
    r.last = now;
    if (r.loaded && r.count < MAX_RECOVERIES) { r.count++; setTimeout(() => media.current?.load(), 300 * r.count); return; }
    if (source.playable && !converted) return setState("converting");
    setProblem(details);
    setState("failed");
  };
  const toggle = () => { stopAt.current = Infinity; if (playing) media.current!.pause(); else void media.current!.play(); };
  const playRange = ({ start, end }: Range) => {
    // At once, without waiting for an earlier seek: otherwise the old position could already be past the end.
    nextSeek.current = null;
    media.current!.currentTime = lastPosition.current = start;
    setPosition(start);
    stopAt.current = end;
    void media.current!.play();
  };
  const save = () => {
    handedOver.current = true;
    onSave({ question: ranges.question, answer: same ? null : ranges.answer });
  };
  const row = (which: Which, title: string) => (
    <FragmentRow which={which} title={title} range={ranges[which]} duration={duration} shortest={shortest} position={position} onSeek={seek} onPlay={() => playRange(ranges[which])}
      onChange={(next) => setRanges((all) => ({ ...all, [which]: { start: round(next.start), end: round(next.end) } }))} />
  );
  const mark = (which: Which) => (
    <span className={which} style={{ left: `${(ranges[which].start / duration) * 100}%`, width: `${((ranges[which].end - ranges[which].start) / duration) * 100}%` }} />
  );

  return (
    <Dialog title={source.name} wide onClose={onClose}>
      {state === "converting" && (
        <div className="converting" role="status">
          <p>Przygotowuję podgląd, bo tego formatu nie da się odtworzyć bezpośrednio. Przy długim filmie może to potrwać kilka minut.</p>
          <progress value={progress} max={1} /> <span>{Math.round(progress * 100)}%</span>
        </div>
      )}
      {state === "failed" && <p className="error" role="alert">Nie można odtworzyć tego pliku. Spróbuj z innym.{problem && <small> (błąd {problem})</small>}</p>}
      {state === "ready" && (
        <div className="clip-editor">
          <video ref={media} className={source.kind} src={`/api/source/${source.id}/media${converted ? "?converted" : ""}`} preload="auto" onClick={toggle}
            onLoadedMetadata={(e) => loaded(e.currentTarget)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
            onSeeked={(e) => seeked(e.currentTarget)} onError={(e) => failed(e.currentTarget)} />
          <div className="clip-row">
            <button onClick={toggle}>{playing ? "Zatrzymaj" : "Odtwórz"}</button>
            <div className="clip-seek">
              <input type="range" aria-label="Pozycja w pliku" min={0} max={duration} step={0.05} value={position} onChange={(e) => seek(Number(e.target.value))} />
              <div className="clip-marks" aria-hidden="true">{mark("question")}{!same && mark("answer")}</div>
            </div>
            <span className="clip-time">{formatTime(position)} / {formatTime(duration)}</span>
            <VolumeSlider />
          </div>
          {row("question", same ? "Fragment pytania i odpowiedzi" : "Fragment pytania")}
          <label className="clip-row"><input type="checkbox" checked={same} onChange={(e) => {
            setSame(e.target.checked);
            if (!e.target.checked) setRanges((all) => ({ ...all, answer: all.question }));
          }} /> Odpowiedź to ten sam fragment
            <span className="muted">(każdy fragment może mieć najwyżej {MAX_FRAGMENT_SECONDS} s)</span></label>
          {!same && row("answer", "Fragment odpowiedzi")}
        </div>
      )}
      <div className="dialog-buttons">
        <button onClick={onClose}>Anuluj</button>
        <button className="primary" disabled={state !== "ready"} onClick={save}>Zapisz fragmenty</button>
      </div>
    </Dialog>
  );
}

interface RowProps {
  which: Which; title: string; range: Range; duration: number; shortest: number; position: number;
  onSeek: (at: number) => void; onPlay: () => void; onChange: (range: Range) => void;
}

/** One fragment with its own timeline; the question and the answer have different colours. */
function FragmentRow({ which, title, range, duration, shortest, position, onSeek, onPlay, onChange }: RowProps) {
  const length = range.end - range.start;
  const setStart = (at: number) => {
    const start = clamp(at, 0, duration - shortest);
    // Moving the start past the end, or far before it, keeps the length instead.
    const keep = start > range.end - shortest || range.end - start > MAX_FRAGMENT_SECONDS;
    onChange({ start, end: keep ? Math.min(duration, start + length) : range.end });
  };
  const setEnd = (at: number) => {
    const end = clamp(at, shortest, duration);
    const keep = end < range.start + shortest || end - range.start > MAX_FRAGMENT_SECONDS;
    onChange({ start: keep ? Math.max(0, end - length) : range.start, end });
  };
  return (
    <section className={`fragment-row ${which}`} aria-label={title}>
      <div className="clip-row">
        <h3>{title}</h3>
        <span className="muted fragment-times">{formatTime(range.start)} – {formatTime(range.end)} ({length.toFixed(1).replace(".", ",")} s)</span>
        <button onClick={() => setStart(position)}>Początek tutaj</button>
        <button onClick={() => setEnd(position)}>Koniec tutaj</button>
        <button onClick={onPlay}>Odtwórz fragment</button>
      </div>
      <Timeline range={range} duration={duration} shortest={shortest} position={position} onSeek={onSeek}
        onStart={(at) => { setStart(at); onSeek(at); }} onEnd={(at) => { setEnd(at); onSeek(at); }}
        onMove={(to) => { const start = clamp(to, 0, duration - length); onChange({ start, end: start + length }); onSeek(start); }} />
    </section>
  );
}

interface TimelineProps {
  range: Range; duration: number; shortest: number; position: number;
  onSeek: (at: number) => void; onStart: (at: number) => void; onEnd: (at: number) => void; onMove: (start: number) => void;
}

/** The neighbourhood of the fragment, enlarged so that it can be set precisely even in a long film. */
function Timeline({ range, duration, shortest, position, onSeek, onStart, onEnd, onMove }: TimelineProps) {
  const bar = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ kind: "start" | "end" | "move"; offset: number; from: number; span: number } | null>(null);
  const length = range.end - range.start;
  const span = drag?.span ?? Math.min(duration, Math.max(10, length * 3));
  // The visible part does not move under the mouse while dragging.
  const from = drag?.from ?? clamp(range.start + length / 2 - span / 2, 0, duration - span);
  const percent = (at: number) => `${((at - from) / span) * 100}%`;

  const timeAt = (event: PointerEvent) => {
    const r = bar.current!.getBoundingClientRect();
    return from + clamp((event.clientX - r.left) / r.width, 0, 1) * span;
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const at = timeAt(event), kind = (event.target as HTMLElement).dataset.drag as "start" | "end" | "move" | undefined;
    if (!kind) return onSeek(at);
    setDrag({ kind, offset: at - (kind === "end" ? range.end : range.start), from, span });
    bar.current!.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent) => {
    if (!drag) return;
    const at = timeAt(event) - drag.offset;
    if (drag.kind === "start") onStart(clamp(at, Math.max(0, range.end - MAX_FRAGMENT_SECONDS), range.end - shortest));
    else if (drag.kind === "end") onEnd(clamp(at, range.start + shortest, Math.min(duration, range.start + MAX_FRAGMENT_SECONDS)));
    else onMove(at);
  };
  const key = (action: (at: number) => void, at: number) => (event: KeyboardEvent) => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    action(at + direction * (event.shiftKey ? 1 : 0.1));
  };
  const handle = (name: string, kind: "start" | "end", at: number, action: (at: number) => void) => (
    <span className="handle" data-drag={kind} style={{ left: percent(at) }} role="slider" tabIndex={0} aria-label={name}
      aria-valuemin={0} aria-valuemax={duration} aria-valuenow={at} aria-valuetext={formatTime(at)} onKeyDown={key(action, at)} />
  );

  return (
    <div>
      <div ref={bar} className="timeline" onPointerDown={down} onPointerMove={move} onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
        <span className="fragment" data-drag="move" style={{ left: percent(range.start), width: `${(length / span) * 100}%` }} />
        {position >= from && position <= from + span && <span className="playhead" style={{ left: percent(position) }} />}
        {handle("Początek fragmentu", "start", range.start, onStart)}
        {handle("Koniec fragmentu", "end", range.end, onEnd)}
      </div>
      <div className="timeline-labels muted"><span>{formatTime(from)}</span><span>{formatTime(from + span)}</span></div>
    </div>
  );
}
