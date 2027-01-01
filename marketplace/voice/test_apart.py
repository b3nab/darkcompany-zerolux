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


    def test_what_it_yields_is_taken_as_it_is_made_and_no_further_than_it_is_wanted(self):
        saying = Apart("test_apart", "Saying")
        self.addCleanup(saying.stop)
        taken = saying.stream("count", 3)
        # The first is here before the second is made.
        self.assertEqual((next(taken), saying.process.poll()), (0, None))
        self.assertEqual(list(taken), [1, 2])
        endless = saying.stream("count", None)
        self.assertEqual([next(endless), next(endless)], [0, 1])
        endless.close()
        # It heard that nobody wanted more, and answers what is asked next.
        self.assertEqual(saying.ask("ended"), [2, 1])
        with self.assertRaises(KeyError):
            list(saying.stream("count", "cedar"))
        self.assertEqual(list(saying.stream("count", 1)), [0])


class Saying:
    """Something that yields, in the model's place, and knows how far it was asked to go."""

    def __init__(self):
        self.last = []

    def ended(self):
        return self.last

    def count(self, to):
        if to == "cedar":
            raise KeyError(to)
        number = 0
        try:
            while to is None or number < to:
                yield number
                number += 1
        finally:
            self.last.append(number if to is None else number - 1)


class Ending:
    """Read in the other process, it ends it."""

    def __reduce__(self):
        return os._exit, (1,)


if __name__ == "__main__":
    unittest.main()
