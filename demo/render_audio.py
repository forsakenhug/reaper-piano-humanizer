"""Render the maintained, level-matched A/B audio from the demo MIDIs."""
import argparse
import json
import re
import subprocess
import tempfile
from pathlib import Path

DEMO = Path(__file__).resolve().parent
DURATION = 10.5
TRIM = f"atrim=duration={DURATION},afade=t=out:st=10.1:d=0.4"
NAMES = ("Before", "After")


def run(executable, *arguments):
    result = subprocess.run(
        [str(executable), *(str(arg) for arg in arguments)],
        capture_output=True,
        text=True,
        check=True,
    )
    return result.stderr


def measure(ffmpeg, path, filters=""):
    output = run(
        ffmpeg, "-hide_banner", "-nostdin", "-i", path, "-af",
        f"{filters + ',' if filters else ''}loudnorm=print_format=json",
        "-f", "null", "-",
    )
    stats = json.loads(re.findall(r"\{[^{}]*\}", output)[-1])
    return float(stats["input_i"]), float(stats["input_tp"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("soundfont", type=Path, help="Path to GeneralUser-GS.sf2")
    parser.add_argument("--fluidsynth", default="fluidsynth")
    parser.add_argument("--ffmpeg", default="ffmpeg")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as directory:
        waves = {name: Path(directory, name + ".wav") for name in NAMES}
        for name, wave in waves.items():
            run(
                args.fluidsynth, "-ni", "-q", "-R", "0", "-C", "0", "-r", "44100",
                "-g", "0.7", "-F", wave, args.soundfont.resolve(), DEMO / f"{name}.mid",
            )
        source = {name: measure(args.ffmpeg, wave, TRIM) for name, wave in waves.items()}
        # One fixed gain per excerpt preserves its accents. Keep headroom on both.
        target = min(-20.0, *(lufs - peak - 2 for lufs, peak in source.values()))
        rendered = {}
        for name, wave in waves.items():
            gain = target - source[name][0]
            output = DEMO / f"{name}.mp3"
            run(
                args.ffmpeg, "-hide_banner", "-nostdin", "-y", "-i", wave,
                "-af", f"{TRIM},volume={gain:.3f}dB", "-ar", "44100", "-ac", "2",
                "-c:a", "libmp3lame", "-b:a", "160k", "-map_metadata", "-1", output,
            )
            rendered[name] = measure(args.ffmpeg, output)
            print(f"{name}: {rendered[name][0]:.2f} LUFS / {rendered[name][1]:.2f} dBTP")
        assert abs(rendered["Before"][0] - rendered["After"][0]) <= 0.3
        assert all(peak < -1.0 for _, peak in rendered.values())


if __name__ == "__main__":
    main()
