import unittest
from run import manifest

class TestFixture(unittest.TestCase):
    def test_expected_parts_and_negative(self):
        self.assertEqual(manifest()["physical_parts"],4)

if __name__ == "__main__":
    unittest.main()
