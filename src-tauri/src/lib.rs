use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use tauri::{path::BaseDirectory, AppHandle, Manager, State};
use tempfile::TempDir;

#[derive(Serialize)]
struct EnvironmentStatus {
    python: bool,
    matchering: bool,
    ffmpeg: bool,
    script: bool,
}

#[derive(Deserialize, Serialize)]
struct MasterResult {
    output_path: String,
    format: String,
    quality: String,
    file_size_bytes: u64,
    duration_seconds: f64,
}

struct MasteredFile {
    path: PathBuf,
    _directory: TempDir,
}

#[derive(Default)]
struct CurrentMaster(Mutex<Option<MasteredFile>>);

fn backend_script(app: &AppHandle) -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../backend/master_audio.py");
        if script.is_file() {
            return Some(script);
        }
    }
    app.path()
        .resolve("backend/master_audio.py", BaseDirectory::Resource)
        .ok()
        .filter(|script| script.is_file())
}

fn succeeds(command: &OsString, args: &[&str]) -> bool {
    Command::new(command)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

fn environment(script: Option<&Path>) -> (EnvironmentStatus, Option<OsString>) {
    let mut candidates = Vec::new();
    if let Some(backend) = script.and_then(Path::parent) {
        let executable = if cfg!(windows) {
            ".venv/Scripts/python.exe"
        } else {
            ".venv/bin/python"
        };
        candidates.push(backend.join(executable).into_os_string());
    }
    candidates.push("python3".into());
    if cfg!(windows) {
        candidates.push("python".into());
    }

    let mut python = false;
    let mut interpreter = None;
    for candidate in candidates {
        if succeeds(&candidate, &["--version"]) {
            python = true;
            if succeeds(&candidate, &["-c", "import matchering"]) {
                interpreter = Some(candidate);
                break;
            }
        }
    }

    (
        EnvironmentStatus {
            python,
            matchering: interpreter.is_some(),
            ffmpeg: succeeds(&"ffmpeg".into(), &["-version"]),
            script: script.is_some(),
        },
        interpreter,
    )
}

#[tauri::command]
async fn check_environment(app: AppHandle) -> Result<EnvironmentStatus, String> {
    tauri::async_runtime::spawn_blocking(move || environment(backend_script(&app).as_deref()).0)
        .await
        .map_err(|err| err.to_string())
}

fn valid_quality(format: &str, quality: &str) -> bool {
    matches!(
        (format, quality),
        ("wav", "16bit" | "24bit") | ("mp3", "192k" | "256k" | "320k")
    )
}

#[tauri::command]
async fn master_tracks(
    app: AppHandle,
    target_path: String,
    reference_path: String,
    format: String,
    quality: String,
) -> Result<MasterResult, String> {
    if !valid_quality(&format, &quality) {
        return Err("El formato y la calidad de salida no son compatibles.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let script = backend_script(&app).ok_or("No se encontró el motor de masterización.")?;
        let (status, interpreter) = environment(Some(&script));
        let interpreter = interpreter.ok_or("No se encontró Python con Matchering instalado.")?;
        if !status.ffmpeg {
            return Err("No se encontró FFmpeg en el PATH.".into());
        }

        let directory = tempfile::Builder::new()
            .prefix("refmaster-")
            .tempdir()
            .map_err(|err| err.to_string())?;
        let output_path = directory.path().join(format!("master.{format}"));
        let output = Command::new(interpreter)
            .arg(script)
            .args(["--target", &target_path, "--reference", &reference_path])
            .arg("--output")
            .arg(&output_path)
            .args(["--format", &format, "--quality", &quality, "--json"])
            .output()
            .map_err(|err| format!("No se pudo ejecutar el motor de masterización: {err}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let message = stderr.lines().rev().find(|line| !line.trim().is_empty());
            return Err(format!(
                "No se pudo masterizar la canción: {}",
                message.unwrap_or("el motor no devolvió detalles")
            ));
        }

        let result: MasterResult = serde_json::from_slice(&output.stdout)
            .map_err(|err| format!("El motor devolvió una respuesta inválida: {err}"))?;
        if !output_path.is_file() || Path::new(&result.output_path) != output_path {
            return Err("El motor no generó el archivo esperado.".into());
        }
        let state = app.state::<CurrentMaster>();
        *state.0.lock().map_err(|err| err.to_string())? = Some(MasteredFile {
            path: output_path,
            _directory: directory,
        });
        Ok(result)
    })
    .await
    .map_err(|err| err.to_string())?
}

fn save_file(master: &CurrentMaster, source: &Path, destination: &Path) -> Result<(), String> {
    let current = master.0.lock().map_err(|err| err.to_string())?;
    if !current.as_ref().is_some_and(|file| file.path == source) {
        return Err("No se encontró el master de la sesión actual.".into());
    }
    if destination.canonicalize().ok() == source.canonicalize().ok() {
        return Err("Elegí una ubicación distinta del archivo temporal.".into());
    }
    fs::copy(source, destination)
        .map(|_| ())
        .map_err(|err| format!("No se pudo guardar el master: {err}"))
}

#[tauri::command]
async fn save_mastered_file(
    app: AppHandle,
    source_path: String,
    destination_path: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state: State<'_, CurrentMaster> = app.state();
        save_file(
            &state,
            Path::new(&source_path),
            Path::new(&destination_path),
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(CurrentMaster::default())
        .invoke_handler(tauri::generate_handler![
            check_environment,
            master_tracks,
            save_mastered_file
        ])
        .run(tauri::generate_context!())
        .expect("error running RefMaster Studio");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quality_is_specific_to_format() {
        assert!(valid_quality("wav", "16bit"));
        assert!(valid_quality("wav", "24bit"));
        assert!(valid_quality("mp3", "192k"));
        assert!(valid_quality("mp3", "256k"));
        assert!(valid_quality("mp3", "320k"));
        assert!(!valid_quality("mp3", "16bit"));
        assert!(!valid_quality("", ""));
    }

    #[test]
    fn saves_only_the_current_master() {
        let working = tempfile::tempdir().unwrap();
        let output = working.path().join("export.wav");
        let source = working.path().join("master.wav");
        fs::write(&source, b"master").unwrap();
        let state = CurrentMaster(Mutex::new(Some(MasteredFile {
            path: source.clone(),
            _directory: working,
        })));

        assert!(save_file(&CurrentMaster::default(), &source, &output).is_err());
        assert!(save_file(&state, &source, &source).is_err());
        assert!(save_file(&state, &source, &output.join("not-a-file")).is_err());
        save_file(&state, &source, &output).unwrap();
        assert_eq!(fs::read(output).unwrap(), b"master");
    }
}
