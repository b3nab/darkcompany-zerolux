"""Transcription without real models: the catalog, downloads from a local server, whisper.cpp's
server played by a stand-in, and the model kept loaded or let go, with fake engines.

    uv run --no-project --with numpy python -m unittest discover -s marketplace/voice
"""

import errno
import hashlib
import http.server
import json
import socket
import sys
import tempfile
import textwrap
import threading
import time
import unittest
import urllib.error
from dataclasses import replace
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

import catalog
import machine
from catalog import File, Model
from downloads import Downloads, reason
from engines import EngineError, WhisperCpp
from hearing import Config, Ears, Runtimes

SPEECH = np.full(16000, 0.5, dtype=np.float32)


class Site:
    """A local web server for files, answering ranges as Hugging Face does."""

    def __init__(self, files: dict[str, bytes]) -> None:
        self.files = files
        self.asked: list[str] = []
        site = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                site.asked.append(self.headers.get("Range") or "all")
                data = site.files.get(self.path.lstrip("/"))
                if data is None:
                    self.send_response(404)
                    self.end_headers()
                    return
                start = 0
                if self.headers.get("Range"):
                    start = int(self.headers["Range"].split("=")[1].split("-")[0])
                    self.send_response(206)
                else:
                    self.send_response(200)
                self.send_header("Content-Length", str(len(data) - start))
                self.end_headers()
                self.wfile.write(data[start:])

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def file(self, name: str, sha: str | None = None) -> File:
        data = self.files[name]
        return File(name, f"http://127.0.0.1:{self.server.server_port}/{name}", len(data),
                    sha or hashlib.sha256(data).hexdigest())

    def close(self):
        self.server.shutdown()


class Catalog(unittest.TestCase):
    def test_every_model_is_pinned_and_runs_on_an_engine_voice_has(self):
        engines = {engine.id for engine in catalog.ENGINES}
        ids = [model.id for model in catalog.MODELS]
        self.assertEqual(len(ids), len(set(ids)))
        for model in catalog.MODELS:
            self.assertIn(model.engine, engines)
            self.assertTrue(model.id.startswith(model.engine + "/"))
            for file in model.files:
                self.assertRegex(file.sha256, "^[0-9a-f]{64}$", file.name)
                self.assertGreater(file.size, 0)
                self.assertNotIn("/main/", file.url, "pinned to a revision")
        for engine in engines:
            self.assertTrue(any(m.engine == engine for m in catalog.MODELS))

    def test_each_computer_offers_its_acceleration_before_the_processor(self):
        self.assertEqual(machine.backends("macos-aarch64"), ["metal", "cpu"])
        self.assertEqual(machine.backends("linux-x86_64", lambda: True, lambda: True), ["cuda", "vulkan", "cpu"])
        self.assertEqual(machine.backends("windows-x86_64", lambda: False, lambda: True), ["vulkan", "cpu"])
        self.assertEqual(machine.backends("linux-x86_64", lambda: False, lambda: False), ["cpu"])


class Downloading(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.root = Path(self.dir.name)
        self.weights = bytes(range(256)) * 4096
        self.site = Site({"model.bin": self.weights, "tokens.txt": b"aspen birch"})
        self.told = []
        self.downloads = Downloads(self.root, lambda: self.told.append(1))

    def tearDown(self):
        self.site.close()
        self.dir.cleanup()

    def test_a_model_is_ready_once_every_file_arrived_as_published(self):
        files = [self.site.file("model.bin"), self.site.file("tokens.txt")]
        self.assertEqual(self.downloads.state("m", files)["state"], "absent")
        seen = []
        self.downloads.start("m", files, done=lambda: seen.append(self.downloads.ready("m", files)))
        self.downloads.wait("m", 10)
        self.assertEqual(self.downloads.state("m", files), {"state": "ready"})
        # What waits for the model finds it ready.
        self.assertEqual(seen, [True])
        self.assertEqual((self.root / "m" / "tokens.txt").read_bytes(), b"aspen birch")
        self.assertTrue(self.told)
        self.downloads.delete("m")
        self.assertEqual(self.downloads.state("m", files)["state"], "absent")

    def test_a_file_that_is_not_as_published_is_refused(self):
        files = [self.site.file("model.bin", "0" * 64)]
        self.downloads.start("m", files)
        self.downloads.wait("m", 10)
        state = self.downloads.state("m", files)
        self.assertEqual(state["state"], "failed")
        self.assertIn("model.bin", state["error"])
        self.assertFalse((self.root / "m" / "model.bin").exists())

    def test_a_download_goes_on_from_where_it_stopped(self):
        files = [self.site.file("model.bin")]
        folder = self.root / "m"
        folder.mkdir()
        (folder / "model.bin.part").write_bytes(self.weights[:1000])
        self.downloads.start("m", files)
        self.downloads.wait("m", 10)
        self.assertEqual(self.downloads.state("m", files), {"state": "ready"})
        self.assertIn("bytes=1000-", self.site.asked)

    def test_files_listed_once_the_download_runs_count_and_their_failure_is_its_own(self):
        listed = []

        def files():
            listed.append(1)
            return [self.site.file("model.bin")]

        self.downloads.start("m", files)
        self.downloads.start("m", files)
        self.downloads.wait("m", 10)
        self.assertEqual(listed, [1])
        self.assertEqual(self.downloads.state("m", files()), {"state": "ready"})

        def unlisted():
            raise TimeoutError("timed out")

        self.downloads.start("n", unlisted)
        self.downloads.wait("n", 10)
        self.assertEqual(self.downloads.jobs["n"].error, reason(TimeoutError("timed out")))

    def test_why_a_download_stopped_is_one_sentence_whatever_the_path_or_the_library(self):
        full = [OSError(errno.ENOSPC, "No space left on device", path) for path in ("/a/m.part", "/b/n.part")]
        self.assertEqual(reason(full[0]), reason(full[1]))
        # Offline as urllib, the socket and httpx say it.
        offline = [urllib.error.URLError(socket.gaierror(8, "nodename nor servname provided")),
                   ConnectionRefusedError(61, "Connection refused"), TimeoutError("timed out"),
                   type("ConnectError", (Exception,), {})("[Errno 8] nodename nor servname provided")]
        self.assertEqual(len({reason(error) for error in offline}), 1)
        self.assertNotEqual(reason(full[0]), reason(offline[0]))
        self.assertNotIn("\n", reason(ValueError("first\nsecond")))


FAKE_SERVER = textwrap.dedent('''
    import http.server, json, socketserver, sys
    args = sys.argv[1:]
    open(args[args.index("--model") + 1] + ".args", "w").write(json.dumps(args))
    if "--fail" in open(args[args.index("--model") + 1]).read():
        print("model is broken"); sys.exit(1)
    class Server(http.server.HTTPServer):
        def server_bind(self):
            # This loopback fixture needs no reverse DNS lookup.
            socketserver.TCPServer.server_bind(self)
            self.server_name, self.server_port = self.server_address
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_GET(self):
            self.send_response(200); self.end_headers(); self.wfile.write(b'{"status":"ok"}')
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"])).decode("latin-1")
            prompt = body.split('name="prompt"\\r\\n\\r\\n')[1].split("\\r\\n")[0] if 'name="prompt"' in body else ""
            language = body.split('name="language"\\r\\n\\r\\n')[1].split("\\r\\n")[0]
            self.send_response(200); self.end_headers()
            # As whisper.cpp's server answers verbose_json: each segment in "segments", and in
            # "text" each one followed by a line break (examples/server/server.cpp, output_str).
            said = [" heard", " " + prompt] if prompt else [" heard"]
            self.wfile.write(json.dumps({"text": "".join(s + "\\n" for s in said), "segments": [{"text": s} for s in said],
                                         "language": "italian" if language == "auto" else language}).encode())
    Server(("127.0.0.1", int(args[args.index("--port") + 1])), Handler).serve_forever()
''')


class WhisperServer(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.root = Path(self.dir.name)
        (self.root / "server.py").write_text(FAKE_SERVER)
        self.command = [sys.executable, str(self.root / "server.py")]

    def tearDown(self):
        # On Windows the interpreter may run this fixture's server under a launcher: stopped,
        # it lets go of its log a moment after the launcher has ended.
        for _ in range(100):
            try:
                return self.dir.cleanup()
            except PermissionError:
                time.sleep(0.1)
        self.dir.cleanup()

    def test_the_server_holds_the_model_and_hears_with_the_names_and_language(self):
        (self.root / "ggml-model.bin").write_text("weights")
        vad = self.root / "silero.bin"
        engine = WhisperCpp(self.command, "metal", self.root / "server.log", vad, start_seconds=20)
        engine.load(self.root)
        try:
            args = json.loads((self.root / "ggml-model.bin.args").read_text())
            self.assertIn("--vad", args)
            self.assertEqual(args[args.index("--vad-model") + 1], str(vad))
            self.assertNotIn("--no-gpu", args)
            self.assertEqual(engine.transcribe(SPEECH, None, ["Ines", "cedar"]), ("heard Ines, cedar", "italian"))
            self.assertEqual(engine.transcribe(SPEECH, "en", []), ("heard", "en"))
        finally:
            engine.unload()
        self.assertIsNone(engine.process)

    def test_on_the_processor_the_server_is_told_to_leave_the_graphics_card_alone(self):
        (self.root / "ggml-model.bin").write_text("weights")
        engine = WhisperCpp(self.command, "cpu", self.root / "server.log", None, start_seconds=20)
        engine.load(self.root)
        engine.unload()
        args = json.loads((self.root / "ggml-model.bin.args").read_text())
        self.assertIn("--no-gpu", args)
        self.assertNotIn("--vad", args)

    def test_a_server_that_stops_as_it_starts_says_why(self):
        (self.root / "ggml-model.bin").write_text("--fail")
        engine = WhisperCpp(self.command, "cpu", self.root / "server.log", None, start_seconds=20)
        with self.assertRaises(EngineError) as raised:
            engine.load(self.root)
        self.assertIn("model is broken", str(raised.exception))


class Fake:
    """An engine that hears "aspen", or fails on a graphics card when told to."""

    loads: list = []
    # What it hears instead, when a test says.
    said: str | None = None

    def __init__(self, backend, fails_on_gpu=False):
        self.backend = backend
        self.fails = fails_on_gpu

    def load(self, folder):
        Fake.loads.append((folder.name, self.backend))

    def transcribe(self, audio, language, vocabulary):
        if self.fails and self.backend != "cpu":
            raise RuntimeError("device lost")
        if Fake.said is not None:
            return Fake.said, language or "Italian"
        return f"aspen {' '.join(vocabulary)}".strip(), language or "Italian"

    def memory(self):
        return 1000

    def unload(self):
        Fake.loads.append(("unloaded", self.backend))


class Keeping(unittest.TestCase):
    def setUp(self):
        voice = patch("telling.voiced", return_value=1.0)
        voice.start()
        self.addCleanup(voice.stop)
        self.dir = tempfile.TemporaryDirectory()
        self.root = Path(self.dir.name)
        self.now = [0.0]
        self.downloads = Downloads(self.root)
        Fake.loads = []
        self.fails = False
        self.ears = Ears(self.root, self.downloads, Runtimes(self.downloads, "macos-aarch64", ["metal", "cpu"]),
                         clock=lambda: self.now[0],
                         engines={"whisper.cpp": lambda backend: Fake(backend, self.fails),
                                  "parakeet": lambda backend: Fake(backend),
                                  "faster-whisper": lambda backend: Fake(backend),
                                  "transcribe.cpp": lambda backend: Fake(backend)})
        self.ears.backend = lambda engine: "metal" if engine == "whisper.cpp" else "cpu"

    def tearDown(self):
        self.dir.cleanup()

    def have(self, id: str) -> Model:
        """A model of the catalog, as if downloaded."""
        model = catalog.model(id)
        folder = self.downloads.folder(model.id)
        folder.mkdir(parents=True)
        # Files of the catalog's size, without writing gigabytes.
        for file in model.files:
            with (folder / file.name).open("wb") as out:
                out.truncate(file.size)
        (folder / ".ready.json").write_text(json.dumps({file.name: file.sha256 for file in model.files}))
        return model

    def test_a_model_not_downloaded_is_rejected(self):
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/tiny"))
        with self.assertRaises(EngineError):
            self.ears.hear(SPEECH, [])

    def test_the_language_its_speaker_speaks_is_told_unless_the_workspace_chose_one(self):
        self.have("whisper.cpp/small")
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/small"))
        # On its own it hears Italian, as the engine does.
        self.assertEqual(self.ears.hear(SPEECH, [])["language"], "it")
        self.assertEqual(self.ears.hear(SPEECH, [], spoken="en")["language"], "en")
        # One nobody here knows is not told.
        self.assertEqual(self.ears.hear(SPEECH, [], spoken="tlh")["language"], "it")
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/small", "fr"))
        self.assertEqual(self.ears.hear(SPEECH, [], spoken="en")["language"], "fr")

    def few(self) -> Model:
        """The model chosen for every computer, which writes a few languages."""
        self.ears.configure(self.ears.default())
        return catalog.model(self.ears.config.model)

    def test_a_sound_nobody_says_is_no_words_unless_silence_is_to_be_heard(self):
        model = self.few()
        self.have(model.id)
        # Nor does it bring another model in, for a language nobody spoke.
        self.downloads.start = Mock()
        with patch("telling.voiced", return_value=0.03):
            self.assertEqual(self.ears.hear(SPEECH, [])["text"], "")
            self.assertEqual(self.ears.hear(SPEECH, [], spoken="ru")["text"], "")
            self.downloads.start.assert_not_called()
            self.ears.configure(replace(self.ears.config, vad=False))
            self.assertEqual(self.ears.hear(SPEECH, [], spoken="it")["text"], "aspen")
        # A word alone is enough.
        self.ears.configure(replace(self.ears.config, vad=True))
        with patch("telling.voiced", return_value=0.19):
            self.assertEqual(self.ears.hear(SPEECH, [], spoken="it")["text"], "aspen")

    def test_the_first_choice_is_the_same_on_every_computer_and_writes_its_languages_alone(self):
        for platform, backends in (("windows-x86_64", ["cpu"]), ("linux-x86_64", ["cuda", "cpu"])):
            ears = Ears(self.root, self.downloads, Runtimes(self.downloads, platform, backends))
            self.assertEqual(ears.default(), self.ears.default())
        model = self.few()
        self.have(model.id)
        self.assertEqual(self.ears.hear(SPEECH, [], spoken="it")["language"], "it")
        # One it does not write is Whisper's, which comes the first time it is asked for.
        self.downloads.start = Mock()
        with self.assertRaises(EngineError):
            self.ears.hear(SPEECH, [], spoken="ru")
        whisper = catalog.model(self.ears.whisper().model)
        self.assertEqual(self.downloads.start.call_args.args[0], whisper.id)
        self.have(whisper.id)
        Fake.loads = []
        self.assertEqual(self.ears.hear(SPEECH, [], spoken="ru")["language"], "ru")
        self.assertEqual([folder for folder, _ in Fake.loads], [whisper.id.split("/")[1]])
        # Both stay loaded, for a meeting where both are spoken, and both go at rest.
        self.ears.hear(SPEECH, [], spoken="it")
        self.assertEqual(len(Fake.loads), 1)
        self.now[0] = 60 * 60
        self.ears.idle()
        self.assertEqual([what for what, _ in Fake.loads[1:]], ["unloaded", "unloaded"])

    def test_until_it_has_come_what_is_here_already_hears(self):
        self.few()
        with self.assertRaises(EngineError):
            self.ears.hear(SPEECH, [])
        whisper = self.have(self.ears.whisper().model)
        self.ears.warm()
        self.assertEqual(self.ears.hear(SPEECH, [], spoken="it")["text"], "aspen")
        self.assertEqual([folder for folder, _ in Fake.loads], [whisper.id.split("/")[1]])

    def test_the_language_is_told_by_what_is_said_at_length(self):
        self.have(self.few().id)
        tells = self.downloads.folder("tells")
        tells.mkdir(parents=True)
        for file in catalog.TELLS:
            with (tells / file.name).open("wb") as out:
                out.truncate(file.size)
        (tells / ".ready.json").write_text(json.dumps({file.name: file.sha256 for file in catalog.TELLS}))
        tongue = self.ears.tongue = Mock(running=True)
        long = np.tile(SPEECH, 4)
        tongue.ask.return_value = ("fr", 0.7)
        # Nobody knows what its speaker speaks: likely is enough. Against what is known, it is not.
        self.assertEqual(self.ears.hear(long, [])["language"], "fr")
        self.assertEqual(self.ears.hear(long, [], spoken="it")["language"], "it")
        tongue.ask.return_value = ("fr", 0.95)
        self.assertEqual(self.ears.hear(long, [], spoken="it")["language"], "fr")
        # A word tells nothing, and a workspace that chose its language is not asked.
        tongue.ask.reset_mock()
        self.assertEqual(self.ears.hear(SPEECH, [], spoken="it")["language"], "it")
        self.ears.configure(Config(self.ears.config.engine, self.ears.config.model, "de"))
        self.assertEqual(self.ears.hear(long, [], spoken="it")["language"], "de")
        tongue.ask.assert_not_called()
        # Where it cannot be told, what was said is written all the same.
        self.ears.configure(self.ears.default())
        tongue.ask.side_effect = RuntimeError("gone")
        self.assertEqual(self.ears.hear(long, [], spoken="it")["text"], "aspen")

    def test_the_model_loads_once_and_hears_with_the_names(self):
        self.have("whisper.cpp/tiny")
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/tiny", vocabulary=("ZeroLux",)))
        self.ears.ready()
        heard = self.ears.hear(SPEECH, ["Ines"])
        self.assertEqual(heard["text"], "aspen Ines ZeroLux")
        self.assertEqual(heard["language"], "it")
        self.ears.hear(SPEECH, [])
        self.assertEqual(Fake.loads, [("tiny", "metal")])
        self.assertEqual(self.ears.status()["state"], "loaded")

    def test_a_long_take_is_one_text_whatever_breaks_the_engine_puts_in_it(self):
        self.have("whisper.cpp/tiny")
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/tiny"))
        Fake.said = " aspen, ship it\n on Friday,\n  then\r\n the notes.\n"
        try:
            self.assertEqual(self.ears.hear(SPEECH, [])["text"], "aspen, ship it on Friday, then the notes.")
        finally:
            Fake.said = None

    def test_only_a_recording_without_any_sound_reaches_no_model(self):
        self.assertEqual(self.ears.hear(np.zeros(0, dtype=np.float32), [])["text"], "")
        self.assertEqual(self.ears.hear(np.zeros(16000, dtype=np.float32), [])["text"], "")
        self.assertEqual(Fake.loads, [])
        self.have("whisper.cpp/tiny")
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/tiny"))
        # A short "ok", and a quiet microphone.
        self.assertEqual(self.ears.hear(SPEECH[:1000], [])["text"], "aspen")
        self.assertEqual(self.ears.hear(SPEECH * 0.001, [])["text"], "aspen")

    def test_a_model_kept_for_minutes_goes_after_them_and_comes_back_when_needed(self):
        self.have("whisper.cpp/tiny")
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/tiny", keep=5))
        self.ears.hear(SPEECH, [])
        self.now[0] = 4 * 60
        self.ears.idle()
        self.assertEqual(self.ears.status()["state"], "loaded")
        self.now[0] = 10 * 60
        self.ears.idle()
        self.assertEqual(self.ears.status()["state"], "unloaded")
        self.ears.hear(SPEECH, [])
        self.assertEqual(Fake.loads, [("tiny", "metal"), ("unloaded", "metal"), ("tiny", "metal")])

    def test_a_model_kept_always_stays(self):
        self.have("whisper.cpp/tiny")
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/tiny", keep=0))
        self.ears.hear(SPEECH, [])
        self.now[0] = 24 * 3600
        self.ears.idle()
        self.assertEqual(self.ears.status()["state"], "loaded")

    def test_a_microphone_that_opens_keeps_the_model_for_what_is_being_said(self):
        self.have("whisper.cpp/tiny")
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/tiny", keep=5))
        self.ears.ready()
        self.now[0] = 4.5 * 60
        self.ears.ready()
        self.now[0] = 6 * 60
        self.ears.idle()
        self.assertEqual(self.ears.status()["state"], "loaded")

    def test_a_workspace_that_chose_nothing_lets_its_model_go(self):
        self.assertGreater(Config.of(None, self.ears.default()).keep, 0)
        self.assertEqual(Config.of({"keep": 0}, self.ears.default()).keep, 0)

    def test_choosing_another_model_lets_the_one_before_go(self):
        self.have("whisper.cpp/tiny")
        self.have("parakeet/tdt-0.6b-v3-int8")
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/tiny"))
        self.ears.ready()
        self.ears.configure(Config("parakeet", "parakeet/tdt-0.6b-v3-int8"))
        self.assertEqual(self.ears.status()["state"], "unloaded")
        # Parakeet takes no names.
        self.assertEqual(self.ears.hear(SPEECH, ["Ines"])["text"], "aspen")
        with self.assertRaises(ValueError):
            self.ears.configure(Config("parakeet", "whisper.cpp/tiny"))

    def test_a_graphics_card_that_fails_hears_the_same_recording_on_the_processor(self):
        self.have("whisper.cpp/tiny")
        self.fails = True
        self.ears.configure(Config("whisper.cpp", "whisper.cpp/tiny"))
        self.assertEqual(self.ears.hear(SPEECH, [])["text"], "aspen")
        self.assertEqual(self.ears.status()["backend"], "cpu")

    def test_a_kept_choice_is_read_back_and_a_model_no_longer_offered_gives_way_alone(self):
        default = Config("parakeet", "parakeet/tdt-0.6b-v3-int8")
        kept = Config.of({"engine": "whisper.cpp", "model": "whisper.cpp/small", "keep": 15,
                          "vocabulary": ["Ines"]}, default)
        self.assertEqual((kept.model, kept.keep, kept.vocabulary), ("whisper.cpp/small", 15, ("Ines",)))
        self.assertEqual(Config.of(None, default), default)
        gone = Config.of({"engine": "whisper.cpp", "model": "whisper.cpp/huge", "language": "it",
                          "vad": False, "keep": 15, "vocabulary": ["Ines"]}, default)
        self.assertEqual(gone, Config("parakeet", "parakeet/tdt-0.6b-v3-int8", "it", False, 15, ("Ines",)))

    def test_a_change_joins_what_is_kept_whatever_was_read_at_start(self):
        with patch.dict(sys.modules, {"soundfile": Mock()}):
            import main
        self.have("whisper.cpp/small")
        kept = {"engine": "whisper.cpp", "model": "whisper.cpp/small", "language": "it", "vad": False,
                "keep": 15, "vocabulary": ["Ines"]}
        saved = []
        # Voice started without reading what is kept: it runs on the defaults.
        with patch.object(main, "ears", self.ears), patch.object(main, "downloads", self.downloads), \
                patch.object(main, "prepare_now"), \
                patch.object(main.extension, "get_value", return_value=kept), \
                patch.object(main.extension, "set_value", side_effect=lambda key, value: saved.append(value)):
            main.configure({"language": "en"}, {})
        self.assertEqual(saved, [{**kept, "language": "en"}])
        self.assertEqual(self.ears.config, Config("whisper.cpp", "whisper.cpp/small", "en", False, 15, ("Ines",)))


class Runtime(unittest.TestCase):
    def test_a_pack_voice_downloaded_is_the_server_for_its_acceleration(self):
        with tempfile.TemporaryDirectory() as dir:
            downloads = Downloads(Path(dir))
            runtimes = Runtimes(downloads, "linux-x86_64", ["cuda", "cpu"])
            self.assertIsNone(runtimes.server("cpu"))
            folder = downloads.folder(runtimes.key("cpu"))
            folder.mkdir(parents=True)
            (folder / "whisper-server").write_text("")
            self.assertEqual(runtimes.server("cpu"), [str(folder / "whisper-server")])
            self.assertEqual(runtimes.best(), ("cpu", [str(folder / "whisper-server")]))
            offered = {each["backend"]: each["state"] for each in runtimes.offered()}
            self.assertEqual(offered["cpu"], "ready")


if __name__ == "__main__":
    unittest.main()
