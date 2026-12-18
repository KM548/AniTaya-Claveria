import "dotenv/config";
import bcrypt from "bcryptjs";
import cookieParser from "cookie-parser";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import nodemailer from "nodemailer";
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createSession,
  db,
  hashToken,
  loadLatestPagasaOutlookSource,
  refreshBuiltInPagasaOutlook,
  refreshStoredHistoricalClimate,
  seedInitialHistoricalClimate,
} from "./db.js";
import {
  HistoricalClimateValidationError,
  normalizeHistoricalClimateData,
} from "./historical-climate.js";
import {
  generateCropRecommendations,
  resolveCropRecommendationConfig,
  validateCropPlantingDate,
} from "./crop-recommendation.js";
import { buildCommunityAnalysisReport } from "./crop-analysis-report.js";
import {
  closeMongoStorage,
  deleteCropAnalysisRecords,
  findCropAnalysisRecord,
  findCropAnalysisImage,
  initializeMongoStorage,
  insertCropAnalysisRecord,
  listCropAnalysisRecords,
  markCropAnalysisCommunityReport,
  mongoPersistenceMiddleware,
  runMongoStorageExclusive,
} from "./mongo-storage.js";
import { fetchSeasonalForecast } from "./seasonal-weather.js";
import { fetchWeatherForecast } from "./weather-forecast.js";
import networkConfig from "../network.config.json" with { type: "json" };

const app = express();
const isProduction = process.env.NODE_ENV === "production";
const port = Number(isProduction ? process.env.PORT || networkConfig.api.port : networkConfig.api.port);
const apiOnly = process.argv.includes("--api-only");
const apiHost = process.env.API_HOST || (apiOnly ? networkConfig.api.bindHost : undefined);
const allowedAppOrigins = (process.env.ALLOWED_APP_ORIGINS || networkConfig.api.allowedAppOrigins.join(","))
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distPath = path.join(root, "dist");
const cropAnalysisServiceUrl = new URL(
  process.env.CROP_ANALYSIS_SERVICE_URL ||
    `http://${networkConfig.cropAnalysis.host}:${networkConfig.cropAnalysis.port}`,
);
const cropAnalysisServiceIsLoopback = networkConfig.client.loopbackHosts
  .includes(cropAnalysisServiceUrl.hostname);
if (!["http:", "https:"].includes(cropAnalysisServiceUrl.protocol) ||
    cropAnalysisServiceUrl.username || cropAnalysisServiceUrl.password ||
    cropAnalysisServiceUrl.pathname !== "/" ||
    cropAnalysisServiceUrl.search || cropAnalysisServiceUrl.hash) {
  throw new Error("CROP_ANALYSIS_SERVICE_URL must be an HTTP(S) origin without credentials, path, query, or hash.");
}
const cropAnalysisServiceToken = process.env.CROP_ANALYSIS_SERVICE_TOKEN;
if (!cropAnalysisServiceIsLoopback &&
    (cropAnalysisServiceUrl.protocol !== "https:" || !cropAnalysisServiceToken)) {
  throw new Error("A remote AI service requires HTTPS and CROP_ANALYSIS_SERVICE_TOKEN.");
}
const cookieName = isProduction ? "__Host-mindanao_session" : "mindanao_session";
const passwordHashPattern = /^\$2[aby]\$\d\d\$/;
const resetMailSettings = [process.env.SMTP_URL, process.env.MAIL_FROM, process.env.APP_BASE_URL];
const resetMailSettingCount = resetMailSettings.filter(Boolean).length;
const passwordResetEmailJsSettings = [
  process.env.EMAILJS_SERVICE_ID,
  process.env.EMAILJS_PASSWORD_RESET_TEMPLATE_ID,
  process.env.EMAILJS_PUBLIC_KEY,
];
const passwordResetEmailJsSettingCount = passwordResetEmailJsSettings.filter(Boolean).length;
const registrationEmailJsTemplateId =
  process.env.EMAILJS_REGISTRATION_TEMPLATE_ID ||
  process.env.EMAILJS_PASSWORD_RESET_TEMPLATE_ID;
const registrationEmailJsSettings = [
  process.env.EMAILJS_SERVICE_ID,
  registrationEmailJsTemplateId,
  process.env.EMAILJS_PUBLIC_KEY,
];
const registrationEmailJsSettingCount = registrationEmailJsSettings.filter(Boolean).length;
const passwordResetChallengeTtlMs = 10 * 60 * 1000;
const cropRecommendationConfig = resolveCropRecommendationConfig();

if (passwordResetEmailJsSettingCount !== 0 &&
    passwordResetEmailJsSettingCount !== passwordResetEmailJsSettings.length) {
  console.warn("EmailJS password reset is disabled until EMAILJS_SERVICE_ID, EMAILJS_PASSWORD_RESET_TEMPLATE_ID, and EMAILJS_PUBLIC_KEY are all set.");
}

if (resetMailSettingCount !== 0 && resetMailSettingCount !== resetMailSettings.length) {
  throw new Error("Set SMTP_URL, MAIL_FROM, and APP_BASE_URL together to enable password reset emails.");
}

let resetMailTransport = null;
let resetAppOrigin = null;
if (resetMailSettingCount === resetMailSettings.length) {
  const appUrl = new URL(process.env.APP_BASE_URL);
  if (!["http:", "https:"].includes(appUrl.protocol) || appUrl.username || appUrl.password ||
      appUrl.pathname !== "/" || appUrl.search || appUrl.hash || (isProduction && appUrl.protocol !== "https:")) {
    throw new Error("APP_BASE_URL must be an HTTP(S) origin (HTTPS in production) without credentials, query, or hash.");
  }
  resetAppOrigin = appUrl.origin;
  resetMailTransport = nodemailer.createTransport(process.env.SMTP_URL);
}

async function sendEmailJs(templateId, templateParams) {
  const response = await fetch(`${networkConfig.providers.emailJs}/api/v1.0/email/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      service_id: process.env.EMAILJS_SERVICE_ID,
      template_id: templateId,
      user_id: process.env.EMAILJS_PUBLIC_KEY,
      ...(process.env.EMAILJS_PRIVATE_KEY ? { accessToken: process.env.EMAILJS_PRIVATE_KEY } : {}),
      template_params: templateParams,
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    console.error(`EmailJS verification delivery failed (${response.status}): ${detail}`);
    throw new Error("EmailJS verification delivery failed.");
  }
}

async function sendPasswordResetVerification(email, name, code) {
  if (passwordResetEmailJsSettingCount !== passwordResetEmailJsSettings.length) {
    throw new Error("EmailJS password reset is not configured.");
  }
  await sendEmailJs(process.env.EMAILJS_PASSWORD_RESET_TEMPLATE_ID, {
    to_email: email,
    to_name: name,
    verification_code: code,
  });
}

async function sendRegistrationVerification(email, name, code) {
  if (registrationEmailJsSettingCount !== registrationEmailJsSettings.length) {
    throw new Error("EmailJS registration is not configured.");
  }
  await sendEmailJs(registrationEmailJsTemplateId, {
    to_email: email,
    to_name: name,
    verification_code: code,
  });
}

function codeMatches(expected, supplied) {
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length && timingSafeEqual(expectedBuffer, suppliedBuffer);
}

if (Boolean(process.env.ADMIN_EMAIL) !== Boolean(process.env.ADMIN_PASSWORD)) {
  throw new Error("Set both ADMIN_EMAIL and ADMIN_PASSWORD to bootstrap an administrator, or leave both blank.");
}

await initializeMongoStorage();
await runMongoStorageExclusive(async () => {
  seedInitialHistoricalClimate();
  refreshBuiltInPagasaOutlook();
  refreshStoredHistoricalClimate();
});

if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  if (process.env.ADMIN_PASSWORD.length < 12) {
    throw new Error("ADMIN_PASSWORD must be at least 12 characters.");
  }
  const email = process.env.ADMIN_EMAIL.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error("ADMIN_EMAIL must be a valid email address.");
  }
  await runMongoStorageExclusive(async () => {
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) {
      db.prepare("UPDATE users SET role = 'admin', status = 'active', banned_until = NULL WHERE id = ?").run(existing.id);
    } else {
      db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, 'admin')")
        .run(randomUUID(), email, await bcrypt.hash(process.env.ADMIN_PASSWORD, 12));
    }
  });
}

app.disable("x-powered-by");
app.set("trust proxy", isProduction ? 1 : false);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      frameSrc: ["'self'", "https://embed.windy.com", "https://www.meteoblue.com"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:", "https://*.tile.openstreetmap.org", "https://tilecache.rainviewer.com", "https://maps.rainviewer.com"],
      connectSrc: [
        "'self'",
        networkConfig.providers.openMeteoForecast,
        networkConfig.providers.openMeteoGeocoding,
        networkConfig.providers.rainViewer,
      ],
    },
  },
}));
app.use("/api/admin/crops", express.json({ limit: "620kb" }));
app.use("/api/admin/manual-seasonal-forecasts", express.json({ limit: "256kb" }));
app.use("/api/admin/barangays", express.json({ limit: "14mb" }));
app.use("/api/admin/terms", express.json({ limit: "256kb" }));
app.use("/api/farmer/crop-analysis", express.json({ limit: "620kb" }));
app.use(express.json({ limit: "16kb" }));
app.use(cookieParser());
app.get("/healthz", (_req, res) => res.json({ status: "ok", service: "anitaya-api" }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many account attempts. Please wait and try again." },
});
const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many password recovery requests. Please wait and try again." },
});
const seasonalWeatherLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many seasonal forecast requests. Please wait and try again." },
});
const weatherForecastLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many weather forecast requests. Please wait and try again." },
});
const cropRecommendationsLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many crop recommendation requests. Please wait and try again." },
});
const cropAnalysisLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many crop analysis requests. Please wait and try again." },
});
const maxBenefitCredits = 1_000_000_000;

function recordBenefitCreditTransaction(userId, amount, reason, createdBy = null, benefitRequestId = null) {
  db.prepare(`
    INSERT INTO benefit_credit_transactions
      (id, user_id, amount, reason, created_by, benefit_request_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(randomUUID(), userId, amount, reason, createdBy, benefitRequestId);
}

function validImage(image) {
  if (typeof image !== "string") return null;
  const match = image.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match || match[2].length > 620_000 || match[2].length % 4 !== 0) return null;
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length > 450 * 1024 || bytes.toString("base64") !== match[2]) return null;
  return { mime: `image/${match[1]}`, bytes, dataUrl: image };
}

function validForecastFilename(filename) {
  return typeof filename === "string" && filename.trim() === filename &&
    filename.length <= 120 && /^[a-zA-Z0-9][a-zA-Z0-9 ._-]*\.json$/i.test(filename);
}

function validHistoricalClimateFilename(filename) {
  return validForecastFilename(filename);
}

function validManualForecastJson(forecast) {
  const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const text = (value, max = 500) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
  const finite = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  if (!object(forecast) || !object(forecast.metadata) ||
      !text(forecast.metadata.title, 200) ||
      !text(forecast.metadata.study_area_and_forecast_period, 300) ||
      !text(forecast.metadata.historical_reference_and_pagasa_issue_date, 300) ||
      !Array.isArray(forecast.metadata.notes) || forecast.metadata.notes.length < 1 ||
      forecast.metadata.notes.length > 20 || !forecast.metadata.notes.every((note) => text(note, 1500)) ||
      !Array.isArray(forecast.forecast_months) || forecast.forecast_months.length < 1 ||
      forecast.forecast_months.length > 24 ||
      !Array.isArray(forecast.historical_6_month_baseline) ||
      forecast.historical_6_month_baseline.length > 24 ||
      !Array.isArray(forecast.agricultural_interpretation) ||
      forecast.agricultural_interpretation.length > 50 ||
      !Array.isArray(forecast.methodology_and_limitations) ||
      forecast.methodology_and_limitations.length < 1 || forecast.methodology_and_limitations.length > 50) return false;

  const validMonthBasics = (month) => object(month) &&
    text(month["Forecast month"], 80) && Number.isInteger(month["Month number"]) &&
    month["Month number"] >= 1 && month["Month number"] <= 12;
  const validPagasaRainfallMonth = (month) => validMonthBasics(month) &&
    finite(month["Rainfall % of Normal"], 0, 1000) &&
    text(month.Classification, 160) &&
    finite(month["Forecast Mean Rainfall (mm)"], 0, 10000);
  const validLegacyForecastMonth = (month) => validMonthBasics(month) &&
    finite(month["Historical average rainfall (mm), Poblacion 2006–2025"], 0, 10000) &&
    finite(month["Historical average temperature (°C), Poblacion 2006–2025"], -50, 60) &&
    finite(month["Historical average daily minimum temperature (°C)"], -50, 60) &&
    finite(month["Historical average daily maximum temperature (°C)"], -50, 60) &&
    month["Historical average daily minimum temperature (°C)"] <= month["Historical average daily maximum temperature (°C)"] &&
    finite(month["Historical average dry days (<1 mm/day), Poblacion 2006–2025"], 0, 31) &&
    text(month["PAGASA rainfall outlook category"], 160) &&
    text(month["PAGASA temperature outlook"], 160) &&
    finite(month["Misamis Oriental normal dry days (1991–2020)"], 0, 31) &&
    finite(month["Misamis Oriental PAGASA forecast dry days"], 0, 31) &&
    finite(month["Dry-day increase vs normal"], -31, 31) &&
    finite(month["Lowlands Mindanao Tmax minimum (°C)"], -50, 60) &&
    finite(month["Lowlands Mindanao Tmax maximum (°C)"], -50, 60) &&
    month["Lowlands Mindanao Tmax minimum (°C)"] <= month["Lowlands Mindanao Tmax maximum (°C)"] &&
    finite(month["Lowlands Mindanao Tmin minimum (°C)"], -50, 60) &&
    finite(month["Lowlands Mindanao Tmin maximum (°C)"], -50, 60) &&
    month["Lowlands Mindanao Tmin minimum (°C)"] <= month["Lowlands Mindanao Tmin maximum (°C)"] &&
    text(month["Agricultural interpretation / monitoring note"], 1500);
  const validBaselineMonth = (month) => object(month) &&
    text(month.Month, 60) && finite(month["Historical avg rainfall (mm)"], 0, 10000) &&
    finite(month["Historical avg temp (°C)"], -50, 60) &&
    finite(month["Avg daily min (°C)"], -50, 60) &&
    finite(month["Avg daily max (°C)"], -50, 60) &&
    month["Avg daily min (°C)"] <= month["Avg daily max (°C)"] &&
    finite(month["Avg dry days (<1 mm/day)"], 0, 31) &&
    (text(month["Years represented"], 80) ||
      (Number.isInteger(month["Years represented"]) && month["Years represented"] > 0 && month["Years represented"] <= 100));
  const validDetails = (item) => object(item) && text(item.Topic, 120) && text(item.Details, 2000);
  return forecast.forecast_months.every((month) =>
    validPagasaRainfallMonth(month) || validLegacyForecastMonth(month)) &&
    forecast.historical_6_month_baseline.every(validBaselineMonth) &&
    forecast.agricultural_interpretation.every((item) =>
      object(item) && text(item.Topic, 120) && text(item["Interpretation / limitation"], 2000)) &&
    forecast.methodology_and_limitations.every(validDetails);
}

function requireSameOrigin(req, res, next) {
  const origin = req.get("origin");
  if (!origin) return next();
  const expected = `${req.protocol}://${req.get("host")}`;
  const isAllowedAppOrigin = allowedAppOrigins.includes(origin);
  const isViteDevelopmentOrigin = !isProduction &&
    networkConfig.client.loopbackHosts.some((host) => origin === `http://${host}:${networkConfig.client.port}`);
  const isLocalDevelopmentOrigin = !isProduction && (() => {
    try {
      const localOrigin = new URL(origin);
      return localOrigin.protocol === "http:" &&
        networkConfig.client.loopbackHosts.includes(localOrigin.hostname) &&
        /^\d{1,5}$/.test(localOrigin.port);
    } catch {
      return false;
    }
  })();
  if (origin !== expected && !isAllowedAppOrigin && !isViteDevelopmentOrigin && !isLocalDevelopmentOrigin) {
    return res.status(403).json({ error: "Request origin is not allowed." });
  }
  if (origin !== expected) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Accept, Content-Type");
    res.vary("Origin");
    if (req.method === "OPTIONS") return res.sendStatus(204);
  }
  return next();
}

function parseFarmerProfile(value) {
  if (!value) return null;
  try {
    const profile = JSON.parse(value);
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
      console.error("A saved farmer profile has an invalid structure.");
      return null;
    }
    delete profile.farmSize;
    delete profile.farmLocation;
    delete profile.farmCoordinates;
    return profile;
  } catch (error) {
    console.error("Could not parse a saved farmer profile.", error);
    return null;
  }
}

function normalizeFarmerProfile(input) {
  const { name, phone, barangay, preferredCrops, farmPin } = input || {};
  const phoneNumber = typeof phone === "string" ? phone.trim() : "";
  if (typeof name !== "string" || !name.trim() || name.trim().length > 100 ||
      typeof barangay !== "string" || !barangay.trim() || barangay.trim().length > 100 ||
      !Array.isArray(preferredCrops) || preferredCrops.length < 1 || preferredCrops.length > 20 ||
      preferredCrops.some((crop) => typeof crop !== "string" || !crop.trim())) {
    return { error: "Complete each farmer profile field and select at least one preferred crop." };
  }
  if (phone !== undefined && phone !== null &&
      (typeof phone !== "string" || phoneNumber.length > 24 ||
        (phoneNumber && (!/^[+0-9().\s-]+$/.test(phoneNumber) ||
          phoneNumber.replace(/\D/g, "").length < 7 ||
          phoneNumber.replace(/\D/g, "").length > 15)))) {
    return { error: "Enter a valid phone number." };
  }
  if (farmPin !== undefined && farmPin !== null &&
      (typeof farmPin !== "object" || !Number.isFinite(farmPin.latitude) || !Number.isFinite(farmPin.longitude) ||
        farmPin.latitude < -90 || farmPin.latitude > 90 || farmPin.longitude < -180 || farmPin.longitude > 180)) {
    return { error: "Provide valid farm coordinates." };
  }

  const selectedBarangay = barangay.trim().toLocaleLowerCase() === "claveria"
    ? "Claveria"
    : db.prepare("SELECT name FROM barangays WHERE active = 1 AND name = ? COLLATE NOCASE").get(barangay.trim())?.name;
  if (!selectedBarangay) return { error: "Choose an active barangay in Claveria." };

  const availableCrops = new Map(db.prepare("SELECT name FROM crops WHERE active = 1").all()
    .map((crop) => [crop.name.toLocaleLowerCase(), crop.name]));
  const selectedCrops = preferredCrops.map((crop) => availableCrops.get(crop.trim().toLocaleLowerCase()));
  if (selectedCrops.some((crop) => !crop) || new Set(selectedCrops).size !== selectedCrops.length) {
    return { error: "Choose distinct crops from the current crop list." };
  }

  return {
    profile: {
      name: name.trim(),
      ...(phoneNumber ? { phone: phoneNumber } : {}),
      barangay: selectedBarangay,
      preferredCrops: selectedCrops,
      ...(farmPin ? { farmPin: { latitude: farmPin.latitude, longitude: farmPin.longitude } } : {}),
    },
  };
}

const databaseIndependentWeatherPaths = new Set([
  "/api/weather/forecast",
  "/api/weather/seasonal",
]);

function isDatabaseIndependentWeatherRequest(req) {
  return req.method === "GET" &&
    databaseIndependentWeatherPaths.has(req.originalUrl.split("?")[0]);
}

function currentUser(req, res, next) {
  if (isDatabaseIndependentWeatherRequest(req)) {
    req.user = null;
    return next();
  }
  const token = req.cookies[cookieName];
  if (!token) {
    req.user = null;
    return next();
  }
  const row = db.prepare(`
    SELECT u.id, u.email, u.role, u.status, u.banned_until AS bannedUntil,
      u.favorite_location AS favoriteLocation, u.farmer_profile AS farmerProfile,
      u.created_at AS createdAt
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).get(hashToken(token), new Date().toISOString());
  const now = new Date().toISOString();
  if (row?.status === "banned" && row.bannedUntil && row.bannedUntil <= now) {
    db.prepare("UPDATE users SET status = 'active', banned_until = NULL WHERE id = ?").run(row.id);
    row.status = "active";
    row.bannedUntil = null;
  }
  if (row && (row.status !== "active" || !["admin", "user"].includes(row.role))) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
    req.user = null;
    return next();
  }
  if (row) {
    row.lastSeenAt = now;
    db.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(row.lastSeenAt, row.id);
  }
  if (row?.favoriteLocation) {
    try {
      row.favoriteLocation = JSON.parse(row.favoriteLocation);
    } catch (error) {
      console.error("Could not parse a saved favorite location.", error);
      row.favoriteLocation = null;
    }
  }
  if (row) row.farmerProfile = parseFarmerProfile(row.farmerProfile);
  req.user = row || null;
  return next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in to continue." });
  if (!hasAcceptedCurrentTerms(req.user.id)) {
    return res.status(428).json({ error: "Accept the current Terms and Conditions to continue." });
  }
  return next();
}

function requireTermsAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in to continue." });
  return next();
}

function requireFarmer(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in to continue." });
  if (req.user.role !== "user") {
    return res.status(403).json({ error: "Farmer access is required." });
  }
  if (!hasAcceptedCurrentTerms(req.user.id)) {
    return res.status(428).json({ error: "Accept the current Terms and Conditions to continue." });
  }
  return next();
}

function hasAcceptedCurrentTerms(userId) {
  const acceptance = db.prepare(`
    SELECT t.version, a.terms_version AS acceptedVersion
    FROM terms_of_use t LEFT JOIN terms_acceptances a ON a.user_id = ?
    WHERE t.id = 1
  `).get(userId);
  return Boolean(acceptance && acceptance.acceptedVersion === acceptance.version);
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({ error: "Administrator access is required." });
  }
  if (!hasAcceptedCurrentTerms(req.user.id)) {
    return res.status(428).json({ error: "Accept the current Terms and Conditions to continue." });
  }
  return next();
}

const fullMongoPersistence = mongoPersistenceMiddleware();
const farmerAuthTables = [
  "users",
  "sessions",
  "terms_of_use",
  "terms_acceptances",
];
const farmerAuthMongoPersistence = mongoPersistenceMiddleware(farmerAuthTables);
const configMongoPersistence = mongoPersistenceMiddleware([
  ...farmerAuthTables,
  "barangays",
  "crops",
  "weather_map_layers",
]);
const historicalClimateMongoPersistence = mongoPersistenceMiddleware([
  ...farmerAuthTables,
  "barangays",
]);
const noticesMongoPersistence = mongoPersistenceMiddleware([
  ...farmerAuthTables,
  "notices",
]);
const farmerReportsMongoPersistence = mongoPersistenceMiddleware([
  ...farmerAuthTables,
  "disease_reports",
]);
const farmerProfileMongoPersistence = mongoPersistenceMiddleware([
  ...farmerAuthTables,
  "farmer_profile_edit_requests",
]);
app.use(
  "/api",
  requireSameOrigin,
  (req, res, next) => {
    const requestPath = req.originalUrl.split("?")[0];
    if (isDatabaseIndependentWeatherRequest(req)) return next();
    if (req.method === "POST" && requestPath === "/api/auth/farmer-login") {
      return farmerAuthMongoPersistence(req, res, next);
    }
    if (req.method === "GET" && requestPath === "/api/farmer/crop-recommendations") {
      // Revalidate auth without reloading large climate-history collections for each request.
      return farmerAuthMongoPersistence(req, res, next);
    }
    if (req.method === "GET" && requestPath === "/api/config") {
      return configMongoPersistence(req, res, next);
    }
    if (req.method === "GET" && requestPath === "/api/seasonal-estimate/historical") {
      return historicalClimateMongoPersistence(req, res, next);
    }
    if (req.method === "GET" && requestPath === "/api/notices") {
      return noticesMongoPersistence(req, res, next);
    }
    if (req.method === "GET" && requestPath === "/api/farmer/reports") {
      return farmerReportsMongoPersistence(req, res, next);
    }
    if (req.method === "POST" &&
        /^\/api\/farmer\/crop-analysis\/[^/]+\/report$/.test(requestPath)) {
      return farmerReportsMongoPersistence(req, res, next);
    }
    if (requestPath.startsWith("/api/farmer/crop-analysis")) {
      return farmerAuthMongoPersistence(req, res, next);
    }
    if (req.method === "GET" && requestPath === "/api/user/farmer-profile-edit-request") {
      return farmerProfileMongoPersistence(req, res, next);
    }
    if (req.method === "GET" &&
        ["/api/auth/me", "/api/terms", "/api/user/terms-status"].includes(requestPath)) {
      return farmerAuthMongoPersistence(req, res, next);
    }
    return fullMongoPersistence(req, res, next);
  },
  currentUser,
);

app.get("/api/crops/:id/image", (req, res) => {
  const crop = db.prepare("SELECT image_data AS image, active FROM crops WHERE id = ?").get(req.params.id);
  if (!crop || !crop.image || (!crop.active && req.user?.role !== "admin")) {
    return res.status(404).json({ error: "Crop image not found." });
  }
  const image = validImage(crop.image);
  if (!image) {
    console.error(`Stored image for crop ${req.params.id} is invalid.`);
    return res.status(500).json({ error: "Crop image could not be loaded." });
  }
  res.set("Cache-Control", "no-store");
  return res.type(image.mime).send(image.bytes);
});

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
app.get("/api/weather/forecast", weatherForecastLimiter, async (req, res) => {
  const latitude = typeof req.query.latitude === "string" ? Number(req.query.latitude) : NaN;
  const longitude = typeof req.query.longitude === "string" ? Number(req.query.longitude) : NaN;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: "Valid latitude and longitude are required." });
  }

  try {
    const forecast = await fetchWeatherForecast(latitude, longitude);
    res.set("Cache-Control", "no-store");
    return res.json(forecast);
  } catch (error) {
    console.error("Could not load the live weather forecast.", error);
    return res.status(502).json({
      error: "Live weather data is temporarily unavailable. Please try again shortly.",
    });
  }
});
app.get("/api/weather/seasonal", seasonalWeatherLimiter, async (req, res) => {
  const latitude = typeof req.query.latitude === "string" ? Number(req.query.latitude) : NaN;
  const longitude = typeof req.query.longitude === "string" ? Number(req.query.longitude) : NaN;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: "Valid latitude and longitude are required." });
  }

  try {
    const forecast = await fetchSeasonalForecast(latitude, longitude);
    res.set("Cache-Control", "no-store");
    return res.json(forecast);
  } catch (error) {
    console.error("Could not load the shared seasonal forecast.", error);
    return res.status(502).json({
      error: "Seasonal forecast data is temporarily unavailable. Please try again shortly.",
    });
  }
});
app.get("/api/terms", (_req, res) => {
  const terms = db.prepare(`
    SELECT content, version, updated_at AS updatedAt
    FROM terms_of_use WHERE id = 1
  `).get();
  if (!terms) return res.status(500).json({ error: "Terms and Conditions are not configured." });
  res.set("Cache-Control", "no-store");
  return res.json(terms);
});
app.get("/api/config", (_req, res) => {
  const barangays = db.prepare(`
    SELECT name, latitude, longitude, 'Claveria, Misamis Oriental' AS region,
      historical_climate_json IS NOT NULL AS historicalClimateAvailable
    FROM barangays WHERE active = 1 ORDER BY name
  `).all().map((barangay) => ({
    ...barangay,
    historicalClimateAvailable: Boolean(barangay.historicalClimateAvailable),
  }));
  const crops = db.prepare(`
    SELECT id, name, crop_group AS "group", temperature_min AS temperatureMin,
      temperature_max AS temperatureMax, rainfall_min AS rainfallMin, rainfall_max AS rainfallMax,
      summary, note, crop_data, image_data IS NOT NULL AS hasImage, image_hidden AS imageHidden
    FROM crops WHERE active = 1 ORDER BY name
  `).all().map((crop) => ({
    id: crop.id,
    name: crop.name,
    group: crop.group,
    temperature: [crop.temperatureMin, crop.temperatureMax],
    monthlyRainfall: [crop.rainfallMin, crop.rainfallMax],
    summary: crop.summary,
    note: crop.note,
    algorithmData: crop.crop_data ? JSON.parse(crop.crop_data) : null,
    imageUrl: crop.hasImage ? `/api/crops/${encodeURIComponent(crop.id)}/image` : null,
    imageHidden: Boolean(crop.imageHidden),
  }));
  const mapLayers = db.prepare("SELECT id FROM weather_map_layers WHERE active = 1 ORDER BY sort_order, rowid").all()
    .map((layer) => layer.id);
  res.json({ barangays, crops, mapLayers });
});
app.get("/api/seasonal-estimate/historical", (req, res) => {
  const barangayName = typeof req.query.barangay === "string" ? req.query.barangay.trim() : "";
  if (!barangayName || barangayName.length > 80) {
    return res.status(400).json({ error: "Choose a valid barangay for the historical climate baseline." });
  }
  const barangay = db.prepare(`
    SELECT name, historical_climate_filename AS filename,
      historical_climate_title AS title, historical_climate_coverage AS coverage,
      historical_climate_json AS climateJson
    FROM barangays WHERE name = ? COLLATE NOCASE AND active = 1
  `).get(barangayName);
  if (!barangay) return res.status(404).json({ error: "The selected barangay is not available." });
  if (!barangay.climateJson) {
    return res.status(404).json({ error: `No historical climate data is available for ${barangay.name}.` });
  }
  try {
    res.set("Cache-Control", "no-store");
    return res.json({
      barangayName: barangay.name,
      filename: barangay.filename,
      title: barangay.title,
      coverage: barangay.coverage,
      ...JSON.parse(barangay.climateJson),
    });
  } catch (error) {
    console.error(`Could not parse historical climate data for ${barangay.name}.`, error);
    return res.status(500).json({ error: "The historical climate data could not be loaded." });
  }
});
app.get(
  "/api/farmer/crop-recommendations",
  requireFarmer,
  cropRecommendationsLimiter,
  async (req, res) => {
    const barangayName = typeof req.query.barangay === "string" ? req.query.barangay.trim() : "";
    const plantingDate = typeof req.query.plantingDate === "string" ? req.query.plantingDate : "";
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(plantingDate)
      ? new Date(`${plantingDate}T00:00:00.000Z`)
      : null;
    if (!barangayName || barangayName.length > 80 || !parsedDate ||
        !Number.isFinite(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== plantingDate) {
      return res.status(400).json({
        error: "Choose an active barangay and a valid planting date in YYYY-MM-DD format.",
      });
    }
    try {
      validateCropPlantingDate(plantingDate);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const barangay = db.prepare(`
      SELECT name, latitude, longitude, historical_climate_filename AS filename,
        historical_climate_title AS title, historical_climate_coverage AS coverage,
        historical_climate_json AS climateJson
      FROM barangays WHERE name = ? COLLATE NOCASE AND active = 1
    `).get(barangayName);
    if (!barangay) return res.status(404).json({ error: "The selected barangay is not available." });
    if (!barangay.climateJson) {
      return res.status(404).json({
        error: `No historical climate data is available for ${barangay.name}.`,
      });
    }

    let historicalClimate;
    try {
      historicalClimate = {
        barangayName: barangay.name,
        filename: barangay.filename,
        title: barangay.title,
        coverage: barangay.coverage,
        ...JSON.parse(barangay.climateJson),
      };
    } catch (error) {
      console.error(`Could not parse historical climate data for ${barangay.name}.`, error);
      return res.status(500).json({ error: "Historical climate data could not be loaded." });
    }

    const crops = db.prepare(`
      SELECT id, name, note, crop_data AS algorithmData
      FROM crops WHERE active = 1 ORDER BY name
    `).all();
    try {
      const forecast = await fetchWeatherForecast(barangay.latitude, barangay.longitude);
      const recommendations = generateCropRecommendations({
        crops,
        barangay: barangay.name,
        farmerId: req.user.id,
        plantingDate,
        historicalClimate,
        weather: forecast,
        config: cropRecommendationConfig,
      });
      res.set("Cache-Control", "no-store");
      return res.json(recommendations);
    } catch (error) {
      console.error("Could not calculate full-growing-period crop recommendations.", error);
      return res.status(502).json({
        error: "Crop recommendations are temporarily unavailable. Please try again shortly.",
      });
    }
  },
);
app.get("/api/seasonal-estimate/manual", (_req, res) => {
  const forecast = db.prepare(`
    SELECT id, filename, forecast_json AS forecastJson
    FROM manual_seasonal_forecasts WHERE active = 1
  `).get();
  if (!forecast) return res.status(404).json({ error: "No manual seasonal forecast is selected." });
  try {
    res.set("Cache-Control", "no-store");
    return res.json({
      id: forecast.id,
      filename: forecast.filename,
      forecast: JSON.parse(forecast.forecastJson),
    });
  } catch (error) {
    console.error(`Could not parse active manual seasonal forecast ${forecast.id}.`, error);
    return res.status(500).json({ error: "The active manual seasonal forecast could not be loaded." });
  }
});
app.get("/api/notices", (_req, res) => {
  const notices = db.prepare(`
    SELECT id, title, body, severity, broadcast, created_at AS createdAt
    FROM notices WHERE active = 1 ORDER BY broadcast DESC, created_at DESC LIMIT 10
  `).all();
  res.json({ notices });
});

async function login(req, res, requiredRole) {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const user = db.prepare(`
    SELECT id, email, password_hash AS passwordHash, role, status, banned_until AS bannedUntil,
      favorite_location AS favoriteLocation, farmer_profile AS farmerProfile, created_at AS createdAt
    FROM users WHERE email = ?
  `)
    .get(email);
  const valid = user && passwordHashPattern.test(user.passwordHash)
    ? await bcrypt.compare(password, user.passwordHash)
    : false;
  if (!valid) return res.status(401).json({ error: "Email or password is incorrect." });
  if (user.role !== requiredRole) {
    return res.status(403).json({
      error: requiredRole === "admin"
        ? "Administrator access is restricted to authorized accounts."
        : "Farmer access is restricted to farmer accounts.",
    });
  }
  const now = new Date().toISOString();
  if (user.status === "banned" && user.bannedUntil && user.bannedUntil <= now) {
    db.prepare("UPDATE users SET status = 'active', banned_until = NULL WHERE id = ?").run(user.id);
    user.status = "active";
    user.bannedUntil = null;
  }
  if (user.status === "inactive") {
    return res.status(403).json({ error: "This account is deactivated. Contact an administrator." });
  }
  if (user.status === "banned") {
    return res.status(403).json({
      error: user.bannedUntil
        ? `This account is temporarily banned until ${new Date(user.bannedUntil).toLocaleString()}.`
        : "This account is permanently banned.",
    });
  }
  const session = createSession(user.id);
  res.cookie(cookieName, session.token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "strict",
    expires: new Date(session.expiresAt),
    path: "/",
  });
  let favoriteLocation = null;
  if (user.favoriteLocation) {
    try {
      favoriteLocation = JSON.parse(user.favoriteLocation);
    } catch (error) {
      console.error("Could not parse a saved favorite location.", error);
    }
  }
  return res.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      favoriteLocation,
      farmerProfile: parseFarmerProfile(user.farmerProfile),
      createdAt: user.createdAt,
    },
  });
}

app.post("/api/auth/login", authLimiter, (req, res) => login(req, res, "admin"));
app.post("/api/auth/farmer-login", authLimiter, (req, res) => login(req, res, "user"));

app.post("/api/auth/register", authLimiter, async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (password.length < 12 || password.length > 128) {
    return res.status(400).json({ error: "Password must be 12–128 characters." });
  }
  const normalizedProfile = normalizeFarmerProfile(req.body);
  if (normalizedProfile.error) {
    return res.status(400).json({ error: normalizedProfile.error });
  }
  if (registrationEmailJsSettingCount !== registrationEmailJsSettings.length) {
    return res.status(503).json({ error: "Registration email is not configured on this server. Contact your administrator." });
  }
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) {
    return res.status(409).json({ error: "An account with this email already exists." });
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const userId = randomUUID();
  const registrationId = randomUUID();
  const code = String(randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + passwordResetChallengeTtlMs).toISOString();
  const profile = normalizedProfile.profile;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`
      INSERT INTO users (id, email, password_hash, role, status, farmer_profile, phone)
      VALUES (?, ?, ?, 'user', 'inactive', ?, ?)
    `).run(userId, email, passwordHash, JSON.stringify(profile), profile.phone || null);
    db.prepare(`
      INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, challenge_id, code_hash)
      VALUES (?, ?, ?, ?, ?)
    `).run(hashToken(registrationId), userId, expiresAt, registrationId, hashToken(code));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    if (error?.code === "ERR_SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "An account with this email already exists." });
    }
    throw error;
  }

  try {
    await sendRegistrationVerification(email, profile.name, code);
  } catch (error) {
    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
    console.error("Could not deliver a registration email.", error);
    return res.status(502).json({ error: "The verification email could not be sent. Please try again." });
  }
  return res.status(202).json({
    verificationRequired: true,
    registrationId,
    email,
    expiresInSeconds: passwordResetChallengeTtlMs / 1000,
  });
});

app.post("/api/auth/register/resend", authLimiter, async (req, res) => {
  const registrationId = typeof req.body?.registrationId === "string" ? req.body.registrationId : "";
  const challenge = db.prepare(`
    SELECT c.challenge_id AS id, c.user_id AS userId, c.expires_at AS expiresAt,
      u.email, u.role, u.status, u.farmer_profile AS farmerProfile
    FROM password_reset_tokens c
    JOIN users u ON u.id = c.user_id
    WHERE c.challenge_id = ?
  `).get(registrationId);
  if (!challenge || challenge.role !== "user" || challenge.status !== "inactive" ||
      challenge.expiresAt <= new Date().toISOString()) {
    return res.status(400).json({ error: "The registration request has expired. Please create a new account." });
  }
  if (registrationEmailJsSettingCount !== registrationEmailJsSettings.length) {
    return res.status(503).json({ error: "Registration email is not configured on this server. Contact your administrator." });
  }
  const code = String(randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + passwordResetChallengeTtlMs).toISOString();
  db.prepare("UPDATE password_reset_tokens SET code_hash = ?, attempts = 0, expires_at = ? WHERE challenge_id = ?")
    .run(hashToken(code), expiresAt, registrationId);
  let profile = {};
  try {
    profile = JSON.parse(challenge.farmerProfile || "{}");
  } catch {
    profile = {};
  }
  try {
    await sendRegistrationVerification(challenge.email, profile.name || "Farmer", code);
  } catch (error) {
    console.error("Could not resend a registration email.", error);
    return res.status(502).json({ error: "The verification email could not be sent. Please try again." });
  }
  return res.json({ message: "A new verification code was sent.", expiresInSeconds: passwordResetChallengeTtlMs / 1000 });
});

app.post("/api/auth/register/verify", authLimiter, async (req, res) => {
  const registrationId = typeof req.body?.registrationId === "string" ? req.body.registrationId : "";
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: "Enter the 6-digit verification code." });
  }
  const challenge = db.prepare(`
    SELECT c.challenge_id AS id, c.user_id AS userId, c.code_hash AS codeHash,
      c.attempts, c.expires_at AS expiresAt, u.email, u.role, u.status,
      u.favorite_location AS favoriteLocation, u.farmer_profile AS farmerProfile,
      u.created_at AS createdAt
    FROM password_reset_tokens c JOIN users u ON u.id = c.user_id
    WHERE c.challenge_id = ?
  `).get(registrationId);
  if (!challenge || challenge.role !== "user" || challenge.status !== "inactive" ||
      challenge.expiresAt <= new Date().toISOString()) {
    if (challenge) db.prepare("DELETE FROM password_reset_tokens WHERE challenge_id = ?").run(challenge.id);
    return res.status(400).json({ error: "The registration request has expired. Please create a new account." });
  }
  if (!codeMatches(challenge.codeHash, hashToken(code))) {
    const attempts = challenge.attempts + 1;
    if (attempts >= 5) db.prepare("DELETE FROM password_reset_tokens WHERE challenge_id = ?").run(challenge.id);
    else db.prepare("UPDATE password_reset_tokens SET attempts = ? WHERE challenge_id = ?").run(attempts, challenge.id);
    return res.status(400).json({
      error: attempts >= 5
        ? "Too many incorrect attempts. Please request a new verification code."
        : "That verification code is incorrect.",
    });
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const validChallenge = db.prepare(`
      SELECT c.user_id AS userId
      FROM password_reset_tokens c JOIN users u ON u.id = c.user_id
      WHERE c.challenge_id = ? AND c.expires_at > ? AND u.role = 'user' AND u.status = 'inactive'
    `).get(registrationId, new Date().toISOString());
    if (!validChallenge) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "The registration request has expired. Please create a new account." });
    }
    db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(validChallenge.userId);
    db.prepare("DELETE FROM password_reset_tokens WHERE challenge_id = ?").run(registrationId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const session = createSession(challenge.userId);
  res.cookie(cookieName, session.token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "strict",
    expires: new Date(session.expiresAt),
    path: "/",
  });
  return res.json({
    user: {
      id: challenge.userId,
      email: challenge.email,
      role: challenge.role,
      favoriteLocation: challenge.favoriteLocation
        ? JSON.parse(challenge.favoriteLocation)
        : null,
      farmerProfile: parseFarmerProfile(challenge.farmerProfile),
      createdAt: challenge.createdAt,
    },
  });
});

app.post("/api/auth/forgot-password", forgotPasswordLimiter, async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (passwordResetEmailJsSettingCount !== passwordResetEmailJsSettings.length) {
    return res.status(503).json({ error: "Password recovery is not configured on this server. Contact your administrator." });
  }

  const genericResponse = {
    message: "If this email belongs to an account, a verification code will be sent.",
  };
  const user = db.prepare("SELECT id, role, farmer_profile AS farmerProfile FROM users WHERE email = ?").get(email);
  if (!user || user.role !== "admin") return res.status(202).json(genericResponse);

  const recentRequest = db.prepare(`
    SELECT 1 FROM password_reset_tokens
    WHERE user_id = ? AND challenge_id IS NOT NULL AND created_at > datetime('now', '-1 minute')
  `).get(user.id);
  if (recentRequest) return res.status(202).json(genericResponse);

  db.prepare("DELETE FROM password_reset_tokens WHERE challenge_id IS NOT NULL AND expires_at <= ?")
    .run(new Date().toISOString());
  db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ? AND challenge_id IS NOT NULL").run(user.id);
  const challengeId = randomUUID();
  const code = String(randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + passwordResetChallengeTtlMs).toISOString();
  db.prepare(`
    INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, challenge_id, code_hash)
    VALUES (?, ?, ?, ?, ?)
  `).run(hashToken(challengeId), user.id, expiresAt, challengeId, hashToken(code));
  let profile = {};
  try {
    profile = JSON.parse(user.farmerProfile || "{}");
  } catch {
    profile = {};
  }
  try {
    await sendPasswordResetVerification(email, profile.name || "Administrator", code);
  } catch (error) {
    db.prepare("DELETE FROM password_reset_tokens WHERE challenge_id = ?").run(challengeId);
    console.error("Could not deliver a password reset email.", error);
    return res.status(502).json({ error: "The verification email could not be sent. Please try again." });
  }
  return res.status(202).json({
    verificationRequired: true,
    challengeId,
    email,
    expiresInSeconds: passwordResetChallengeTtlMs / 1000,
  });
});

app.post("/api/auth/forgot-password/resend", forgotPasswordLimiter, async (req, res) => {
  const challengeId = typeof req.body?.challengeId === "string" ? req.body.challengeId : "";
  const challenge = db.prepare(`
    SELECT c.challenge_id AS id, c.user_id AS userId, c.expires_at AS expiresAt,
      u.email, u.role, u.farmer_profile AS farmerProfile
    FROM password_reset_tokens c
    JOIN users u ON u.id = c.user_id
    WHERE c.challenge_id = ?
  `).get(challengeId);
  if (!challenge || challenge.role !== "admin" || challenge.expiresAt <= new Date().toISOString()) {
    return res.status(400).json({ error: "The verification request has expired. Please request a new code." });
  }
  const code = String(randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + passwordResetChallengeTtlMs).toISOString();
  db.prepare("UPDATE password_reset_tokens SET code_hash = ?, attempts = 0, expires_at = ? WHERE challenge_id = ?")
    .run(hashToken(code), expiresAt, challengeId);
  let profile = {};
  try {
    profile = JSON.parse(challenge.farmerProfile || "{}");
  } catch {
    profile = {};
  }
  try {
    await sendPasswordResetVerification(challenge.email, profile.name || "Administrator", code);
  } catch (error) {
    console.error("Could not resend a password reset email.", error);
    return res.status(502).json({ error: "The verification email could not be sent. Please try again." });
  }
  return res.json({ message: "A new verification code was sent.", expiresInSeconds: passwordResetChallengeTtlMs / 1000 });
});

app.post("/api/auth/forgot-password/verify", authLimiter, async (req, res) => {
  const challengeId = typeof req.body?.challengeId === "string" ? req.body.challengeId : "";
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: "Enter the 6-digit verification code." });
  const challenge = db.prepare(`
    SELECT c.challenge_id AS id, c.user_id AS userId, c.code_hash AS codeHash,
      c.attempts, c.expires_at AS expiresAt, u.role
    FROM password_reset_tokens c JOIN users u ON u.id = c.user_id
    WHERE c.challenge_id = ?
  `).get(challengeId);
  if (!challenge || challenge.role !== "admin" || challenge.expiresAt <= new Date().toISOString()) {
    if (challenge) db.prepare("DELETE FROM password_reset_tokens WHERE challenge_id = ?").run(challenge.id);
    return res.status(400).json({ error: "The verification request has expired. Please request a new code." });
  }
  if (!codeMatches(challenge.codeHash, hashToken(code))) {
    const attempts = challenge.attempts + 1;
    if (attempts >= 5) db.prepare("DELETE FROM password_reset_tokens WHERE challenge_id = ?").run(challenge.id);
    else db.prepare("UPDATE password_reset_tokens SET attempts = ? WHERE challenge_id = ?").run(attempts, challenge.id);
    return res.status(400).json({
      error: attempts >= 5
        ? "Too many incorrect attempts. Please request a new verification code."
        : "That verification code is incorrect.",
    });
  }
  const token = randomBytes(32).toString("base64url");
  db.exec("BEGIN IMMEDIATE");
  try {
    const validChallenge = db.prepare(`
      SELECT c.challenge_id AS id, c.user_id AS userId
      FROM password_reset_tokens c JOIN users u ON u.id = c.user_id
      WHERE c.challenge_id = ? AND c.expires_at > ? AND u.role = 'admin'
    `).get(challengeId, new Date().toISOString());
    if (!validChallenge) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "The verification request has expired. Please request a new code." });
    }
    db.prepare(`
      UPDATE password_reset_tokens
      SET token_hash = ?, expires_at = ?, challenge_id = NULL, code_hash = NULL, attempts = 0
      WHERE challenge_id = ?
    `).run(hashToken(token), new Date(Date.now() + 30 * 60 * 1000).toISOString(), challengeId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return res.json({ resetToken: token });
});

app.post("/api/auth/reset-password", authLimiter, async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return res.status(400).json({ error: "This password reset link is invalid or expired." });
  }
  if (password.length < 12 || password.length > 128) {
    return res.status(400).json({ error: "Password must be 12–128 characters." });
  }

  const tokenHash = hashToken(token);
  const now = new Date().toISOString();
  const reset = db.prepare(`
    SELECT c.user_id AS userId
    FROM password_reset_tokens c JOIN users u ON u.id = c.user_id
    WHERE c.token_hash = ? AND c.expires_at > ? AND u.role = 'admin'
  `)
    .get(tokenHash, now);
  if (!reset) return res.status(400).json({ error: "This password reset link is invalid or expired." });

  const passwordHash = await bcrypt.hash(password, 12);
  db.exec("BEGIN IMMEDIATE");
  try {
    const validToken = db.prepare(`
      SELECT c.user_id AS userId
      FROM password_reset_tokens c JOIN users u ON u.id = c.user_id
      WHERE c.token_hash = ? AND c.expires_at > ? AND u.role = 'admin'
    `)
      .get(tokenHash, new Date().toISOString());
    if (!validToken) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "This password reset link is invalid or expired." });
    }
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, validToken.userId);
    db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ?").run(validToken.userId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(validToken.userId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  res.clearCookie(cookieName, { httpOnly: true, secure: isProduction, sameSite: isProduction ? "none" : "strict", path: "/" });
  return res.json({ message: "Password reset successfully. Sign in with your new password." });
});

app.post("/api/auth/logout", (req, res) => {
  const token = req.cookies[cookieName];
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
  res.clearCookie(cookieName, { httpOnly: true, secure: isProduction, sameSite: isProduction ? "none" : "strict", path: "/" });
  return res.json({ status: "ok" });
});

app.get("/api/auth/me", (req, res) => res.json({ user: req.user }));
app.get("/api/user/terms-status", requireTermsAuth, (req, res) => {
  const terms = db.prepare("SELECT version FROM terms_of_use WHERE id = 1").get();
  if (!terms) return res.status(500).json({ error: "Terms and Conditions are not configured." });
  res.set("Cache-Control", "private, no-store");
  const acceptance = db.prepare(`
    SELECT terms_version AS termsVersion, accepted_at AS acceptedAt
    FROM terms_acceptances WHERE user_id = ?
  `).get(req.user.id);
  return res.json({
    version: terms.version,
    acceptedVersion: acceptance?.termsVersion ?? null,
    accepted: acceptance?.termsVersion === terms.version,
    acceptedAt: acceptance?.acceptedAt ?? null,
  });
});
app.post("/api/user/terms-acceptance", requireTermsAuth, (req, res) => {
  const version = req.body?.version;
  if (!Number.isSafeInteger(version) || version < 1) {
    return res.status(400).json({ error: "A valid Terms and Conditions version is required." });
  }
  const terms = db.prepare("SELECT version FROM terms_of_use WHERE id = 1").get();
  if (!terms) return res.status(500).json({ error: "Terms and Conditions are not configured." });
  if (version !== terms.version) {
    return res.status(409).json({ error: "The Terms and Conditions have changed. Review the current version before accepting." });
  }
  const acceptedAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO terms_acceptances (user_id, terms_version, accepted_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET terms_version = excluded.terms_version, accepted_at = excluded.accepted_at
  `).run(req.user.id, version, acceptedAt);
  res.set("Cache-Control", "private, no-store");
  return res.json({ accepted: true, version, acceptedAt });
});
app.get("/api/admin/farmer-profile-edit-requests", requireAuth, requireAdmin, (_req, res) => {
  res.set("Cache-Control", "private, no-store");
  const requests = db.prepare(`
    SELECT r.id, r.status, u.id AS userId, u.email AS farmerEmail, u.farmer_profile AS currentProfile,
      reviewer.email AS reviewedByEmail,
      strftime('%Y-%m-%dT%H:%M:%fZ', r.requested_at) AS requestedAt,
      strftime('%Y-%m-%dT%H:%M:%fZ', r.reviewed_at) AS reviewedAt,
      strftime('%Y-%m-%dT%H:%M:%fZ', r.completed_at) AS completedAt
    FROM farmer_profile_edit_requests r
    JOIN users u ON u.id = r.user_id
    LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
    ORDER BY r.requested_at DESC, r.rowid DESC LIMIT 200
  `).all().map((request) => ({
    ...request,
    currentProfile: parseFarmerProfile(request.currentProfile),
  }));
  const history = db.prepare(`
    SELECT h.id, h.user_id AS userId, u.email AS farmerEmail,
      h.previous_profile AS previousProfile, h.updated_profile AS updatedProfile,
      editor.email AS editorEmail, approver.email AS approvedByEmail,
      strftime('%Y-%m-%dT%H:%M:%fZ', h.updated_at) AS updatedAt
    FROM farmer_profile_history h
    JOIN users u ON u.id = h.user_id
    JOIN users editor ON editor.id = h.edited_by
    LEFT JOIN users approver ON approver.id = h.approved_by
    ORDER BY h.updated_at DESC, h.rowid DESC
  `).all().map((entry) => ({
    ...entry,
    previousProfile: parseFarmerProfile(entry.previousProfile),
    updatedProfile: parseFarmerProfile(entry.updatedProfile),
  }));
  return res.json({ requests, history });
});

app.patch("/api/admin/farmer-profile-edit-requests/:id", requireAuth, requireAdmin, (req, res) => {
  const { status } = req.body || {};
  if (!["approved", "rejected"].includes(status)) {
    return res.status(400).json({ error: "Choose approve or reject for this profile edit request." });
  }
  const updated = db.prepare(`
    UPDATE farmer_profile_edit_requests
    SET status = ?, reviewed_by = ?, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? AND status = 'pending'
  `).run(status, req.user.id, req.params.id);
  if (updated.changes !== 1) {
    const existing = db.prepare("SELECT id FROM farmer_profile_edit_requests WHERE id = ?").get(req.params.id);
    return res.status(existing ? 409 : 404).json({
      error: existing ? "This profile edit request has already been reviewed." : "Profile edit request not found.",
    });
  }
  return res.json({ status });
});

app.get("/api/user/farmer-profile-edit-request", requireFarmer, (req, res) => {
  const request = db.prepare(`
    SELECT id, status,
      strftime('%Y-%m-%dT%H:%M:%fZ', requested_at) AS requestedAt,
      strftime('%Y-%m-%dT%H:%M:%fZ', reviewed_at) AS reviewedAt,
      strftime('%Y-%m-%dT%H:%M:%fZ', completed_at) AS completedAt
    FROM farmer_profile_edit_requests
    WHERE user_id = ?
    ORDER BY requested_at DESC, rowid DESC
    LIMIT 1
  `).get(req.user.id) || null;
  res.set("Cache-Control", "private, no-store");
  return res.json({ request });
});

app.post("/api/user/farmer-profile-edit-request", requireFarmer, (req, res) => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const request = db.prepare(`
      SELECT id, status,
        strftime('%Y-%m-%dT%H:%M:%fZ', requested_at) AS requestedAt,
        strftime('%Y-%m-%dT%H:%M:%fZ', reviewed_at) AS reviewedAt,
        strftime('%Y-%m-%dT%H:%M:%fZ', completed_at) AS completedAt
      FROM farmer_profile_edit_requests
      WHERE user_id = ? AND status IN ('pending', 'approved')
      ORDER BY requested_at DESC, rowid DESC
      LIMIT 1
    `).get(req.user.id);
    if (request) {
      db.exec("COMMIT");
      return res.json({ request });
    }

    const id = randomUUID();
    db.prepare(`
      INSERT INTO farmer_profile_edit_requests (id, user_id, status)
      VALUES (?, ?, 'pending')
    `).run(id, req.user.id);
    const created = db.prepare(`
      SELECT id, status,
        strftime('%Y-%m-%dT%H:%M:%fZ', requested_at) AS requestedAt,
        strftime('%Y-%m-%dT%H:%M:%fZ', reviewed_at) AS reviewedAt,
        strftime('%Y-%m-%dT%H:%M:%fZ', completed_at) AS completedAt
      FROM farmer_profile_edit_requests WHERE id = ?
    `).get(id);
    db.exec("COMMIT");
    res.set("Cache-Control", "private, no-store");
    return res.status(201).json({ request: created });
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
});

app.put("/api/user/farmer-profile", requireFarmer, (req, res) => {
  const normalized = normalizeFarmerProfile(req.body);
  if (normalized.error) return res.status(400).json({ error: normalized.error });

  db.exec("BEGIN IMMEDIATE");
  try {
    const request = db.prepare(`
      SELECT id, reviewed_by AS reviewedBy
      FROM farmer_profile_edit_requests
      WHERE user_id = ? AND status = 'approved'
      ORDER BY requested_at DESC, rowid DESC
      LIMIT 1
    `).get(req.user.id);
    if (!request) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "Request administrator approval before changing your farm details." });
    }

    const profile = normalized.profile;
    const previousProfile = JSON.stringify(req.user.farmerProfile || {});
    db.prepare(`
      UPDATE users SET farmer_profile = ?, phone = ? WHERE id = ?
    `).run(JSON.stringify(profile), profile.phone ?? null, req.user.id);
    db.prepare(`
      INSERT INTO farmer_profile_history
        (id, request_id, user_id, edited_by, approved_by, previous_profile, updated_profile)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      request.id,
      req.user.id,
      req.user.id,
      request.reviewedBy,
      previousProfile,
      JSON.stringify(profile),
    );
    const completed = db.prepare(`
      UPDATE farmer_profile_edit_requests
      SET status = 'completed', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND status = 'approved'
    `).run(request.id);
    if (completed.changes !== 1) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "This profile edit approval is no longer available." });
    }
    db.exec("COMMIT");
    res.set("Cache-Control", "private, no-store");
    return res.json({ requestStatus: "completed", farmerProfile: profile });
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
});

app.get("/api/admin/reports/:id/photo", requireAuth, requireAdmin, (req, res) => {
  const report = db.prepare("SELECT image_mime AS mime, image_data AS image, status FROM disease_reports WHERE id = ?").get(req.params.id);
  if (!report) return res.status(404).json({ error: "Report photo not found." });
  const photo = validImage(report.image);
  if (!photo) {
    console.error(`Stored photo for disease report ${req.params.id} is invalid.`);
    return res.status(500).json({ error: "Report photo could not be loaded." });
  }
  res.set("Cache-Control", "private, no-store");
  return res.type(report.mime).send(photo.bytes);
});

app.get("/api/farmer/reports", requireFarmer, (_req, res) => {
  const reports = db.prepare(`
    SELECT r.id, r.barangay, r.crop, r.variety, r.symptoms, r.diagnosis,
      r.recommendation, r.status, u.farmer_profile AS farmerProfile,
      strftime('%Y-%m-%dT%H:%M:%fZ', r.created_at) AS createdAt,
      1 AS hasPhoto
    FROM disease_reports r
    JOIN users u ON u.id = r.author_id
    WHERE r.status = 'published'
    ORDER BY r.created_at DESC, r.rowid DESC
    LIMIT 100
  `).all().map(({ farmerProfile, ...report }) => {
    const profile = parseFarmerProfile(farmerProfile);
    return {
      ...report,
      author: typeof profile?.name === "string" && profile.name.trim()
        ? profile.name.trim()
        : "Farmer",
    };
  });
  res.set("Cache-Control", "private, no-store");
  return res.json({ reports });
});

app.get("/api/farmer/crop-analysis/status", requireFarmer, async (_req, res) => {
  try {
    const response = await fetch(new URL("/health", cropAnalysisServiceUrl), {
      headers: cropAnalysisServiceToken
        ? { Authorization: `Bearer ${cropAnalysisServiceToken}` }
        : {},
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) {
      return res.json({
        available: false,
        error: response.status === 401
          ? "The AniTaya AI service credentials do not match."
          : response.status === 503
            ? "The AniTaya crop analysis model is starting. Check the connection again shortly."
            : `The AniTaya AI service returned status ${response.status}.`,
      });
    }
    const health = await response.json();
    return res.json({
      available: health.status === "ready",
      error: health.status === "ready"
        ? null
        : "The AniTaya crop analysis model is not ready yet.",
    });
  } catch (error) {
    console.warn("The AniTaya crop analysis service is not reachable.", error.message);
    return res.json({
      available: false,
      error: "The AniTaya AI service is not running. Start it with npm run dev:ai.",
    });
  }
});

app.post("/api/farmer/crop-analysis", requireFarmer, cropAnalysisLimiter, async (req, res) => {
  const { image } = req.body || {};
  const photo = validImage(image);
  if (!photo) {
    return res.status(400).json({
      error: "Provide a JPEG, PNG, or WebP corn leaf photo no larger than 450 KB.",
    });
  }

  const form = new FormData();
  form.append(
    "image",
    new Blob([photo.bytes], { type: photo.mime }),
    `corn-leaf.${photo.mime.split("/")[1]}`,
  );
  let response;
  try {
    response = await fetch(new URL("/analyze", cropAnalysisServiceUrl), {
      method: "POST",
      body: form,
      headers: cropAnalysisServiceToken
        ? { Authorization: `Bearer ${cropAnalysisServiceToken}` }
        : {},
      signal: AbortSignal.timeout(90_000),
    });
  } catch (error) {
    console.error("The AniTaya crop analysis service request failed.", error);
    return res.status(502).json({ error: "The AI service could not analyze this photo. Please try again." });
  }

  let analysis;
  try {
    analysis = await response.json();
  } catch (error) {
    console.error("The AniTaya crop analysis service returned invalid JSON.", error);
    return res.status(502).json({ error: "The AI service returned an invalid result." });
  }
  if (!response.ok) {
    const status = [400, 413, 415, 503].includes(response.status) ? response.status : 502;
    return res.status(status).json({
      error: typeof analysis.detail === "string"
        ? analysis.detail
        : "The AI service could not analyze this photo.",
    });
  }

  if (!["success", "uncertain"].includes(analysis.status) ||
      !Number.isFinite(analysis.confidence) || analysis.confidence < 0 ||
      analysis.confidence > 100 ||
      (analysis.status === "success" && typeof analysis.disease !== "string") ||
      typeof analysis.recommendation !== "string" ||
      typeof analysis.cause !== "string" || analysis.cause.length > 1500 ||
      typeof analysis.treatment !== "string" || analysis.treatment.length > 1500 ||
      typeof analysis.prevention !== "string" || analysis.prevention.length > 1500) {
    console.error("The AniTaya crop analysis service returned an incomplete prediction.");
    return res.status(502).json({ error: "The AI service returned an invalid result." });
  }

  const id = randomUUID();
  const createdAt = new Date();
  const record = {
    _id: id,
    userId: req.user.id,
    crop: "Corn",
    status: analysis.status,
    disease: analysis.disease,
    confidence: analysis.confidence,
    message: analysis.message || null,
    cause: analysis.cause,
    treatment: analysis.treatment,
    prevention: analysis.prevention,
    recommendation: analysis.recommendation,
    alternatives: Array.isArray(analysis.alternatives) ? analysis.alternatives : [],
    modelId: "ixrbhii/maize-disease-convnext",
    analysisType: "image-classification",
    imageMime: photo.mime,
    imageData: photo.dataUrl,
    createdAt,
  };
  await insertCropAnalysisRecord(record);

  res.set("Cache-Control", "private, no-store");
  return res.json({
    id,
    crop: record.crop,
    status: record.status,
    disease: record.disease,
    confidence: record.confidence,
    message: record.message,
    cause: record.cause,
    treatment: record.treatment,
    prevention: record.prevention,
    recommendation: record.recommendation,
    alternatives: record.alternatives,
    modelId: record.modelId,
    analysisType: record.analysisType,
    createdAt: createdAt.toISOString(),
    imageUrl: `/api/farmer/crop-analysis/${id}/image`,
  });
});

app.get("/api/farmer/crop-analysis/history", requireFarmer, async (req, res) => {
  const analyses = await listCropAnalysisRecords(req.user.id);
  res.set("Cache-Control", "private, no-store");
  return res.json({
    analyses: analyses.map(({ _id, imageMime, imageData, ...analysis }) => ({
      ...analysis,
      id: _id,
      imageUrl: `/api/farmer/crop-analysis/${_id}/image`,
    })),
  });
});

app.get("/api/farmer/crop-analysis/:id/image", requireFarmer, async (req, res) => {
  const record = await findCropAnalysisImage(req.params.id, req.user.id);
  if (!record) return res.status(404).json({ error: "Analysis photo not found." });
  const photo = validImage(record.imageData);
  if (!photo) {
    console.error(`Stored crop analysis photo ${req.params.id} is invalid.`);
    return res.status(500).json({ error: "Analysis photo could not be loaded." });
  }
  res.set("Cache-Control", "private, no-store");
  return res.type(record.imageMime).send(photo.bytes);
});

app.post("/api/farmer/crop-analysis/:id/report", requireFarmer, async (req, res) => {
  const analysis = await findCropAnalysisRecord(req.params.id, req.user.id);
  if (!analysis) return res.status(404).json({ error: "Crop analysis report not found." });
  if (analysis.status !== "success" || typeof analysis.disease !== "string") {
    return res.status(400).json({
      error: "An uncertain crop analysis cannot be reported as a predicted disease. Try a clearer photo first.",
    });
  }
  if (typeof analysis.cause !== "string" ||
      typeof analysis.treatment !== "string" ||
      typeof analysis.prevention !== "string") {
    return res.status(409).json({
      error: "This older analysis does not contain report guidance. Analyze the photo again before sharing it.",
    });
  }

  const profileBarangay = req.user.farmerProfile?.barangay;
  const barangay = typeof profileBarangay === "string"
    ? db.prepare("SELECT name FROM barangays WHERE active = 1 AND name = ? COLLATE NOCASE")
      .get(profileBarangay.trim())?.name
    : null;
  const crop = typeof analysis.crop === "string"
    ? db.prepare("SELECT name FROM crops WHERE active = 1 AND name = ? COLLATE NOCASE")
      .get(analysis.crop.trim())?.name
    : null;
  const photo = validImage(analysis.imageData);
  if (!barangay || !crop || !photo) {
    return res.status(409).json({
      error: "A current active profile barangay, crop, and analysis photo are required to share this report.",
    });
  }

  const reportId = `analysis-${analysis._id}`;
  const existing = db.prepare("SELECT id, author_id AS authorId, status FROM disease_reports WHERE id = ?")
    .get(reportId);
  if (existing && existing.authorId !== req.user.id) {
    return res.status(409).json({ error: "This analysis report ID is already in use." });
  }

  let communityReport;
  try {
    communityReport = buildCommunityAnalysisReport(analysis);
  } catch (error) {
    if (error instanceof RangeError) {
      return res.status(409).json({ error: error.message });
    }
    throw error;
  }

  if (!existing) {
    db.prepare(`
      INSERT INTO disease_reports
        (id, author_id, barangay, crop, variety, symptoms, diagnosis, recommendation,
         image_mime, image_data, status)
      VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, 'pending')
    `).run(
      reportId,
      req.user.id,
      barangay,
      crop,
      communityReport.symptoms,
      communityReport.diagnosis,
      communityReport.recommendation,
      photo.mime,
      photo.dataUrl,
    );
  }
  if (analysis.communityReportId !== reportId) {
    await markCropAnalysisCommunityReport(analysis._id, req.user.id, reportId);
  }

  res.set("Cache-Control", "private, no-store");
  return res.status(existing ? 200 : 201).json({
    id: reportId,
    status: existing?.status ?? "pending",
    message: existing
      ? "This analysis has already been submitted for administrator review."
      : "Your analysis was submitted for administrator review before it appears in the community.",
  });
});

app.post("/api/farmer/reports", requireFarmer, (req, res) => {
  const { barangay, crop, variety = "", symptoms, image } = req.body || {};
  const selectedBarangay = typeof barangay === "string"
    ? barangay.trim().toLocaleLowerCase() === "claveria"
      ? "Claveria"
      : db.prepare("SELECT name FROM barangays WHERE active = 1 AND name = ? COLLATE NOCASE")
        .get(barangay.trim())?.name
    : null;
  const selectedCrop = typeof crop === "string" && crop.trim().toLocaleLowerCase() === "other"
    ? "Other"
    : typeof crop === "string"
      ? db.prepare("SELECT name FROM crops WHERE active = 1 AND name = ? COLLATE NOCASE")
        .get(crop.trim())?.name
      : null;
  const photo = validImage(image);
  if (!selectedBarangay || !selectedCrop ||
      typeof variety !== "string" || variety.trim().length > 80 ||
      typeof symptoms !== "string" || symptoms.trim().length < 8 || symptoms.trim().length > 2400 ||
      !photo) {
    return res.status(400).json({
      error: "Provide an active barangay and crop, symptoms between 8 and 2400 characters, and a JPEG, PNG, or WebP photo no larger than 450 KB.",
    });
  }

  const id = randomUUID();
  db.prepare(`
    INSERT INTO disease_reports
      (id, author_id, barangay, crop, variety, symptoms, diagnosis, recommendation,
       image_mime, image_data, status)
    VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, 'pending')
  `).run(
    id,
    req.user.id,
    selectedBarangay,
    selectedCrop,
    variety.trim(),
    symptoms.trim(),
    photo.mime,
    photo.dataUrl,
  );
  res.set("Cache-Control", "private, no-store");
  return res.status(201).json({ id, status: "pending" });
});

app.get("/api/farmer/reports/:id/photo", requireFarmer, (req, res) => {
  const report = db.prepare(`
    SELECT image_mime AS mime, image_data AS image
    FROM disease_reports
    WHERE id = ? AND status = 'published'
  `).get(req.params.id);
  if (!report) return res.status(404).json({ error: "Report photo not found." });
  const photo = validImage(report.image);
  if (!photo) {
    console.error(`Stored photo for farmer disease report ${req.params.id} is invalid.`);
    return res.status(500).json({ error: "Report photo could not be loaded." });
  }
  res.set("Cache-Control", "private, no-store");
  return res.type(report.mime).send(photo.bytes);
});

app.get("/api/benefit-options", requireFarmer, (_req, res) => {
  const options = db.prepare(`
    SELECT category, cost_credits AS costCredits
    FROM benefit_options
    ORDER BY rowid
  `).all();
  res.set("Cache-Control", "private, no-store");
  return res.json({ options });
});

app.get("/api/farmer/benefits", requireFarmer, (req, res) => {
  const account = db.prepare(`
    SELECT benefit_credits AS credits FROM users WHERE id = ? AND role = 'user'
  `).get(req.user.id);
  const requests = db.prepare(`
    SELECT id, category, barangay, details, status, admin_message AS adminMessage,
      delivery_method AS deliveryMethod, credit_cost AS creditCost,
      credit_refunded AS creditsRefunded,
      CASE WHEN status = 'fulfilled' THEN 4 ELSE progress_stage END AS progressStage,
      strftime('%Y-%m-%dT%H:%M:%fZ', created_at) AS createdAt
    FROM benefit_requests
    WHERE user_id = ?
    ORDER BY created_at DESC, rowid DESC
    LIMIT 100
  `).all(req.user.id);
  res.set("Cache-Control", "private, no-store");
  return res.json({ credits: account?.credits ?? 0, requests });
});

app.post("/api/farmer/benefits", requireFarmer, (req, res) => {
  const { category, barangay, details, deliveryMethod = "delivery" } = req.body || {};
  const normalizedCategory = typeof category === "string" ? category.trim() : "";
  const normalizedBarangay = typeof barangay === "string" ? barangay.trim() : "";
  const normalizedDetails = typeof details === "string" ? details.trim() : "";
  if (!normalizedCategory || normalizedCategory.length > 100 ||
      !normalizedBarangay || normalizedBarangay.length > 100 ||
      normalizedDetails.length < 10 || normalizedDetails.length > 800 ||
      !["delivery", "pickup"].includes(deliveryMethod)) {
    return res.status(400).json({
      error: "Choose a support option and barangay, enter 10 to 800 characters of details, and select delivery or pickup.",
    });
  }
  const option = db.prepare(`
    SELECT category, cost_credits AS costCredits
    FROM benefit_options WHERE category = ? COLLATE NOCASE
  `).get(normalizedCategory);
  if (!option) return res.status(400).json({ error: "Choose an available support option." });
  const selectedBarangay = normalizedBarangay.toLocaleLowerCase() === "claveria"
    ? "Claveria"
    : db.prepare("SELECT name FROM barangays WHERE active = 1 AND name = ? COLLATE NOCASE")
      .get(normalizedBarangay)?.name;
  if (!selectedBarangay) {
    return res.status(400).json({ error: "Choose an active barangay in Claveria." });
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const account = db.prepare(`
      SELECT benefit_credits AS credits FROM users WHERE id = ? AND role = 'user'
    `).get(req.user.id);
    if (!account) {
      db.exec("ROLLBACK");
      return res.status(404).json({ error: "Farmer account not found." });
    }
    if (account.credits < option.costCredits) {
      db.exec("ROLLBACK");
      return res.status(409).json({
        error: `This request costs ${option.costCredits} credits; your balance is ${account.credits}.`,
      });
    }
    const id = randomUUID();
    db.prepare(`
      UPDATE users SET benefit_credits = benefit_credits - ? WHERE id = ?
    `).run(option.costCredits, req.user.id);
    db.prepare(`
      INSERT INTO benefit_requests
        (id, user_id, category, barangay, details, delivery_method,
         credit_cost, credit_charged)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      req.user.id,
      option.category,
      selectedBarangay,
      normalizedDetails,
      deliveryMethod,
      option.costCredits,
      option.costCredits > 0 ? 1 : 0,
    );
    if (option.costCredits > 0) {
      recordBenefitCreditTransaction(
        req.user.id,
        -option.costCredits,
        `Support request: ${option.category}`,
        req.user.id,
        id,
      );
    }
    db.exec("COMMIT");
    res.set("Cache-Control", "private, no-store");
    return res.status(201).json({
      id,
      status: "pending",
      credits: account.credits - option.costCredits,
    });
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
});

app.get("/api/admin/benefits", requireAuth, requireAdmin, (_req, res) => {
  res.set("Cache-Control", "private, no-store");
  const requests = db.prepare(`
    SELECT b.id, b.category, b.barangay, b.details, b.status, b.admin_message AS adminMessage,
      b.delivery_method AS deliveryMethod,
      b.credit_cost AS creditCost, b.credit_refunded AS creditsRefunded,
      CASE WHEN b.status = 'fulfilled' THEN 4 ELSE b.progress_stage END AS progressStage,
      u.email AS farmerEmail,
      strftime('%Y-%m-%dT%H:%M:%fZ', b.created_at) AS createdAt
    FROM benefit_requests b JOIN users u ON u.id = b.user_id
    ORDER BY b.created_at DESC LIMIT 100
  `).all();
  const options = db.prepare(`
    SELECT category, cost_credits AS costCredits FROM benefit_options ORDER BY rowid
  `).all();
  const accounts = db.prepare(`
    SELECT id, email, benefit_credits AS credits FROM users
    WHERE role = 'user' ORDER BY email COLLATE NOCASE
  `).all();
  return res.json({ requests, options, accounts });
});

app.patch("/api/admin/benefits/:id", requireAuth, requireAdmin, (req, res) => {
  const { status, message, progressStage } = req.body || {};
  if (status !== undefined && !["pending", "approved", "fulfilled", "rejected"].includes(status)) {
    return res.status(400).json({ error: "Choose a valid benefit request status." });
  }
  if (progressStage !== undefined && (!Number.isInteger(progressStage) || progressStage < 0 || progressStage > 4)) {
    return res.status(400).json({ error: "Choose a valid package progress checkpoint." });
  }
  if (status !== undefined && progressStage !== undefined) {
    return res.status(400).json({ error: "Update request status or package progress separately." });
  }
  if (message !== undefined && (typeof message !== "string" || message.trim().length < 1 || message.trim().length > 1000)) {
    return res.status(400).json({ error: "Enter a message between 1 and 1000 characters." });
  }
  if (status === undefined && message === undefined && progressStage === undefined) {
    return res.status(400).json({ error: "Provide a status, package progress, or message update." });
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = db.prepare(`
      SELECT id, user_id AS userId, category, status, credit_cost AS creditCost,
        credit_charged AS creditCharged, credit_refunded AS creditRefunded
      FROM benefit_requests WHERE id = ?
    `).get(req.params.id);
    if (!existing) {
      db.exec("ROLLBACK");
      return res.status(404).json({ error: "Benefit request not found." });
    }
    if (progressStage !== undefined && status === undefined && !["approved", "fulfilled"].includes(existing.status)) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "Accept the request before updating package progress." });
    }

    let creditRefunded = existing.creditRefunded;
    if (status !== undefined && status !== existing.status) {
      if (status === "rejected" && existing.creditCharged && !existing.creditRefunded) {
        const account = db.prepare("SELECT benefit_credits AS credits FROM users WHERE id = ?").get(existing.userId);
        const refund = Math.min(existing.creditCost, maxBenefitCredits - account.credits);
        if (refund > 0) {
          db.prepare("UPDATE users SET benefit_credits = benefit_credits + ? WHERE id = ?")
            .run(refund, existing.userId);
          recordBenefitCreditTransaction(existing.userId, refund, `Refund: ${existing.category || "support request"} declined`, req.user.id, existing.id);
        }
        creditRefunded = 1;
      } else if (existing.creditRefunded && status !== "rejected") {
        const debit = db.prepare(`
          UPDATE users SET benefit_credits = benefit_credits - ?
          WHERE id = ? AND benefit_credits >= ?
        `).run(existing.creditCost, existing.userId, existing.creditCost);
        if (debit.changes !== 1) {
          const { benefit_credits: credits } = db.prepare("SELECT benefit_credits FROM users WHERE id = ?").get(existing.userId);
          db.exec("ROLLBACK");
          return res.status(409).json({
            error: `This request costs ${existing.creditCost} credits. The farmer's balance is ${credits}; add credits before re-accepting it.`,
          });
        }
        if (existing.creditCost > 0) {
          recordBenefitCreditTransaction(existing.userId, -existing.creditCost, `Support request restored: ${req.params.id}`, req.user.id, existing.id);
        }
        creditRefunded = 0;
      }
    }

    const updates = [];
    const values = [];
    if (status !== undefined) {
      updates.push("status = ?", "progress_stage = ?");
      values.push(status, status === "fulfilled" ? 4 : 0);
      updates.push("credit_refunded = ?");
      values.push(creditRefunded);
    } else if (progressStage !== undefined) {
      updates.push("status = ?", "progress_stage = ?");
      values.push(progressStage === 4 ? "fulfilled" : "approved", progressStage);
    }
    if (message !== undefined) { updates.push("admin_message = ?"); values.push(message.trim()); }
    values.push(req.params.id);
    db.prepare(`UPDATE benefit_requests SET ${updates.join(", ")} WHERE id = ?`).run(...values);
    db.exec("COMMIT");
    return res.json({ status: status ?? "ok" });
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
});

app.patch("/api/admin/benefit-options/:category", requireAuth, requireAdmin, (req, res) => {
  const { costCredits } = req.body || {};
  if (!Number.isSafeInteger(costCredits) || costCredits < 0 || costCredits > 1_000_000) {
    return res.status(400).json({ error: "Support option costs must be a whole number from 0 to 1,000,000 credits." });
  }
  const result = db.prepare("UPDATE benefit_options SET cost_credits = ? WHERE category = ?")
    .run(costCredits, req.params.category);
  if (!result.changes) return res.status(404).json({ error: "Support option not found." });
  return res.json({ category: req.params.category, costCredits });
});

app.post("/api/admin/benefit-credits", requireAuth, requireAdmin, (req, res) => {
  const { userId, operation, amount } = req.body || {};
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000 ||
      !["add", "subtract"].includes(operation) ||
      (userId !== undefined && (typeof userId !== "string" || !userId))) {
    return res.status(400).json({ error: "Choose an account or all farmers, add or subtract, and enter a whole number from 1 to 1,000,000." });
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const accounts = userId === undefined
      ? db.prepare("SELECT id, benefit_credits AS credits FROM users WHERE role = 'user'").all()
      : db.prepare("SELECT id, benefit_credits AS credits FROM users WHERE id = ? AND role = 'user'").all(userId);
    if (userId !== undefined && !accounts.length) {
      db.exec("ROLLBACK");
      return res.status(404).json({ error: "Farmer account not found." });
    }
    if (!accounts.length) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "There are no farmer accounts to adjust." });
    }

    let updatedUsers = 0;
    for (const account of accounts) {
      const credits = operation === "add"
        ? Math.min(maxBenefitCredits, account.credits + amount)
        : Math.max(0, account.credits - amount);
      const delta = credits - account.credits;
      if (delta === 0) continue;
      db.prepare("UPDATE users SET benefit_credits = ? WHERE id = ?").run(credits, account.id);
      recordBenefitCreditTransaction(account.id, delta, `Administrator ${operation} adjustment`, req.user.id);
      updatedUsers += 1;
    }
    db.exec("COMMIT");
    return res.json({ updatedUsers });
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
});

app.get("/api/admin/barangays", requireAuth, requireAdmin, (_req, res) => {
  const barangays = db.prepare(`
    SELECT id, name, latitude, longitude, active,
      historical_climate_filename AS historicalClimateFilename,
      historical_climate_title AS historicalClimateTitle,
      historical_climate_coverage AS historicalClimateCoverage,
      historical_climate_json IS NOT NULL AS historicalClimateAvailable
    FROM barangays ORDER BY name
  `).all().map((barangay) => ({
    ...barangay,
    historicalClimateAvailable: Boolean(barangay.historicalClimateAvailable),
  }));
  return res.json({ barangays });
});

app.post("/api/admin/barangays/:id/historical-climate", requireAuth, requireAdmin, (req, res) => {
  const barangay = db.prepare("SELECT id, name FROM barangays WHERE id = ?").get(req.params.id);
  if (!barangay) return res.status(404).json({ error: "Barangay not found." });
  const { filename, dataset } = req.body || {};
  if (!validHistoricalClimateFilename(filename)) {
    return res.status(400).json({ error: "Choose a valid .json historical climate file." });
  }
  let climate;
  try {
    climate = normalizeHistoricalClimateData(dataset, loadLatestPagasaOutlookSource());
  } catch (error) {
    if (error instanceof HistoricalClimateValidationError) {
      return res.status(400).json({ error: error.message });
    }
    throw error;
  }
  db.prepare(`
    UPDATE barangays
    SET historical_climate_filename = ?, historical_climate_title = ?,
      historical_climate_coverage = ?, historical_climate_json = ?
    WHERE id = ?
  `).run(filename, climate.title, climate.coverage, JSON.stringify(climate), barangay.id);
  return res.json({ status: "ok", title: climate.title, coverage: climate.coverage });
});

app.delete("/api/admin/barangays/:id/historical-climate", requireAuth, requireAdmin, (req, res) => {
  const result = db.prepare(`
    UPDATE barangays
    SET historical_climate_filename = NULL, historical_climate_title = NULL,
      historical_climate_coverage = NULL, historical_climate_json = NULL
    WHERE id = ?
  `).run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Barangay not found." });
  return res.json({ status: "ok" });
});

app.post("/api/admin/barangays", requireAuth, requireAdmin, (req, res) => {
  const { name, latitude, longitude } = req.body || {};
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 80 ||
      typeof latitude !== "number" || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      typeof longitude !== "number" || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: "Provide a barangay name and valid latitude and longitude." });
  }
  const id = randomUUID();
  try {
    db.prepare("INSERT INTO barangays (id, name, latitude, longitude) VALUES (?, ?, ?, ?)")
      .run(id, name.trim(), latitude, longitude);
  } catch (error) {
    if (error?.code?.includes("CONSTRAINT_UNIQUE")) return res.status(409).json({ error: "A barangay with that name already exists." });
    throw error;
  }
  return res.status(201).json({ id });
});

app.patch("/api/admin/barangays/:id", requireAuth, requireAdmin, (req, res) => {
  const current = db.prepare("SELECT id FROM barangays WHERE id = ?").get(req.params.id);
  if (!current) return res.status(404).json({ error: "Barangay not found." });
  const { name, latitude, longitude, active } = req.body || {};
  if (typeof active === "boolean" && name === undefined && latitude === undefined && longitude === undefined) {
    db.prepare("UPDATE barangays SET active = ? WHERE id = ?").run(Number(active), current.id);
    return res.json({ status: "ok" });
  }
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 80 ||
      typeof latitude !== "number" || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      typeof longitude !== "number" || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: "Provide a barangay name and valid latitude and longitude." });
  }
  try {
    db.prepare("UPDATE barangays SET name = ?, latitude = ?, longitude = ? WHERE id = ?")
      .run(name.trim(), latitude, longitude, current.id);
  } catch (error) {
    if (error?.code?.includes("CONSTRAINT_UNIQUE")) return res.status(409).json({ error: "A barangay with that name already exists." });
    throw error;
  }
  return res.json({ status: "ok" });
});

app.delete("/api/admin/barangays/:id", requireAuth, requireAdmin, (req, res) => {
  const result = db.prepare("DELETE FROM barangays WHERE id = ?").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Barangay not found." });
  return res.json({ status: "ok" });
});

app.get("/api/admin/manual-seasonal-forecasts", requireAuth, requireAdmin, (_req, res) => {
  const forecasts = db.prepare(`
    SELECT id, filename, title, active, created_at AS createdAt, updated_at AS updatedAt
    FROM manual_seasonal_forecasts ORDER BY active DESC, updated_at DESC, filename COLLATE NOCASE
  `).all().map((forecast) => ({ ...forecast, active: Boolean(forecast.active) }));
  return res.json({ forecasts });
});

app.get("/api/admin/manual-seasonal-forecasts/:id", requireAuth, requireAdmin, (req, res) => {
  const forecast = db.prepare(`
    SELECT id, filename, title, forecast_json AS forecastJson, active
    FROM manual_seasonal_forecasts WHERE id = ?
  `).get(req.params.id);
  if (!forecast) return res.status(404).json({ error: "Manual seasonal forecast not found." });
  try {
    return res.json({
      id: forecast.id,
      filename: forecast.filename,
      title: forecast.title,
      forecast: JSON.parse(forecast.forecastJson),
      active: Boolean(forecast.active),
    });
  } catch (error) {
    console.error(`Could not parse manual seasonal forecast ${forecast.id}.`, error);
    return res.status(500).json({ error: "The manual seasonal forecast could not be loaded." });
  }
});

app.post("/api/admin/manual-seasonal-forecasts", requireAuth, requireAdmin, (req, res) => {
  const { filename, forecast } = req.body || {};
  if (!validForecastFilename(filename) || !validManualForecastJson(forecast)) {
    return res.status(400).json({ error: "Choose a .json filename and provide a complete manual seasonal forecast." });
  }
  const id = randomUUID();
  try {
    db.prepare(`
      INSERT INTO manual_seasonal_forecasts (id, filename, title, forecast_json)
      VALUES (?, ?, ?, ?)
    `).run(id, filename, forecast.metadata.title.trim(), JSON.stringify(forecast));
  } catch (error) {
    if (error?.errcode === 2067 || error?.code?.includes("CONSTRAINT_UNIQUE")) {
      return res.status(409).json({ error: "A manual seasonal forecast with that filename already exists." });
    }
    throw error;
  }
  return res.status(201).json({ id });
});

app.patch("/api/admin/manual-seasonal-forecasts/:id", requireAuth, requireAdmin, (req, res) => {
  const current = db.prepare("SELECT id, active FROM manual_seasonal_forecasts WHERE id = ?").get(req.params.id);
  if (!current) return res.status(404).json({ error: "Manual seasonal forecast not found." });
  const { filename, forecast } = req.body || {};
  if (!validForecastFilename(filename) || !validManualForecastJson(forecast)) {
    return res.status(400).json({ error: "Choose a .json filename and provide a complete manual seasonal forecast." });
  }
  try {
    db.prepare(`
      UPDATE manual_seasonal_forecasts
      SET filename = ?, title = ?, forecast_json = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(filename, forecast.metadata.title.trim(), JSON.stringify(forecast), current.id);
  } catch (error) {
    if (error?.errcode === 2067 || error?.code?.includes("CONSTRAINT_UNIQUE")) {
      return res.status(409).json({ error: "A manual seasonal forecast with that filename already exists." });
    }
    throw error;
  }
  if (current.active) refreshStoredHistoricalClimate();
  return res.json({ status: "ok" });
});

app.post("/api/admin/manual-seasonal-forecasts/:id/activate", requireAuth, requireAdmin, (req, res) => {
  if (!db.prepare("SELECT 1 FROM manual_seasonal_forecasts WHERE id = ?").get(req.params.id)) {
    return res.status(404).json({ error: "Manual seasonal forecast not found." });
  }
  let transactionStarted = false;
  try {
    db.exec("BEGIN IMMEDIATE");
    transactionStarted = true;
    db.prepare("UPDATE manual_seasonal_forecasts SET active = 0 WHERE active = 1").run();
    db.prepare("UPDATE manual_seasonal_forecasts SET active = 1, updated_at = datetime('now') WHERE id = ?")
      .run(req.params.id);
    db.exec("COMMIT");
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) db.exec("ROLLBACK");
    throw error;
  }
  refreshStoredHistoricalClimate();
  return res.json({ status: "ok" });
});

app.post("/api/admin/manual-seasonal-forecasts/:id/hide", requireAuth, requireAdmin, (req, res) => {
  const result = db.prepare(`
    UPDATE manual_seasonal_forecasts
    SET active = 0, updated_at = datetime('now')
    WHERE id = ?
  `).run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Manual seasonal forecast not found." });
  refreshStoredHistoricalClimate();
  return res.json({ status: "ok" });
});

app.delete("/api/admin/manual-seasonal-forecasts/:id", requireAuth, requireAdmin, (req, res) => {
  const forecast = db.prepare("SELECT id, active FROM manual_seasonal_forecasts WHERE id = ?").get(req.params.id);
  if (!forecast) return res.status(404).json({ error: "Manual seasonal forecast not found." });
  const nextActive = db.prepare(`
    SELECT id FROM manual_seasonal_forecasts WHERE id != ?
    ORDER BY active DESC, created_at DESC, filename COLLATE NOCASE LIMIT 1
  `).get(forecast.id);
  if (!nextActive) {
    return res.status(409).json({ error: "The only manual seasonal forecast cannot be deleted. Add another forecast first." });
  }
  let transactionStarted = false;
  try {
    db.exec("BEGIN IMMEDIATE");
    transactionStarted = true;
    db.prepare("DELETE FROM manual_seasonal_forecasts WHERE id = ?").run(forecast.id);
    if (forecast.active && !db.prepare("SELECT 1 FROM manual_seasonal_forecasts WHERE active = 1").get()) {
      db.prepare("UPDATE manual_seasonal_forecasts SET active = 1 WHERE id = ?").run(nextActive.id);
    }
    db.exec("COMMIT");
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) db.exec("ROLLBACK");
    throw error;
  }
  if (forecast.active) refreshStoredHistoricalClimate();
  return res.json({ status: "ok" });
});

app.get("/api/admin/crops", requireAuth, requireAdmin, (_req, res) => {
  const crops = db.prepare(`
    SELECT id, name, crop_group AS "group", temperature_min AS temperatureMin,
      temperature_max AS temperatureMax, rainfall_min AS rainfallMin, rainfall_max AS rainfallMax,
      summary, note, active, crop_data, image_data IS NOT NULL AS hasImage, image_hidden AS imageHidden
    FROM crops ORDER BY name
  `).all().map((crop) => ({
    ...crop,
    algorithmData: crop.crop_data ? JSON.parse(crop.crop_data) : null,
    crop_data: undefined,
    imageUrl: crop.hasImage ? `/api/crops/${encodeURIComponent(crop.id)}/image` : null,
    imageHidden: Boolean(crop.imageHidden),
  }));
  return res.json({ crops });
});

function validCropInput(crop) {
  return typeof crop?.name === "string" && crop.name.trim().length >= 2 && crop.name.trim().length <= 60 &&
    typeof crop?.group === "string" && crop.group.trim().length >= 2 && crop.group.trim().length <= 60 &&
    [crop.temperatureMin, crop.temperatureMax, crop.rainfallMin, crop.rainfallMax].every(Number.isFinite) &&
    crop.temperatureMin < crop.temperatureMax && crop.rainfallMin >= 0 && crop.rainfallMin < crop.rainfallMax &&
    typeof crop.summary === "string" && crop.summary.trim().length >= 3 && crop.summary.trim().length <= 500 &&
    typeof crop.note === "string" && crop.note.trim().length >= 3 && crop.note.trim().length <= 500;
}

function validCropAlgorithmData(data) {
  const finite = (...values) => values.every(Number.isFinite);
  const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (!object(data) || typeof data.crop_name !== "string" || !data.crop_name.trim() ||
      typeof data.scientific_name !== "string" || typeof data.crop_type !== "string" || !data.crop_type.trim() ||
      !object(data.water_requirement) || !object(data.rainfall) || !object(data.dry_spell) ||
      !object(data.maturity) || !object(data.temperature) || !object(data.humidity) ||
      !object(data.crop_coefficient) || !Array.isArray(data.critical_growth_stages) ||
      !Array.isArray(data.growth_stages) || typeof data.drought_sensitivity !== "string" ||
      typeof data.waterlogging_sensitivity !== "string" || typeof data.data_basis !== "string") return false;
  const water = data.water_requirement;
  const rainfall = data.rainfall;
  const drySpell = data.dry_spell;
  const maturity = data.maturity;
  const temperature = data.temperature;
  return finite(water.min_mm_per_cycle, water.max_mm_per_cycle, water.min_daily_mm, water.max_daily_mm,
      water.critical_stage_min_mm, water.critical_stage_max_mm) &&
    water.min_mm_per_cycle > 0 && water.min_mm_per_cycle < water.max_mm_per_cycle &&
    water.min_daily_mm > 0 && water.min_daily_mm < water.max_daily_mm &&
    water.critical_stage_min_mm > 0 && water.critical_stage_min_mm <= water.critical_stage_max_mm &&
    finite(rainfall.philippine_guide_optimum_min_mm, rainfall.philippine_guide_optimum_max_mm) &&
    rainfall.philippine_guide_optimum_min_mm >= 0 &&
    rainfall.philippine_guide_optimum_min_mm < rainfall.philippine_guide_optimum_max_mm &&
    finite(drySpell.rainfall_threshold_mm, drySpell.low_risk_max_days, drySpell.moderate_risk_max_days,
      drySpell.high_risk_max_days, drySpell.very_high_risk_max_days, drySpell.severe_risk_min_days) &&
    drySpell.rainfall_threshold_mm >= 0 && drySpell.low_risk_max_days >= 0 &&
    drySpell.low_risk_max_days < drySpell.moderate_risk_max_days &&
    drySpell.moderate_risk_max_days < drySpell.high_risk_max_days &&
    drySpell.high_risk_max_days < drySpell.very_high_risk_max_days &&
    drySpell.very_high_risk_max_days < drySpell.severe_risk_min_days &&
    finite(maturity.min_days, maturity.reference_days, maturity.max_days) &&
    maturity.min_days > 0 && maturity.min_days <= maturity.reference_days &&
    maturity.reference_days <= maturity.max_days &&
    finite(temperature.base_min_c, temperature.preferred_day_min_c, temperature.preferred_day_max_c,
      temperature.preferred_night_min_c, temperature.preferred_night_max_c, temperature.heat_warning_c,
      temperature.severe_heat_warning_c, data.humidity.monitor_min_percent, data.humidity.monitor_max_percent,
      data.crop_coefficient.initial, data.crop_coefficient.development, data.crop_coefficient.mid_season,
      data.crop_coefficient.late_season) &&
    temperature.preferred_day_min_c < temperature.preferred_day_max_c &&
    data.humidity.monitor_min_percent >= 0 && data.humidity.monitor_min_percent <= data.humidity.monitor_max_percent &&
    data.critical_growth_stages.every((stage) => typeof stage === "string" && stage.trim()) &&
    data.data_basis.trim().length > 0 &&
    data.growth_stages.length > 0 && data.growth_stages.every((stage) =>
      object(stage) && typeof stage.name === "string" && stage.name.trim() &&
      Number.isInteger(stage.start_day) && Number.isInteger(stage.end_day) &&
      stage.start_day >= 0 && stage.start_day <= stage.end_day);
}

function validAnnualRainfallCropData(data) {
  const finite = (...values) => values.every(Number.isFinite);
  const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (!object(data) || typeof data.crop_name !== "string" || !data.crop_name.trim() ||
      typeof data.scientific_name !== "string" || typeof data.crop_type !== "string" || !data.crop_type.trim() ||
      !object(data.water_requirement) || !object(data.rainfall) || !object(data.dry_spell) ||
      !object(data.maturity) || !object(data.temperature) || !object(data.humidity) ||
      !object(data.crop_coefficient) || !Array.isArray(data.critical_growth_stages) ||
      !Array.isArray(data.growth_stages) || typeof data.drought_sensitivity !== "string" ||
      typeof data.waterlogging_sensitivity !== "string" || typeof data.data_basis !== "string" ||
      !data.data_basis.trim()) return false;
  const water = data.water_requirement;
  const rainfall = data.rainfall;
  const drySpell = data.dry_spell;
  const maturity = data.maturity;
  const temperature = data.temperature;
  const humidity = data.humidity;
  const coefficients = data.crop_coefficient;
  const numericCoefficients = [
    coefficients.initial, coefficients.development, coefficients.mid_season, coefficients.late_season,
  ].every((value) => value === null || (Number.isFinite(value) && value >= 0));
  return finite(water.min_mm_per_year, water.max_mm_per_year, water.preferred_min_mm_per_year,
      water.preferred_max_mm_per_year) &&
    water.min_mm_per_year > 0 && water.min_mm_per_year <= water.preferred_min_mm_per_year &&
    water.preferred_min_mm_per_year <= water.preferred_max_mm_per_year &&
    water.preferred_max_mm_per_year <= water.max_mm_per_year &&
    finite(rainfall.minimum_monthly_mm, rainfall.preferred_min_annual_mm, rainfall.preferred_max_annual_mm,
      rainfall.suitable_min_annual_mm, rainfall.suitable_max_annual_mm) &&
    rainfall.minimum_monthly_mm >= 0 && rainfall.suitable_min_annual_mm > 0 &&
    rainfall.suitable_min_annual_mm <= rainfall.preferred_min_annual_mm &&
    rainfall.preferred_min_annual_mm < rainfall.preferred_max_annual_mm &&
    rainfall.preferred_max_annual_mm <= rainfall.suitable_max_annual_mm &&
    finite(drySpell.rainfall_threshold_mm_per_month, drySpell.preferred_max_consecutive_dry_months,
      drySpell.maximum_consecutive_dry_months, drySpell.high_risk_min_consecutive_dry_months,
      drySpell.severe_risk_min_consecutive_dry_months, drySpell.rainfall_threshold_mm_per_day) &&
    drySpell.rainfall_threshold_mm_per_month >= 0 && drySpell.rainfall_threshold_mm_per_day >= 0 &&
    drySpell.preferred_max_consecutive_dry_months >= 0 &&
    drySpell.preferred_max_consecutive_dry_months <= drySpell.maximum_consecutive_dry_months &&
    drySpell.high_risk_min_consecutive_dry_months > 0 &&
    drySpell.high_risk_min_consecutive_dry_months <= drySpell.maximum_consecutive_dry_months &&
    drySpell.severe_risk_min_consecutive_dry_months > drySpell.maximum_consecutive_dry_months &&
    finite(maturity.min_days_to_first_bearing, maturity.reference_days_to_first_bearing,
      maturity.max_days_to_first_bearing) &&
    maturity.unit === "days" && maturity.min_days_to_first_bearing > 0 &&
    maturity.min_days_to_first_bearing <= maturity.reference_days_to_first_bearing &&
    maturity.reference_days_to_first_bearing <= maturity.max_days_to_first_bearing &&
    finite(temperature.minimum_celsius, temperature.maximum_celsius, temperature.preferred_min_celsius,
      temperature.preferred_max_celsius, temperature.heat_warning_celsius,
      temperature.severe_heat_warning_celsius, temperature.cold_stress_warning_celsius) &&
    temperature.minimum_celsius < temperature.preferred_min_celsius &&
    temperature.preferred_min_celsius <= temperature.preferred_max_celsius &&
    temperature.preferred_max_celsius < temperature.maximum_celsius &&
    finite(humidity.minimum_percent, humidity.maximum_percent, humidity.preferred_min_percent,
      humidity.preferred_max_percent) &&
    humidity.minimum_percent >= 0 && humidity.minimum_percent <= humidity.preferred_min_percent &&
    humidity.preferred_min_percent <= humidity.preferred_max_percent &&
    humidity.preferred_max_percent <= humidity.maximum_percent && humidity.maximum_percent <= 100 &&
    numericCoefficients &&
    data.critical_growth_stages.every((stage) => typeof stage === "string" && stage.trim()) &&
    data.growth_stages.length > 0 && data.growth_stages.every((stage, index) =>
      object(stage) && typeof stage.name === "string" && stage.name.trim() &&
      Number.isInteger(stage.start_day) && stage.start_day >= 0 &&
      (stage.end_day === null
        ? index === data.growth_stages.length - 1
        : Number.isInteger(stage.end_day) && stage.start_day <= stage.end_day));
}

function normalizeCropJson(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (typeof data.crop_name === "string") {
    const annualRainfallProfile = validAnnualRainfallCropData(data);
    if (!validCropAlgorithmData(data) && !annualRainfallProfile) return null;
    const crop = {
      name: data.crop_name,
      group: data.crop_type,
      temperatureMin: annualRainfallProfile ? data.temperature.preferred_min_celsius : data.temperature.preferred_day_min_c,
      temperatureMax: annualRainfallProfile ? data.temperature.preferred_max_celsius : data.temperature.preferred_day_max_c,
      rainfallMin: annualRainfallProfile
        ? data.rainfall.preferred_min_annual_mm / 12
        : data.rainfall.philippine_guide_optimum_min_mm,
      rainfallMax: annualRainfallProfile
        ? data.rainfall.preferred_max_annual_mm / 12
        : data.rainfall.philippine_guide_optimum_max_mm,
      summary: typeof data.summary === "string" && data.summary.trim()
        ? data.summary : `Scientific name: ${typeof data.scientific_name === "string" ? data.scientific_name : data.crop_name}.`,
      note: typeof data.note === "string" && data.note.trim()
        ? data.note : typeof data.data_basis === "string" && data.data_basis.trim()
          ? data.data_basis : "Review crop needs with local agricultural guidance.",
      algorithmData: data,
    };
    return validCropInput(crop) ? crop : null;
  }
  const crop = {
    name: data.name,
    group: data.group,
    temperatureMin: data.temperatureMin,
    temperatureMax: data.temperatureMax,
    rainfallMin: data.rainfallMin,
    rainfallMax: data.rainfallMax,
    summary: data.summary,
    note: data.note,
    algorithmData: data.algorithmData ?? null,
  };
  if (!validCropInput(crop) ||
      (crop.algorithmData !== null && !validCropAlgorithmData(crop.algorithmData) &&
        !validAnnualRainfallCropData(crop.algorithmData))) return null;
  return crop;
}

function saveCropProfileFile(crop, id) {
  const slug = crop.name.trim().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `crop-${id.slice(0, 8)}`;
  const safeSlug = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(slug) ? `crop-${slug}` : slug;
  const directory = path.join(root, "Crop data");
  mkdirSync(directory, { recursive: true });

  const matchesCropName = (fileName) => {
    const filePath = path.join(directory, fileName);
    if (!existsSync(filePath)) return false;
    try {
      const existing = JSON.parse(readFileSync(filePath, "utf8"));
      const existingName = existing?.crop_name ?? existing?.name;
      return typeof existingName === "string" && existingName.trim().toLocaleLowerCase() === crop.name.trim().toLocaleLowerCase();
    } catch {
      return false;
    }
  };

  let fileName = `${safeSlug}.json`;
  if (existsSync(path.join(directory, fileName)) && !matchesCropName(fileName)) {
    fileName = `${safeSlug}-${id.slice(0, 8)}.json`;
  }
  if (existsSync(path.join(directory, fileName)) && !matchesCropName(fileName)) {
    fileName = `${safeSlug}-${id}.json`;
  }

  const profile = crop.algorithmData ?? {
    name: crop.name,
    group: crop.group,
    temperatureMin: crop.temperatureMin,
    temperatureMax: crop.temperatureMax,
    rainfallMin: crop.rainfallMin,
    rainfallMax: crop.rainfallMax,
    summary: crop.summary,
    note: crop.note,
  };
  writeFileSync(path.join(directory, fileName), `${JSON.stringify(profile, null, 2)}\n`, "utf8");
  return fileName;
}

app.post("/api/admin/crops/import", requireAuth, requireAdmin, (req, res) => {
  const crop = normalizeCropJson(req.body?.cropData);
  if (!crop) {
    return res.status(400).json({
      error: "Invalid crop JSON. Use a valid crop profile or the exported crop format with complete temperature and rainfall ranges.",
    });
  }
  const targetId = typeof req.body?.id === "string" ? req.body.id : null;
  const current = targetId ? db.prepare("SELECT id FROM crops WHERE id = ?").get(targetId) : null;
  if (targetId && !current) return res.status(404).json({ error: "Crop not found." });
  let transactionStarted = false;
  try {
    db.exec("BEGIN IMMEDIATE");
    transactionStarted = true;
    let id;
    if (current) {
      db.prepare(`
        UPDATE crops SET name = ?, crop_group = ?, temperature_min = ?, temperature_max = ?,
          rainfall_min = ?, rainfall_max = ?, summary = ?, note = ?, crop_data = ? WHERE id = ?
      `).run(crop.name.trim(), crop.group.trim(), crop.temperatureMin, crop.temperatureMax,
        crop.rainfallMin, crop.rainfallMax, crop.summary.trim(), crop.note.trim(),
        crop.algorithmData ? JSON.stringify(crop.algorithmData) : null, current.id);
      id = current.id;
    } else {
      id = randomUUID();
      db.prepare(`
        INSERT INTO crops
          (id, name, crop_group, temperature_min, temperature_max, rainfall_min, rainfall_max, summary, note, crop_data)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, crop.name.trim(), crop.group.trim(), crop.temperatureMin, crop.temperatureMax,
        crop.rainfallMin, crop.rainfallMax, crop.summary.trim(), crop.note.trim(),
        crop.algorithmData ? JSON.stringify(crop.algorithmData) : null);
    }
    const fileName = saveCropProfileFile(crop, id);
    db.exec("COMMIT");
    transactionStarted = false;
    return res.status(current ? 200 : 201).json({ id, fileName });
  } catch (error) {
    if (transactionStarted) db.exec("ROLLBACK");
    if (error?.errcode === 2067 || error?.code?.includes("CONSTRAINT_UNIQUE")) {
      return res.status(409).json({
        error: `A crop named "${crop.name}" already exists. Import the file from that crop's editor to update it.`,
      });
    }
    throw error;
  }
});

app.post("/api/admin/crops", requireAuth, requireAdmin, (req, res) => {
  const crop = req.body || {};
  if (!validCropInput(crop)) return res.status(400).json({ error: "Provide complete crop details and valid temperature and rainfall ranges." });
  const id = randomUUID();
  try {
    db.prepare(`
      INSERT INTO crops
        (id, name, crop_group, temperature_min, temperature_max, rainfall_min, rainfall_max, summary, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, crop.name.trim(), crop.group.trim(), crop.temperatureMin, crop.temperatureMax,
      crop.rainfallMin, crop.rainfallMax, crop.summary.trim(), crop.note.trim());
  } catch (error) {
    if (error?.code?.includes("CONSTRAINT_UNIQUE")) return res.status(409).json({ error: "A crop with that name already exists." });
    throw error;
  }
  return res.status(201).json({ id });
});

app.patch("/api/admin/crops/:id", requireAuth, requireAdmin, (req, res) => {
  const current = db.prepare("SELECT id FROM crops WHERE id = ?").get(req.params.id);
  if (!current) return res.status(404).json({ error: "Crop not found." });
  const crop = req.body || {};
  if (typeof crop.active === "boolean" && Object.keys(crop).length === 1) {
    db.prepare("UPDATE crops SET active = ? WHERE id = ?").run(Number(crop.active), current.id);
    return res.json({ status: "ok" });
  }
  if (!validCropInput(crop)) return res.status(400).json({ error: "Provide complete crop details and valid temperature and rainfall ranges." });
  try {
    db.prepare(`
      UPDATE crops SET name = ?, crop_group = ?, temperature_min = ?, temperature_max = ?,
        rainfall_min = ?, rainfall_max = ?, summary = ?, note = ? WHERE id = ?
    `).run(crop.name.trim(), crop.group.trim(), crop.temperatureMin, crop.temperatureMax,
      crop.rainfallMin, crop.rainfallMax, crop.summary.trim(), crop.note.trim(), current.id);
  } catch (error) {
    if (error?.code?.includes("CONSTRAINT_UNIQUE")) return res.status(409).json({ error: "A crop with that name already exists." });
    throw error;
  }
  return res.json({ status: "ok" });
});

app.put("/api/admin/crops/:id/image", requireAuth, requireAdmin, (req, res) => {
  const current = db.prepare("SELECT id FROM crops WHERE id = ?").get(req.params.id);
  if (!current) return res.status(404).json({ error: "Crop not found." });
  const image = validImage(req.body?.image);
  if (!image) {
    return res.status(400).json({ error: "Upload a JPEG, PNG, or WebP image no larger than 450 KB." });
  }
  db.prepare("UPDATE crops SET image_data = ?, image_hidden = 0 WHERE id = ?")
    .run(image.dataUrl, current.id);
  return res.json({ status: "ok" });
});

app.delete("/api/admin/crops/:id/image", requireAuth, requireAdmin, (req, res) => {
  const result = db.prepare("UPDATE crops SET image_data = NULL, image_hidden = 1 WHERE id = ?").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Crop not found." });
  return res.json({ status: "ok" });
});

app.delete("/api/admin/crops/:id", requireAuth, requireAdmin, (req, res) => {
  const result = db.prepare("DELETE FROM crops WHERE id = ?").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Crop not found." });
  return res.json({ status: "ok" });
});

app.get("/api/admin/reports", requireAuth, requireAdmin, (_req, res) => {
  const reports = db.prepare(`
    SELECT r.id, r.barangay, r.crop, r.variety, r.symptoms, r.diagnosis, r.recommendation, r.status,
      u.email AS authorEmail, u.farmer_profile AS farmerProfile,
      strftime('%Y-%m-%dT%H:%M:%fZ', r.created_at) AS createdAt,
      1 AS hasPhoto
    FROM disease_reports r JOIN users u ON u.id = r.author_id
    ORDER BY r.created_at DESC LIMIT 200
  `).all().map(({ farmerProfile, ...report }) => {
    const profile = parseFarmerProfile(farmerProfile);
    return {
      ...report,
      farmerName: typeof profile?.name === "string" && profile.name.trim() ? profile.name.trim() : "Farmer",
    };
  });
  return res.json({ reports });
});

app.patch("/api/admin/reports/:id", requireAuth, requireAdmin, (req, res) => {
  const report = db.prepare("SELECT id, barangay, crop FROM disease_reports WHERE id = ?").get(req.params.id);
  if (!report) return res.status(404).json({ error: "Disease report not found." });
  const { barangay, crop, variety, symptoms, diagnosis, status } = req.body || {};
  const validBarangay = typeof barangay === "string" && (barangay === "Claveria" ||
    Boolean(db.prepare("SELECT 1 FROM barangays WHERE name = ? COLLATE NOCASE").get(barangay)) || barangay === report.barangay);
  const validCrop = typeof crop === "string" && (crop === "Other" ||
    Boolean(db.prepare("SELECT 1 FROM crops WHERE name = ? COLLATE NOCASE").get(crop)) || crop === report.crop);
  if (!validBarangay || !validCrop || typeof variety !== "string" || variety.trim().length > 80 ||
      typeof symptoms !== "string" || symptoms.trim().length < 8 || symptoms.trim().length > 2400 ||
      (diagnosis !== null && typeof diagnosis !== "string") ||
      (typeof diagnosis === "string" && diagnosis.trim().length > 250) ||
      !["pending", "published", "hidden"].includes(status)) {
    return res.status(400).json({ error: "Provide a valid report and review status." });
  }
  db.prepare(`
    UPDATE disease_reports SET barangay = ?, crop = ?, variety = ?, symptoms = ?, diagnosis = ?, status = ?
    WHERE id = ?
  `).run(barangay, crop, variety.trim(), symptoms.trim(),
    typeof diagnosis === "string" && diagnosis.trim() ? diagnosis.trim() : null, status, report.id);
  return res.json({ status: "ok" });
});

app.delete("/api/admin/reports/:id", requireAuth, requireAdmin, (req, res) => {
  const result = db.prepare("DELETE FROM disease_reports WHERE id = ?").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Disease report not found." });
  return res.json({ status: "ok" });
});

app.get("/api/admin/map-layers", requireAuth, requireAdmin, (_req, res) => {
  const layers = db.prepare("SELECT id, active FROM weather_map_layers ORDER BY sort_order, rowid").all();
  return res.json({ layers });
});

app.patch("/api/admin/map-layers/order", requireAuth, requireAdmin, (req, res) => {
  const { order } = req.body || {};
  const layers = db.prepare("SELECT id FROM weather_map_layers ORDER BY sort_order, rowid").all();
  if (!Array.isArray(order) || order.length !== layers.length ||
    new Set(order).size !== layers.length ||
    order.some((id) => typeof id !== "string" || !layers.some((layer) => layer.id === id))) {
    return res.status(400).json({ error: "Map order must contain each weather map layer exactly once." });
  }
  const updateOrder = db.prepare("UPDATE weather_map_layers SET sort_order = ? WHERE id = ?");
  db.transaction(() => {
    order.forEach((id, index) => updateOrder.run(index, id));
  })();
  return res.json({ status: "ok" });
});

app.patch("/api/admin/map-layers/:id", requireAuth, requireAdmin, (req, res) => {
  const { active } = req.body || {};
  const layer = db.prepare("SELECT id, active FROM weather_map_layers WHERE id = ?").get(req.params.id);
  if (!layer) return res.status(404).json({ error: "Weather map layer not found." });
  if (typeof active !== "boolean") return res.status(400).json({ error: "Map layer status must be enabled or disabled." });
  if (!active && layer.active) {
    const { count } = db.prepare("SELECT COUNT(*) AS count FROM weather_map_layers WHERE active = 1").get();
    if (count < 2) return res.status(400).json({ error: "At least one weather map layer must remain active." });
  }
  db.prepare("UPDATE weather_map_layers SET active = ? WHERE id = ?").run(Number(active), layer.id);
  return res.json({ status: "ok" });
});

app.get("/api/admin/summary", requireAuth, requireAdmin, (_req, res) => {
  const userCounts = db.prepare("SELECT COUNT(*) AS total, SUM(role = 'admin') AS admins FROM users").get();
  const notices = db.prepare("SELECT COUNT(*) AS total, SUM(active = 1) AS active FROM notices").get();
  return res.json({ users: userCounts, notices });
});

app.put("/api/admin/terms", requireAuth, requireAdmin, (req, res) => {
  const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
  if (content.length < 50 || content.length > 50000) {
    return res.status(400).json({ error: "Terms and Conditions must contain 50–50,000 characters." });
  }
  const updated = db.prepare(`
    UPDATE terms_of_use
    SET content = ?, version = version + 1, updated_by = ?, updated_at = datetime('now')
    WHERE id = 1 AND content != ?
  `).run(content, req.user.id, content);
  const terms = db.prepare(`
    SELECT content, version, updated_at AS updatedAt
    FROM terms_of_use WHERE id = 1
  `).get();
  if (!terms) return res.status(500).json({ error: "Terms and Conditions are not configured." });
  res.set("Cache-Control", "no-store");
  return res.json({ ...terms, changed: updated.changes > 0 });
});

app.get("/api/admin/users", requireAuth, requireAdmin, (_req, res) => {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE users SET status = 'active', banned_until = NULL
    WHERE status = 'banned' AND banned_until IS NOT NULL AND banned_until <= ?
  `).run(now);
  const users = db.prepare(`
    SELECT u.id, u.email, u.role, u.status, u.banned_until AS bannedUntil,
      u.created_at AS createdAt, u.last_seen_at AS lastSeenAt,
      u.favorite_location AS favoriteLocation,
      (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS activeSessions,
      (SELECT COUNT(*) FROM disease_reports r WHERE r.author_id = u.id) AS reportCount,
      (SELECT COUNT(*) FROM benefit_requests b WHERE b.user_id = u.id) AS requestCount
    FROM users u ORDER BY u.created_at DESC LIMIT 200
  `).all(new Date().toISOString()).map((user) => ({
    ...user,
    favoriteLocation: user.favoriteLocation ? JSON.parse(user.favoriteLocation) : null,
  }));
  return res.json({ users });
});

function activeAdminCount() {
  const now = new Date().toISOString();
  return db.prepare(`
    SELECT COUNT(*) AS count FROM users
    WHERE role = 'admin' AND (
      status = 'active' OR (status = 'banned' AND banned_until IS NOT NULL AND banned_until <= ?)
    )
  `).get(now).count;
}

app.patch("/api/admin/users/:id/status", requireAuth, requireAdmin, (req, res) => {
  const { action, durationHours } = req.body || {};
  const target = db.prepare("SELECT id, role, status, banned_until AS bannedUntil FROM users WHERE id = ?")
    .get(req.params.id);
  if (!target) return res.status(404).json({ error: "Account not found." });
  if (target.id === req.user.id) return res.status(400).json({ error: "You cannot change your own account status." });
  if (!["activate", "deactivate", "temporary-ban", "permanent-ban"].includes(action)) {
    return res.status(400).json({ error: "Choose a valid account action." });
  }
  if (action === "temporary-ban" &&
      (!Number.isInteger(durationHours) || durationHours < 1 || durationHours > 8760)) {
    return res.status(400).json({ error: "Temporary ban duration must be from 1 hour to 365 days." });
  }
  const now = new Date().toISOString();
  if (target.status === "banned" && target.bannedUntil && target.bannedUntil <= now) {
    db.prepare("UPDATE users SET status = 'active', banned_until = NULL WHERE id = ?").run(target.id);
    target.status = "active";
  }
  if (target.role === "admin" && target.status === "active" && action !== "activate" && activeAdminCount() < 2) {
    return res.status(400).json({ error: "At least one active administrator account must remain." });
  }

  let status = "active";
  let bannedUntil = null;
  if (action === "deactivate") status = "inactive";
  if (action === "temporary-ban") {
    status = "banned";
    bannedUntil = new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString();
  }
  if (action === "permanent-ban") status = "banned";
  db.prepare("UPDATE users SET status = ?, banned_until = ? WHERE id = ?")
    .run(status, bannedUntil, target.id);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(target.id);
  return res.json({ status, bannedUntil });
});

app.delete("/api/admin/users/:id", requireAuth, requireAdmin, async (req, res) => {
  const target = db.prepare("SELECT id, role, status, banned_until AS bannedUntil FROM users WHERE id = ?")
    .get(req.params.id);
  if (!target) return res.status(404).json({ error: "Account not found." });
  if (target.id === req.user.id) return res.status(400).json({ error: "You cannot delete your own account." });
  const now = new Date().toISOString();
  const targetIsActiveAdmin = target.role === "admin" &&
    (target.status === "active" || (target.status === "banned" && target.bannedUntil && target.bannedUntil <= now));
  if (targetIsActiveAdmin && activeAdminCount() < 2) {
    return res.status(400).json({ error: "At least one active administrator account must remain." });
  }
  db.prepare("UPDATE notices SET created_by = ? WHERE created_by = ?").run(req.user.id, target.id);
  await deleteCropAnalysisRecords(target.id);
  db.prepare("DELETE FROM users WHERE id = ?").run(target.id);
  return res.json({ status: "ok" });
});

app.patch("/api/admin/users/:id/role", requireAuth, requireAdmin, (req, res) => {
  const { role } = req.body || {};
  if (!["user", "admin"].includes(role)) return res.status(400).json({ error: "Choose a valid account role." });
  const target = db.prepare("SELECT id, role, status FROM users WHERE id = ?").get(req.params.id);
  if (!target) return res.status(404).json({ error: "Account not found." });
  if (target.id === req.user.id && role !== "admin") {
    return res.status(400).json({ error: "You cannot remove your own administrator access." });
  }
  if (target.role === "admin" && target.status === "active" && role !== "admin" && activeAdminCount() < 2) {
    return res.status(400).json({ error: "At least one active administrator account must remain." });
  }
  db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, target.id);
  return res.json({ status: "ok" });
});

app.post("/api/admin/notices", requireAuth, requireAdmin, (req, res) => {
  const { title, body, severity, broadcast = true } = req.body || {};
  if (typeof title !== "string" || title.trim().length < 3 || title.trim().length > 100 ||
      typeof body !== "string" || body.trim().length < 3 || body.trim().length > 1000 ||
      !["info", "watch", "warning"].includes(severity)) {
    return res.status(400).json({ error: "Provide a title, message, and valid notice level." });
  }
  if (typeof broadcast !== "boolean") {
    return res.status(400).json({ error: "Choose whether this notice should be broadcast or notifications only." });
  }
  const id = randomUUID();
  db.exec("BEGIN IMMEDIATE");
  try {
    if (broadcast) db.prepare("UPDATE notices SET broadcast = 0 WHERE broadcast = 1").run();
    db.prepare("INSERT INTO notices (id, title, body, severity, broadcast, created_by) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, title.trim(), body.trim(), severity, Number(broadcast), req.user.id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return res.status(201).json({ id });
});

app.get("/api/admin/notices", requireAuth, requireAdmin, (_req, res) => {
  const notices = db.prepare(`
    SELECT id, title, body, severity, active, broadcast, created_at AS createdAt
    FROM notices ORDER BY created_at DESC LIMIT 100
  `).all();
  return res.json({ notices });
});

app.patch("/api/admin/notices/:id", requireAuth, requireAdmin, (req, res) => {
  const { title, body, severity, active, broadcast } = req.body || {};
  if ((title !== undefined && (typeof title !== "string" || title.trim().length < 3 || title.trim().length > 100)) ||
      (body !== undefined && (typeof body !== "string" || body.trim().length < 3 || body.trim().length > 1000)) ||
      (severity !== undefined && !["info", "watch", "warning"].includes(severity)) ||
      (active !== undefined && typeof active !== "boolean") ||
      (broadcast !== undefined && typeof broadcast !== "boolean") ||
      [title, body, severity, active, broadcast].every((value) => value === undefined)) {
    return res.status(400).json({ error: "Provide valid notice details, visibility, or broadcast settings." });
  }
  const updates = [];
  const values = [];
  if (title !== undefined) { updates.push("title = ?"); values.push(title.trim()); }
  if (body !== undefined) { updates.push("body = ?"); values.push(body.trim()); }
  if (severity !== undefined) { updates.push("severity = ?"); values.push(severity); }
  if (active !== undefined) { updates.push("active = ?"); values.push(Number(active)); }
  if (broadcast !== undefined) { updates.push("broadcast = ?"); values.push(Number(broadcast)); }
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = db.prepare("SELECT id FROM notices WHERE id = ?").get(req.params.id);
    if (!existing) {
      db.exec("ROLLBACK");
      return res.status(404).json({ error: "Notice not found." });
    }
    if (broadcast === true) {
      db.prepare("UPDATE notices SET broadcast = 0 WHERE broadcast = 1 AND id != ?").run(req.params.id);
    }
    db.prepare(`UPDATE notices SET ${updates.join(", ")} WHERE id = ?`).run(...values, req.params.id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return res.json({ status: "ok" });
});

app.delete("/api/admin/notices/:id", requireAuth, requireAdmin, (req, res) => {
  const result = db.prepare("DELETE FROM notices WHERE id = ?").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Notice not found." });
  return res.json({ status: "ok" });
});

if (!apiOnly && existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get("/{*path}", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    return res.sendFile(path.join(distPath, "index.html"));
  });
}

if (apiOnly) {
  app.use((_req, res) => res.status(404).json({ error: "API route not found." }));
}

app.use((error, _req, res, _next) => {
  if (error?.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body is too large." });
  }
  if (error?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Request body must be valid JSON." });
  }
  console.error(error);
  return res.status(500).json({ error: "An unexpected server error occurred." });
});

const server = apiHost
  ? app.listen(port, apiHost, () => {
    console.log(`AniTaya API listening on ${apiHost}:${port}${apiOnly ? " (API-only)" : ""}`);
  })
  : app.listen(port, () => {
    console.log(`AniTaya Claveria API listening on http://${networkConfig.api.localHost}:${port}`);
  });

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    server.close(() => {
      void closeMongoStorage().catch((error) => {
        console.error("Could not close the MongoDB connection cleanly.", error);
        process.exitCode = 1;
      });
    });
  });
}
