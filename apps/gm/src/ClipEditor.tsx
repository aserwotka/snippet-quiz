import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { VolumeSlider, useVolume } from "@snippet-quiz/shared";
import { MAX_FRAGMENT_SECONDS, api, type Clip, type Fragment, type MediaSource } from "./api.ts";
import { Dialog } from "./Dialog.tsx";

const DEFAULT_SECONDS = 10;
const MIN_SECONDS = 0.5;

interface Range { start: number; end: number }
type Which = "question" | "answer";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number) => Math.round(value * 100) / 100;

/** For example 1:02:03.4 or 2:03.4. */
export function formatTime(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const h = Math.floor(tenths / 36000), m = Math.floor(tenths / 600) % 60, s = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

interface Props { setId: string; source: MediaSource; initial: Clip | null; onSave: (clip: Clip) => void; onClose: () => void }

/** Chooses the fragments of a film or a recording shown as the question and as the answer. */
export function ClipEditor({ setId, source, initial, onSave, onClose }: Props) {
  const { duration } = source;
  const shortest = Math.min(MIN_SECONDS, duration);
  const [ranges, setRanges] = useState<Record<Which, Range>>(() => {
    const range = (f?: Fragment): Range => (f ? { start: f.start, end: Math.min(f.end, duration) } : { start: 0, end: Math.min(DEFAULT_SECONDS, duration) });
    return { question: range(initial?.question), answer: range(initial?.answer) };
  });
  const [same, setSame] = useState(!initial || initial.answer.file === initial.question.file);
  const [active, setActive] = useState<Which>("question");
  const [state, setState] = useState<"ready" | "converting" | "failed">(source.playable ? "ready" : "converting");
  const [progress, setProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [position, setPosition] = useState(ranges.question.start);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useVolume();
  const media = useRef<HTMLVideoElement>(null);
  const stopAt = useRef(Infinity);

  useEffect(() => () => { void api.closeSource(source.id).catch(console.error); }, [source.id]);

  useEffect(() => {
    if (state !== "converting") return;
    let current = true;
    const timer = setInterval(() => { api.progress(source.id).then((p) => { if (current) setProgress(p); }, () => {}); }, 500);
    api.convertSource(source.id).then(() => { if (current) setState("ready"); }, (e) => { if (current) { console.error(e); setState("failed"); } });
    return () => { current = false; clearInterval(timer); };
  }, [state, source.id]);

  useEffect(() => { if (media.current) media.current.volume = volume ** 2; }, [volume, state]);

  // The media element reports its position only a few times a second, too rarely to stop precisely.
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      const el = media.current!;
      if (el.currentTime >= stopAt.current) { el.pause(); stopAt.current = Infinity; }
      setPosition(el.currentTime);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const range = ranges[active];
  const seek = (to: number) => {
    const time = clamp(to, 0, duration);
    setPosition(time);
    stopAt.current = Infinity;
    if (media.current) media.current.currentTime = time;
  };
  const change = (next: Range) => setRanges((r) => ({ ...r, [active]: { start: round(next.start), end: round(next.end) } }));
  const setStart = (at: number) => {
    const start = clamp(at, 0, duration - shortest);
    // Moving the start past the end, or far before it, keeps the length instead.
    const keep = start > range.end - shortest || range.end - start > MAX_FRAGMENT_SECONDS;
    change({ start, end: keep ? Math.min(duration, start + range.end - range.start) : range.end });
  };
  const setEnd = (at: number) => {
    const end = clamp(at, shortest, duration);
    const keep = end < range.start + shortest || end - range.start > MAX_FRAGMENT_SECONDS;
    change({ start: keep ? Math.max(0, end - (range.end - range.start)) : range.start, end });
  };
  const toggle = () => { stopAt.current = Infinity; if (playing) media.current!.pause(); else void media.current!.play(); };
  const playFragment = () => { seek(range.start); stopAt.current = range.end; void media.current!.play(); };

  const save = async () => {
    setSaving(true);
    setError(false);
    media.current?.pause();
    try {
      const cut = async (which: Which): Promise<Fragment> => {
        const { start, end } = ranges[which], old = initial?.[which];
        if (old && old.start === start && old.end === end) return old;
        return { start, end, file: await api.cut(setId, source.id, start, end) };
      };
      const question = await cut("question");
      onSave({ question, answer: same ? question : await cut("answer"), source: source.path });
    } catch (e) {
      console.error(e);
      setError(true);
      setSaving(false);
    }
  };

  return (
    <Dialog title={source.name} wide onClose={() => { if (!saving) onClose(); }}>
      {state === "converting" && (
        <div className="converting" role="status">
          <p>Przygotowuję podgląd, bo tego formatu nie da się odtworzyć bezpośrednio. Przy długim filmie może to potrwać kilka minut.</p>
          <progress value={progress} max={1} /> <span>{Math.round(progress * 100)}%</span>
        </div>
      )}
      {state === "failed" && <p className="error" role="alert">Nie można odtworzyć tego pliku. Spróbuj z innym.</p>}
      {state === "ready" && (
        <div className="clip-editor">
          <video ref={media} className={source.kind} src={`/api/source/${source.id}/media`} preload="auto" onClick={toggle}
            onLoadedMetadata={() => seek(position)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
            onSeeked={(e) => { if (!playing) setPosition(e.currentTarget.currentTime); }}
            onError={() => setState(source.playable && progress === 0 ? "converting" : "failed")} />
          <div className="clip-row">
            <button onClick={toggle}>{playing ? "Zatrzymaj" : "Odtwórz"}</button>
            <input type="range" className="clip-seek" aria-label="Pozycja w pliku" min={0} max={duration} step={0.05} value={position} onChange={(e) => seek(Number(e.target.value))} />
            <span className="clip-time">{formatTime(position)} / {formatTime(duration)}</span>
            <VolumeSlider volume={volume} onChange={setVolume} />
          </div>
          <div className="clip-row">
            <label><input type="radio" name="fragment" checked={active === "question"} onChange={() => setActive("question")} /> Fragment pytania</label>
            <label><input type="radio" name="fragment" checked={active === "answer"} disabled={same} onChange={() => setActive("answer")} /> Fragment odpowiedzi</label>
            <label><input type="checkbox" checked={same} onChange={(e) => {
              setSame(e.target.checked);
              if (e.target.checked) setActive("question");
              else { setRanges((r) => ({ ...r, answer: r.question })); setActive("answer"); }
            }} /> Odpowiedź to ten sam fragment</label>
          </div>
          <Timeline range={range} duration={duration} shortest={shortest} position={position} onSeek={seek}
            onStart={(at) => { setStart(at); seek(at); }} onEnd={(at) => { setEnd(at); seek(at); }}
            onMove={(start) => { const at = clamp(start, 0, duration - (range.end - range.start)); change({ start: at, end: at + range.end - range.start }); seek(at); }} />
          <div className="clip-row">
            <button onClick={() => setStart(position)}>Początek tutaj</button>
            <button onClick={() => setEnd(position)}>Koniec tutaj</button>
            <button onClick={playFragment}>Odtwórz fragment</button>
            <span className="muted">{formatTime(range.start)} – {formatTime(range.end)}, długość {(range.end - range.start).toFixed(1).replace(".", ",")} s (najwyżej {MAX_FRAGMENT_SECONDS} s)</span>
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">Nie udało się wyciąć fragmentu. Sprawdź, czy na dysku jest miejsce.</p>}
      <div className="dialog-buttons">
        <button disabled={saving} onClick={onClose}>Anuluj</button>
        <button className="primary" disabled={state !== "ready" || saving} onClick={save}>{saving ? "Wycinanie…" : "Zapisz fragmenty"}</button>
      </div>
    </Dialog>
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
