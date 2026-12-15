import json
import unittest
from shop_e2e import Scenario

class PaymentProviderTests(unittest.TestCase):
    def check_provider(self, scenario_name, cardpay_chosen, cardpay_ready, receipt, checkout_line):
        settings = {"expressCheckoutEnabled": "<true/>"}
        if cardpay_chosen:
            settings["paymentProvider"] = "cardpay"
        env = {"SHOP_E2E_PAYMENT_TARGET": "sandbox"}
        if cardpay_ready:
            env["SHOP_E2E_CARDPAY_RECEIPT"] = "paid by cardpay at the corner shop"
        with Scenario(scenario_name, fake_receipt="paid by wallet at the corner shop",
                      env_overrides=env, settings_overrides=settings) as scenario:
            app = scenario.app
            basket = app.home / "Library/Application Support/ShopApp/basket.json"
            basket.parent.mkdir(parents=True, exist_ok=True)
            basket.write_text(json.dumps({"version": 3, "items": [{
                "name": "Green apples", "count": 2, "aisle": [],
                "stock": "in stock", "added": "shopper"}]}))
            app.relaunch()
            app.set_field("")
            app.press()
            app.wait_for_state("paying")
            if cardpay_chosen and cardpay_ready:
                app.wait_for_log("cardpay provider ready")
            app.release()
            app.wait_for_log("payment taken", timeout=15)
            self.assertEqual(app.field_text(), receipt)
            self.assertIn(checkout_line, app.log_text())
            if not cardpay_chosen:
                self.assertNotIn("provider=cardpay", app.log_text())
    def test_choosing_cardpay_in_settings_charges_through_cardpay(self):
        self.check_provider("provider-cardpay", True, True, "paid by cardpay at the corner shop",
                            "checkout provider=cardpay fallback=none")
    def test_plain_wallet_checkout_skips_cardpay(self):
        self.check_provider("provider-wallet", False, True, "paid by wallet at the corner shop",
                            "checkout provider=wallet fallback=none")
    def test_cardpay_outage_hands_payment_to_wallet(self):
        self.check_provider("provider-unavailable", True, False, "paid by wallet at the corner shop",
                            "checkout provider=wallet fallback=not-ready")
