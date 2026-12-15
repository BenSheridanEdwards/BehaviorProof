"""Feed the shop log with virtual time, without starting the shop."""

import tempfile
import unittest

from shop_e2e import ShopApp


class FakeTimer:
    def __init__(self, app, entries=None):
        self.app, self.entries = app, entries
        self.now, self.ticks, self.last_line_at = 0.0, 0, 0.0

    def clock(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds
        if self.entries is None or self.ticks < self.entries:
            with self.app.log_file.open("a") as log:
                log.write(f"order line {self.ticks}\n")
            self.last_line_at = self.now
        self.ticks += 1


class HarnessSettlingTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.app = ShopApp(folder.name, mock=None)
        self.app.state_file.write_text("")
        self.app.receipt_capture.write_text("")

    def test_new_lines_push_back_the_finish(self):
        timer = FakeTimer(self.app, entries=20)
        self.app.wait_for_quiet_log(settle_seconds=0.1, clock=timer.clock, sleep=timer.sleep)
        self.assertEqual(len(self.app.log_text().splitlines()), 20)
        self.assertIn("order line 19", self.app.log_text())
        self.assertGreaterEqual(timer.now - timer.last_line_at, 0.1)

    def test_lines_that_never_stop_time_out(self):
        timer = FakeTimer(self.app)
        with self.assertRaisesRegex(AssertionError, "log did not settle within 1s"):
            self.app.wait_for_quiet_log(settle_seconds=0.1, timeout=1, clock=timer.clock, sleep=timer.sleep)
        self.assertEqual(timer.now, 1)
        self.assertEqual(timer.last_line_at, 1)
        self.assertEqual(len(self.app.log_text().splitlines()), timer.ticks)


if __name__ == "__main__":
    unittest.main()
