"""One-time download of the speech models into ./models. The app itself never goes online."""
import os
import sys
import urllib.request
from pathlib import Path

MODELS = Path(os.environ.get("ITALIAN_MODELS_DIR", Path(__file__).resolve().parent.parent / "models"))
WHISPER_MODEL = os.environ.get("ITALIAN_WHISPER_MODEL", "large-v3").strip() or "large-v3"
KOKORO = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"


def fetch(url: str, dest: Path) -> None:
    if dest.exists():
        print(f"have {dest.name}")
        return
    print(f"downloading {dest.name} ...", flush=True)
    part = dest.with_suffix(dest.suffix + ".part")
    urllib.request.urlretrieve(url, part)
    part.replace(dest)


def main() -> None:
    MODELS.mkdir(exist_ok=True)
    for name in ("kokoro-v1.0.onnx", "voices-v1.0.bin"):
        fetch(KOKORO + name, MODELS / name)
    whisper = MODELS / f"whisper-{WHISPER_MODEL}"
    if not (whisper / "model.bin").exists():
        prev_offline = os.environ.pop("HF_HUB_OFFLINE", None)
        try:
            from faster_whisper import download_model

            print(f"downloading whisper {WHISPER_MODEL} ...", flush=True)
            download_model(WHISPER_MODEL, output_dir=str(whisper))
        finally:
            if prev_offline is not None:
                os.environ["HF_HUB_OFFLINE"] = prev_offline
    else:
        print(f"have whisper-{WHISPER_MODEL}")
    print("Speech models ready.")


if __name__ == "__main__":
    sys.exit(main())
