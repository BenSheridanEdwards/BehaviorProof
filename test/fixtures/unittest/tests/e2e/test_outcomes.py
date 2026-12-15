import unittest

class OutcomeTests(unittest.TestCase):
    def test_reads_outcomes(self):
        app.tap()
        self.assertEqual([(p["item"], p["from"], p["to"]) for p in printed], list(finditer(pattern, text)))
        self.assertEqual(app.surfaces()[-1]["error"], "Barcode scanning in ShopApp is " "paused for now.")
        self.assertEqual(app.surfaces()[-1]["reply"], "")
        self.assertNotIn("ShopApp", app.log_text())
        self.assertNotIn("Bad", app.spoken_lines())
        text = app.field_text()
        self.assertEqual(text.count("x"), 1)
        self.assertTrue(all(p["from"] >= 0 for p in printed))
        self.assertEqual([p[key] for p in printed], sorted(p[key] for p in printed))
        app.wait_for_quiet_log()
        app.wait_for_state(desired_state)
        self.assertTrue(app.log_text())
        self.assertTrue(app.spoken_lines())
        self.assertIsNotNone(app.spoken_lines())
        self.assertNotEqual(app.states(), [])
        self.assertAlmostEqual(app.states(), expected_states)
        self.assertRegex(app.spoken_lines(), "Hello")
        self.assertNotRegex(app.spoken_lines(), "Bad")
        self.assertLess(len(events), len(expected_events))
