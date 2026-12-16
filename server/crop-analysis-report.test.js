import assert from "node:assert/strict";
import test from "node:test";
import { buildCommunityAnalysisReport } from "./crop-analysis-report.js";

test("community report includes predicted condition, confidence, cause, action, and prevention", () => {
  const report = buildCommunityAnalysisReport({
    disease: "Common Rust",
    confidence: 83.5,
    cause: "Fungal disease.",
    treatment: "Monitor and ask local agriculture staff.",
    prevention: "Use resistant varieties.",
  });

  assert.equal(report.diagnosis, "Common Rust");
  assert.match(report.symptoms, /Predicted condition: Common Rust/);
  assert.match(report.symptoms, /Model confidence: 83\.5%/);
  assert.match(report.symptoms, /Possible cause: Fungal disease\./);
  assert.match(report.symptoms, /What to do: Monitor/);
  assert.match(report.symptoms, /How to reduce risk: Use resistant varieties\./);
  assert.match(report.recommendation, /local agriculture technician/);
});

test("community report rejects text that exceeds the report field limit", () => {
  assert.throws(
    () => buildCommunityAnalysisReport({
      disease: "Smut",
      confidence: 80,
      cause: "c".repeat(1500),
      treatment: "t".repeat(1500),
      prevention: "p".repeat(1500),
    }),
    RangeError,
  );
});

