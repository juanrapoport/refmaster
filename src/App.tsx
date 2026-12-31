import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { Activity, ArrowDownToLine, AudioLines, Check, CircleAlert, FileAudio, FolderOpen, Headphones, LoaderCircle, Plus, SlidersHorizontal, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { clock, ComparisonPlayer } from "./ComparisonPlayer";

const qualities = {
  wav: [{ value: "16bit", label: "16-bit PCM" }, { value: "24bit", label: "24-bit PCM" }],
  mp3: [{ value: "192k", label: "192 kbps" }, { value: "256k", label: "256 kbps" }, { value: "320k", label: "320 kbps" }],
} as const;

type Format = keyof typeof qualities;
type Quality = (typeof qualities)[Format][number]["value"];
type TrackRole = "reference" | "target";
type Environment = { python: boolean; matchering: boolean; ffmpeg: boolean; script: boolean };
type Master = {
  output_path: string;
  format: Format;
  quality: Quality;
  file_size_bytes: number;
  duration_seconds: number;
};
type Session = { master: Master; original: string };

const filters = [{ name: "Audio WAV o MP3", extensions: ["wav", "mp3"] }];

function filename(path: string) {
  return path.split(/[/\\]/).at(-1) || path;
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function fileSize(bytes: number) {
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toLocaleString("es", { maximumFractionDigits: 1 })} KB`
    : `${(bytes / (1024 * 1024)).toLocaleString("es", { maximumFractionDigits: 1 })} MB`;
}

function TrackCard({ role, path, disabled, select }: {
  role: TrackRole; path: string | null; disabled: boolean; select: () => void;
}) {
  const isReference = role === "reference";
  return (
    <button type="button" className={`track-card ${path ? "has-file" : ""}`} disabled={disabled} onClick={select}>
      <span className="card-top">
        <span className="track-icon">{isReference ? <Headphones size={23} /> : <AudioLines size={23} />}</span>
        <span className="card-number">{isReference ? "01 / REFERENCIA" : "02 / ORIGINAL"}</span>
      </span>
      <span className="card-title">{isReference ? "Canción de referencia" : "Tu canción"}</span>
      <span className="card-caption">{isReference ? "Una grabación masterizada profesionalmente." : "La mezcla que querés masterizar."}</span>
      <span className="file-label">
        {path ? <><FileAudio size={16} /><span title={path}>{filename(path)}</span><Check size={16} className="file-check" /></> :
          <><Plus size={16} /><span>Elegir archivo</span><small>WAV / MP3</small></>}
      </span>
    </button>
  );
}

export default function App() {
  const [tracks, setTracks] = useState<Record<TrackRole, string | null>>({ reference: null, target: null });
  const [format, setFormat] = useState<Format>("wav");
  const [quality, setQuality] = useState<Quality>("24bit");
  const [env, setEnv] = useState<Environment | null>(null);
  const [envError, setEnvError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Session | null>(null);
  const [saved, setSaved] = useState("");

  useEffect(() => {
    let mounted = true;
    void invoke<Environment>("check_environment").then((status) => {
      if (mounted) setEnv(status);
    }).catch(() => {
      if (mounted) setEnvError("No se pudo verificar el motor local. Abrí RefMaster desde la aplicación de escritorio.");
    });
    return () => { mounted = false; };
  }, []);

  const missing = env ? [
    !env.python && "Python 3",
    env.python && !env.matchering && "Matchering para Python",
    !env.ffmpeg && "FFmpeg",
    !env.script && "el script del motor",
  ].filter(Boolean) : [];
  const ready = Boolean(env) && !missing.length;
  const canMaster = Boolean(tracks.reference && tracks.target && ready && !busy && !dialog);

  async function selectTrack(role: TrackRole) {
    setDialog(true);
    setError("");
    try {
      const selected = await open({ multiple: false, directory: false, filters, title: role === "reference" ? "Elegí la canción de referencia" : "Elegí tu canción" });
      if (typeof selected === "string" && selected !== tracks[role]) {
        setTracks((previous) => ({ ...previous, [role]: selected }));
        setResult(null);
        setSaved("");
      }
    } catch (reason) {
      setError(`No se pudo abrir el selector de archivos. ${errorText(reason)}`);
    } finally {
      setDialog(false);
    }
  }

  function chooseFormat(next: Format) {
    if (next === format) return;
    setFormat(next);
    setQuality(next === "wav" ? "24bit" : "320k");
  }

  async function masterTracks() {
    const { target, reference } = tracks;
    if (!target || !reference || !canMaster) return;
    setBusy(true);
    setError("");
    setSaved("");
    setResult(null);
    try {
      const master = await invoke<Master>("master_tracks", {
        targetPath: target, referencePath: reference, format, quality,
      });
      setResult({ master, original: target });
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function saveMaster() {
    if (!result || dialog) return;
    const { master, original } = result;
    const stem = filename(original).replace(/\.[^.]+$/, "");
    setError("");
    setSaved("");
    setDialog(true);
    try {
      const destination = await save({
        title: "Guardar master", defaultPath: `${stem}-master.${master.format}`,
        filters: [{ name: master.format.toUpperCase(), extensions: [master.format] }],
      });
      if (!destination) return;
      if (!destination.toLowerCase().endsWith(`.${master.format}`)) {
        setError(`Elegí un nombre que termine en .${master.format}.`);
        return;
      }
      await invoke("save_mastered_file", { sourcePath: master.output_path, destinationPath: destination });
      setSaved(`Guardado: ${filename(destination)}`);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setDialog(false);
    }
  }

  return (
    <div className="shell">
      <header className="app-bar">
        <div className="brand"><span className="brand-icon"><Activity size={21} /></span><span>RefMaster <b>STUDIO</b></span></div>
        <span className={`engine-status ${ready ? "ready" : ""}`} role="status">
          <i /> {ready ? "Motor local listo" : env || envError ? "Motor local no disponible" : "Verificando motor local…"}
        </span>
      </header>
      <main>
        <div className="hero">
          <div className="eyebrow"><Sparkles size={14} /> ESTUDIO DE MASTERIZACIÓN</div>
          <h1>Masterizá por referencia<span>.</span></h1>
          <p>Usá una canción profesional como guía para acercar tu mezcla a su balance tonal y nivel sonoro. Todo se procesa en tu equipo.</p>
        </div>

        {(missing.length > 0 || envError) && <p className="notice" role="alert"><CircleAlert size={19} />
          <span>{envError || `Falta: ${missing.join(", ")}. Instalá los requisitos del motor y volvé a abrir RefMaster. Matchering está en backend/requirements.txt; FFmpeg debe estar en el PATH.`}</span>
        </p>}

        <section aria-labelledby="tracks-heading">
          <div className="section-heading"><FolderOpen size={18} /><h2 id="tracks-heading">Elegí tus pistas</h2></div>
          <div className="track-grid">
            <TrackCard role="reference" path={tracks.reference} disabled={busy || dialog} select={() => void selectTrack("reference")} />
            <TrackCard role="target" path={tracks.target} disabled={busy || dialog} select={() => void selectTrack("target")} />
          </div>
        </section>

        <section className="settings" aria-labelledby="settings-heading">
          <div className="section-heading"><SlidersHorizontal size={18} /><h2 id="settings-heading">Formato y calidad de salida</h2></div>
          <div className="settings-row">
            <div className="setting"><span className="field-label">Formato</span>
              <div className="format-toggle" role="group" aria-label="Formato de salida">
                <button type="button" aria-pressed={format === "wav"} onClick={() => chooseFormat("wav")} disabled={busy}>WAV</button>
                <button type="button" aria-pressed={format === "mp3"} onClick={() => chooseFormat("mp3")} disabled={busy}>MP3</button>
              </div>
            </div>
            <label className="setting"><span className="field-label">Calidad</span>
              <select value={quality} disabled={busy} onChange={(event) => {
                const next = qualities[format].find((option) => option.value === event.target.value);
                if (next) setQuality(next.value);
              }}>
                {qualities[format].map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <button type="button" className="primary" disabled={!canMaster} onClick={() => void masterTracks()}>
              {busy ? <LoaderCircle className="spinner" size={19} /> : <Sparkles size={18} />}
              {busy ? "Masterizando…" : "Masterizar"}
            </button>
          </div>
          {busy && <p className="processing" role="status">Analizando tus pistas y generando el master…</p>}
        </section>

        {error && <p className="notice error" role="alert"><CircleAlert size={19} /><span>{error}</span></p>}

        {result && (
          <div className="results">
            <ComparisonPlayer key={result.master.output_path} original={result.original} mastered={result.master.output_path} />
            <div className="export-row">
              <dl className="metadata">
                <div><dt>Formato</dt><dd>{result.master.format.toUpperCase()}</dd></div>
                <div><dt>Calidad</dt><dd>{qualities[result.master.format].find((option) => option.value === result.master.quality)?.label}</dd></div>
                <div><dt>Duración</dt><dd>{clock(result.master.duration_seconds)}</dd></div>
                <div><dt>Tamaño</dt><dd>{fileSize(result.master.file_size_bytes)}</dd></div>
              </dl>
              <button type="button" className="primary save" onClick={() => void saveMaster()} disabled={dialog}><ArrowDownToLine size={18} /> Guardar master</button>
            </div>
            {saved && <p className="saved" role="status"><Check size={16} />{saved}</p>}
          </div>
        )}

        <footer><span>REFMASTER STUDIO</span><span>PROCESAMIENTO LOCAL <i /> WAV Y MP3</span></footer>
      </main>
    </div>
  );
}
