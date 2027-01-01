"""Telling a voice from a noise, with made-up sounds: no recording of anyone."""

import importlib.util
import unittest

import numpy as np

RATE = 16_000


@unittest.skipUnless(importlib.util.find_spec("onnxruntime") and importlib.util.find_spec("faster_whisper"),
                     "its detector comes with faster-whisper")
class Telling(unittest.TestCase):
    def setUp(self):
        from telling import voiced

        self.voiced = voiced
        self.noise = np.random.default_rng(7)

    def speech(self):
        """A second of vowels, one after another, as a throat and a mouth make them."""
        said, long = [], int(0.12 * RATE)
        t = np.arange(long) / RATE
        for n, mouth in enumerate([(730, 1200, 2500), (300, 2200, 2900), (500, 900, 2500), (530, 1800, 2500)] * 2):
            pitch = 120 * (1 + 0.12 * np.sin(2 * np.pi * (n * 0.7 + t * 2)))
            throat = np.diff(np.floor(np.cumsum(pitch) / RATE), prepend=0) + 0.01 * self.noise.standard_normal(long)
            heard, at = np.fft.rfft(throat, 2 * long), np.fft.rfftfreq(2 * long, 1 / RATE)
            shape = sum(loud / (1 + ((at - middle) / width) ** 2)
                        for middle, width, loud in zip(mouth, (70, 90, 140), (1, 0.6, 0.25)))
            sound = np.fft.irfft(heard * shape)[:long] * np.sqrt(np.sin(np.pi * t * RATE / long))
            said.append(sound / np.abs(sound).max())
        return np.concatenate(said).astype(np.float32)

    def test_a_voice_is_told_at_any_volume(self):
        speech = self.speech()
        for loud in (1, 0.01):
            self.assertGreater(self.voiced(speech * loud), 0.5)

    def test_noises_hold_no_voice(self):
        hiss = self.noise.standard_normal(RATE).astype(np.float32) * 0.1
        knocks = np.zeros(RATE, dtype=np.float32)
        for at in range(1600, RATE - 1600, 2000):
            knocks[at:at + 400] += (self.noise.standard_normal(400) * np.exp(-np.arange(400) / 60)).astype(np.float32)
        tone = np.sin(np.arange(RATE) * 2 * np.pi * 700 / RATE).astype(np.float32)
        for sound in (hiss, knocks, tone, np.zeros(RATE, dtype=np.float32), np.zeros(0, dtype=np.float32)):
            self.assertLess(self.voiced(sound), 0.12)


if __name__ == "__main__":
    unittest.main()
