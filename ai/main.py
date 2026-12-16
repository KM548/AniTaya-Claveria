import hmac
import logging
import os
import threading
import warnings
from contextlib import asynccontextmanager
from io import BytesIO
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from PIL import Image

MODEL_ID = "ixrbhii/maize-disease-convnext"
load_dotenv(Path(__file__).resolve().parents[1] / ".env")
MAX_IMAGE_BYTES = 450 * 1024
MIN_CONFIDENCE = 0.45
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}
SERVICE_TOKEN = os.getenv("CROP_ANALYSIS_SERVICE_TOKEN", "")

logger = logging.getLogger("anitaya.crop_analysis")
model: Any = None
transform: Any = None
labels: list[str] = []
torch: Any = None
prediction_lock = threading.Lock()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global labels, model, torch, transform

    try:
        import timm
        import torch as torch_module
        from timm.data import create_transform, resolve_data_config

        model = timm.create_model(
            f"hf-hub:{MODEL_ID}",
            pretrained=True,
        ).eval()
        transform_config = resolve_data_config({}, model=model)
        transform = create_transform(**transform_config)
        model_labels = model.pretrained_cfg.get("label_names")
        if not isinstance(model_labels, list) or len(model_labels) != 11:
            raise RuntimeError("The maize model does not expose its expected 11 class labels.")
        labels = [str(label) for label in model_labels]
        torch = torch_module
        logger.info("Loaded %s with %d class labels.", MODEL_ID, len(labels))
    except Exception as error:
        logger.exception("Could not load the Hugging Face maize disease model.")
        raise RuntimeError(
            "Crop analysis model initialization failed. Check the network and AI dependencies."
        ) from error

    yield


app = FastAPI(title="AniTaya Crop Analysis", lifespan=lifespan)


DISEASE_GUIDANCE = {
    "Common Rust": {
        "cause": "A fungal disease (Puccinia sorghi); spores spread on air currents, and humid weather can favor infection.",
        "treatment": "There is no way to remove existing rust lesions. Photograph and monitor affected leaves. If disease is spreading or damaging the crop, ask a local agriculture technician whether a locally registered treatment is appropriate.",
        "prevention": "Choose locally recommended resistant corn varieties and scout fields regularly, especially during humid weather.",
    },
    "Fall Armyworm": {
        "cause": "Caterpillar larvae (Spodoptera frugiperda) feed on leaves and often hide in the plant whorl.",
        "treatment": "Inspect several plants and look for live larvae and fresh feeding. Ask a local agriculture technician about integrated pest management and locally registered controls before treating.",
        "prevention": "Scout early and often, keep field records, and use locally recommended varieties and integrated pest-management practices.",
    },
    "Grasshopper Damage": {
        "cause": "Leaf chewing by grasshoppers; this is insect damage, not a plant infection.",
        "treatment": "Check how widespread the feeding is and whether insects are still present. Seek local advice before using any insecticide; avoid treating from a photo alone.",
        "prevention": "Scout field edges and young plants, maintain crop vigor, and use locally recommended integrated pest-management practices.",
    },
    "Gray Leaf Spot": {
        "cause": "A fungal disease (Cercospora zeae-maydis) that can survive in corn residue; warm, humid conditions favor spread.",
        "treatment": "Existing lesions cannot be cured. Monitor spread and consult a local agriculture technician if symptoms are increasing; only consider a locally registered fungicide on their advice.",
        "prevention": "Use locally recommended resistant varieties, rotate crops where practical, and manage infected crop residue to reduce carryover.",
    },
    "Healthy": {
        "cause": "The photo did not show a strong pattern matching a modeled maize disease or pest. This does not rule out early or other problems.",
        "treatment": "No treatment is indicated by this image alone. Continue scouting and ask an agriculture technician if the plant shows other symptoms.",
        "prevention": "Use healthy seed and locally recommended varieties, keep field records, and inspect plants regularly.",
    },
    "Holcus Leaf Spot": {
        "cause": "Holcus leaf spot is associated with the bacterium Pseudomonas syringae. Similar-looking spots can have other causes, so confirm the diagnosis locally.",
        "treatment": "There is no treatment recommendation from an image-only result. Avoid handling plants while wet and ask an agriculture technician to confirm the cause before applying any product.",
        "prevention": "Use clean seed, avoid unnecessary leaf injury, and clean tools between affected areas.",
    },
    "Leaf Beetle": {
        "cause": "The image may show beetle feeding, but the model does not identify the beetle species; this is not enough to determine the pest or its risk.",
        "treatment": "Inspect plants for beetles and fresh feeding, then have the pest identified locally. Use control measures only if recommended for the identified pest.",
        "prevention": "Scout plants and field edges regularly and preserve beneficial insects by avoiding unnecessary pesticide use.",
    },
    "Lethal Necrosis": {
        "cause": "The model label may indicate maize lethal necrosis, a serious virus disease caused by a mixed infection. An image cannot confirm it.",
        "treatment": "There is no curative treatment for a virus. Photograph affected plants and contact the Claveria Municipal Agriculture Office promptly for confirmation and local guidance.",
        "prevention": "Use clean, locally recommended seed; control volunteer corn and grass hosts; and follow local advice on resistant varieties and insect-vector management.",
    },
    "Streak Virus": {
        "cause": "Maize streak is a viral disease spread by leafhoppers. Similar leaf patterns can have other causes.",
        "treatment": "Viruses cannot be cured with sprays. Ask a local agriculture technician to confirm the diagnosis and advise whether affected plants should be removed.",
        "prevention": "Use locally recommended resistant varieties, remove volunteer corn, and scout for leafhoppers with local extension guidance.",
    },
    "Northern Leaf Blight": {
        "cause": "A fungal disease (Setosphaeria turcica) that can survive in corn residue; wind and splashing water spread spores.",
        "treatment": "Existing lesions cannot be cured. Monitor whether symptoms are spreading and ask a local agriculture technician whether any locally registered treatment is appropriate.",
        "prevention": "Choose locally recommended resistant varieties, rotate crops where practical, and manage infected crop residue.",
    },
    "Smut": {
        "cause": "Common smut is a fungal disease (Ustilago maydis) that forms swollen galls, often after plant injury.",
        "treatment": "A gall cannot be cured once it forms. Avoid breaking open galls; ask a local agriculture technician how to handle affected plants and residue safely.",
        "prevention": "Avoid mechanical and herbicide injury, use balanced soil fertility, and select locally recommended varieties.",
    },
}


def recommendations_for(disease: str) -> dict[str, str]:
    return DISEASE_GUIDANCE.get(disease, {
        "cause": "The model returned a condition that is not in AniTaya's guidance list. The cause is not confirmed.",
        "treatment": "Do not apply a treatment based only on this image result. Ask a local agriculture technician to identify the problem.",
        "prevention": "Continue regular field scouting and use healthy seed and locally recommended varieties.",
    })


def build_analysis_result(scores: list[float], class_labels: list[str]) -> dict[str, Any]:
    if len(scores) != len(class_labels) or not scores:
        raise ValueError("The model returned an invalid number of class scores.")
    if any(not isinstance(score, (int, float)) or not 0 <= score <= 1 for score in scores):
        raise ValueError("The model returned an invalid confidence score.")

    ranked = sorted(enumerate(scores), key=lambda item: item[1], reverse=True)
    matches = [
        {
            "disease": class_labels[index],
            "confidence": round(float(score) * 100, 2),
        }
        for index, score in ranked[:3]
    ]
    best = matches[0]
    if best["confidence"] < MIN_CONFIDENCE * 100:
        guidance = {
            "cause": "The image is not clear enough for a reliable cause estimate.",
            "treatment": "Do not apply a treatment based on this uncertain result. Ask a local agriculture technician if symptoms persist.",
            "prevention": "Retake an in-focus photo of one leaf in daylight and continue checking nearby plants.",
        }
        return {
            "status": "uncertain",
            "disease": None,
            "confidence": best["confidence"],
            "message": "The image is unclear to the model. Try a close, well-lit photo of one corn leaf.",
            **guidance,
            "recommendation": "Retake a clear photo and confirm persistent symptoms with a local agriculture technician.",
            "alternatives": [],
        }

    guidance = recommendations_for(best["disease"])
    return {
        "status": "success",
        "disease": best["disease"],
        "confidence": best["confidence"],
        "message": None,
        **guidance,
        "recommendation": "Confirm the model estimate locally before choosing a treatment.",
        "alternatives": matches[1:],
    }


def classify_image(image: Image.Image) -> dict[str, Any]:
    with prediction_lock, torch.inference_mode():
        image_tensor = transform(image).unsqueeze(0)
        probabilities = model(image_tensor).softmax(-1)[0].tolist()
    return build_analysis_result(probabilities, labels)


def authorize_service_call(authorization: str | None) -> None:
    if SERVICE_TOKEN and not hmac.compare_digest(authorization or "", f"Bearer {SERVICE_TOKEN}"):
        raise HTTPException(status_code=401, detail="Invalid AI service credentials.")


@app.get("/health")
async def health(authorization: str | None = Header(default=None)) -> dict[str, str]:
    authorize_service_call(authorization)
    if model is None or transform is None:
        raise HTTPException(status_code=503, detail="The crop analysis model is not ready.")
    return {"status": "ready", "model": MODEL_ID}


@app.post("/analyze")
async def analyze(
    image: UploadFile = File(...),
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    authorize_service_call(authorization)
    if image.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(status_code=415, detail="Upload a JPEG, PNG, or WebP corn leaf photo.")

    image_data = await image.read(MAX_IMAGE_BYTES + 1)
    if not image_data or len(image_data) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="The photo must be no larger than 450 KB.")
    if model is None or transform is None:
        raise HTTPException(status_code=503, detail="The crop analysis model is not ready.")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(image_data)) as uploaded:
                if uploaded.width * uploaded.height > 20_000_000:
                    raise HTTPException(status_code=413, detail="The image dimensions are too large.")
                leaf = uploaded.convert("RGB")
    except HTTPException:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise HTTPException(status_code=413, detail="The image dimensions are too large.")
    except (OSError, ValueError):
        raise HTTPException(status_code=400, detail="The uploaded file is not a valid image.")

    return await run_in_threadpool(classify_image, leaf)
