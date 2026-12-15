"""Recent orders fill the next basket without keeping card details on disk."""
import unittest
from test_favourites import favourites_scenario, place_order, FIXED_BASKET, SAVED


class OrderHistoryTests(unittest.TestCase):
    def test_reorder_from_a_recent_order_fills_the_next_basket(self):
        with favourites_scenario("history-reorder", 8) as scenario:
            app = scenario.app
            place_order(app, 1)
            app.reorder_from_history(0, FIXED_BASKET)
            app.wait_for_saved_list([SAVED])
            place_order(app, 2)
            self.assertEqual(app.field_text(), FIXED_BASKET)
            app.wait_for_log("order history reorder: learned")
            for word in ("Visa", "4242", "expiry", "CVC", "billing"):
                self.assertNotIn(word, app.log_text())
            saved = (app.home / "Library/Application Support/ShopApp/favourites.json").read_text()
            self.assertNotIn("Visa", saved)
            self.assertNotIn("CVC", saved)

    def test_history_is_cleared_on_relaunch(self):
        self.check_emptied("history-relaunch", restart=True)

    def test_signing_out_clears_history(self):
        self.check_emptied("history-signed-out", restart=False)

    def test_browsing_as_a_guest_does_not_record_history(self):
        with favourites_scenario("history-guest", 8) as scenario:
            app = scenario.app
            app.sign_out()
            app._send("guest-browse")
            app.wait_for_state("browsing")
            app.release()
            app.wait_for_log("guest basket kept on this device")
            app.wait_for_state("idle")
            app.reorder_from_history(0, FIXED_BASKET)
            app.wait_for_log("order history reorder: no-entry")
            self.assertEqual(app.saved_list(), [])

    def check_emptied(self, name, restart):
        with favourites_scenario(name, 8) as scenario:
            app = scenario.app
            place_order(app, 1)
            if restart:
                app.relaunch()
            else:
                app.sign_out()
            app.reorder_from_history(0, FIXED_BASKET)
            app.wait_for_log("order history reorder: no-entry")
            self.assertEqual(app.saved_list(), [])
