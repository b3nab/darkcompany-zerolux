"""A standard voice reads with verified local files, without an agent or a real TTS model."""

import base64
import errno
import hashlib
import io
import json
import sys
import tempfile
import threading
import unittest
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

from catalog import File
from downloads import CHUNK, Downloads
from speaking import ASSETS, PRESET_REVISION, TOKENS, Speaker, Voices, load_pocket, preset_files, synthesize


class Here:
    """What is asked of a process of its own, in this one."""

    running = True

    def __init__(self, made) -> None:
        self.made = made

    def ask(self, method: str, *args):
        return getattr(self.made, method)(*args)


class Answer(io.BytesIO):
    """A response's body; cut, its connection drops once that many bytes are read."""

    status = 200
    cut: int | None = None

    def read(self, size=-1):
        if self.cut is not None and self.tell() >= self.cut:
            raise ConnectionResetError(errno.ECONNRESET, "Connection reset by peer")
        return super().read(size)


class Hub:
    """Hugging Face as a fake for the voice's files: each request kept with its range, answered
    once let through, every file cut after its first megabyte while `cut` says so."""

    def __init__(self, payload: bytes) -> None:
        self.payload = payload
        self.through = threading.Event()
        self.asked: list[str] = []
        self.cut = False

    def __call__(self, request, timeout=None):
        self.asked.append(request.get_header("Range") or "all")
        self.through.wait(5)
        start = int(request.get_header("Range", "bytes=0-")[6:].split("-")[0])
        answer = Answer(self.payload[start:])
        answer.status = 206 if start else 200
        answer.cut = CHUNK if self.cut else None
        return answer



def pocket() -> Mock:
    """Pocket played by a stand-in, its tokenizer counting a token per word."""
    model = Mock(sample_rate=8000)
    model.flow_lm.conditioner.tokenizer.side_effect = lambda text: SimpleNamespace(tokens=[text.split()])
    return model


def saying(model: Mock) -> list[str]:
    """What the stand-in says: a sample per word, up to TOKENS of each text, as Pocket may skip
    the rest of a longer piece it cannot cut."""
    said = []

    def stream(state, text):
        words = text.split()[:TOKENS]
        said.extend(words)
        return [Mock(numpy=lambda: np.ones(len(words)))]

    model.generate_audio_stream.side_effect = stream
    return said


class DefaultVoice(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.payload = b"fixture"
        self.downloads = Downloads(self.root / "models", open_url=lambda *args, **kw: io.BytesIO(self.payload))
        self.voices = Voices(self.root, self.downloads, Here(Speaker()))
        self.files = [File(name, "https://example.test/asset", len(self.payload),
                           hashlib.sha256(self.payload).hexdigest())
                      for name in ("model.safetensors", "tokenizer.model", "embeddings/alba.safetensors")]

    def prepare(self, language):
        with patch("speaking.preset_files", return_value=self.files):
            self.voices.download_default(language)
        self.assertIsNotNone(self.downloads.wait(self.voices.default_key(language), 4))

    def main(self):
        # The soundfile dependency is used by design and transcription only.
        with patch.dict(sys.modules, {"soundfile": Mock()}):
            import main
        return main

    def test_a_person_asking_to_hear_a_voice_not_ready_has_it_prepared_once_then_hears_it(self):
        hub = Hub(self.payload)
        self.downloads.open_url = hub
        main = self.main()
        actions = main.extension.actions
        listed = Mock(return_value=self.files)
        ready = threading.Event()
        person = {"actor_id": "owner"}
        speak = {"text": "fixture", "language": "en"}

        def publish(event):
            if event == "voices_changed":
                ready.set()

        with patch.object(main, "voices", self.voices), patch("speaking.preset_files", listed), \
                patch.object(main.extension, "publish", side_effect=publish):
            with ThreadPoolExecutor(10) as pool:
                answers = list(pool.map(lambda _: actions["speak_default"]["run"](speak, person), range(10)))
            # Being prepared is a state, not a failure: how far it is, and nothing to hear yet.
            for answer in answers:
                self.assertNotIn("audio", answer)
                self.assertLessEqual({"done", "total"}, set(answer["preparing"]))
            defaults = json.loads(json.dumps(actions["voices"]["run"]({}, person)["defaults"]))
            self.assertIsInstance(defaults["en"], dict)
            self.assertFalse(defaults["en"].get("error"))
            self.assertIs(defaults["it"], False)
            hub.through.set()
            self.assertTrue(ready.wait(4))
            self.assertIs(actions["voices"]["run"]({}, person)["defaults"]["en"], True)
            model = pocket()
            model.generate_audio_stream.return_value = [Mock(numpy=lambda: np.zeros(4000))]
            with patch("speaking.load_pocket", return_value=model):
                self.assertIn("audio", actions["speak_default"]["run"](speak, person))
        # One preparation for ten requests: its files listed once, each asked for once.
        listed.assert_called_once_with("en")
        self.assertEqual(hub.asked, ["all"] * len(self.files))

    def test_a_voice_not_ready_is_not_prepared_for_an_agent_or_a_meeting(self):
        hub = Hub(self.payload)
        hub.through.set()
        self.downloads.open_url = hub
        main = self.main()
        listed = Mock(return_value=self.files)
        with patch.object(main, "voices", self.voices), patch("speaking.preset_files", listed):
            for caller in ({"actor_id": "aspen", "session_id": "s1"},
                           {"actor_id": "aspen", "by": "meeting:m1"}):
                with self.assertRaises(ValueError):
                    main.extension.actions["speak_default"]["run"]({"text": "fixture", "language": "en"}, caller)
        self.assertEqual(self.downloads.jobs, {})
        listed.assert_not_called()
        self.assertEqual(hub.asked, [])

    def test_a_preparation_that_stops_says_why_and_a_new_request_goes_on_from_where_it_stopped(self):
        payload = bytes(range(256)) * 8192
        files = [File(name, f"https://example.test/{name}", len(payload), hashlib.sha256(payload).hexdigest())
                 for name in ASSETS]
        hub = Hub(payload)
        hub.through.set()
        hub.cut = True
        self.downloads.open_url = hub
        main = self.main()
        actions = main.extension.actions
        person = {"actor_id": "owner"}
        speak = {"text": "fixture", "language": "it"}
        key = self.voices.default_key("it")
        with patch.object(main, "voices", self.voices), patch("speaking.preset_files", return_value=files), \
                patch.object(main.extension, "publish"):
            self.assertIn("preparing", actions["speak_default"]["run"](speak, person))
            self.downloads.wait(key, 4)
            stopped = actions["voices"]["run"]({}, person)["defaults"]["it"]
            # It says why, in one line; nothing prepares it until it is asked again.
            self.assertIsInstance(stopped["error"], str)
            self.assertTrue(stopped["error"])
            self.assertNotIn("\n", stopped["error"])
            self.assertTrue(self.downloads.jobs[key].finished)
            hub.cut = False
            first = len(hub.asked)
            self.assertIn("preparing", actions["speak_default"]["run"](speak, person))
            self.downloads.wait(key, 4)
            self.assertIs(actions["voices"]["run"]({}, person)["defaults"]["it"], True)
        self.assertEqual(hub.asked[first], f"bytes={CHUNK}-")

    def test_both_languages_require_their_own_published_alba_print(self):
        hub = Mock()

        def metadata(repo, paths, revision):
            self.assertEqual(revision, PRESET_REVISION)
            return [SimpleNamespace(path=path, size=file.size, lfs=SimpleNamespace(sha256=file.sha256))
                    for path, file in zip(paths, self.files)]

        hub.HfApi.return_value.get_paths_info.side_effect = metadata
        with patch.dict(sys.modules, {"huggingface_hub": hub}):
            for language, model in (("en", "english"), ("it", "italian_24l")):
                published = preset_files(language)
                for asset, expected in zip(published, self.files, strict=True):
                    self.assertTrue(asset.url.endswith(f"/{PRESET_REVISION}/languages/{model}/{expected.name}"))
                    self.assertEqual((asset.name, asset.sha256, asset.size),
                                     (expected.name, expected.sha256, expected.size))
            hub.HfApi.return_value.get_paths_info.side_effect = lambda *a, **k: []
            with self.assertRaises(ValueError):
                preset_files("it")

    def test_model_loading_reads_local_weights_and_tokenizer(self):
        config = self.root / "config"
        config.mkdir()
        (config / "english.yaml").write_text(
            "weights_path: hf://fixture/clone\nweights_path_without_voice_cloning: hf://fixture/model\n"
            "flow_lm:\n  lookup_table:\n    tokenizer_path: hf://fixture/tokenizer\n")
        package = Mock(__file__=str(self.root / "__init__.py"))
        weights = str(self.root / "file #1.safetensors")
        tokens = self.root / "file #2.model"
        loaded = {}

        def load(config, **args):
            loaded["path"] = Path(config)
            loaded["files"] = [json.loads(value.partition(": ")[2]) for line in Path(config).read_text().splitlines()
                               if "_path" in (value := line.strip())]

        package.TTSModel.load_model.side_effect = load
        with patch.dict(sys.modules, {"pocket_tts": package}):
            load_pocket("en", weights, tokens)
        self.assertEqual(loaded["files"], [weights, weights, str(tokens)])
        self.assertFalse(loaded["path"].exists())

    def test_actions_report_status_and_return_base64_wav_without_an_actor(self):
        # The soundfile dependency is used by design and transcription only.
        with patch.dict(sys.modules, {"soundfile": Mock()}):
            import main

        actions = main.extension.actions
        with patch.object(main, "voices", self.voices):
            self.assertIn("voices_changed", main.extension.events)
            self.assertEqual(actions["voices"]["run"]({}, {}), {"voices": [], "defaults": {"it": False, "en": False}})
            notified = threading.Event()
            notices = []

            def publish(event):
                notices.append(event)
                notified.set()

            with patch.object(main.extension, "publish", side_effect=publish), patch("speaking.preset_files", return_value=self.files):
                actions["download_default"]["run"]({"language": "en"}, {})
                self.assertTrue(notified.wait(2))
                self.assertEqual(notices, ["voices_changed"])
            self.assertTrue(actions["voices"]["run"]({}, {})["defaults"]["en"])
            model = pocket()
            model.generate_audio_stream.return_value = [Mock(numpy=lambda: np.zeros(4000))]
            with patch("speaking.load_pocket", return_value=model):
                result = actions["speak_default"]["run"]({"text": "fixture", "language": "en"}, {})
            with wave.open(io.BytesIO(base64.b64decode(result["audio"], validate=True))) as audio:
                self.assertEqual(audio.getnframes(), 4000)

    def test_only_a_complete_verified_language_is_ready_after_restart(self):
        self.assertEqual(self.voices.defaults(), {"it": False, "en": False})
        self.prepare("it")
        restarted = Voices(self.root, self.downloads, Here(Speaker()))
        self.assertEqual(restarted.defaults(), {"it": True, "en": False})
        folder = self.downloads.folder(restarted.default_key("it"))
        (folder / self.files[-1].name).write_bytes(b"corrupt")
        self.assertFalse(restarted.defaults()["it"])
        with self.assertRaises(ValueError):
            restarted.speak_default("fixture", "it")
        self.prepare("it")
        self.assertTrue(restarted.defaults()["it"])
        (folder / "model.safetensors").unlink()
        self.assertFalse(restarted.defaults()["it"])

    def test_a_bad_download_cannot_be_spoken(self):
        self.payload = b"damaged"
        self.prepare("en")
        self.assertTrue(self.voices.defaults()["en"]["error"])
        with self.assertRaises(ValueError):
            self.voices.speak_default("fixture", "en")
        with self.assertRaises(ValueError):
            self.voices.download_default("fr")

    def test_standard_audio_uses_the_local_print_without_an_actor(self):
        self.prepare("en")
        model = pocket()
        model.generate_audio_stream.return_value = [Mock(numpy=lambda: np.zeros(4000))]
        with patch("speaking.load_pocket", return_value=model) as load:
            result = self.voices.speak_default("fixture", "en")
            self.voices.speak_default("fixture", "en")
        load.assert_called_once()
        model.get_state_for_audio_prompt.assert_called_once_with(
            str(self.downloads.folder(self.voices.default_key("en")) / self.files[-1].name))
        self.assertEqual((result["type"], result["language"], result["seconds"]), ("audio/wav", "en", 0.5))
        with wave.open(io.BytesIO(result["audio"])) as audio:
            self.assertEqual((audio.getframerate(), audio.getnframes()), (8000, 4000))
        self.assertFalse((self.root / "voices").exists())

    def test_a_long_text_is_said_whole(self):
        self.prepare("en")
        model = pocket()
        said = saying(model)
        words = ("aspen birch cedar maple olive " * 32).split()
        with patch("speaking.load_pocket", return_value=model):
            result = self.voices.speak_default(" ".join(words), "en")
        self.assertEqual(said, words)
        with wave.open(io.BytesIO(result["audio"])) as audio:
            self.assertEqual(audio.getnframes(), len(words))

    def test_a_long_text_is_cut_between_sentences_then_at_commas_then_between_words(self):
        model = pocket()
        saying(model)
        clause = TOKENS * 3 // 5
        text = " ".join([*["aspen"] * (TOKENS // 5), "aspen.", *["birch"] * clause, "birch,",
                         *["cedar"] * clause, "cedar.", *["maple"] * (2 * TOKENS - 1), "maple."])
        synthesize(model, None, text, "en")
        given = [call.args[1] for call in model.generate_audio_stream.call_args_list]
        self.assertTrue(all(len(piece.split()) <= TOKENS for piece in given))
        self.assertEqual(" ".join(given).split(), text.split())

        def held(word):
            return [piece.count(word) for piece in given if word in piece]

        # A sentence that fits is never cut, a longer one only at its comma, and a run of words
        # as few times as it must.
        self.assertEqual(held("aspen"), [TOKENS // 5 + 1])
        self.assertEqual((held("birch"), held("cedar")), ([clause + 1], [clause + 1]))
        self.assertEqual(held("maple"), [TOKENS, TOKENS])
