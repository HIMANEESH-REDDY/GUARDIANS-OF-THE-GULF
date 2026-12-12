import unittest
from unittest.mock import patch
from research_lab.model3_status import model3_status

class Model3StatusTest(unittest.TestCase):
    def test_unavailable(self):
        with patch("research_lab.model3_status.find_spec", return_value=None):
            s = model3_status()
        self.assertFalse(s["dependency_discoverable"])
        self.assertFalse(s["prediction_enabled"])
        self.assertFalse(s["trained_weights_available"])

    def test_dependency_is_not_a_checkpoint(self):
        with patch("research_lab.model3_status.find_spec", return_value=object()):
            s = model3_status()
        self.assertTrue(s["dependency_discoverable"])
        self.assertFalse(s["prediction_enabled"])
        self.assertFalse(s["trained_weights_available"])
