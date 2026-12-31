import json
import os
from pathlib import Path
import subprocess
import sys

import numpy as np
import pytest
import soundfile as sf


SCRIPT = Path(__file__).resolve().parents[1] / "master_audio.py"
SAMPLE_RATE = 44100
DURATION = 2


@pytest.fixture(scope="module")
def tracks(tmp_path_factory):
    root = tmp_path_factory.mktemp("tracks")
    time = np.arange(SAMPLE_RATE * DURATION) / SAMPLE_RATE
    rng = np.random.default_rng(42)
    paths = {}
    for name, frequency, gain in [("target", 220, 0.25), ("reference", 330, 0.5)]:
        envelope = np.sin(np.pi * time / DURATION) ** 2
        audio = np.column_stack([
            np.sin(2 * np.pi * frequency * time),
            np.sin(2 * np.pi * frequency * time + 0.35),
        ])
        audio += 0.05 * rng.normal(size=audio.shape)
        wav = root / f"{name} track.WAV"
        mp3 = root / f"{name} track.MP3"
        sf.write(wav, gain * audio * envelope[:, None], SAMPLE_RATE)
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(wav), "-codec:a", "libmp3lame", "-b:a", "320k", str(mp3)],
            check=True, capture_output=True,
        )
        paths[name] = {"wav": wav, "mp3": mp3}
    return paths


def run_cli(target, reference, output, audio_format, quality, *, json_mode=False, env=None):
    command = [
        sys.executable, str(SCRIPT), "--target", str(target), "--reference", str(reference),
        "--output", str(output), "--format", audio_format, "--quality", quality,
    ]
    if json_mode:
        command.append("--json")
    return subprocess.run(command, capture_output=True, text=True, env=env)


@pytest.mark.parametrize(("quality", "subtype"), [("16bit", "PCM_16"), ("24bit", "PCM_24")])
def test_wav_to_wav(tracks, tmp_path, quality, subtype):
    output = tmp_path / "master.wav"
    result = run_cli(tracks["target"]["wav"], tracks["reference"]["wav"], output, "wav", quality)
    assert result.returncode == 0, result.stderr
    info = sf.info(output)
    assert (info.format, info.subtype, info.channels, info.samplerate) == ("WAV", subtype, 2, SAMPLE_RATE)
    assert info.frames == SAMPLE_RATE * DURATION
    assert not np.allclose(sf.read(output)[0], sf.read(tracks["target"]["wav"])[0])


@pytest.mark.parametrize(("target_format", "reference_format", "quality"), [
    ("mp3", "wav", "320k"), ("wav", "mp3", "192k"), ("wav", "wav", "256k"),
])
def test_master_to_mp3(tracks, tmp_path, target_format, reference_format, quality):
    output = tmp_path / "master.mp3"
    result = run_cli(
        tracks["target"][target_format], tracks["reference"][reference_format], output, "mp3", quality,
        env={**os.environ, "TMPDIR": str(tmp_path)},
    )
    assert result.returncode == 0, result.stderr
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
         "stream=codec_name,bit_rate", "-of", "json", str(output)],
        check=True, capture_output=True, text=True,
    )
    assert json.loads(probe.stdout)["streams"] == [
        {"codec_name": "mp3", "bit_rate": str(int(quality[:-1]) * 1000)},
    ]
    assert list(tmp_path.iterdir()) == [output]


@pytest.mark.parametrize(("bad_role", "invalid_name", "message"), [
    ("target", "track.flac", "expected a .wav or .mp3 file"),
    ("reference", "track.wav", "file does not exist"),
])
def test_invalid_input(tracks, tmp_path, bad_role, invalid_name, message):
    args = {name: variants["wav"] for name, variants in tracks.items()}
    args[bad_role] = tmp_path / invalid_name
    if invalid_name.endswith(".flac"):
        args[bad_role].touch()
    output = tmp_path / "master.wav"
    result = run_cli(**args, output=output, audio_format="wav", quality="16bit", json_mode=True)
    assert result.returncode != 0
    assert result.stdout == ""
    assert f"argument --{bad_role}: {message}" in result.stderr
    assert not output.exists()


def test_incompatible_quality(tracks, tmp_path):
    output = tmp_path / "master.wav"
    result = run_cli(tracks["target"]["wav"], tracks["reference"]["wav"], output, "wav", "192k")
    assert result.returncode != 0
    assert "--quality for wav must be one of: 16bit, 24bit" in result.stderr
    assert not output.exists()


def test_output_extension_must_match_format(tracks, tmp_path):
    output = tmp_path / "master.wav"
    result = run_cli(tracks["target"]["wav"], tracks["reference"]["wav"], output, "mp3", "320k")
    assert result.returncode != 0
    assert "--output must have the .mp3 extension" in result.stderr
    assert not output.exists()


def test_empty_audio(tracks, tmp_path):
    target = tmp_path / "empty.wav"
    target.touch()
    output = tmp_path / "master.wav"
    result = run_cli(target, tracks["reference"]["wav"], output, "wav", "16bit", json_mode=True)
    assert result.returncode != 0
    assert result.stdout == ""
    assert "Mastering failed:" in result.stderr
    assert not output.exists()


def test_mp3_temp_cleanup_on_encoder_failure(tracks, tmp_path):
    output = tmp_path / "missing" / "master.mp3"
    result = run_cli(
        tracks["target"]["wav"], tracks["reference"]["wav"], output, "mp3", "320k",
        json_mode=True, env={**os.environ, "TMPDIR": str(tmp_path)},
    )
    assert result.returncode != 0
    assert result.stdout == ""
    assert "Mastering failed:" in result.stderr
    assert not list(tmp_path.iterdir())


def test_json_output(tracks, tmp_path):
    output = tmp_path / "master.mp3"
    result = run_cli(tracks["target"]["wav"], tracks["reference"]["wav"], output, "mp3", "256k", json_mode=True)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout) == {
        "output_path": str(output),
        "format": "mp3",
        "quality": "256k",
        "file_size_bytes": output.stat().st_size,
        "duration_seconds": pytest.approx(DURATION, abs=0.05),
    }
    assert "The task is completed" in result.stderr
