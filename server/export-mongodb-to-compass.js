import "dotenv/config";
import { MongoClient } from "mongodb";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./db.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputPath = path.resolve(root, process.argv[2] || "./data/mongodb-export");
const uri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DB_NAME;

if (!uri) throw new Error("MONGODB_URI is required.");
if (!databaseName) throw new Error("MONGODB_DB_NAME is required.");

const normalizeName = (value) => value.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
const singularize = (value) => value.endsWith("ies")
  ? `${value.slice(0, -3)}y`
  : value.endsWith("s") && !value.endsWith("ss")
    ? value.slice(0, -1)
    : value;

const tables = db.prepare(`
  SELECT name FROM sqlite_master
  WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
  ORDER BY name
`).all();

mkdirSync(outputPath, { recursive: true });
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });

try {
  await client.connect();
  const database = client.db(databaseName);
  const existingNames = (await database.listCollections({}, { nameOnly: true }).toArray())
    .map((collection) => collection.name)
    .filter((name) => name !== "_anitaya_locks");
  const namesByNormalized = new Map(existingNames.map((name) => [normalizeName(name), name]));
  const manifest = [];

  for (const { name, optional = false } of [
    ...tables,
    { name: "crop_analysis_history", optional: true },
  ]) {
    const normalized = normalizeName(name);
    const singular = singularize(normalized);
    const match = namesByNormalized.get(normalized) ||
      existingNames.find((candidate) => singularize(normalizeName(candidate)) === singular);
    if (!match && !optional) {
      throw new Error(`MongoDB database is missing application collection "${name}".`);
    }

    const documents = match
      ? await database.collection(match).find({}).toArray()
      : [];
    const ejson = await import("bson");
    const serialized = documents.map((document) => JSON.parse(ejson.EJSON.stringify(document)));
    writeFileSync(
      path.join(outputPath, `${name}.json`),
      `${JSON.stringify(serialized, null, 2)}\n`,
      { encoding: "utf8", flag: "w" },
    );
    manifest.push({ collection: name, file: `${name}.json`, documents: documents.length });
  }

  writeFileSync(path.join(outputPath, "manifest.json"), `${JSON.stringify({
    source: `mongodb://${databaseName}`,
    database: databaseName,
    generatedAt: new Date().toISOString(),
    collections: manifest,
  }, null, 2)}\n`, { encoding: "utf8", flag: "w" });

  console.log(`Exported ${manifest.length} live MongoDB collections to ${path.relative(root, outputPath)}.`);
  console.log("These files contain sensitive account and session data. Store and transfer them securely.");
} finally {
  await client.close();
}
