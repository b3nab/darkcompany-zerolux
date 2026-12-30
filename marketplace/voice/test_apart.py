"""A model's own process, with an object of Python's in the model's place."""

import os
import unittest

from apart import Apart, Gone


class OwnProcess(unittest.TestCase):
    def setUp(self):
        self.now = [0.0]
        self.apart = Apart("collections", "Counter", {"aspen": 2, "birch": 1}, clock=lambda: self.now[0])
        self.addCleanup(self.apart.stop)

    def test_it_starts_when_asked_keeps_what_it_holds_and_raises_what_it_raised(self):
        self.assertFalse(self.apart.running)
        self.assertEqual(self.apart.ask("most_common", 1), [("aspen", 2)])
        self.apart.ask("update", {"birch": 4})
        self.assertEqual(self.apart.ask("most_common", 1), [("birch", 5)])
        with self.assertRaises(KeyError):
            self.apart.ask("pop", "cedar")
        self.assertTrue(self.apart.running)

    def test_one_nobody_asks_goes_and_starts_again_when_asked(self):
        self.apart.ask("most_common")
        self.now[0] = 60
        self.apart.idle(after=100)
        self.assertTrue(self.apart.running)
        self.now[0] = 101
        self.apart.idle(after=100)
        self.assertFalse(self.apart.running)
        self.assertEqual(self.apart.ask("most_common", 1), [("aspen", 2)])

    def test_one_that_ended_by_itself_says_so_and_starts_again(self):
        self.apart.ask("most_common")
        # Ended while it is asked: whoever asks is told, once.
        with self.assertRaises(Gone):
            self.apart.ask("subtract", Ending())
        self.assertFalse(self.apart.running)
        self.assertEqual(self.apart.ask("most_common", 1), [("aspen", 2)])
        # Ended before that: it is only started again.
        self.apart.process.kill()
        self.apart.process.wait()
        self.assertEqual(self.apart.ask("most_common", 1), [("aspen", 2)])


class Ending:
    """Read in the other process, it ends it."""

    def __reduce__(self):
        return os._exit, (1,)


if __name__ == "__main__":
    unittest.main()
