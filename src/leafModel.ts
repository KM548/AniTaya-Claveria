import type * as TensorFlow from "@tensorflow/tfjs";

const MODEL_DIRECTORY = "/models/leaf-disease";
const MODEL_INFO_URL = `${MODEL_DIRECTORY}/model-info.json`;
const MODEL_JSON_URL = `${MODEL_DIRECTORY}/model.json`;

export type LeafDiagnosis = {
  disease: string;
  confidence: number;
  prevention: string;
  alternatives: { label: string; confidence: number }[];
};

export type LeafModelInfo = {
  available: boolean;
  version?: string;
  architecture?: string;
  imageSize?: number;
  classes?: string[];
  validationAccuracy?: number;
};

type ModelBundle = {
  tf: typeof TensorFlow;
  model: TensorFlow.LayersModel;
  classes: string[];
};

let modelPromise: Promise<ModelBundle> | null = null;

export async function checkLeafModel(): Promise<LeafModelInfo | null> {
  const infoResponse = await fetch(MODEL_INFO_URL, { cache: "no-cache" });
  if (!infoResponse.ok) {
    if (infoResponse.status === 404) return null;
    throw new Error(`Could not check the on-device model (${infoResponse.status}).`);
  }
  const info = await infoResponse.json() as LeafModelInfo;
  if (!info.available) return null;
  if (!Array.isArray(info.classes) || !info.classes.length) {
    throw new Error("The on-device model metadata is incomplete.");
  }
  const modelResponse = await fetch(MODEL_JSON_URL, { method: "HEAD", cache: "no-cache" });
  if (!modelResponse.ok || !modelResponse.headers.get("content-type")?.includes("json")) {
    throw new Error("The on-device model files are incomplete. Reinstall the exported model bundle.");
  }
  return info;
}

async function loadModel(): Promise<ModelBundle> {
  const infoResponse = await fetch(MODEL_INFO_URL, { cache: "no-cache" });
  if (!infoResponse.ok) throw new Error("The on-device model metadata could not be loaded.");
  const info = await infoResponse.json() as LeafModelInfo;
  if (!info.available || !Array.isArray(info.classes) || !info.classes.length) {
    throw new Error("The on-device model is not installed.");
  }
  const tf = await import("@tensorflow/tfjs");
  await tf.ready();
  const model = await tf.loadLayersModel(MODEL_JSON_URL);
  const shape = model.inputs[0]?.shape;
  if (shape?.length !== 4 || shape[1] !== 224 || shape[2] !== 224 || shape[3] !== 3 ||
      model.outputs[0]?.shape[model.outputs[0].shape.length - 1] !== info.classes.length) {
    model.dispose();
    throw new Error("The installed model has an unsupported input or class layout.");
  }
  return { tf, model, classes: info.classes };
}

async function getModel(): Promise<ModelBundle> {
  if (!modelPromise) modelPromise = loadModel();
  try {
    return await modelPromise;
  } catch (error) {
    modelPromise = null;
    throw error;
  }
}

function classMatchesCrop(className: string, crop: string): boolean {
  const plant = className.split("___", 1)[0].toLowerCase();
  if (crop === "Other") return true;
  if (crop === "Corn") return plant.startsWith("corn");
  if (crop === "Vegetables") return ["tomato", "potato", "pepper", "squash"].some((name) => plant.startsWith(name));
  return false;
}

function displayLabel(label: string): string {
  return label.split("___").map((part) => part.replace(/_/g, " ").trim()).join(" — ");
}

function preventionFor(label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes("healthy")) {
    return "The model matched a healthy-looking leaf class. Continue regular field checks; a photo cannot rule out early or non-leaf problems.";
  }
  if (/virus|mosaic|curl/.test(lower)) {
    return "Isolate visibly affected plants where practical, remove badly affected material safely, clean tools between plants, and ask a local agriculture technician to confirm the cause and any vector-management steps.";
  }
  if (/bacterial/.test(lower)) {
    return "Avoid handling plants while wet, clean tools between plants, remove severely affected debris, and seek local confirmation before applying any treatment.";
  }
  if (/blight|mildew|mold|mould|rust|spot|scab|rot|fung/.test(lower)) {
    return "Remove badly affected leaves and crop debris where practical, improve spacing and airflow, avoid unnecessary overhead watering, and ask a local agriculture technician to confirm whether a treatment is appropriate.";
  }
  return "Inspect nearby plants, remove severely affected debris where practical, keep tools clean, and ask the Municipal Agriculture Office or an agriculture technician to confirm the cause before treating the crop.";
}

export async function analyzeLeafLocally(photo: string, crop: string): Promise<LeafDiagnosis> {
  const bundle = await getModel();
  const candidateIndexes = bundle.classes
    .map((label, index) => ({ label, index }))
    .filter(({ label }) => classMatchesCrop(label, crop));
  if (!candidateIndexes.length) {
    if (crop === "Other") throw new Error("The installed model does not include any class labels.");
    throw new Error("This PlantVillage model has no classes for the selected crop. It currently supports corn, vegetables (tomato, potato, pepper, and squash), or Other.");
  }

  const image = new Image();
  image.src = photo;
  await image.decode();

  let input: TensorFlow.Tensor4D | null = null;
  let output: TensorFlow.Tensor | null = null;
  try {
    const tensor = bundle.tf.tidy(() => bundle.tf.browser.fromPixels(image)
      .resizeBilinear([224, 224])
      .toFloat()
      .expandDims(0)) as TensorFlow.Tensor4D;
    input = tensor;
    const prediction = bundle.model.predict(tensor);
    output = Array.isArray(prediction) ? prediction[0] : prediction;
    const values = await output.data();
    const matches = candidateIndexes.map(({ label, index }) => ({
      label,
      confidence: Math.max(0, Math.min(1, Number(values[index] ?? 0))),
    })).sort((a, b) => b.confidence - a.confidence).slice(0, 3);
    if (!matches.length) throw new Error("The on-device model returned no crop matches.");
    return {
      disease: displayLabel(matches[0].label),
      confidence: matches[0].confidence,
      prevention: preventionFor(matches[0].label),
      alternatives: matches.slice(1).map((match) => ({
        label: displayLabel(match.label),
        confidence: match.confidence,
      })),
    };
  } finally {
    input?.dispose();
    output?.dispose();
  }
}
