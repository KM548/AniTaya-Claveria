import "dotenv/config";
import { MongoClient } from "mongodb";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = path.join(root, "data", "mongodb-export");
const outputPath = path.join(outputDirectory, "crop_analysis_history.json");
const manifestPath = path.join(outputDirectory, "manifest.json");
const uri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DB_NAME;

if (!uri) throw new Error("MONGODB_URI is required.");
if (!databaseName) throw new Error("MONGODB_DB_NAME is required.");

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });

try {
  await client.connect();
  const database = client.db(databaseName);
  const historyNames = ["crop analysis history", "crop_analysis_history"];
  const existingNames = (await database.listCollections({}, { nameOnly: true }).toArray())
    .map((collection) => collection.name);
  const existingHistoryNames = existingNames.filter((name) => historyNames.includes(name));
  if (existingHistoryNames.length > 1) {
    throw new Error("Both crop analysis history collections exist. Merge or remove the duplicate before exporting.");
  }
  const documents = existingHistoryNames.length
    ? await database.collection(existingHistoryNames[0]).find({}).toArray()
    : [];
  const { EJSON } = await import("bson");
  const serialized = documents.map((document) => JSON.parse(EJSON.stringify(document)));

  mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(serialized, null, 2)}\n`, "utf8");

  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const entry = manifest.collections?.find(
      (item) => item.collection === "crop_analysis_history",
    );
    if (entry) {
      entry.documents = documents.length;
      entry.exportedAt = new Date().toISOString();
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    }
  } catch (error) {
    console.warn("Could not update the MongoDB export manifest.", error.message);
  }

  console.log(`Exported ${documents.length} crop analysis record(s) to ${path.relative(root, outputPath)}.`);
  console.log("The export contains private farmer photos and analysis results; secure it accordingly.");
} finally {
  await client.close();
}
