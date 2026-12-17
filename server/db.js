import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  attachPagasaMonthlyOutlook,
  normalizeHistoricalClimateData,
  normalizePagasaMonthlyOutlook,
} from "./historical-climate.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const db = new DatabaseSync(":memory:");
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'banned')),
    banned_until TEXT,
    benefit_credits INTEGER NOT NULL DEFAULT 1000 CHECK (benefit_credits BETWEEN 0 AND 1000000000),
    favorite_location TEXT,
    farmer_profile TEXT,
    phone TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS terms_of_use (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    content TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS terms_acceptances (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    terms_version INTEGER NOT NULL CHECK (terms_version > 0),
    accepted_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    challenge_id TEXT,
    code_hash TEXT,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS password_reset_tokens_user_id ON password_reset_tokens(user_id);
  CREATE UNIQUE INDEX IF NOT EXISTS password_reset_tokens_challenge_id ON password_reset_tokens(challenge_id)
    WHERE challenge_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS notices (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('info', 'watch', 'warning')),
    active INTEGER NOT NULL DEFAULT 1,
    broadcast INTEGER NOT NULL DEFAULT 1 CHECK (broadcast IN (0, 1)),
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS disease_reports (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    barangay TEXT NOT NULL,
    crop TEXT NOT NULL,
    variety TEXT NOT NULL DEFAULT '',
    symptoms TEXT NOT NULL,
    diagnosis TEXT,
    image_mime TEXT NOT NULL,
    image_data TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('pending', 'published', 'hidden')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS disease_reports_created_at ON disease_reports(created_at DESC);
  CREATE TABLE IF NOT EXISTS benefit_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    barangay TEXT NOT NULL,
    details TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'fulfilled', 'rejected')),
    admin_message TEXT,
    delivery_method TEXT NOT NULL DEFAULT 'delivery' CHECK (delivery_method IN ('delivery', 'pickup')),
    progress_stage INTEGER NOT NULL DEFAULT 0 CHECK (progress_stage BETWEEN 0 AND 4),
    credit_cost INTEGER NOT NULL DEFAULT 0 CHECK (credit_cost BETWEEN 0 AND 1000000),
    credit_charged INTEGER NOT NULL DEFAULT 0 CHECK (credit_charged IN (0, 1)),
    credit_refunded INTEGER NOT NULL DEFAULT 0 CHECK (credit_refunded IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS benefit_requests_created_at ON benefit_requests(created_at DESC);
  CREATE TABLE IF NOT EXISTS benefit_options (
    category TEXT PRIMARY KEY,
    cost_credits INTEGER NOT NULL DEFAULT 750 CHECK (cost_credits BETWEEN 0 AND 1000000)
  );
  CREATE TABLE IF NOT EXISTS benefit_credit_transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL,
    reason TEXT NOT NULL,
    benefit_request_id TEXT REFERENCES benefit_requests(id) ON DELETE SET NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS benefit_credit_transactions_user_created
    ON benefit_credit_transactions(user_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS farmer_profile_edit_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'completed')),
    reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    reviewed_at TEXT,
    completed_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS farmer_profile_edit_requests_one_open
    ON farmer_profile_edit_requests(user_id) WHERE status IN ('pending', 'approved');
  CREATE INDEX IF NOT EXISTS farmer_profile_edit_requests_created_at
    ON farmer_profile_edit_requests(requested_at DESC);
  CREATE TABLE IF NOT EXISTS farmer_profile_history (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE REFERENCES farmer_profile_edit_requests(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    edited_by TEXT NOT NULL REFERENCES users(id),
    approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    previous_profile TEXT NOT NULL,
    updated_profile TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS farmer_profile_history_updated_at
    ON farmer_profile_history(updated_at DESC);
  CREATE TABLE IF NOT EXISTS barangays (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS crops (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    crop_group TEXT NOT NULL,
    temperature_min REAL NOT NULL,
    temperature_max REAL NOT NULL,
    rainfall_min REAL NOT NULL,
    rainfall_max REAL NOT NULL,
    summary TEXT NOT NULL,
    note TEXT NOT NULL,
    image_data TEXT,
    image_hidden INTEGER NOT NULL DEFAULT 0 CHECK (image_hidden IN (0, 1)),
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS manual_seasonal_forecasts (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL UNIQUE COLLATE NOCASE,
    title TEXT NOT NULL,
    forecast_json TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS manual_seasonal_forecasts_single_active
    ON manual_seasonal_forecasts(active) WHERE active = 1;
  CREATE TABLE IF NOT EXISTS weather_map_layers (
    id TEXT PRIMARY KEY,
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS app_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const migrations = [
  ["crops", "crop_data", "TEXT"],
  ["crops", "image_data", "TEXT"],
  ["crops", "image_hidden", "INTEGER NOT NULL DEFAULT 0 CHECK (image_hidden IN (0, 1))"],
  ["disease_reports", "status", "TEXT NOT NULL DEFAULT 'published'"],
  ["disease_reports", "recommendation", "TEXT"],
  ["benefit_requests", "admin_message", "TEXT"],
  ["benefit_requests", "delivery_method", "TEXT NOT NULL DEFAULT 'delivery' CHECK (delivery_method IN ('delivery', 'pickup'))"],
  ["benefit_requests", "progress_stage", "INTEGER NOT NULL DEFAULT 0 CHECK (progress_stage BETWEEN 0 AND 4)"],
  ["benefit_requests", "credit_cost", "INTEGER NOT NULL DEFAULT 0 CHECK (credit_cost BETWEEN 0 AND 1000000)"],
  ["benefit_requests", "credit_charged", "INTEGER NOT NULL DEFAULT 0 CHECK (credit_charged IN (0, 1))"],
  ["benefit_requests", "credit_refunded", "INTEGER NOT NULL DEFAULT 0 CHECK (credit_refunded IN (0, 1))"],
  ["users", "benefit_credits", "INTEGER NOT NULL DEFAULT 1000 CHECK (benefit_credits BETWEEN 0 AND 1000000000)"],
  ["users", "last_seen_at", "TEXT"],
  ["users", "status", "TEXT NOT NULL DEFAULT 'active'"],
  ["users", "banned_until", "TEXT"],
  ["users", "farmer_profile", "TEXT"],
  ["users", "phone", "TEXT"],
  ["notices", "broadcast", "INTEGER NOT NULL DEFAULT 1 CHECK (broadcast IN (0, 1))"],
  ["weather_map_layers", "sort_order", "INTEGER NOT NULL DEFAULT 0"],
  ["barangays", "historical_climate_filename", "TEXT"],
  ["barangays", "historical_climate_title", "TEXT"],
  ["barangays", "historical_climate_coverage", "TEXT"],
  ["barangays", "historical_climate_json", "TEXT"],
];
for (const [table, column, definition] of migrations) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

const initialTermsPath = path.join(root, "terms-and-conditions.md");
const initialTerms = readFileSync(initialTermsPath, "utf8").trim();
if (!initialTerms) throw new Error("Initial Terms and Conditions text is empty.");
db.prepare("INSERT OR IGNORE INTO terms_of_use (id, content, version) VALUES (1, ?, 1)").run(initialTerms);
const previousInitialTerms = initialTerms
  .replaceAll("ANITAYA CLAVERIA", "AGRIPREDICT")
  .replaceAll("AniTaya Claveria", "AgriPredict");
const existingTerms = db.prepare("SELECT content, version FROM terms_of_use WHERE id = 1").get();
if (existingTerms?.version === 1 && existingTerms.content === previousInitialTerms) {
  db.prepare(`
    UPDATE terms_of_use
    SET content = ?, version = version + 1, updated_by = NULL, updated_at = datetime('now')
    WHERE id = 1 AND version = 1 AND content = ?
  `).run(initialTerms, previousInitialTerms);
}

const initialBenefitOptions = [
  "Fertilizer",
  "Watering system",
  "Seeds or seedlings",
  "Farm tools or equipment",
  "Other farm support",
];
const insertBenefitOption = db.prepare(
  "INSERT OR IGNORE INTO benefit_options (category, cost_credits) VALUES (?, 750)",
);
for (const category of initialBenefitOptions) insertBenefitOption.run(category);

db.exec(`
  CREATE TRIGGER IF NOT EXISTS users_initial_benefit_credits
  AFTER INSERT ON users
  BEGIN
    INSERT INTO benefit_credit_transactions (id, user_id, amount, reason)
    VALUES (lower(hex(randomblob(16))), NEW.id, NEW.benefit_credits, 'Initial credit allocation');
  END;
`);
db.prepare(`
  INSERT INTO benefit_credit_transactions (id, user_id, amount, reason)
  SELECT lower(hex(randomblob(16))), u.id, u.benefit_credits, 'Initial credit allocation'
  FROM users u
  WHERE NOT EXISTS (
    SELECT 1 FROM benefit_credit_transactions t WHERE t.user_id = u.id
  )
`).run();

const existingBroadcastNotices = db.prepare(
  "SELECT rowid FROM notices WHERE broadcast = 1 ORDER BY active DESC, created_at DESC, rowid DESC",
).all();
for (const notice of existingBroadcastNotices.slice(1)) {
  db.prepare("UPDATE notices SET broadcast = 0 WHERE rowid = ?").run(notice.rowid);
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS notices_single_broadcast ON notices(broadcast) WHERE broadcast = 1");

const savedFarmerProfiles = db.prepare(
  "SELECT id, farmer_profile AS farmerProfile FROM users WHERE farmer_profile IS NOT NULL",
).all();
for (const row of savedFarmerProfiles) {
  try {
    const profile = JSON.parse(row.farmerProfile);
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
      console.error(`Could not migrate farmer profile for account ${row.id}: invalid profile structure.`);
      continue;
    }
    let changed = false;
    for (const field of ["farmSize", "farmLocation", "farmCoordinates"]) {
      if (Object.hasOwn(profile, field)) {
        delete profile[field];
        changed = true;
      }
    }
    if (changed) {
      db.prepare("UPDATE users SET farmer_profile = ? WHERE id = ?")
        .run(JSON.stringify(profile), row.id);
    }
  } catch (error) {
    console.error(`Could not migrate farmer profile for account ${row.id}.`, error);
  }
}

const initialBarangays = [
  ["Ani-e", 8.6107676, 124.8690996], ["Aposkahoy", 8.6894138, 124.9938775],
  ["Bulahan", 8.7181646, 124.926504], ["Cabacungan", 8.6350896, 124.807441],
  ["Pelaez", 8.7045626, 124.9522689], ["Gumaod", 8.6557078, 124.8091451],
  ["Hinaplanan", 8.6449684, 124.8386122], ["Kalawitan", 8.6234889, 124.829785],
  ["Lanise", 8.6295015, 124.951256], ["Luna", 8.6382579, 124.9303221],
  ["Madaguing", 8.669542, 124.8816168], ["Malagana", 8.6903022, 124.9528506],
  ["Minalwang", 8.6674387, 125.1404276], ["Mat-i", 8.6329945, 124.9857728],
  ["Panampawan", 8.656079, 124.9037888], ["Pambugas", 8.6982747, 124.9635091],
  ["Patrocenio", 8.6102433, 124.8452824], ["Plaridel", 8.6698952, 124.8166342],
  ["Poblacion", 8.6118027, 124.892345], ["Punong", 8.5919852, 124.8455107],
  ["Rizal", 8.6547108, 124.8851832], ["Santa Cruz", 8.6020827, 124.917633],
  ["Tamboboan", 8.6441771, 124.9134571], ["Tipolohon", 8.7109947, 124.9267709],
];
const insertBarangay = db.prepare(
  "INSERT OR IGNORE INTO barangays (id, name, latitude, longitude) VALUES (?, ?, ?, ?)",
);
const initialManualForecastPath = path.join(root, "manual seasonal forecast", "anitaya_source_pagasa.json");
if (!db.prepare("SELECT 1 FROM manual_seasonal_forecasts LIMIT 1").get()) {
  const forecast = JSON.parse(readFileSync(initialManualForecastPath, "utf8"));
  db.prepare(`
    INSERT INTO manual_seasonal_forecasts (id, filename, title, forecast_json, active)
    VALUES (?, ?, ?, ?, 1)
  `).run(randomBytes(16).toString("hex"), path.basename(initialManualForecastPath),
    forecast.metadata.title, JSON.stringify(forecast));
}
for (const [name, latitude, longitude] of initialBarangays) {
  insertBarangay.run(randomBytes(16).toString("hex"), name, latitude, longitude);
}

function readBuiltInPagasaOutlookSource() {
  return JSON.parse(readFileSync(initialManualForecastPath, "utf8"));
}

function pagasaIssueTimestamp(forecast) {
  const explicitDate = forecast.metadata?.issue_date;
  const issueText = forecast.metadata?.historical_reference_and_pagasa_issue_date;
  const date = typeof explicitDate === "string"
    ? explicitDate
    : typeof issueText === "string"
      ? issueText.match(/\b\d{1,2}\s+[A-Za-z]+\s+\d{4}\b/)?.[0]
      : null;
  const timestamp = typeof date === "string" ? Date.parse(date) : NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function loadLatestPagasaOutlookSource() {
  const activeForecast = db.prepare(`
    SELECT forecast_json AS forecastJson
    FROM manual_seasonal_forecasts WHERE active = 1
  `).get();
  if (activeForecast) {
    try {
      return JSON.parse(activeForecast.forecastJson);
    } catch (error) {
      console.error("Could not parse the active PAGASA seasonal outlook.", error);
      throw new Error("The active PAGASA seasonal outlook could not be loaded.");
    }
  }
  return readBuiltInPagasaOutlookSource();
}

export function refreshBuiltInPagasaOutlook() {
  const forecast = readBuiltInPagasaOutlookSource();
  const filename = path.basename(initialManualForecastPath);
  let stored = db.prepare(`
    SELECT id, title, active, forecast_json AS forecastJson
    FROM manual_seasonal_forecasts WHERE filename = ? COLLATE NOCASE
  `).get(filename);
  if (!stored) {
    const id = randomBytes(16).toString("hex");
    db.prepare(`
      INSERT INTO manual_seasonal_forecasts (id, filename, title, forecast_json, active)
      VALUES (?, ?, ?, ?, 0)
    `).run(id, filename, forecast.metadata.title, JSON.stringify(forecast));
    stored = { id, title: forecast.metadata.title, active: 0, forecastJson: JSON.stringify(forecast) };
  }
  const forecastJson = JSON.stringify(forecast);
  let changed = false;
  if (stored.title !== forecast.metadata.title || stored.forecastJson !== forecastJson) {
    db.prepare(`
      UPDATE manual_seasonal_forecasts
      SET title = ?, forecast_json = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(forecast.metadata.title, forecastJson, stored.id);
    changed = true;
  }
  const active = db.prepare(`
    SELECT id, forecast_json AS forecastJson
    FROM manual_seasonal_forecasts WHERE active = 1
  `).get();
  let activeForecast = null;
  if (active) {
    try {
      activeForecast = JSON.parse(active.forecastJson);
    } catch (error) {
      console.error("Could not compare the active PAGASA outlook issue date.", error);
      throw new Error("The active PAGASA seasonal outlook could not be loaded.");
    }
  }
  const builtInIssue = pagasaIssueTimestamp(forecast);
  const activeIssue = activeForecast ? pagasaIssueTimestamp(activeForecast) : null;
  if (!stored.active && (!active || (
    builtInIssue !== null && (activeIssue === null || builtInIssue > activeIssue)
  ))) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("UPDATE manual_seasonal_forecasts SET active = 0 WHERE active = 1").run();
      db.prepare(`
        UPDATE manual_seasonal_forecasts
        SET active = 1, updated_at = datetime('now')
        WHERE id = ?
      `).run(stored.id);
      db.exec("COMMIT");
      changed = true;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return changed;
}

function climateSignature(climate) {
  const calculationMetadata = { ...(climate.calculationMetadata || {}) };
  calculationMetadata.calculationDate = null;
  calculationMetadata.pagasaCalculationDate = null;
  return JSON.stringify({ ...climate, calculationMetadata });
}

export function refreshStoredHistoricalClimate() {
  const pagasaDataset = loadLatestPagasaOutlookSource();
  const rows = db.prepare(`
    SELECT id, name, historical_climate_json AS climateJson
    FROM barangays WHERE historical_climate_json IS NOT NULL
  `).all();
  const updateClimate = db.prepare(`
    UPDATE barangays
    SET historical_climate_title = ?, historical_climate_coverage = ?,
      historical_climate_json = ?
    WHERE id = ?
  `);
  let updatedCount = 0;
  for (const row of rows) {
    let storedClimate;
    try {
      storedClimate = JSON.parse(row.climateJson);
    } catch (error) {
      console.error(`Could not inspect stored historical climate data for ${row.name}.`, error);
      continue;
    }

    if (!Array.isArray(storedClimate.months)) {
      console.error(`Stored historical climate data for ${row.name} has no monthly calculations.`);
      continue;
    }
    const updatedClimate = attachPagasaMonthlyOutlook(storedClimate, pagasaDataset);

    if (climateSignature(storedClimate) === climateSignature(updatedClimate)) continue;
    updateClimate.run(
      updatedClimate.title || row.name,
      updatedClimate.coverage || null,
      JSON.stringify(updatedClimate),
      row.id,
    );
    updatedCount += 1;
  }
  return updatedCount;
}

export function seedInitialHistoricalClimate() {
  const initialHistoricalClimatePath = path.join(
    root,
    "manual seasonal forecast",
    "anitaya_Poblacion_Claveria_Master_2006_2025.json",
  );
  const initialHistoricalClimate = db.prepare(`
    SELECT id, historical_climate_filename AS filename,
      historical_climate_json AS climateJson
    FROM barangays WHERE name = ? COLLATE NOCASE
  `).get("Poblacion");
  if (!initialHistoricalClimate) return false;
  const pagasaDataset = loadLatestPagasaOutlookSource();
  const latestPagasaOutlook = normalizePagasaMonthlyOutlook(pagasaDataset);
  if (initialHistoricalClimate.climateJson) {
    if (initialHistoricalClimate.filename !== path.basename(initialHistoricalClimatePath)) return false;
    let storedClimate;
    try {
      storedClimate = JSON.parse(initialHistoricalClimate.climateJson);
    } catch (error) {
      console.error(
        "Could not inspect the stored Poblacion climate data for its daily-normal upgrade.",
        error,
      );
      return false;
    }
    const isBuiltInDataset =
      storedClimate?.title === "Poblacion, Claveria, Misamis Oriental Historical Weather Dataset" &&
      storedClimate?.coverage === "2006-01-01 to 2025-12-31" &&
      storedClimate?.recordCount === 7305;
    const hasCurrentCalculations =
      storedClimate.calculationMetadata?.version === 2 &&
      Array.isArray(storedClimate.actualDaily) &&
      Array.isArray(storedClimate.dailyNormals) &&
      storedClimate.dailyNormals.length > 0 &&
      storedClimate.dailyNormals.every((normal) => normal.observationCounts);
    const expectedOutlook = attachPagasaMonthlyOutlook(storedClimate, pagasaDataset);
    const hasCurrentPagasaOutlook =
      storedClimate.pagasaOutlookSourceIssue === latestPagasaOutlook.sourceIssue &&
      JSON.stringify(storedClimate.monthlyOutlook) === JSON.stringify(expectedOutlook.monthlyOutlook);
    if (!isBuiltInDataset) return false;
    if (hasCurrentCalculations) {
      if (hasCurrentPagasaOutlook) return false;
      db.prepare(`
        UPDATE barangays SET historical_climate_json = ? WHERE id = ?
      `).run(JSON.stringify(expectedOutlook), initialHistoricalClimate.id);
      return true;
    }
  }
  const dataset = JSON.parse(readFileSync(initialHistoricalClimatePath, "utf8"));
  const climate = normalizeHistoricalClimateData(dataset, pagasaDataset);
  db.prepare(`
    UPDATE barangays
    SET historical_climate_filename = ?, historical_climate_title = ?,
      historical_climate_coverage = ?, historical_climate_json = ?
    WHERE id = ?
  `).run(
    path.basename(initialHistoricalClimatePath),
    climate.title,
    climate.coverage,
    JSON.stringify(climate),
    initialHistoricalClimate.id,
  );
  return true;
}
seedInitialHistoricalClimate();

const cropProfiles = ["cassava", "corn", "rice", "vegetables"].map((filename) =>
  JSON.parse(readFileSync(path.join(root, "Crop data", `${filename}.json`), "utf8")),
);
const initialCrops = cropProfiles.map((profile) => ({
  name: profile.crop_name,
  group: profile.crop_type,
  temperatureMin: profile.temperature.preferred_day_min_c,
  temperatureMax: profile.temperature.preferred_day_max_c,
  rainfallMin: profile.rainfall.philippine_guide_optimum_min_mm,
  rainfallMax: profile.rainfall.philippine_guide_optimum_max_mm,
  summary: `Scientific name: ${profile.scientific_name}.`,
  note: profile.data_basis,
  data: JSON.stringify(profile),
}));
const insertCrop = db.prepare(`
  INSERT OR IGNORE INTO crops
    (id, name, crop_group, temperature_min, temperature_max, rainfall_min, rainfall_max, summary, note, crop_data)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const updateDefaultCrop = db.prepare(`
  UPDATE crops SET crop_group = ?, temperature_min = ?, temperature_max = ?, rainfall_min = ?,
    rainfall_max = ?, summary = ?, note = ?, crop_data = ? WHERE id = ? AND crop_data IS NULL
`);
const getCropByName = db.prepare("SELECT id, crop_data FROM crops WHERE name = ? COLLATE NOCASE");
for (const crop of initialCrops) {
  const existing = getCropByName.get(crop.name);
  if (!existing) {
    insertCrop.run(randomBytes(16).toString("hex"), crop.name, crop.group, crop.temperatureMin,
      crop.temperatureMax, crop.rainfallMin, crop.rainfallMax, crop.summary, crop.note, crop.data);
  } else if (existing.crop_data === null) {
    updateDefaultCrop.run(crop.group, crop.temperatureMin, crop.temperatureMax, crop.rainfallMin,
      crop.rainfallMax, crop.summary, crop.note, crop.data, existing.id);
  }
}
const legacyCropMigration = "crop-json-profiles-v1";
if (!db.prepare("SELECT 1 FROM app_migrations WHERE id = ?").get(legacyCropMigration)) {
  db.prepare("UPDATE crops SET active = 0 WHERE crop_data IS NULL AND name NOT IN ('Cassava', 'Corn', 'Rice', 'Vegetables')").run();
  db.prepare("INSERT INTO app_migrations (id) VALUES (?)").run(legacyCropMigration);
}
const removeProfilelessCropsMigration = "crop-remove-profileless-v1";
if (!db.prepare("SELECT 1 FROM app_migrations WHERE id = ?").get(removeProfilelessCropsMigration)) {
  db.prepare("DELETE FROM crops WHERE crop_data IS NULL AND name NOT IN ('Cassava', 'Corn', 'Rice', 'Vegetables')").run();
  db.prepare("INSERT INTO app_migrations (id) VALUES (?)").run(removeProfilelessCropsMigration);
}

const initialMapLayers = [
  "radar", "cyclones", "pagasa", "zoom-earth", "windy", "meteoblue", "msn", "weather-com",
  "temperature", "rain", "wind", "clouds",
];
const insertLayer = db.prepare("INSERT OR IGNORE INTO weather_map_layers (id, active, sort_order) VALUES (?, 1, ?)");
for (const [index, id] of initialMapLayers.entries()) insertLayer.run(id, index);
const mapLayerOrderMigration = "weather-map-layer-order-v1";
if (!db.prepare("SELECT 1 FROM app_migrations WHERE id = ?").get(mapLayerOrderMigration)) {
  const setLayerOrder = db.prepare("UPDATE weather_map_layers SET sort_order = ? WHERE id = ?");
  for (const [index, id] of initialMapLayers.entries()) setLayerOrder.run(index, id);
  db.prepare("INSERT INTO app_migrations (id) VALUES (?)").run(mapLayerOrderMigration);
}
export const hashToken = (token) =>
  createHash("sha256").update(token).digest("hex");

export function createSession(userId) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14).toISOString();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(new Date().toISOString());
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(hashToken(token), userId, expiresAt);
  return { token, expiresAt };
}
