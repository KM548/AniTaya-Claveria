#!/usr/bin/env python3
"""Train a PlantVillage MobileNetV2 classifier and export a TensorFlow.js bundle."""

import argparse
import json
import zipfile
from pathlib import Path

import tensorflow as tf
import tensorflow_datasets as tfds
import tensorflowjs as tfjs


IMAGE_SIZE = 224
DATASET = "plant_village:1.0.2"


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=Path("leaf-disease-export"))
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--batch-size", type=int, default=32)
    return parser.parse_args()


def main():
    args = parse_args()
    if args.epochs < 1 or args.batch_size < 1:
        raise SystemExit("--epochs and --batch-size must be positive integers.")

    tf.keras.utils.set_random_seed(42)
    (training, validation), dataset_info = tfds.load(
        DATASET,
        split=["train[:80%]", "train[80%:]"],
        as_supervised=True,
        with_info=True,
    )
    class_names = dataset_info.features["label"].names
    if not class_names:
        raise RuntimeError("The PlantVillage dataset did not provide class names.")

    def resize(image, label):
        image = tf.image.resize(image, [IMAGE_SIZE, IMAGE_SIZE], antialias=True)
        return image, label

    def augment(image, label):
        return tf.image.random_flip_left_right(image), label

    training = (
        training.shuffle(2048, seed=42, reshuffle_each_iteration=True)
        .map(resize, num_parallel_calls=tf.data.AUTOTUNE)
        .map(augment, num_parallel_calls=tf.data.AUTOTUNE)
        .batch(args.batch_size)
        .prefetch(tf.data.AUTOTUNE)
    )
    validation = (
        validation.map(resize, num_parallel_calls=tf.data.AUTOTUNE)
        .batch(args.batch_size)
        .prefetch(tf.data.AUTOTUNE)
    )

    base = tf.keras.applications.MobileNetV2(
        input_shape=(IMAGE_SIZE, IMAGE_SIZE, 3),
        include_top=False,
        weights="imagenet",
    )
    base.trainable = False

    inputs = tf.keras.Input(shape=(IMAGE_SIZE, IMAGE_SIZE, 3), name="leaf_image")
    scaled = tf.keras.layers.Rescaling(scale=1 / 127.5, offset=-1)(inputs)
    features = base(scaled, training=False)
    features = tf.keras.layers.GlobalAveragePooling2D()(features)
    features = tf.keras.layers.Dropout(0.2)(features)
    outputs = tf.keras.layers.Dense(len(class_names), activation="softmax", name="class_probabilities")(features)
    model = tf.keras.Model(inputs, outputs, name="plantvillage_mobilenetv2")
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=1e-3),
        loss="sparse_categorical_crossentropy",
        metrics=["accuracy"],
    )
    model.fit(
        training,
        validation_data=validation,
        epochs=args.epochs,
        callbacks=[
            tf.keras.callbacks.EarlyStopping(
                monitor="val_accuracy",
                patience=2,
                restore_best_weights=True,
            )
        ],
    )
    metrics = model.evaluate(validation, return_dict=True, verbose=0)

    args.output_dir.mkdir(parents=True, exist_ok=True)
    tfjs.converters.save_keras_model(model, str(args.output_dir))
    model_info = {
        "available": True,
        "version": "plantvillage-mobilenetv2-v1",
        "architecture": "MobileNetV2",
        "imageSize": IMAGE_SIZE,
        "dataset": DATASET,
        "classes": class_names,
        "validationAccuracy": float(metrics["accuracy"]),
        "preprocessing": "RGB pixels resized to 224x224 and scaled from 0-255 to -1..1 by the model.",
    }
    (args.output_dir / "model-info.json").write_text(
        json.dumps(model_info, indent=2) + "\n",
        encoding="utf-8",
    )

    bundle_path = args.output_dir.with_suffix(".zip")
    with zipfile.ZipFile(bundle_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(args.output_dir.rglob("*")):
            if path.is_file():
                archive.write(path, path.relative_to(args.output_dir))
    print(f"Validation accuracy: {metrics['accuracy']:.4f}")
    print(f"TensorFlow.js model bundle: {bundle_path.resolve()}")
    print("Copy the bundle contents to public/models/leaf-disease/ to enable in-browser inference.")


if __name__ == "__main__":
    main()
