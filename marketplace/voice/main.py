# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "numpy",
#   "soundfile",
#   "av",
#   "num2words",
#   "lingua-language-detector",
#   "sentencepiece",
#   "pocket-tts==2.1.0",
#   "faster-whisper>=1.2",
#   "onnxruntime",
#   "sherpa-onnx>=1.12",
#   "transcribe-cpp==0.6.0",
#   "mlx-audio>=0.5.8; sys_platform == 'darwin' and platform_machine == 'arm64'",
#   "voxcpm>=2.0.3; sys_platform != 'darwin' or platform_machine != 'arm64'",
# ]
# ///
"""ZeroLux's voice: speech to text with the engine and model the workspace chose (Cohere Transcribe,
whisper.cpp, faster-whisper or Parakeet, see `hearing`), and each agent's own
voice, designed from a description and spoken with Pocket TTS."""

import base64
import io
import json
import shutil
import sys
import threading
import time
import uuid
from pathlib import Path

import numpy as np
import soundfile as sf

import catalog
import telling
from designing import Designer
from downloads import Downloads
from engines import EngineError
from hearing import Config, Ears, Runtimes, decode
from speaking import MODELS as LANGUAGES
from speaking import Speech, Voices, sentences

# Each language with its name, the same for every client.
NAMES = {"it": "Italian", "en": "English"}
CHOICES = [{"const": code, "title": NAMES[code]} for code in LANGUAGES]
from zerolux import Extension

extension = Extension()
extension.event("changed", "Voice availability or settings changed")
extension.event("voices_changed", "An agent or standard voice changed")
ears: Ears | None = None
downloads: Downloads | None = None


def told(event: str = "changed") -> None:
    """Voice's settings read again: a model, a download or a runtime changed."""
    try:
        extension.publish(event)
    except Exception:  # noqa: BLE001
        pass


def heard(audio, rate: int, language: str) -> str:
    """What a take says, as the chosen model hears it."""
    wav = io.BytesIO()
    sf.write(wav, audio, rate, format="WAV")
    return ears.hear(decode(wav.getvalue()), [], language)["text"]


designer = Designer(heard)
voices: Voices | None = None
# What is being said, until all of it was taken.
speeches: dict[str, Speech] = {}
# How long one that nobody takes any more is kept, in seconds.
LEFT = 60


def start() -> None:
    global voices, ears, downloads
    folder = Path(extension.folder)
    downloads = Downloads(folder / "models", told)
    voices = Voices(folder, downloads)
    ears = Ears(folder, downloads, Runtimes(downloads), told)
    # The kernel is asked once it has started Voice, not while it starts it.
    threading.Thread(target=restore, name="restore", daemon=True).start()
    threading.Thread(target=rest, name="rest", daemon=True).start()


def restore() -> None:
    """The workspace's choice, loaded now only where it is kept always; the first time, the model
    chosen for this computer downloads by itself."""
    kept = None
    for _ in range(30):
        try:
            kept = extension.get_value("transcription")
            break
        except Exception:  # noqa: BLE001
            time.sleep(1)
    try:
        ears.configure(Config.of(kept, ears.default()))
    except ValueError:
        pass
    model = catalog.model(ears.config.model)
    if downloads.ready(model.id, model.files):
        if not ears.config.keep:
            prepare_now()
    elif not kept:
        downloads.start(model.id, model.files)
    if not downloads.ready("tells", catalog.TELLS):
        downloads.start("tells", catalog.TELLS)


def prepare_now() -> None:
    """Loads the chosen model in the background, so that the next recording finds it loaded."""

    def load() -> None:
        try:
            ears.warm()
        except Exception as error:  # noqa: BLE001
            print(f"The transcription model did not load: {error}", file=sys.stderr)

    threading.Thread(target=load, name="prepare", daemon=True).start()


def rest() -> None:
    while True:
        time.sleep(30)
        ears.idle()
        voices.idle()
        designer.idle()
        for ident, speech in list(speeches.items()):
            if time.monotonic() - speech.taken > LEFT:
                forgotten(ident)


extension.started.append(start)


def by_person(caller: dict) -> bool:
    """Asked by a person, not by an agent's session or by the kernel for an extension or a
    meeting."""
    return not (caller.get("session_id") or caller.get("by"))


def person(caller: dict) -> None:
    if not by_person(caller):
        raise PermissionError("Only a person changes Voice's settings")


def in_meeting(caller: dict) -> bool:
    """Asked by the kernel for a meeting."""
    return (caller.get("by") or "").startswith("meeting:")


def actors() -> dict:
    return extension.ask("workspace.actors")


def vocabulary() -> list[str]:
    """Names the transcription must write right: the workspace's, its people's and agents'."""
    workspace = actors()
    return [workspace["name"], *(actor["name"] for actor in workspace["actors"])]


def agent(actor_id: str) -> dict:
    found = next((a for a in actors()["actors"] if a["id"] == actor_id and a["kind"] == "agent"), None)
    if found is None:
        raise ValueError("No such agent")
    return found


def described(actor_id: str) -> dict | None:
    path = voices.path(actor_id) / "voice.json"
    return json.loads(path.read_text()) if path.is_file() else None


@extension.action(
    "transcribe", "Transcribe", "Recording to text",
    input={"type": "object", "required": ["audio"], "properties": {
        "audio": {"type": "string", "description": "Base64 WebM, Ogg, MP4 or WAV"},
        "language": {"type": "string", "description": "The language it is in, where one knows and the "
                                                      "workspace chose none"},
    }},
    seconds=300,
)
def transcribe(input: dict, caller: dict) -> dict:
    if in_meeting(caller):
        voices.stay()
    audio = decode(base64.b64decode(input["audio"]))
    return ears.hear(audio, vocabulary(), spoken=input.get("language"))


@extension.action(
    "voiced", "Voiced", "How many seconds of a sound hold a voice, and not a noise",
    input={"type": "object", "required": ["sound"], "properties": {
        "sound": {"type": "string", "description": "Base64 16-bit mono at 16 kHz"},
    }},
)
def voiced(input: dict, caller: dict) -> dict:
    sound = np.frombuffer(base64.b64decode(input["sound"]), dtype="<i2").astype(np.float32) / 32768
    return {"seconds": round(telling.voiced(sound), 3)}


@extension.action("prepare", "Prepare", "Load the transcription model, as a microphone opens; asked "
                  "for an agent in a meeting, its voice too")
def prepare(input: dict, caller: dict) -> dict:
    prepare_now()
    if in_meeting(caller) and caller.get("actor_id"):
        prepare_voice(caller["actor_id"])
    return ears.status()


def prepare_voice(actor_id: str) -> None:
    """Loads the voice an agent will speak with, in the background."""

    def load() -> None:
        try:
            own = described(actor_id)
            voices.prepare(actor_id if own else None, own and own["language"])
        except Exception as error:  # noqa: BLE001
            print(f"The voice did not load: {error}", file=sys.stderr)

    threading.Thread(target=load, name="prepare voice", daemon=True).start()


def model_shown(model: catalog.Model) -> dict:
    return {"id": model.id, "engine": model.engine, "title": model.title, "variant": model.variant,
            "languages": model.languages, "size": model.size, "memory": model.memory,
            "licence": model.licence, "suggested": model.suggested, "vocabulary": model.vocabulary,
            **downloads.state(model.id, model.files)}


@extension.action("settings", "Settings", "Engines, models, what is loaded and how it is kept")
def settings(input: dict, caller: dict) -> dict:
    runtimes = ears.runtimes
    return {
        "config": ears.config.shown(),
        "status": ears.status(),
        "platform": runtimes.platform,
        "engines": [{"id": engine.id, "title": engine.title, "description": engine.description,
                     "backend": ears.backend(engine.id)} for engine in catalog.ENGINES],
        "runtimes": runtimes.offered(),
        "models": [model_shown(model) for model in catalog.MODELS],
        "languages": [{"value": key, "label": label} for key, label in catalog.LANGUAGES.items()],
    }


@extension.action(
    "configure", "Configure", "Choose the engine, model, language and how long the model stays loaded",
    input={"type": "object", "properties": {
        "model": {"type": "string"}, "language": {"type": "string"}, "vad": {"type": "boolean"},
        "keep": {"type": "integer", "minimum": 0},
        # A model's prompt holds only so many words: the rest are not used.
        "vocabulary": {"type": "array", "items": {"type": "string"}},
    }},
    effects="write",
)
def configure(input: dict, caller: dict) -> dict:
    person(caller)
    changes = {key: input[key] for key in ("language", "vad", "keep") if key in input}
    if "vocabulary" in input:
        changes["vocabulary"] = [word.strip() for word in input["vocabulary"] if word.strip()]
    if "model" in input:
        model = catalog.model(input["model"])
        changes.update(engine=model.engine, model=model.id)
    if changes.get("language", "auto") not in catalog.LANGUAGES:
        raise ValueError("No such language")
    # The change joins what the workspace keeps, read now, never defaults nobody chose.
    kept = {**(extension.get_value("transcription") or {}), **changes}
    config = Config.of(kept, ears.default())
    ears.configure(config)
    extension.set_value("transcription", kept)
    model = catalog.model(config.model)
    if downloads.ready(model.id, model.files):
        prepare_now()
    else:
        downloads.start(model.id, model.files, done=prepare_now)
    return settings({}, caller)


@extension.action(
    "download", "Download a model", "Download a transcription model",
    input={"type": "object", "required": ["model"], "properties": {"model": {"type": "string"}}},
    effects="write",
)
def download(input: dict, caller: dict) -> dict:
    person(caller)
    model = catalog.model(input["model"])
    downloads.start(model.id, model.files)
    return model_shown(model)


@extension.action(
    "cancel", "Cancel a download", "Stop a model's download",
    input={"type": "object", "required": ["model"], "properties": {"model": {"type": "string"}}},
    effects="write",
)
def cancel(input: dict, caller: dict) -> dict:
    person(caller)
    model = catalog.model(input["model"])
    downloads.cancel(model.id)
    return model_shown(model)


@extension.action(
    "delete_model", "Delete a model", "Remove a downloaded model from this computer",
    input={"type": "object", "required": ["model"], "properties": {"model": {"type": "string"}}},
    effects="destructive",
)
def delete_model(input: dict, caller: dict) -> dict:
    person(caller)
    model = catalog.model(input["model"])
    if model.id == ears.config.model:
        raise ValueError("Choose another model before deleting this one")
    downloads.delete(model.id)
    return model_shown(model)


@extension.action(
    "install_runtime", "Install whisper.cpp", "Download whisper.cpp built for this computer",
    input={"type": "object", "required": ["backend"], "properties": {"backend": {"type": "string"}}},
    effects="write",
)
def install_runtime(input: dict, caller: dict) -> dict:
    person(caller)
    ears.runtimes.install(input["backend"])
    return {"runtimes": ears.runtimes.offered()}


@extension.action("load", "Load", "Load the chosen model now", effects="write", seconds=300)
def load(input: dict, caller: dict) -> dict:
    person(caller)
    try:
        ears.ready()
    except EngineError as error:
        raise ValueError(str(error)) from error
    return ears.status()


@extension.action("unload", "Unload", "Free the memory the model takes", effects="write")
def unload(input: dict, caller: dict) -> dict:
    person(caller)
    ears.unload()
    return ears.status()


@extension.action(
    "sentences", "Sentences", "Text split into sentences",
    input={"type": "object", "required": ["text"], "properties": {"text": {"type": "string"}}},
)
def split(input: dict, caller: dict) -> dict:
    return {"sentences": sentences(input["text"])}


@extension.action(
    "speak", "Speak", "Text in an agent's voice, as base64 WAV",
    input={"type": "object", "required": ["actor_id", "text"], "properties": {
        "actor_id": {"type": "string", "description": "Agent"},
        "text": {"type": "string", "minLength": 1},
        "language": {"type": "string", "oneOf": CHOICES},
    }},
    seconds=300,
)
def speak(input: dict, caller: dict) -> dict:
    voice = described(input["actor_id"])
    if voice is None:
        raise ValueError("This agent has no voice")
    said = voices.speak(input["actor_id"], input["text"], input.get("language"), voice["language"])
    return {**said, "audio": base64.b64encode(said["audio"]).decode()}


@extension.action(
    "say", "Say", "Text in an agent's voice, or in the standard one without `actor_id`, heard while "
    "it is made: base64 16-bit mono sound at `rate`, the rest with `say_more` until `done`",
    input={"type": "object", "required": ["text"], "properties": {
        "actor_id": {"type": "string", "description": "Agent"},
        "text": {"type": "string", "minLength": 1},
        "language": {"type": "string", "oneOf": CHOICES},
        "speech": {"type": "string", "description": "What to call it, to stop it before its first sound"},
    }, "anyOf": [{"required": ["actor_id"]}, {"required": ["language"]}]},
    seconds=300,
)
def say(input: dict, caller: dict) -> dict:
    actor = input.get("actor_id")
    voice = described(actor) if actor else None
    if actor and voice is None:
        raise ValueError("This agent has no voice")
    speech = voices.say(actor, input["text"], input.get("language"), voice["language"] if voice else "")
    ident = input.get("speech") or uuid.uuid4().hex
    speeches[ident] = speech
    return {"speech": ident, **taken(ident), "rate": speech.rate, "language": speech.language}


SPEECH = {"type": "object", "required": ["speech"], "properties": {"speech": {"type": "string"}}}


@extension.action("say_more", "Say more", "The sound made since it was last asked", input=SPEECH, seconds=300)
def say_more(input: dict, caller: dict) -> dict:
    return taken(input["speech"])


@extension.action("say_stop", "Stop saying", "The rest of a text is not made", input=SPEECH)
def say_stop(input: dict, caller: dict) -> dict:
    forgotten(input["speech"])
    return {}


def taken(ident: str) -> dict:
    speech = speeches.get(ident)
    if speech is None:
        raise ValueError("Nothing is being said")
    try:
        sound = speech.take()
    except Exception:
        speeches.pop(ident, None)
        raise
    if sound["done"]:
        speeches.pop(ident, None)
    return sound


def forgotten(ident: str) -> None:
    speech = speeches.pop(ident, None)
    if speech:
        speech.stop()


@extension.action(
    "speak_default", "Speak", "Text in the standard voice, as base64 WAV; asked by a person "
    "before the voice is ready, how far its preparation is",
    input={"type": "object", "required": ["text", "language"], "properties": {
        "text": {"type": "string", "minLength": 1},
        "language": {"type": "string", "oneOf": CHOICES},
    }},
    seconds=300,
)
def speak_default(input: dict, caller: dict) -> dict:
    language = input["language"]
    # A person who asks to hear it has the voice prepared first, once however many ask: they
    # are told how far it is, `{preparing}`, and ask again once it is ready. Nothing else
    # starts a download.
    if by_person(caller) and not voices.default_ready(language):
        voices.download_default(language, done=lambda: told("voices_changed"))
        state = voices.default_state(language)
        if state is not True:
            return {"language": language, "preparing": state}
    said = voices.speak_default(input["text"], language)
    return {**said, "audio": base64.b64encode(said["audio"]).decode()}


@extension.action(
    "download_default", "Download standard voice", "Prepare the standard voice for a language",
    input={"type": "object", "required": ["language"], "properties": {
        "language": {"type": "string", "oneOf": CHOICES},
    }},
    effects="write",
)
def download_default(input: dict, caller: dict) -> dict:
    person(caller)
    voices.download_default(input["language"], done=lambda: told("voices_changed"))
    return {"defaults": voices.defaults()}


@extension.action("voices", "Voices", "Agents with a voice")
def listed(input: dict, caller: dict) -> dict:
    root = voices.path("x").parent
    found = []
    for folder in sorted(root.iterdir()) if root.is_dir() else []:
        voice = described(folder.name)
        if voice:
            found.append({"actor_id": folder.name, **voice})
    return {"voices": found, "defaults": voices.defaults()}


@extension.action(
    "design", "Design a voice", "Three voice proposals from a description",
    input={"type": "object", "required": ["actor_id", "description"], "properties": {
        "actor_id": {"type": "string"},
        "description": {"type": "string", "minLength": 1, "format": "textarea",
                        "description": "In English"},
        "language": {"type": "string", "oneOf": CHOICES, "default": "it"},
    }},
    effects="write", seconds=1800,
)
def design(input: dict, caller: dict) -> dict:
    name = agent(input["actor_id"])["name"]
    language = input.get("language") or "it"
    folder = voices.path(input["actor_id"]) / "proposals"
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    proposals = []
    for audio, rate, text in designer.propose(name, input["description"], language):
        ident = uuid.uuid4().hex[:8]
        path = folder / f"{ident}.wav"
        sf.write(path, audio, rate)
        (folder / f"{ident}.json").write_text(json.dumps(
            {"text": text, "description": input["description"], "language": language}))
        proposals.append({"id": ident, "audio": base64.b64encode(path.read_bytes()).decode(),
                          "type": "audio/wav"})
    return {"proposals": proposals}


@extension.action(
    "choose", "Choose a voice", "Make a proposal the agent's voice",
    input={"type": "object", "required": ["actor_id", "proposal"], "properties": {
        "actor_id": {"type": "string"}, "proposal": {"type": "string", "pattern": "^[0-9a-f]{8}$"},
    }},
    effects="write", seconds=1800,
)
def choose(input: dict, caller: dict) -> dict:
    name = agent(input["actor_id"])["name"]
    folder = voices.path(input["actor_id"])
    proposal = folder / "proposals" / f"{input['proposal']}.wav"
    if not proposal.is_file():
        raise ValueError("No such proposal")
    about = json.loads(proposal.with_suffix(".json").read_text())
    audio, rate = designer.reference(name, str(proposal), about["text"], about["language"])
    voices.forget(input["actor_id"])
    for old in folder.glob("voice.*.safetensors"):
        old.unlink()
    sf.write(folder / "voice.wav", audio, rate)
    voice = {"description": about["description"], "language": about["language"], "created_at": int(time.time() * 1000)}
    (folder / "voice.json").write_text(json.dumps(voice))
    shutil.rmtree(folder / "proposals", ignore_errors=True)
    told("voices_changed")
    return {"voice": {"actor_id": input["actor_id"], **voice}}


@extension.action(
    "forget", "Remove the voice", "Remove the agent's voice",
    input={"type": "object", "required": ["actor_id"], "properties": {"actor_id": {"type": "string"}}},
    effects="destructive",
)
def forget(input: dict, caller: dict) -> dict:
    voices.forget(input["actor_id"])
    shutil.rmtree(voices.path(input["actor_id"]), ignore_errors=True)
    told("voices_changed")
    return {"forgotten": True}


if __name__ == "__main__":
    extension.ui("settings", "voice", "Voice", {"kind": "native", "entry": "ui/native/settings.js"},
                 icon="audio-lines")
    extension.serve()
