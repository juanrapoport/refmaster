import argparse
from contextlib import redirect_stdout
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

import matchering as mg
from matchering.log import ModuleError
import soundfile as sf


QUALITIES = {"wav": ("16bit", "24bit"), "mp3": ("192k", "256k", "320k")}


def audio_input(value):
    path = Path(value)
    if path.suffix.lower() not in {".wav", ".mp3"}:
        raise argparse.ArgumentTypeError(f"expected a .wav or .mp3 file: {path}")
    if not path.is_file():
        raise argparse.ArgumentTypeError(f"file does not exist: {path}")
    return path


def master_audio(target, reference, output, audio_format, quality):
    def render(result):
        mg.process(target=str(target), reference=str(reference), results=[result])

    if audio_format == "wav":
        result_type = mg.pcm16 if quality == "16bit" else mg.pcm24
        render(result_type(str(output)))
    else:
        with TemporaryDirectory(prefix="refmaster-") as temp_dir:
            wav_path = str(Path(temp_dir) / "master.wav")
            render(mg.pcm24(wav_path))
            subprocess.run(
                ["ffmpeg", "-y", "-i", wav_path, "-codec:a", "libmp3lame", "-b:a",
                 quality, str(output.absolute())],
                check=True,
                stdin=subprocess.DEVNULL,
                stdout=sys.stderr,
            )


def main(argv=None):
    parser = argparse.ArgumentParser(description="Master a track using a reference track.")
    parser.add_argument("--target", required=True, type=audio_input)
    parser.add_argument("--reference", required=True, type=audio_input)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--format", required=True, choices=QUALITIES)
    parser.add_argument("--quality", required=True, choices=[q for qs in QUALITIES.values() for q in qs])
    parser.add_argument("--json", action="store_true", help="Print output metadata as JSON.")
    args = parser.parse_args(argv)

    if args.quality not in QUALITIES[args.format]:
        parser.error(f"--quality for {args.format} must be one of: {', '.join(QUALITIES[args.format])}")
    if args.output.suffix.lower() != f".{args.format}":
        parser.error(f"--output must have the .{args.format} extension")

    mg.log(default_handler=lambda message: print(message, file=sys.stderr))
    try:
        with redirect_stdout(sys.stderr):
            master_audio(args.target, args.reference, args.output, args.format, args.quality)
        if args.json:
            print(json.dumps({
                "output_path": str(args.output),
                "format": args.format,
                "quality": args.quality,
                "file_size_bytes": args.output.stat().st_size,
                "duration_seconds": sf.info(args.output).duration,
            }))
        else:
            print(f"Mastered audio saved to {args.output}")
    except (ModuleError, OSError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"Mastering failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
