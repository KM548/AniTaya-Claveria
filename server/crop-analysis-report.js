export function buildCommunityAnalysisReport(analysis) {
  const symptoms = [
    "AniTaya AI crop analysis estimate (not a confirmed diagnosis).",
    `Predicted condition: ${analysis.disease}.`,
    `Model confidence: ${analysis.confidence}%.`,
    `Possible cause: ${analysis.cause}`,
    `What to do: ${analysis.treatment}`,
    `How to reduce risk: ${analysis.prevention}`,
  ].join("\n");
  if (symptoms.length > 2400) {
    throw new RangeError("The analysis details are too long to share as a community report.");
  }
  return {
    symptoms,
    diagnosis: analysis.disease,
    recommendation: [
      `Possible cause: ${analysis.cause}`,
      `What to do: ${analysis.treatment}`,
      `How to reduce risk: ${analysis.prevention}`,
      "AI estimate only; have a local agriculture technician confirm before treatment.",
    ].join("\n"),
  };
}
