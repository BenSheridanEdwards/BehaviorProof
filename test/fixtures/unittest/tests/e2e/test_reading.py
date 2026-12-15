"""Shop journeys. Capture reads this file and never runs it."""
import unittest
from shop_e2e import Scenario


def check_out(driver):
    driver._send("basket-open")
    driver.wait_for_state("checking out")
    driver._send("basket-pay")


class ScanToAddTests(unittest.TestCase):
    """Adding items through the shop app."""

    def _run(self, driver):
        check_out(driver)
        driver.wait_for_log("Card reader changed - payment stopped.")

    def test_scan_adds_item_under_camera(self):
        with Scenario("scan-to-add", shelf_fixture=SHELF_FIXTURE,
                      settings_overrides={"quickScanEnabled": "<true/>"}) as scenario:
            app = scenario.app
            app.tap()
            app.wait_for_state("adding", timeout=60)
            receipt = " ".join(app.receipt_lines())
            self.assertIn("two green apples", receipt)
            self.assertEqual(scenario.mock.requests(), [])

    async def test_checkout_finishes(self):
        """Checkout finishes and shows the paid total.

        This second line is not the title.
        """
        with native_scenario("checkout") as scenario:
            client = scenario.app
            self._run(client)
            client.set_field("SAVE10")
            self.assertEqual(client.field_text(), "SAVE10")

    @unittest.skip("flaky on CI")
    def test_skipped(self):
        self.app.press("scan")
        self.assertTrue(self.app.receipt_lines())
