import { DatabaseSync } from "node:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const force = args.includes("--force");
const positionalArgs = args.filter((arg) => arg !== "--force");
const sourcePath = path.resolve(root, positionalArgs[0] || "./data/weather.sqlite");
const outputPath = path.resolve(root, positionalArgs[1] || "./data/mongodb-export");

if (sourcePath === outputPath || outputPath.startsWith(`${sourcePath}${path.sep}`)) {
  throw new Error("Export destination must not be the SQLite database or a child of it.");
}

const db = new DatabaseSync(sourcePath, { readOnly: true });
const tables = db.prepare(`
  SELECT name FROM sqlite_master
  WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
  ORDER BY name
`).all();

if (tables.length === 0) {
  throw new Error(`No application tables found in ${sourcePath}.`);
}

mkdirSync(outputPath, { recursive: true });
const manifest = [];
for (const { name } of tables) {
  const columns = db.prepare(`PRAGMA table_info("${name.replaceAll('"', '""')}")`).all();
  const primaryKeyColumns = columns
    .filter((column) => column.pk > 0)
    .sort((left, right) => left.pk - right.pk);
  const rows = db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all();
  const documents = rows.map((row) => {
    const document = { ...row };
    const primaryKey = primaryKeyColumns.map((column) => row[column.name]);
    if (primaryKey.length === 1) {
      document._id = primaryKey[0];
    } else if (primaryKey.length > 1) {
      document._id = JSON.stringify(primaryKey);
    } else {
      document._id = randomUUID();
    }
    return document;
  });
  const file = `${name}.json`;
  writeFileSync(path.join(outputPath, file), `${JSON.stringify(documents, null, 2)}\n`, {
    encoding: "utf8",
    flag: force ? "w" : "wx",
  });
  manifest.push({ collection: name, file, documents: documents.length });
}

writeFileSync(path.join(outputPath, "manifest.json"), `${JSON.stringify({
  source: path.relative(root, sourcePath),
  generatedAt: new Date().toISOString(),
  collections: manifest,
}, null, 2)}\n`, { encoding: "utf8", flag: force ? "w" : "wx" });
db.close();
console.log(`Exported ${manifest.length} collections to ${path.relative(root, outputPath)}.`);
console.log("These files contain sensitive account and session data. Store and transfer them securely.");
