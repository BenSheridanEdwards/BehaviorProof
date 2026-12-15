"""Small runnable cases for the static reader's conservative claims."""

import logging
import unittest

import shared


class Driver:
    def state(self):
        return "idle"

    def wait_for_state(self, state):
        raise TimeoutError(state)

    def tap(self):
        logging.getLogger("app").warning("tapped")


def wait_ready(app):
    return app.state()


def poll(check):
    return check()


if bool(object()):
    class Possible(unittest.TestCase):
        def test_module_branch(self):
            self.assertTrue(True)
else:
    class Alternative(unittest.TestCase):
        def test_else_branch(self):
            self.assertTrue(True)


try:
    class Tried(unittest.TestCase):
        def test_module_try(self):
            self.assertTrue(True)
except Exception:
    pass


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        self.app = Driver()

    def wait_ready(self, app):
        self.fail("class scope is not lexical function scope")

    def test_raises_context(self):
        with self.assertRaises(TimeoutError):
            self.app.wait_for_state("ready")

    def test_raises_call(self):
        self.assertRaises(TimeoutError, self.app.wait_for_state, "ready")

    def test_logs_context(self):
        with self.assertLogs("app"):
            self.app.tap()

    def test_guarded_failure(self):
        if self.app.state() == "ready":
            self.fail("not idle")

    def test_module_lookup_and_lambda(self):
        self.assertEqual(wait_ready(self.app), "idle")
        self.assertTrue(poll(lambda: self.app.state() == "idle"))

    @unittest.skipIf(1 == 2, "conditional skip")
    def test_conditional_skip(self):
        self.assertTrue(True)

    @unittest.skipIf(True, "literal skip")
    def test_literal_skip(self):
        self.fail("never runs")

    @unittest.skipUnless(False, "literal skip")
    def test_literal_skip_unless(self):
        self.fail("never runs")

    @unittest.expectedFailure
    def test_expected_failure(self):
        self.assertEqual(1, 2)

    if bool(object()):
        def test_class_branch(self):
            self.assertTrue(True)

    try:
        def test_class_try(self):
            self.assertTrue(True)
    except Exception:
        pass


class W(shared.SharedTestCase):
    def test_own(self):
        self.assertTrue(True)
