"""Local speech: Whisper (speech to text) and Kokoro (text to speech)."""
import io
import os
import sys
import threading
import wave
from functools import lru_cache
from pathlib import Path

import numpy as np

MODELS = Path(os.environ.get("ITALIAN_MODELS_DIR", Path(__file__).resolve().parent.parent / "models"))
WHISPER_MODEL = os.environ.get("ITALIAN_WHISPER_MODEL", "large-v3").strip() or "large-v3"
VOICES = {"if_sara": "Sara", "im_nicola": "Nicola"}

os.environ["HF_HUB_OFFLINE"] = "1"


def _add_cuda_dlls() -> None:
    """CTranslate2 loads cuBLAS/cuDNN by name, so put the pip-installed DLLs on PATH."""
    if sys.platform != "win32":
        return
    for lib in ("cublas", "cudnn"):
        path = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia" / lib / "bin"
        if path.is_dir():
            os.add_dll_directory(str(path))
            os.environ["PATH"] = f"{path}{os.pathsep}{os.environ['PATH']}"


class Speech:
    def __init__(self) -> None:
        self.whisper = None
        self.kokoro = None
        self.device = None
        self._stt_lock = threading.Lock()
        self._tts_lock = threading.Lock()

    def load(self) -> None:
        with self._stt_lock:
            if self.whisper is None:
                self._load_whisper()
        with self._tts_lock:
            if self.kokoro is None:
                from kokoro_onnx import Kokoro

                self.kokoro = Kokoro(
                    str(MODELS / "kokoro-v1.0.onnx"), str(MODELS / "voices-v1.0.bin")
                )

    def _whisper_path(self) -> Path:
        preferred = MODELS / f"whisper-{WHISPER_MODEL}"
        if (preferred / "model.bin").exists():
            return preferred
        legacy = MODELS / "whisper"
        if (legacy / "model.bin").exists():
            return legacy
        return preferred

    def _load_whisper(self) -> None:
        _add_cuda_dlls()
        from faster_whisper import WhisperModel

        path = str(self._whisper_path())
        last_error: Exception | None = None
        for compute_type in ("float16", "int8_float16"):
            try:
                model = WhisperModel(path, device="cuda", compute_type=compute_type)
                # The CUDA libraries are only touched on first use, so prove they work now.
                list(model.transcribe(np.zeros(16000, dtype=np.float32), language="it")[0])
                self.whisper, self.device = model, "cuda"
                return
            except Exception as error:  # no usable GPU or unsupported compute type
                last_error = error
        print(f"Whisper is using the CPU ({last_error})")
        self.whisper = WhisperModel(path, device="cpu", compute_type="int8")
        self.device = "cpu"

    def transcribe(self, audio: bytes) -> dict:
        self.load()
        with self._stt_lock:
            segments, _ = self.whisper.transcribe(
                io.BytesIO(audio),
                language="it",
                beam_size=5,
                word_timestamps=True,
                vad_filter=True,
                condition_on_previous_text=False,
                # No fallback to high temperatures: those invent fluent text from noise.
                temperature=0.0,
            )
            segments = [s for s in segments if s.no_speech_prob < 0.8]
        words = [
            {"word": w.word.strip(), "p": round(float(w.probability), 3)}
            for s in segments
            for w in s.words
        ]
        return {"text": " ".join(s.text.strip() for s in segments), "words": words}

    def speak(self, text: str, voice: str = "if_sara", speed: float = 1.0) -> bytes:
        self.load()
        return self._speak(text, voice if voice in VOICES else "if_sara", round(speed, 2))

    @lru_cache(maxsize=256)
    def _speak(self, text: str, voice: str, speed: float) -> bytes:
        with self._tts_lock:
            samples, rate = self.kokoro.create(text, voice=voice, speed=speed, lang="it")
        pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()
        out = io.BytesIO()
        with wave.open(out, "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(rate)
            f.writeframes(pcm)
        return out.getvalue()


speech = Speech()
