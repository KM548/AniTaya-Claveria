import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { db } from "./db.js";

const lockId = "api-request";
const lockCollectionAliases = ["anitaya locks", "_anitaya_locks"];
const cropAnalysisHistoryCollectionAliases = [
  "crop analysis history",
  "crop_analysis_history",
];
const lockDurationMs = 120_000;
const lockWaitMs = lockDurationMs + 30_000;
const lockHeartbeatMs = 20_000;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const normalizeName = (value) => value.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
const singularize = (value) => value.endsWith("ies")
  ? `${value.slice(0, -3)}y`
  : value.endsWith("s") && !value.endsWith("ss")
    ? value.slice(0, -1)
    : value;

let client;
let database;
let lockCollection;
let cropAnalysisHistoryCollection;
let tables = [];
let collections = new Map();
let snapshot = new Map();

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) =>
      `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function primaryKeyFor(table, row) {
  const values = table.primaryKey.map((column) => row[column]);
  if (values.some((value) => value === undefined || value === null)) {
    throw new Error(`MongoDB migration found a row without a primary key in ${table.name}.`);
  }
  return values.length === 1 ? values[0] : JSON.stringify(values);
}

function rowKey(table, row) {
  return stableStringify(primaryKeyFor(table, row));
}

function rowsFor(table) {
  return db.prepare(`SELECT * FROM "${table.name.replaceAll('"', '""')}"`).all();
}

function selectTables(tableNames) {
  if (tableNames === null) return tables;
  const requested = new Set(tableNames);
  const selected = tables.filter((table) => requested.has(table.name));
  if (selected.length !== requested.size) {
    throw new Error("MongoDB synchronization requested an unknown table.");
  }
  return selected;
}

async function loadMongoSnapshot(tableNames = null) {
  const selectedTables = selectTables(tableNames);
  db.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;");
  let phoneBackfilled = false;
  const nextSnapshot = new Map(snapshot);
  try {
    db.exec("DROP TRIGGER IF EXISTS users_initial_benefit_credits;");
    for (const table of [...selectedTables].reverse()) {
      db.prepare(`DELETE FROM "${table.name.replaceAll('"', '""')}"`).run();
    }

    for (const table of selectedTables) {
      const mongoCollection = collections.get(table.name);
      const documents = await mongoCollection.find({}).toArray();
      const columnNames = table.columns.map((column) => column.name);
      const columnsSql = table.columns.map((column) => `"${column.name.replaceAll('"', '""')}"`).join(", ");
      const placeholders = table.columns.map(() => "?").join(", ");
      const insert = db.prepare(`INSERT INTO "${table.name.replaceAll('"', '""')}" (${columnsSql}) VALUES (${placeholders})`);
      const tableSnapshot = new Map();

      for (const document of documents) {
        const row = Object.fromEntries(columnNames
          .filter((name) => Object.hasOwn(document, name))
          .map((name) => [name, document[name]]));
      const missing = columnNames.filter((name) => !Object.hasOwn(row, name));
      const requiredMissing = missing.filter((name) => {
        const column = table.columns.find((item) => item.name === name);
        return column.notnull || column.pk || column.dflt_value !== null;
      });
      if (requiredMissing.length) {
        throw new Error(`MongoDB collection "${mongoCollection.collectionName}" has a ${table.name} document missing fields: ${requiredMissing.join(", ")}.`);
        }
      for (const name of missing) row[name] = null;
        insert.run(...columnNames.map((name) => row[name]));
        tableSnapshot.set(rowKey(table, row), {
          id: document._id,
          value: stableStringify(row),
        });
      }
      nextSnapshot.set(table.name, tableSnapshot);
    }

    if (selectedTables.some((table) => table.name === "users")) {
      const phoneBackfill = db.prepare(`
        UPDATE users
        SET phone = json_extract(farmer_profile, '$.phone')
        WHERE phone IS NULL
          AND json_valid(farmer_profile)
          AND json_extract(farmer_profile, '$.phone') IS NOT NULL
      `).run();
      if (phoneBackfill.changes > 0) {
        console.log(`Backfilled phone numbers for ${phoneBackfill.changes} user account(s).`);
        phoneBackfilled = true;
      }
    }

    db.exec(`
      CREATE TRIGGER IF NOT EXISTS users_initial_benefit_credits
      AFTER INSERT ON users
      BEGIN
        INSERT INTO benefit_credit_transactions (id, user_id, amount, reason)
        VALUES (lower(hex(randomblob(16))), NEW.id, NEW.benefit_credits, 'Initial credit allocation');
      END;
    `);
    db.exec("COMMIT; PRAGMA foreign_keys = ON;");
    snapshot = nextSnapshot;
    return phoneBackfilled;
  } catch (error) {
    try {
      db.exec("ROLLBACK; PRAGMA foreign_keys = ON;");
    } catch (rollbackError) {
      console.error("Could not roll back the in-memory MongoDB snapshot load.", rollbackError);
    }
    throw error;
  }
}

function currentMongoDocument(table, row, prior) {
  const key = rowKey(table, row);
  const id = prior?.get(key)?.id ?? primaryKeyFor(table, row);
  return { ...row, _id: id };
}

async function persistChanges(tableNames = null) {
  const selectedTables = selectTables(tableNames);
  const writes = [];
  const nextSnapshot = new Map(snapshot);

  for (const table of selectedTables) {
    const prior = snapshot.get(table.name) || new Map();
    const current = new Map();
    for (const row of rowsFor(table)) {
      const key = rowKey(table, row);
      const document = currentMongoDocument(table, row, prior);
      current.set(key, { document, value: stableStringify(row) });
    }

    const operations = [];
    for (const [key, item] of current) {
      const previous = prior.get(key);
      if (!previous || previous.value !== item.value) {
        operations.push({
          replaceOne: {
            filter: { _id: item.document._id },
            replacement: item.document,
            upsert: true,
          },
        });
      }
    }
    for (const [key, previous] of prior) {
      if (!current.has(key)) operations.push({ deleteOne: { filter: { _id: previous.id } } });
    }

    if (operations.length) writes.push({ table, operations });
    nextSnapshot.set(table.name, new Map([...current].map(([key, item]) => [
      key,
      { id: item.document._id, value: item.value },
    ])));
  }

  if (writes.length) {
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        for (const { table, operations } of writes) {
          await collections.get(table.name).bulkWrite(operations, { session, ordered: true });
        }
      });
    } finally {
      await session.endSession();
    }
  }
  snapshot = nextSnapshot;
}

async function acquireLock() {
  const owner = randomUUID();
  const deadline = Date.now() + lockWaitMs;

  while (Date.now() < deadline) {
    const now = new Date();
    try {
      const result = await lockCollection.findOneAndUpdate(
        {
          _id: lockId,
          $or: [{ expiresAt: { $lte: now } }, { owner }],
        },
        { $set: { owner, expiresAt: new Date(now.getTime() + lockDurationMs) } },
        { upsert: true, returnDocument: "after", includeResultMetadata: false },
      );
      if (result?.owner === owner) {
        const heartbeat = setInterval(() => {
          void lockCollection.updateOne(
            { _id: lockId, owner },
            { $set: { expiresAt: new Date(Date.now() + lockDurationMs) } },
          ).catch((error) => console.error("Could not renew the MongoDB API write lock.", error));
        }, lockHeartbeatMs);
        heartbeat.unref();
        return { owner, heartbeat };
      }
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
    await delay(100);
  }

  throw new Error("Timed out waiting for the MongoDB API write lock.");
}

async function releaseLock(lock) {
  clearInterval(lock.heartbeat);
  try {
    await lockCollection.deleteOne({ _id: lockId, owner: lock.owner });
  } catch (error) {
    console.error("Could not release the MongoDB API write lock; it will expire automatically.", error);
  }
}

function tableMetadata() {
  return db.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).all().map(({ name }) => {
    const escaped = name.replaceAll('"', '""');
    const columns = db.prepare(`PRAGMA table_info("${escaped}")`).all();
    const primaryKey = columns
      .filter((column) => column.pk > 0)
      .sort((left, right) => left.pk - right.pk)
      .map((column) => column.name);
    if (primaryKey.length === 0) {
      throw new Error(`MongoDB storage requires a primary key on table "${name}".`);
    }
    return { name, columns, primaryKey };
  });
}

function resolveCollections(existingNames) {
  const namesByNormalized = new Map(existingNames.map((name) => [normalizeName(name), name]));
  const missing = [];
  collections = new Map();

  for (const table of tables) {
    const normalized = normalizeName(table.name);
    const singular = singularize(normalized);
    const match = namesByNormalized.get(normalized) ||
      existingNames.find((name) => singularize(normalizeName(name)) === singular);
    if (match) {
      collections.set(table.name, database.collection(match));
    } else if (existingNames.length === 0) {
      collections.set(table.name, database.collection(table.name));
    } else {
      missing.push(table.name);
    }
  }

  if (missing.length) {
    throw new Error(`MongoDB database is missing imported application collections: ${missing.join(", ")}. Import each matching JSON collection before starting the API.`);
  }
}

async function createIndexes() {
  await Promise.all([
    collections.get("users").createIndex(
      { email: 1 },
      { unique: true, collation: { locale: "en", strength: 2 } },
    ),
    collections.get("barangays").createIndex(
      { name: 1 },
      { unique: true, collation: { locale: "en", strength: 2 } },
    ),
    collections.get("crops").createIndex(
      { name: 1 },
      { unique: true, collation: { locale: "en", strength: 2 } },
    ),
    collections.get("notices").createIndex(
      { broadcast: 1 },
      { unique: true, partialFilterExpression: { broadcast: 1 } },
    ),
    collections.get("manual_seasonal_forecasts").createIndex(
      { active: 1 },
      { unique: true, partialFilterExpression: { active: 1 } },
    ),
    collections.get("farmer_profile_edit_requests").createIndex(
      { user_id: 1 },
      { unique: true, partialFilterExpression: { status: { $in: ["pending", "approved"] } } },
    ),
    collections.get("farmer_profile_history").createIndex({ request_id: 1 }, { unique: true }),
    cropAnalysisHistoryCollection.createIndex({ userId: 1, createdAt: -1 }),
  ]);
}

async function verifyTransactionSupport() {
  const session = client.startSession();
  const probeId = `transaction-probe:${randomUUID()}`;
  try {
    await session.withTransaction(async () => {
      await lockCollection.insertOne({ _id: probeId }, { session });
      await lockCollection.deleteOne({ _id: probeId }, { session });
    });
  } catch (error) {
    throw new Error("MongoDB transactions are required. Use a replica-set or sharded MongoDB deployment such as Atlas.", { cause: error });
  } finally {
    await session.endSession();
  }
}

export async function initializeMongoStorage() {
  const uri = process.env.MONGODB_URI;
  const databaseName = process.env.MONGODB_DB_NAME;
  if (!uri) throw new Error("MONGODB_URI is required; the API no longer uses a persistent SQLite database.");
  if (!databaseName) throw new Error("MONGODB_DB_NAME is required.");

  tables = tableMetadata();
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  database = client.db(databaseName);
  const existingNames = (await database.listCollections({}, { nameOnly: true }).toArray())
    .map((collection) => collection.name);
  const existingLockNames = existingNames.filter((name) =>
    lockCollectionAliases.includes(name));
  if (existingLockNames.length > 1) {
    throw new Error("Both MongoDB lock collections exist. Keep only the active lock collection before starting AniTaya.");
  }
  const lockCollectionName = existingLockNames[0] || "anitaya locks";
  lockCollection = database.collection(lockCollectionName);
  await lockCollection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await verifyTransactionSupport();

  const applicationAndHistoryNames = existingNames.filter((name) =>
    name !== lockCollection.collectionName);
  const existingHistoryNames = applicationAndHistoryNames.filter((name) =>
    cropAnalysisHistoryCollectionAliases.includes(name));
  if (existingHistoryNames.length > 1) {
    throw new Error("Both crop analysis history collections exist. Merge or remove the duplicate before starting AniTaya.");
  }
  const historyCollectionName = existingHistoryNames[0] || "crop analysis history";
  const applicationCollectionNames = applicationAndHistoryNames.filter((name) =>
    name !== historyCollectionName);
  const hasImportedCollections = applicationCollectionNames.length > 0;
  if (!existingHistoryNames.length) {
    await database.createCollection(historyCollectionName);
  }
  cropAnalysisHistoryCollection = database.collection(historyCollectionName);
  resolveCollections(applicationCollectionNames);
  const existingNameSet = new Set(existingNames);
  for (const mongoCollection of collections.values()) {
    if (!existingNameSet.has(mongoCollection.collectionName)) {
      await database.createCollection(mongoCollection.collectionName);
    }
  }

  const lock = await acquireLock();
  try {
    if (hasImportedCollections) {
      const phoneBackfilled = await loadMongoSnapshot();
      if (phoneBackfilled) await persistChanges();
    } else {
      snapshot = new Map(tables.map((table) => [table.name, new Map()]));
      await persistChanges();
    }
    await createIndexes();
  } finally {
    await releaseLock(lock);
  }
}

export async function runMongoStorageExclusive(callback) {
  const lock = await acquireLock();
  try {
    await loadMongoSnapshot();
    const result = await callback();
    await persistChanges();
    return result;
  } finally {
    await releaseLock(lock);
  }
}

export function mongoPersistenceMiddleware(tableNames = null) {
  const scope = tableNames === null ? null : [...tableNames];
  return async function (_req, res, next) {
    let lock;
    try {
      lock = await acquireLock();
      await loadMongoSnapshot(scope);
    } catch (error) {
      if (lock) await releaseLock(lock);
      return next(error);
    }

    const originalEnd = res.end.bind(res);
    let ending = false;
    let committed = false;

    const persistAndRelease = async () => {
      if (committed) return;
      committed = true;
      try {
        await persistChanges(scope);
      } finally {
        await releaseLock(lock);
      }
    };

    res.end = function (...args) {
      if (ending) return res;
      ending = true;
      void persistAndRelease().then(() => {
        originalEnd(...args);
      }).catch((error) => {
        console.error("Could not persist the API request to MongoDB.", error);
        if (res.headersSent) {
          originalEnd();
          return;
        }
        res.statusCode = 500;
        for (const header of ["Content-Length", "ETag", "Content-Type"]) res.removeHeader(header);
        const body = Buffer.from(JSON.stringify({ error: "The request could not be saved to the database." }));
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Content-Length", body.length);
        originalEnd(body);
      });
      return res;
    };

    res.once("close", () => {
      if (ending) return;
      ending = true;
      void persistAndRelease().catch((error) =>
        console.error("Could not persist a closed API request to MongoDB.", error));
    });

    return next();
  };
}

export async function insertCropAnalysisRecord(record) {
  if (!cropAnalysisHistoryCollection) {
    throw new Error("Crop analysis history storage is not initialized.");
  }
  await cropAnalysisHistoryCollection.insertOne(record);
}

export async function listCropAnalysisRecords(userId, limit = 20) {
  if (!cropAnalysisHistoryCollection) {
    throw new Error("Crop analysis history storage is not initialized.");
  }
  return cropAnalysisHistoryCollection
    .find({ userId }, { projection: { imageData: 0, userId: 0 } })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
}

export async function findCropAnalysisImage(id, userId) {
  if (!cropAnalysisHistoryCollection) {
    throw new Error("Crop analysis history storage is not initialized.");
  }
  return cropAnalysisHistoryCollection.findOne(
    { _id: id, userId },
    { projection: { imageData: 1, imageMime: 1 } },
  );
}

export async function findCropAnalysisRecord(id, userId) {
  if (!cropAnalysisHistoryCollection) {
    throw new Error("Crop analysis history storage is not initialized.");
  }
  return cropAnalysisHistoryCollection.findOne({ _id: id, userId });
}

export async function markCropAnalysisCommunityReport(id, userId, reportId) {
  if (!cropAnalysisHistoryCollection) {
    throw new Error("Crop analysis history storage is not initialized.");
  }
  const result = await cropAnalysisHistoryCollection.updateOne(
    { _id: id, userId },
    { $set: { communityReportId: reportId } },
  );
  if (result.matchedCount !== 1) {
    throw new Error("Could not link the community report to its crop analysis.");
  }
}

export async function deleteCropAnalysisRecords(userId) {
  if (!cropAnalysisHistoryCollection) {
    throw new Error("Crop analysis history storage is not initialized.");
  }
  await cropAnalysisHistoryCollection.deleteMany({ userId });
}

export async function closeMongoStorage() {
  if (client) await client.close();
}
