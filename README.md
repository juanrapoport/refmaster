# RefMaster Studio

Aplicación de escritorio para masterizar tu mezcla tomando una canción profesional como referencia. Matchering ajusta el balance tonal y el nivel sonoro, y FFmpeg codifica la salida MP3. Todo se procesa en tu equipo.

- Importá ambas pistas en WAV o MP3.
- Exportá en WAV de 16 o 24 bits PCM, o en MP3 de 192, 256 o 320 kbps.
- Compará el original (A) y el master (B) con un reproductor sincronizado. Usá **Espacio** para reproducir o pausar, y **A** o **B** para cambiar de versión.

## Requisitos

- Node.js 24 LTS y npm.
- Rust estable actualizado (con Cargo).
- Python 3.10 o posterior, con `venv` y `pip`.
- FFmpeg disponible en el `PATH`, con el codificador `libmp3lame`.
- [Dependencias de Tauri v2 para tu sistema operativo](https://v2.tauri.app/start/prerequisites/).

En Ubuntu 22.04, instalá las dependencias de compilación con:

```sh
sudo apt install build-essential curl wget file pkg-config libwebkit2gtk-4.1-dev \
  libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev
```

## Instalación y uso

Desde la raíz del repositorio, en Linux o macOS:

```sh
npm install
python3 -m venv backend/.venv
source backend/.venv/bin/activate
pip install -r backend/requirements.txt
```

En Windows PowerShell, usá `py -3 -m venv backend/.venv` y activalo con `.\backend\.venv\Scripts\Activate.ps1` antes de instalar los requisitos.

```sh
npm run tauri dev    # Abrir la app en modo desarrollo
npm run tauri build  # Compilar y generar el paquete de escritorio
```

El paquete incluye el script de masterización, no Python, Matchering ni FFmpeg. En el equipo donde instales la app, verificá que el intérprete accesible para la aplicación pueda importar Matchering y que FFmpeg esté en el `PATH`.

## Pruebas

Con el entorno virtual activado y desde la raíz del repositorio:

```sh
pytest backend/tests/test_master_audio.py -v
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```
