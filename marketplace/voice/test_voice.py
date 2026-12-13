"""What the voice does without its models: numbers in words, sentences, languages' codes and
the scores that choose a take.

    uv run --no-project --with numpy python -m unittest discover -s marketplace/voice
"""

import sys
import unittest
from unittest.mock import Mock, patch

import numpy as np

from designing import background_gap, cer, last_pause
from hearing import code
from italiano import words
from speaking import sentences


class Voice(unittest.TestCase):
    def test_italian_numbers_times_and_amounts_are_written_out(self):
        self.assertEqual(
            words("Il 9 ottobre 2026 alle 14:30 abbiamo 1.250 utenti, il 37% su iOS, 4.800 €."),
            "Il nove ottobre duemilaventisei alle quattordici e trenta abbiamo milleduecentocinquanta "
            "utenti, il trentasette per cento su iOS, quattromilaottocento euro.",
        )
        self.assertEqual(words("versione 3.2, 0,05"), "versione tre punto due, zero virgola zero cinque")

    def test_a_message_is_said_sentence_by_sentence_without_code_links_or_markup(self):
        text = "**Fatto.** Vedi [il PR](https://example.com/1)!\n\n```sh\nrm -rf /\n```\nCi sei? `ok`"
        self.assertEqual(sentences(text), ["Fatto.", "Vedi il PR!", "Ci sei?", "ok"])

    def test_a_model_language_is_its_code(self):
        self.assertEqual(code(["Italian"]), "it")
        self.assertEqual(code("en"), "en")
        self.assertIsNone(code(None))

    def test_a_take_is_scored_by_what_it_says_and_how_clean_it_is(self):
        self.assertEqual(cer("Ciao, Alba!", "ciao alba"), 0.0)
        self.assertGreater(cer("Ciao Alba", "Grazie"), 0.5)
        rate = 16000
        t = np.arange(rate) / rate
        voice = np.sin(2 * np.pi * 220 * t).astype(np.float32)
        quiet = np.concatenate([voice, voice * 0.0001, voice])
        noisy = np.concatenate([voice, voice * 0.1, voice])
        self.assertGreater(background_gap(quiet, rate), background_gap(noisy, rate))
        # A cut falls in the pause, before the limit.
        cut = last_pause(quiet, rate, 2.5)
        self.assertTrue(rate < cut < 2 * rate)

    def test_what_voice_is_given_has_no_size_of_voices_own(self):
        # The kernel refuses an input that does not fit the action's schema.
        with patch.dict(sys.modules, {"soundfile": Mock()}):
            import main
        given = {name: main.extension.actions[name]["spec"]["input"]["properties"]
                 for name in ("speak", "speak_default", "configure", "design")}
        for name in ("speak", "speak_default"):
            self.assertNotIn("maxLength", given[name]["text"])
        self.assertNotIn("maximum", given["configure"]["keep"])
        self.assertNotIn("maxItems", given["configure"]["vocabulary"])
        self.assertEqual(given["design"]["description"].get("minLength"), 1)
        self.assertNotIn("maxLength", given["design"]["description"])


if __name__ == "__main__":
    unittest.main()
