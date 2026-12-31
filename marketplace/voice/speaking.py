"""Speaking with an agent's voice: Pocket TTS, the large model with 5 decoding steps at
temperature 0.5, on the CPU, from the agent's print. The print is made once from the voice's
reference recording, for the model that speaks; it starts a voice in 5 seconds instead of 9.

Pocket clones voices only with the weights Kyutai keeps behind a form; the public copy of them
(`lunahr/pocket-tts-ungated`, CC BY 4.0) has Italian and English, and needs pocket-tts 2.1.0's
tokenizer. Italian numbers, times, percentages and amounts are written out first: Pocket reads
their dots and colons as pauses. English ones it reads well. A text of any length is said whole,
in pieces Pocket says in one go, their audio joined."""

import base64
import hashlib
import json
import os
import re
import tempfile
import threading
import time
from collections.abc import Callable, Iterator
from functools import lru_cache, partial
from pathlib import Path

import numpy as np

from apart import Apart
from catalog import File, HF
from downloads import Downloads, MARK
from engines import wav
from italiano import words

# Each language's model: the large one where the copy has it.
MODELS = {"it": "italian_24l", "en": "english"}
WEIGHTS = "hf://lunahr/pocket-tts-ungated/languages/{}/model.safetensors"
STEPS, TEMPERATURE = 5, 0.5
# Pocket says up to 50 tokens in one go. It cuts a longer text at sentence ends, and a longer
# sentence at commas, semicolons and colons, but says a run of words longer still in one go,
# warning that it "may skip words" (MAX_TOKEN_PER_CHUNK in pocket_tts/default_parameters.py,
# split_into_best_sentences in pocket_tts/models/tts_model.py, pocket-tts 2.1.0).
TOKENS = 50
# Where a sentence ends: after its stop, or at a line break.
ENDS = r"(?<=[.!?…])\s+|\n+"


# Both language models have a Pocket print of Alba MacKenna's CC BY 4.0 recording.
# Resolve all three LFS digests from this immutable upstream tree when installing.
PRESET_REPO = "kyutai/pocket-tts-without-voice-cloning"
PRESET_REVISION = "e041936c75475d350b405bc870bcf7c22da4e9e6"
PRINT = "embeddings/alba.safetensors"
ASSETS = ("model.safetensors", "tokenizer.model", PRINT)


def preset_files(language: str) -> list[File]:
    from huggingface_hub import HfApi

    paths = [f"languages/{MODELS[language]}/{name}" for name in ASSETS]
    assets = HfApi(token=False).get_paths_info(PRESET_REPO, paths, revision=PRESET_REVISION)
    by_path = {asset.path: asset for asset in assets}
    files = []
    for path, name in zip(paths, ASSETS):
        asset = by_path.get(path)
        if not asset or not asset.lfs:
            raise ValueError("The published voice files are incomplete")
        url = HF.format(repo=PRESET_REPO, revision=PRESET_REVISION, name=path)
        files.append(File(name, url, asset.size, asset.lfs.sha256))
    return files


@lru_cache(maxsize=12)
def file_digest(path: Path, ctime: int, modified: int, size: int) -> str:
    """Check a local file again after replacement or modification."""
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def load_pocket(language: str, weights: str, tokenizer: Path | None = None):
    import pocket_tts
    from pocket_tts import TTSModel

    config = Path(pocket_tts.__file__).parent / "config" / f"{MODELS[language]}.yaml"
    source = re.sub(r"(?m)^weights_path: .*$", lambda _: f"weights_path: {json.dumps(weights)}",
                    config.read_text(), count=1)
    if tokenizer is not None:
        source = re.sub(r"(?m)^( +tokenizer_path: ).*$",
                        lambda m: m[1] + json.dumps(str(tokenizer)), source, count=1)
        source = re.sub(r"(?m)^weights_path_without_voice_cloning: .*$",
                        lambda _: f"weights_path_without_voice_cloning: {json.dumps(weights)}", source)
    with tempfile.NamedTemporaryFile("w", suffix=".yaml", delete=False) as written:
        written.write(source)
    try:
        return stoppable(TTSModel.load_model(config=written.name, lsd_decode_steps=STEPS, temp=TEMPERATURE))
    finally:
        os.unlink(written.name)


class Stopped(Exception):
    """Pocket was told to stop."""


def stoppable(model):
    """Pocket says what it began to its end, in a thread of its own, also when nobody takes it any
    more, and holds what is asked next. Here each of its steps first looks at whether it was
    stopped: `sounds` tells it (pocket-tts 2.1.0)."""
    step, stopped = model._run_flow_lm_and_increment_step, threading.Event()

    def looked(*args, **kwargs):
        if stopped.is_set():
            raise Stopped
        return step(*args, **kwargs)

    model._run_flow_lm_and_increment_step = looked
    model.stopped = stopped
    return model


def pieces(text: str, fits: Callable[[str], bool]) -> list[str]:
    """The text in pieces that fit: as many sentences as fit together, a longer sentence cut at its
    commas, semicolons and colons, and a clause longer still between its words, from a piece of
    its own so that it is cut as few times as it must."""
    found = [""]
    for sentence in re.split(ENDS, text.strip()):
        for clause in [sentence] if fits(sentence) else re.split(r"(?<=[,;:])\s+", sentence):
            parts = [clause]
            if not fits(clause):
                parts = clause.split()
                found.append("")
            for part in parts:
                joined = f"{found[-1]} {part}".strip()
                if found[-1] and not fits(joined):
                    found.append(part)
                else:
                    found[-1] = joined
    return [piece for piece in found if piece]


def sounds(model, state, text: str, language: str) -> Iterator[np.ndarray]:
    """A text said: its sound as Pocket makes it, a little at a time. Closed before its end,
    Pocket stops there."""
    said = words(text) if language == "it" else text
    tokenizer = model.flow_lm.conditioner.tokenizer
    for piece in pieces(said, lambda piece: len(tokenizer(piece).tokens[0]) <= TOKENS):
        made = model.generate_audio_stream(state, piece)
        for chunk in made:
            try:
                yield np.asarray(chunk.numpy(), dtype=np.float32).reshape(-1)
            except GeneratorExit:
                model.stopped.set()
                try:
                    # What it had made already, until it stops: the next text finds it free.
                    for _ in made:
                        pass
                except Stopped:
                    pass
                finally:
                    model.stopped.clear()
                raise


def synthesize(model, state, text: str, language: str) -> dict:
    audio = np.concatenate(list(sounds(model, state, text, language)))
    rate = model.sample_rate
    return {"audio": wav(audio, rate), "type": "audio/wav", "language": language,
            "seconds": round(len(audio) / rate, 2)}


def flowing(model, state, language: str, text: str) -> Iterator:
    """A text said as it is made: first the rate of its sound and its language, then the sound,
    16-bit mono."""
    yield model.sample_rate, language
    for sound in sounds(model, state, text, language):
        yield (np.clip(sound, -1, 1) * 32767).astype("<i2").tobytes()


def language_of(text: str, fallback: str) -> str:
    """The language a text is written in, among those Pocket speaks with a cloned voice."""
    from lingua import Language, LanguageDetectorBuilder

    global _detector
    if _detector is None:
        _detector = LanguageDetectorBuilder.from_languages(Language.ITALIAN, Language.ENGLISH).build()
    found = _detector.detect_language_of(text)
    return {Language.ITALIAN: "it", Language.ENGLISH: "en"}.get(found, fallback)


_detector = None


def sentences(text: str) -> list[str]:
    """The text in sentences, the pieces a voice says one after another; code, links and markup
    are not read."""
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = re.sub(r"`([^`]*)`", r"\1", text)
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"https?://\S+", " ", text)
    text = re.sub(r"[*_#>|~]+", " ", text)
    parts = re.split(ENDS, text)
    return [re.sub(r"\s+", " ", part).strip() for part in parts if re.search(r"\w", part)]


class Speaker:
    """Pocket, loaded once per language, and the voices it speaks with, where they are loaded:
    see `apart`."""

    def __init__(self) -> None:
        self.presets: dict[str, tuple] = {}
        self.models: dict[str, object] = {}
        self.states: dict[tuple[str, str], object] = {}
        # The voices that said something.
        self.used: set[int] = set()

    def model(self, language: str):
        if language not in self.models:
            self.models[language] = load_pocket(language, WEIGHTS.format(MODELS[language]))
        return self.models[language]

    def state(self, folder: Path, language: str):
        """An agent's voice for a language's model: its print, made once from its reference."""
        key = (folder.name, language)
        if key not in self.states:
            from pocket_tts.models.tts_model import export_model_state

            model = self.model(language)
            reference = folder / "voice.wav"
            if not reference.is_file():
                raise ValueError("This agent has no voice")
            voice = reference.with_suffix(f".{MODELS[language]}.safetensors")
            if not voice.exists() or voice.stat().st_mtime < reference.stat().st_mtime:
                export_model_state(model.get_state_for_audio_prompt(str(reference)), voice)
            self.states[key] = model.get_state_for_audio_prompt(str(voice))
        return self.states[key]

    def forget(self, actor: str) -> None:
        for key in [key for key in self.states if key[0] == actor]:
            del self.states[key]

    def own(self, folder: Path, text: str, language: str | None, fallback: str) -> tuple:
        """An agent's voice: its model, its print, and the language the text is said in."""
        language = language if language in MODELS else language_of(text, fallback)
        return self.model(language), self.state(folder, language), language

    def standard(self, folder: Path, language: str) -> tuple:
        if language not in self.presets:
            model = load_pocket(language, str(folder / ASSETS[0]), folder / ASSETS[1])
            state = model.get_state_for_audio_prompt(str(folder / PRINT))
            self.presets[language] = model, state
        return *self.presets[language], language

    def speak(self, folder: Path, text: str, language: str | None, fallback: str) -> dict:
        model, state, language = self.own(folder, text, language, fallback)
        return synthesize(model, state, text, language)

    def speak_default(self, folder: Path, text: str, language: str) -> dict:
        model, state, language = self.standard(folder, language)
        return synthesize(model, state, text, language)

    def say(self, folder: Path, text: str, language: str | None, fallback: str) -> Iterator:
        yield from flowing(*self.own(folder, text, language, fallback), text)

    def say_default(self, folder: Path, text: str, language: str) -> Iterator:
        yield from flowing(*self.standard(folder, language), text)

    def prepare(self, folder: Path, language: str) -> None:
        """An agent's voice loaded, and used once: its first words are slower than the rest."""
        self.once(*self.own(folder, "", language, language))

    def prepare_default(self, folder: Path, language: str) -> None:
        self.once(*self.standard(folder, language))

    def once(self, model, state, language: str) -> None:
        if id(state) not in self.used:
            for _ in sounds(model, state, "Sì." if language == "it" else "Yes.", language):
                pass
            self.used.add(id(state))


# The sound kept ahead as a text starts to be heard, in seconds, and how much slower than before
# it may be made without a break.
LEAD = 0.24
SLOWER = 0.85
# About how many letters are said in a second.
LETTERS = 15


class Speech:
    """A text being said: its sound, taken while the rest is made in a thread of its own."""

    def __init__(self, made: Iterator, text: str, speed: float | None,
                 done: Callable[[float], None], clock: Callable[[], float] = time.monotonic) -> None:
        self.clock = clock
        self.lasts = len(text) / LETTERS
        # Seconds of sound made in one: of the last text, then of this one.
        self.speed = speed
        self.done = done
        self.sound = bytearray()
        self.rate = 0
        self.language = ""
        self.made = 0.0
        self.began = False
        self.ended = False
        self.stopped = False
        self.error: Exception | None = None
        self.taken = clock()
        self.more = threading.Condition()
        threading.Thread(target=self._make, args=(made,), name="speech", daemon=True).start()

    def _make(self, made: Iterator) -> None:
        first = None
        try:
            self.rate, self.language = next(made)
            for sound in made:
                now = self.clock()
                with self.more:
                    if self.stopped:
                        break
                    self.sound += sound
                    self.made += len(sound) / 2 / self.rate
                    if first is None:
                        first = now, self.made
                    elif self.made > LEAD and now > first[0]:
                        self.speed = (self.made - first[1]) / (now - first[0])
                    self.more.notify_all()
        except StopIteration:
            pass
        except Exception as error:  # noqa: BLE001
            self.error = error
        finally:
            made.close()
            with self.more:
                self.ended = True
                self.more.notify_all()
            if self.speed and self.made > 1:
                self.done(self.speed)

    def _ready(self) -> bool:
        """Something to hear. As it starts, enough for the rest to follow without a break: a
        little where it is made faster than it is said, more where it is not."""
        if self.ended or self.stopped:
            return True
        if self.began:
            return bool(self.sound)
        lacks = max(0.0, 1 - (self.speed or 1) * SLOWER) * self.lasts
        return self.made >= LEAD + lacks

    def take(self) -> dict:
        """The sound made since it was last taken, waited for; `done` with the last of it."""
        with self.more:
            self.more.wait_for(self._ready)
            self.began = True
            self.taken = self.clock()
            sound, self.sound = bytes(self.sound), bytearray()
            if self.error and not sound:
                raise self.error
            return {"audio": base64.b64encode(sound).decode(),
                    "done": self.stopped or self.ended and not self.error}

    def stop(self) -> None:
        with self.more:
            self.stopped = True
            self.more.notify_all()


class Voices:
    """The voices of the workspace's agents and the standard ones, and what is said with them."""

    def __init__(self, folder: Path, downloads: Downloads, speaker=None) -> None:
        self.folder = folder
        self.downloads = downloads
        self.speaker = speaker or Apart("speaking", "Speaker")
        self.lock = threading.Lock()
        # How fast this computer made the last text, in seconds of sound a second.
        self.speed: float | None = None

    def idle(self) -> None:
        self.speaker.idle()

    def path(self, actor: str) -> Path:
        return self.folder / "voices" / actor

    def forget(self, actor: str) -> None:
        # One not loaded remembers no voice.
        if self.speaker.running:
            self.speaker.ask("forget", actor)

    def speak(self, actor: str, text: str, language: str | None, fallback: str) -> dict:
        """A text, as WAV."""
        with self.lock:
            return self.speaker.ask("speak", self.path(actor), text, language, fallback)

    def say(self, actor: str | None, text: str, language: str | None, fallback: str) -> Speech:
        """A text in an agent's voice, or in the standard one, to take as it is made."""
        if actor:
            return self._flow(text, "say", self.path(actor), text, language, fallback)
        self._remember(language)
        return self._flow(text, "say_default", self._standard(language), text, language)

    def _flow(self, text: str, method: str, *args) -> Speech:
        def made() -> Iterator:
            with self.lock:
                yield from self.speaker.stream(method, *args)

        def done(speed: float) -> None:
            self.speed = speed

        return Speech(made(), text, self.speed, done)

    def prepare(self, actor: str | None, language: str | None) -> None:
        """The voice an agent is about to speak with, loaded: its own, or the standard one in the
        language last spoken."""
        with self.lock:
            if actor:
                self.speaker.ask("prepare", self.path(actor), language)
                return
            ready = [one for one in (self._remembered(), *MODELS) if one in MODELS and self.default_ready(one)]
            if ready:
                self.speaker.ask("prepare_default", self._standard(ready[0]), ready[0])

    def stay(self) -> None:
        """Somebody is speaking with an agent: the voice it has loaded is kept."""
        if self.speaker.running:
            self.speaker.stay()

    def _standard(self, language: str) -> Path:
        if not self.default_ready(language):
            raise ValueError("The standard voice is not ready")
        return self.downloads.folder(self.default_key(language))

    def _remembered(self) -> str | None:
        try:
            return (self.folder / "spoken").read_text().strip()
        except OSError:
            return None

    def _remember(self, language: str) -> None:
        if self._remembered() != language:
            try:
                (self.folder / "spoken").write_text(language)
            except OSError:
                pass

    def default_key(self, language: str) -> str:
        if language not in MODELS:
            raise ValueError("No standard voice for this language")
        return f"pocket-tts/{PRESET_REVISION}/{MODELS[language]}"

    def default_ready(self, language: str) -> bool:
        folder = self.downloads.folder(self.default_key(language))
        try:
            expected = json.loads((folder / MARK).read_text())
            for name in ASSETS:
                path = folder / name
                stat = path.stat()
                if file_digest(path, stat.st_ctime_ns, stat.st_mtime_ns, stat.st_size) != expected[name]:
                    return False
            return True
        except (OSError, KeyError, TypeError, ValueError):
            return False

    def default_state(self, language: str) -> bool | dict:
        """True once the language's standard voice is ready; while it is prepared, how far
        (`done` and `total` bytes), also after its preparation stopped, with why (`error`);
        else False. Only true is ready, as the kernel's meetings read it."""
        if self.default_ready(language):
            return True
        job = self.downloads.jobs.get(self.default_key(language))
        if job and (not job.finished or job.error):
            return job.shown()
        return False

    def defaults(self) -> dict:
        return {language: self.default_state(language) for language in MODELS}

    def download_default(self, language: str, done: Callable[[], None] | None = None) -> None:
        """Prepares the language's standard voice in the background, once however many ask:
        its files are listed there, from Hugging Face."""
        key = self.default_key(language)
        if not self.default_ready(language):
            self.downloads.start(key, partial(preset_files, language), done=done)

    def speak_default(self, text: str, language: str) -> dict:
        with self.lock:
            return self.speaker.ask("speak_default", self._standard(language), text, language)
