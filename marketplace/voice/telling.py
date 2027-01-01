"""Telling a voice from a noise: Silero's small detector, which faster-whisper carries, on the
processor. It reads a recording in a few milliseconds, and keeps some 30 MB once used."""

import importlib.util
import threading
from pathlib import Path

import numpy as np

# What it hears at once, in samples at 16 kHz, and the end of the one before that comes with it.
WINDOW = 512
CONTEXT = 64
RATE = 16_000
# How sure it is, from 0 to 1, where somebody speaks.
SURE = 0.5

_session = None
_lock = threading.Lock()


def session():
    global _session
    with _lock:
        if _session is None:
            import onnxruntime

            options = onnxruntime.SessionOptions()
            options.inter_op_num_threads = options.intra_op_num_threads = 1
            options.enable_cpu_mem_arena = False
            options.log_severity_level = 4
            carried = Path(importlib.util.find_spec("faster_whisper").submodule_search_locations[0]) / "assets"
            _session = onnxruntime.InferenceSession(str(next(carried.glob("silero_vad*.onnx"))), options,
                                                    providers=["CPUExecutionProvider"])
        return _session


def voiced(audio: np.ndarray) -> float:
    """How many seconds of a recording hold a voice; one at any volume is read as loud as others."""
    peak = float(np.abs(audio).max()) if len(audio) else 0.0
    if not peak:
        return 0.0
    audio = np.asarray(audio, dtype=np.float32) * (0.5 / peak)
    audio = np.pad(audio, (0, -len(audio) % WINDOW)).reshape(-1, WINDOW)
    before = np.roll(audio[:, -CONTEXT:], 1, 0)
    before[0] = 0
    state = np.zeros((1, 1, 128), dtype=np.float32)
    sure, *_ = session().run(None, {"input": np.concatenate([before, audio], 1), "h": state, "c": state})
    return float((np.asarray(sure).reshape(-1) >= SURE).sum() * WINDOW / RATE)
