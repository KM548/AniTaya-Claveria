import unittest
from unittest.mock import patch

from fastapi import HTTPException

from ai.main import authorize_service_call, build_analysis_result


class AnalysisResultTests(unittest.TestCase):
    def test_confident_prediction_includes_recommendation_and_alternatives(self):
        labels = ["Common Rust", "Healthy", "Gray Leaf Spot", "Other"]
        result = build_analysis_result([0.71, 0.18, 0.08, 0.03], labels)

        self.assertEqual(result["status"], "success")
        self.assertEqual(result["disease"], "Common Rust")
        self.assertEqual(result["confidence"], 71.0)
        self.assertTrue(result["recommendation"])
        self.assertIn("Puccinia sorghi", result["cause"])
        self.assertTrue(result["treatment"])
        self.assertTrue(result["prevention"])
        self.assertEqual(result["alternatives"][0]["disease"], "Healthy")

    def test_low_confidence_returns_uncertain_without_disease_label(self):
        result = build_analysis_result([0.449, 0.25, 0.2, 0.101], ["Rust", "Healthy", "Blight", "Smut"])

        self.assertEqual(result["status"], "uncertain")
        self.assertIsNone(result["disease"])
        self.assertEqual(result["confidence"], 44.9)
        self.assertEqual(result["alternatives"], [])
        self.assertIn("not clear enough", result["cause"])
        self.assertIn("Do not apply", result["treatment"])

    def test_confidence_threshold_is_inclusive(self):
        result = build_analysis_result([0.45, 0.3, 0.15, 0.1], ["Rust", "Healthy", "Blight", "Smut"])

        self.assertEqual(result["status"], "success")

    def test_conditions_outside_the_four_prototype_targets_keep_their_label(self):
        result = build_analysis_result(
            [0.71, 0.19, 0.1],
            ["Smut", "Healthy", "Common Rust"],
        )

        self.assertEqual(result["status"], "success")
        self.assertEqual(result["disease"], "Smut")
        self.assertIn("Ustilago maydis", result["cause"])
        self.assertIn("gall", result["treatment"])
        self.assertTrue(result["prevention"])

    def test_insect_class_advice_does_not_mislabel_pest_as_infection(self):
        result = build_analysis_result(
            [0.8, 0.12, 0.08],
            ["Fall Armyworm", "Healthy", "Common Rust"],
        )

        self.assertEqual(result["status"], "success")
        self.assertIn("Caterpillar larvae", result["cause"])
        self.assertIn("integrated pest management", result["treatment"])

    def test_rejects_mismatched_labels_or_invalid_scores(self):
        with self.assertRaises(ValueError):
            build_analysis_result([0.8], ["Rust", "Healthy"])
        with self.assertRaises(ValueError):
            build_analysis_result([1.2], ["Rust"])

    def test_service_token_is_required_when_configured(self):
        with patch("ai.main.SERVICE_TOKEN", "service-secret"):
            with self.assertRaises(HTTPException) as error:
                authorize_service_call(None)
            self.assertEqual(error.exception.status_code, 401)
            authorize_service_call("Bearer service-secret")

if __name__ == "__main__":
    unittest.main()
