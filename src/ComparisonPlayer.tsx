import { convertFileSrc } from "@tauri-apps/api/core";
import { AudioLines, Pause, Play, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AudioComparison, type Version } from "./audio";

export function clock(seconds: number) {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

async function loadAudio(path: string, context: AudioContext, signal: AbortSignal) {
  const response = await fetch(convertFileSrc(path), { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return context.decodeAudioData(await response.arrayBuffer());
}

export function ComparisonPlayer({ original, mastered }: { original: string; mastered: string }) {
  const transport = useRef<AudioComparison | null>(null);
  const panel = useRef<HTMLElement>(null);
  const [version, setVersion] = useState<Version>("A");
  const [volume, setVolume] = useState(1);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playError, setPlayError] = useState("");
  const [resumeContext, setResumeContext] = useState<(() => Promise<void>) | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    let context: AudioContext;
    try {
      context = new AudioContext();
    } catch {
      setPlayError("Tu sistema no pudo iniciar el reproductor A/B. Igual podés guardar el master.");
      return;
    }
    let frame = 0;
    const update = () => {
      if (transport.current) {
        setPosition(transport.current.position);
        setPlaying(transport.current.playing);
      }
      frame = requestAnimationFrame(update);
    };

    void Promise.all([
      loadAudio(original, context, abort.signal),
      loadAudio(mastered, context, abort.signal),
    ]).then(([A, B]) => {
      if (abort.signal.aborted) return;
      const player = new AudioComparison(context, { A, B });
      transport.current = player;
      setResumeContext(() => () => context.resume());
      setDuration(player.duration);
      frame = requestAnimationFrame(update);
    }).catch(() => {
      if (!abort.signal.aborted) setPlayError("No se pudieron cargar los archivos para la escucha A/B. Igual podés guardar el master.");
    });

    return () => {
      abort.abort();
      cancelAnimationFrame(frame);
      transport.current?.pause();
      transport.current = null;
      void context.close();
    };
  }, [original, mastered]);

  const choose = useCallback((selection: Version) => {
    transport.current?.select(selection);
    setVersion(selection);
  }, []);

  const toggle = useCallback(() => {
    const player = transport.current;
    if (!player || !resumeContext) return;
    if (player.playing) {
      player.pause();
    } else {
      setPlayError("");
      void resumeContext().catch(() => {
        player.pause();
        setPlayError("No se pudo iniciar la reproducción. Volvé a intentarlo.");
      });
      player.play();
    }
    setPlaying(player.playing);
  }, [resumeContext]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || !duration) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, select, textarea, [contenteditable]")) return;
      if (event.code === "Space" && !(target instanceof HTMLElement && target.closest("button"))) {
        event.preventDefault();
        toggle();
      } else if (event.key.toLowerCase() === "a") {
        choose("A");
      } else if (event.key.toLowerCase() === "b") {
        choose("B");
      } else if (event.key === "Tab" && !event.shiftKey && target === panel.current) {
        choose(version === "A" ? "B" : "A");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [choose, duration, toggle, version]);

  return (
    <section className="comparison" tabIndex={0} ref={panel} aria-label="Reproductor A/B">
      <div className="comparison-top">
        <div className="comparison-title"><AudioLines size={20} /> Escucha A/B</div>
        <div className="version-toggle" aria-label="Versión de escucha">
          <button type="button" aria-pressed={version === "A"} disabled={!duration} onClick={() => choose("A")}><b>A</b> Original</button>
          <button type="button" aria-pressed={version === "B"} disabled={!duration} onClick={() => choose("B")}><b>B</b> Masterizado</button>
        </div>
      </div>
      {playError && <p className="player-note" role="alert">{playError}</p>}
      {!duration && !playError && <p className="player-note" role="status">Preparando la escucha sincronizada…</p>}
      <div className="transport">
        <button type="button" className="play-button" onClick={toggle} disabled={!duration} aria-label={playing ? "Pausar" : "Reproducir"}>
          {playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
        </button>
        <span className="time">{clock(position)}</span>
        <input aria-label="Posición de reproducción" type="range" min={0} max={duration || 1} step={0.01} value={position} disabled={!duration}
          onChange={(event) => {
            const seconds = Number(event.target.value);
            transport.current?.seek(seconds);
            setPosition(seconds);
          }} />
        <span className="time">{clock(duration)}</span>
        <div className="volume"><Volume2 size={17} aria-hidden="true" />
          <input aria-label="Volumen" type="range" min={0} max={1} step={0.01} value={volume} disabled={!duration}
            onChange={(event) => {
              const level = Number(event.target.value);
              transport.current?.setVolume(level);
              setVolume(level);
            }} />
        </div>
      </div>
      <p className="shortcuts"><kbd>Espacio</kbd> Reproducir / pausar <span>·</span> <kbd>A</kbd> <kbd>B</kbd> Cambiar versión <span>·</span> <kbd>Tab</kbd> con foco en el reproductor</p>
    </section>
  );
}
