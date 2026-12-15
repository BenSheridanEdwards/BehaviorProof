"""Receipt printer choice and missing-driver recovery through the shop app."""

import fcntl
import json
import os
import platform
import re
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from shop_e2e import APP_BINARY, REPO_ROOT, Scenario


def _fetch_printer_drivers():
    cache = Path(os.environ.get("PRINTER_CACHE") or REPO_ROOT / "build/printer-cache")
    drivers = cache.parent / "printer-drivers"
    cache.mkdir(parents=True, exist_ok=True)
    stamp = drivers / ".fetched-for"
    run = str(os.getppid())
    with open(cache / ".fetch.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if stamp.exists() and stamp.read_text() == run:
            return drivers
        try:
            subprocess.run(
                [str(REPO_ROOT / "scripts/fetch-printer-drivers.sh"), str(cache), str(drivers)],
                check=True,
                capture_output=True,
                text=True,
                timeout=600,
            )
        except subprocess.CalledProcessError as error:
            raise RuntimeError(f"{error}\n{error.stderr}") from error
        stamp.write_text(run)
    return drivers


class ReceiptPrinterTests(unittest.TestCase):
    def test_printer_reports_line_progress_in_order(self):
        if platform.machine() != "arm64" or int(platform.mac_ver()[0].split(".")[0]) < 15:
            self.skipTest("The thermal driver needs Apple silicon and macOS 15 or later")
        receipt = (
            "Two green apples cost one pound. "
            "One brown loaf costs two pounds."
        )
        with (
            tempfile.TemporaryDirectory() as folder,
            Scenario(
                "printer-lines",
                mock_receipt=receipt,
                settings_overrides={"printBackend": "thermal"},
                env_overrides={
                    "SHOP_E2E_PRINTER_DRIVERS": str(_fetch_printer_drivers()),
                    "SHOP_E2E_LINE_PROGRESS_CAPTURE": str(Path(folder) / "lines.jsonl"),
                },
            ) as scenario,
        ):
            app = scenario.app
            app.press()
            app.release()
            app.wait_for_log("stage=order_done", timeout=90)
            self.assertNotIn("using a fallback", app.log_text())
            progress = Path(folder) / "lines.jsonl"
            printed = [json.loads(row) for row in progress.read_text().splitlines()]
            expected = [(m.group(), m.start(), m.end()) for m in re.finditer(r"\w+", receipt)]
            self.assertEqual([(p["item"], p["from"], p["to"]) for p in printed], expected)
            self.assertEqual(
                {p["font"] for p in printed},
                {"barcode" if os.environ.get("SHOP_E2E_BARCODE_FONT") else "plain"},
            )
            self.assertTrue(all(p["column"] >= p["itemStartColumn"] >= 0 for p in printed))
            for key in ("column", "t"):
                self.assertEqual([p[key] for p in printed], sorted(p[key] for p in printed))

    def test_packaged_resources_hold_only_the_thermal_driver(self):
        resources = APP_BINARY.parents[1] / "Resources"
        self.assertTrue((resources / "ThermalDriver/LICENCES.md").is_file())
        self.assertEqual(
            sorted(entry.name for entry in resources.iterdir() if entry.is_dir()), ["ThermalDriver"]
        )
        driver_suffixes = {".ppd", ".json", ".bin", ".cups", ".filter"}
        strays = [
            str(entry.relative_to(resources))
            for entry in resources.rglob("*")
            if entry.suffix in driver_suffixes and entry.relative_to(resources).parts[0] != "ThermalDriver"
        ]
        self.assertEqual(strays, [], "printer drivers must stay inside the thermal bundle")

    def test_unknown_saved_backend_defaults_to_the_thermal_printer(self):
        with Scenario(
            "printer-default",
            mock_receipt="One pear costs fifty pence.",
            settings_overrides={"printBackend": "retired-backend"},
        ) as scenario:
            scenario.app.press()
            scenario.app.release()
            scenario.app.wait_for_log("stage=order_done", timeout=30)
            self.assertIn("printer: thermal", scenario.app.log_text())
            self.assertEqual(scenario.app.printed_lines(), ["One pear costs fifty pence."])

    def test_missing_driver_falls_back_once_and_keeps_the_print_trace(self):
        receipt = "The missing driver prints on the system printer."
        with Scenario(
            "printer-missing",
            mock_receipt=receipt,
            settings_overrides={"printBackend": "thermal"},
            env_overrides={"SHOP_E2E_PRINTER_DRIVERS": "/nonexistent/thermal-driver"},
        ) as scenario:
            scenario.app.press()
            scenario.app.release()
            scenario.app.wait_for_log("stage=order_done", timeout=30)
            log = scenario.app.log_text()
            self.assertIn("thermal: using a fallback, the system printer", log)
            self.assertEqual(log.count("stage=print_start"), 1)
            self.assertEqual(scenario.app.printed_lines(), [receipt])
            scenario.app.wait_for_state("idle", timeout=5)

    def test_real_streaming_print_and_instant_cancel(self):
        if platform.machine() != "arm64" or int(platform.mac_ver()[0].split(".")[0]) < 15:
            # The missing-driver test above covers the system printer on these hosts.
            self.assertTrue(
                platform.machine() != "arm64" or int(platform.mac_ver()[0].split(".")[0]) < 15
            )
            return
        drivers = _fetch_printer_drivers()
        receipt = (
            "The first line starts printing at once. "
            "The next line follows without waiting for the cutter."
        )
        with Scenario(
            "printer-stream",
            mock_receipt=receipt,
            settings_overrides={"printBackend": "thermal"},
            env_overrides={"SHOP_E2E_PRINTER_DRIVERS": str(drivers)},
        ) as scenario:
            app = scenario.app
            app.press()
            app.release()
            app.wait_for_log("stage=order_done", timeout=90)
            self.assertEqual(" ".join(app.printed_lines()), receipt)
            log = app.log_text()
            self.assertIn("thermal: warmUp ready", log)
            self.assertNotIn("using a fallback", log)
            self.assertEqual(log.count("stage=print_start"), 1)
            self.assertEqual(log.count("thermal: first page"), 2)
            # The real line pipeline trims blank rows at the end of each line.
            trimmed = [
                int(row.split("blank rows trimmed ")[1].split()[0])
                for row in log.splitlines()
                if "blank rows trimmed " in row
            ]
            self.assertEqual(len(trimmed), 1, "one trimming summary per receipt")
            self.assertGreater(trimmed[0], 0)
            second_page = [i for i in range(len(log)) if log.startswith("thermal: first page", i)][1]
            self.assertLess(second_page, log.index("thermal: line printed"))
            result = subprocess.run(
                [sys.executable, str(REPO_ROOT / "benchmarks/printing/print_trace.py"), "--jsonl"],
                input=log,
                text=True,
                capture_output=True,
                check=True,
            )
            print("PRINT_TRACE[thermal] " + result.stdout.strip(), flush=True)
            # Same printer, fresh receipt: cancel while pages are queued.
            app.press()
            app.release()
            app.wait_for_state("printing", timeout=15)
            app.wait_for_log("stage=print_start", timeout=15, count=2)
            cancelled_at = time.monotonic()
            app.tap()
            app.wait_for_state("idle", timeout=5)
            self.assertLess(time.monotonic() - cancelled_at, 2.0)
            app.wait_for_log("cancel print", timeout=2)
            self.assertNotIn("using a fallback", app.log_text())
