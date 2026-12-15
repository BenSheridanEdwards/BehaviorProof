import unittest
from unittest.mock import Mock


def chk(t, value):
    t.assertEqual(value, "ready")


class H:
    def chk3(t, value):
        t.assertEqual(value, "ready")


class Scenario:
    def __init__(self, name):
        self.app = Mock()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass


class ReadingTests(unittest.TestCase):
    def test_mutated_lines(self):
        app = Mock()
        app.spoken_lines.return_value = ["b", "a"]
        s = app.spoken_lines()
        self.assertEqual(s, ["b", "a"])
        s.sort()
        self.assertEqual(s, ["a", "b"])

    def test_saved_read(self):
        app = Mock()
        app.state.return_value = "idle"
        before = app.state()
        app.wait_for_state("ready")
        self.assertEqual(before, "idle")

    def test_negated_waits(self):
        app = Mock()
        app.wait_for_log.return_value = False
        self.assertFalse(app.wait_for_log("never"))
        assert not app.wait_for_log("never")
        self.assertTrue(not app.wait_for_log("never"))
        self.assertEqual(app.wait_for_log("never"), False)
        ok = app.wait_for_log("never")
        self.assertFalse(ok)

    def test_mock_assertions(self):
        m = Mock()
        m(1)
        m.assert_called_once_with(1)

    def test_helper_calls(self):
        chk(self, "ready")
        H.chk3(self, "ready")
        f = self.chk3
        f("ready")

    def chk3(self, value):
        self.assertEqual(value, "ready")

    def test_inline_context(self):
        with Scenario("x") as s: s.app.tap()
        s.app.tap.assert_called_once()
