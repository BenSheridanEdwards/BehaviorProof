import unittest
from helpers import ImportedCase

class ShelfItemAssertions(unittest.TestCase):
    def _read(self):
        app.tap()
        self.assertEqual(app.field_text(), "hello")

    def test_reads_inherited_text(self):
        self._read()

class SavedShelfTests(ShelfItemAssertions):
    pass

class BorrowedShelfTests(SavedShelfTests):
    pass

class OverrideTests(BorrowedShelfTests):
    def test_reads_inherited_text(self):
        """Overrides inherited text."""
        self._read()

class ImportedTests(ImportedCase):
    def test_imported(self):
        app.tap()

class CycleTests(CycleBase):
    def test_cycle(self):
        app.tap()

class CycleBase(CycleTests):
    pass
