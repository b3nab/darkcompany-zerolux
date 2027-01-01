"""A model in a process of its own. What a model took stays with the process that held it, half
of it or more, long after the model is gone: so each works in one that ends with it, started
again when it is next asked. Voice itself stays small.

The process speaks over its input and output, and ends with Voice."""

import inspect
import os
import pickle
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

import machine

# How long a model that nobody asks is kept, in seconds.
KEPT = 15 * 60


class Gone(RuntimeError):
    """The process ended while it was asked."""


class Apart:
    """One object of a module of Voice, made in its own process when it is first asked."""

    def __init__(self, module: str, name: str, *args, clock: Callable[[], float] = time.monotonic) -> None:
        self.made = (module, name, args)
        self.clock = clock
        self.used = clock()
        self.lock = threading.RLock()
        self.process: subprocess.Popen | None = None

    @property
    def running(self) -> bool:
        return self.process is not None and self.process.poll() is None

    def ask(self, method: str, *args):
        """What a method of it answers; what it raises is raised here."""
        with self.lock:
            self._asked(method, args)
            try:
                said, value = self._answer()
            finally:
                self.used = self.clock()
        if said == "raised":
            raise value
        return value

    def stream(self, method: str, *args):
        """What a method of it yields, each as it is made; closed before its end, so is the
        method. It keeps the process to itself: taken from its first to its last in one thread."""
        with self.lock:
            self._asked(method, args)
            try:
                while True:
                    said, value = self._answer()
                    if said != "yielded":
                        break
                    try:
                        yield value
                    except GeneratorExit:
                        try:
                            self._send(False)
                            self._answer()
                        except Gone:
                            pass
                        raise
                    self._send(True)
            finally:
                self.used = self.clock()
        if said == "raised":
            raise value

    def stay(self) -> None:
        """It will be asked soon: it is kept as if it had been."""
        self.used = self.clock()

    def _asked(self, method: str, args: tuple) -> None:
        if not self.running:
            self.stop()
            self.process = subprocess.Popen([sys.executable, str(Path(__file__).resolve())],
                                            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                            creationflags=machine.NO_WINDOW)
            self._send(self.made)
        self._send((method, args))

    def _answer(self) -> tuple:
        try:
            return pickle.load(self.process.stdout)
        except (EOFError, OSError, pickle.UnpicklingError) as error:
            self.stop()
            raise Gone("Its process ended before it answered") from error

    def _send(self, what) -> None:
        try:
            pickle.dump(what, self.process.stdin)
            self.process.stdin.flush()
        except OSError as error:
            self.stop()
            raise Gone("Its process ended before it was asked") from error

    def idle(self, after: float = KEPT) -> None:
        """Lets it go once nobody has asked it for a while; one at work is left alone."""
        if self.process and self.lock.acquire(blocking=False):
            try:
                if self.clock() - self.used > after:
                    self.stop()
            finally:
                self.lock.release()

    def stop(self) -> None:
        with self.lock:
            process, self.process = self.process, None
            if process is None:
                return
            process.kill()
            process.wait()
            for pipe in (process.stdin, process.stdout):
                try:
                    pipe.close()
                except OSError:
                    pass


def serve() -> None:
    # What a model's library prints goes with Voice's errors, never among the answers.
    answers = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    asked = sys.stdin.buffer
    module, name, args = pickle.load(asked)
    made = getattr(__import__(module), name)(*args)

    def answer(said: str, value) -> None:
        pickle.dump((said, value), answers)
        answers.flush()

    while True:
        try:
            method, args = pickle.load(asked)
        except EOFError:
            return
        try:
            value = getattr(made, method)(*args)
            if inspect.isgenerator(value):
                for part in value:
                    answer("yielded", part)
                    # Whoever asked takes the next, or wants no more.
                    if not pickle.load(asked):
                        value.close()
                        break
                value = None
        except EOFError:
            return
        except Exception as error:  # noqa: BLE001
            answer("raised", error if type(error).__module__ in ("builtins", "engines") else RuntimeError(str(error)))
        else:
            answer("answered", value)


if __name__ == "__main__":
    serve()
