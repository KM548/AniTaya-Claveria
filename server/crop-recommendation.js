import { randomUUID } from "node:crypto";

const maxReferenceMaturityDays = 3650;

export const defaultCropRecommendationConfig = Object.freeze({
  weights: Object.freeze({ rainfall: 40, drySpell: 30, temperature: 20, growingPeriod: 10 }),
  thresholds: Object.freeze({ highlySuitable: 80, moderatelySuitable: 60, lessSuitable: 40 }),
  drySpellPoints: Object.freeze({
    Low: 1,
    Moderate: 0.75,
    High: 0.5,
    "Very high": 0.25,
    Severe: 0,
  }),
  minimumCoveragePercent: 60,
});

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function number(value) {
  return finite(value) ? value : null;
}

function rounded(value, digits = 1) {
  if (!finite(value)) return null;
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

export function resolveCropRecommendationConfig(raw = process.env.CROP_RECOMMENDATION_CONFIG_JSON) {
  if (raw === undefined || raw === null || raw === "") return defaultCropRecommendationConfig;

  let supplied;
  try {
    supplied = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (error) {
    throw new Error("CROP_RECOMMENDATION_CONFIG_JSON must contain valid JSON.", { cause: error });
  }
  if (!isObject(supplied)) {
    throw new TypeError("Crop recommendation scoring configuration must be an object.");
  }

  const config = {
    weights: { ...defaultCropRecommendationConfig.weights, ...(supplied.weights || {}) },
    thresholds: { ...defaultCropRecommendationConfig.thresholds, ...(supplied.thresholds || {}) },
    drySpellPoints: {
      ...defaultCropRecommendationConfig.drySpellPoints,
      ...(supplied.drySpellPoints || {}),
    },
    minimumCoveragePercent:
      supplied.minimumCoveragePercent ?? defaultCropRecommendationConfig.minimumCoveragePercent,
  };
  const weights = Object.values(config.weights);
  if (!isObject(supplied.weights ?? {}) ||
      Object.keys(config.weights).some((key) => !["rainfall", "drySpell", "temperature", "growingPeriod"].includes(key)) ||
      weights.some((value) => !finite(value) || value < 0) ||
      Math.abs(weights.reduce((sum, value) => sum + value, 0) - 100) > 0.001) {
    throw new RangeError("Crop recommendation factor weights must be non-negative and sum to 100.");
  }
  const thresholds = Object.values(config.thresholds);
  if (!isObject(supplied.thresholds ?? {}) ||
      Object.keys(config.thresholds).some((key) => !["highlySuitable", "moderatelySuitable", "lessSuitable"].includes(key)) ||
      thresholds.some((value) => !finite(value) || value < 0 || value > 100) ||
      !(config.thresholds.highlySuitable > config.thresholds.moderatelySuitable &&
        config.thresholds.moderatelySuitable > config.thresholds.lessSuitable)) {
    throw new RangeError("Crop recommendation thresholds must be descending scores from 0 to 100.");
  }
  const dryPoints = Object.values(config.drySpellPoints);
  if (!isObject(supplied.drySpellPoints ?? {}) ||
      Object.keys(config.drySpellPoints).some((key) =>
        !["Low", "Moderate", "High", "Very high", "Severe"].includes(key)) ||
      dryPoints.some((value) => !finite(value) || value < 0 || value > 1)) {
    throw new RangeError("Dry-spell scoring factors must be values from 0 to 1.");
  }
  if (!finite(config.minimumCoveragePercent) ||
      config.minimumCoveragePercent < 0 ||
      config.minimumCoveragePercent > 100) {
    throw new RangeError("Minimum weather coverage must be from 0 to 100 percent.");
  }
  return config;
}

function validDateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDays(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function manilaDateKey(date) {
  const fields = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type) => fields.find((field) => field.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function validateCropPlantingDate(plantingDate, now = new Date()) {
  if (!validDateKey(plantingDate)) {
    throw new TypeError("A valid planting date in YYYY-MM-DD format is required.");
  }
  if (plantingDate < manilaDateKey(now)) {
    throw new RangeError("Planting date must be today or a future date.");
  }
  return plantingDate;
}

function parseCropRequirements(crop) {
  let profile = crop.algorithmData ?? crop.crop_data ?? null;
  if (typeof profile === "string") {
    try {
      profile = JSON.parse(profile);
    } catch (error) {
      return { profile: null, error: "Crop requirement profile is not valid JSON." };
    }
  }
  if (!isObject(profile)) {
    return { profile: null, error: "Crop weather requirements are not recorded." };
  }
  return { profile, error: null };
}

function cropMaturity(profile) {
  const maturity = profile.maturity || {};
  const referenceDays =
    number(maturity.reference_days) ??
    number(maturity.reference_days_to_first_bearing);
  const minimumDays =
    number(maturity.min_days) ??
    number(maturity.min_days_to_first_bearing) ??
    referenceDays;
  const maximumDays =
    number(maturity.max_days) ??
    number(maturity.max_days_to_first_bearing) ??
    referenceDays;
  if (referenceDays === null || minimumDays === null || maximumDays === null ||
      minimumDays <= 0 || minimumDays > referenceDays ||
      referenceDays > maximumDays || referenceDays > maxReferenceMaturityDays) {
    return null;
  }
  return { minimumDays, referenceDays, maximumDays };
}

function cropRanges(profile) {
  const temperature = profile.temperature || {};
  const dayMinimum =
    number(temperature.preferred_day_min_c) ??
    number(temperature.preferred_min_celsius);
  const dayMaximum =
    number(temperature.preferred_day_max_c) ??
    number(temperature.preferred_max_celsius);
  const nightMinimum =
    number(temperature.preferred_night_min_c) ??
    number(temperature.preferred_min_celsius);
  const nightMaximum =
    number(temperature.preferred_night_max_c) ??
    number(temperature.preferred_max_celsius);
  const rainfall = profile.rainfall || {};
  const referenceDays = cropMaturity(profile)?.referenceDays;
  let rainfallMinimum = number(rainfall.philippine_guide_optimum_min_mm);
  let rainfallMaximum = number(rainfall.philippine_guide_optimum_max_mm);
  if (rainfallMinimum === null && rainfallMaximum === null &&
      finite(rainfall.preferred_min_annual_mm) &&
      finite(rainfall.preferred_max_annual_mm) &&
      referenceDays !== undefined) {
    rainfallMinimum = rainfall.preferred_min_annual_mm * referenceDays / 365;
    rainfallMaximum = rainfall.preferred_max_annual_mm * referenceDays / 365;
  }
  return {
    temperature: dayMinimum !== null && dayMaximum !== null && dayMinimum < dayMaximum
      ? { dayMinimum, dayMaximum, nightMinimum, nightMaximum }
      : null,
    rainfall: rainfallMinimum !== null && rainfallMaximum !== null &&
        rainfallMinimum >= 0 && rainfallMinimum < rainfallMaximum
      ? { minimum: rainfallMinimum, maximum: rainfallMaximum }
      : null,
  };
}

function toForecastByDate(weather) {
  const daily = weather?.daily || {};
  const dates = Array.isArray(daily.time) ? daily.time : [];
  const fields = [
    "temperature_2m_mean",
    "temperature_2m_max",
    "temperature_2m_min",
    "precipitation_sum",
    "relative_humidity_2m_mean",
    "weather_code",
  ];
  return new Map(dates.map((date, index) => [
    date,
    Object.fromEntries(fields.map((field) => [
      field,
      number(Array.isArray(daily[field]) ? daily[field][index] : null),
    ])),
  ]));
}

function historicalDayValues(record) {
  return {
    average: number(record.averageTemperatureC ?? record.temperatureC),
    high: number(record.averageMaximumTemperatureC ?? record.maximumTemperatureC),
    low: number(record.averageMinimumTemperatureC ?? record.minimumTemperatureC),
    rainfall: number(record.averageRainfallMm ?? record.rainfallMm),
    humidity: number(record.averageHumidityPercent ?? record.humidityPercent),
    weatherCode: number(record.averageWeatherCode),
  };
}

function buildCycleWeather({ plantingDate, days, historicalClimate, weather, today }) {
  const normals = new Map(
    (Array.isArray(historicalClimate?.dailyNormals) ? historicalClimate.dailyNormals : [])
      .filter((normal) => Number.isInteger(normal.month) && Number.isInteger(normal.day))
      .map((normal) => [
        `${String(normal.month).padStart(2, "0")}-${String(normal.day).padStart(2, "0")}`,
        normal,
      ]),
  );
  const actual = new Map(
    (Array.isArray(historicalClimate?.actualDaily) ? historicalClimate.actualDaily : [])
      .filter((record) => validDateKey(record.date))
      .map((record) => [record.date, record]),
  );
  const pagasa = new Map(
    (Array.isArray(historicalClimate?.monthlyOutlook) ? historicalClimate.monthlyOutlook : [])
      .filter((outlook) => typeof outlook.monthKey === "string")
      .map((outlook) => [outlook.monthKey, outlook]),
  );
  const forecast = toForecastByDate(weather);
  const weatherDays = [];

  for (let offset = 0; offset < days; offset++) {
    const date = addDays(plantingDate, offset);
    const monthDay = date.slice(5);
    const observation = date < today ? actual.get(date) : null;
    const forecastDay = date >= today ? forecast.get(date) : null;
    const normal = date < today || !forecastDay ? normals.get(monthDay) : null;
    const pagasaMonth = pagasa.get(date.slice(0, 7)) ?? null;
    let values;
    let source;
    let rainfallAdjustmentPercent = null;

    if (observation) {
      values = historicalDayValues(observation);
      source = "actual_observation";
    } else if (forecastDay) {
      values = {
        average: forecastDay.temperature_2m_mean ??
          (forecastDay.temperature_2m_max !== null && forecastDay.temperature_2m_min !== null
            ? (forecastDay.temperature_2m_max + forecastDay.temperature_2m_min) / 2
            : null),
        high: forecastDay.temperature_2m_max,
        low: forecastDay.temperature_2m_min,
        rainfall: forecastDay.precipitation_sum,
        humidity: forecastDay.relative_humidity_2m_mean,
        weatherCode: forecastDay.weather_code,
      };
      source = "api_forecast";
    } else if (normal) {
      values = historicalDayValues(normal);
      source = "historical_based_estimate";
      const percent = number(pagasaMonth?.rainfallPercentOfNormal);
      if (values.rainfall !== null && percent !== null) {
        values.rainfall *= percent / 100;
        rainfallAdjustmentPercent = percent;
      }
    } else {
      values = {
        average: null,
        high: null,
        low: null,
        rainfall: null,
        humidity: null,
        weatherCode: null,
      };
      source = "missing";
    }

    weatherDays.push({
      date,
      source,
      ...values,
      rainfallAdjustmentPercent,
      historicalObservationCounts: source === "historical_based_estimate"
        ? normal?.observationCounts ?? null
        : null,
      historicalYearsAvailableByVariable: source === "historical_based_estimate"
        ? normal?.yearsAvailableByVariable ?? null
        : null,
      pagasaMonth: pagasaMonth ? {
        monthKey: pagasaMonth.monthKey,
        rainfallPercentOfNormal: number(pagasaMonth.rainfallPercentOfNormal),
        rainfallClassification: pagasaMonth.rainfallClassification ?? null,
        forecastMeanRainfallMm: number(pagasaMonth.forecastMeanRainfallMm),
        historicalAverageRainfallMm: number(pagasaMonth.historicalAverageRainfallMm),
        percentageDifference: number(pagasaMonth.percentageDifference),
        estimatedMonthlyRainfallMm: number(pagasaMonth.estimatedMonthlyRainfallMm),
        geographicCoverage: pagasaMonth.geographicCoverage ??
          historicalClimate?.pagasaGeographicCoverage ??
          "Misamis Oriental (province-level)",
        sourceIssue: pagasaMonth.sourceIssue ??
          historicalClimate?.pagasaOutlookSourceIssue ??
          null,
      } : null,
    });
  }
  return weatherDays;
}

function rangeFit(value, minimum, maximum) {
  if (!finite(value) || !finite(minimum) || !finite(maximum) || maximum <= minimum) return null;
  if (value >= minimum && value <= maximum) return 1;
  const distance = value < minimum ? minimum - value : value - maximum;
  return Math.max(0, 1 - distance / Math.max(1, (maximum - minimum) * 0.75));
}

function rainfallFit(value, minimum, maximum) {
  if (!finite(value) || !finite(minimum) || !finite(maximum) || maximum <= minimum) return null;
  if (value >= minimum && value <= maximum) return 1;
  return value < minimum
    ? Math.max(0, value / Math.max(1, minimum))
    : Math.max(0, maximum / Math.max(1, value));
}

function drySpellRisk(days, profile) {
  if (!profile || !Number.isInteger(days)) return null;
  const thresholds = [
    number(profile.low_risk_max_days),
    number(profile.moderate_risk_max_days),
    number(profile.high_risk_max_days),
    number(profile.very_high_risk_max_days),
    number(profile.severe_risk_min_days),
  ];
  if (thresholds.some((threshold) => threshold === null) ||
      thresholds[0] > thresholds[1] ||
      thresholds[1] > thresholds[2] ||
      thresholds[2] > thresholds[3] ||
      thresholds[3] >= thresholds[4]) return null;
  if (days >= thresholds[4]) return "Severe";
  if (days <= thresholds[0]) return "Low";
  if (days <= thresholds[1]) return "Moderate";
  if (days <= thresholds[2]) return "High";
  if (days <= thresholds[3]) return "Very high";
  return "Severe";
}

function factorResult(fraction, weight, coverageFraction) {
  if (fraction === null || coverageFraction <= 0) {
    return { points: null, maximumPoints: weight, fitPercent: null, coveragePercent: 0 };
  }
  const bounded = Math.max(0, Math.min(1, fraction));
  const coverage = Math.max(0, Math.min(1, coverageFraction));
  return {
    points: Math.round(weight * bounded * coverage),
    maximumPoints: weight,
    fitPercent: Math.round(bounded * 100),
    coveragePercent: Math.round(coverage * 100),
  };
}

function classify(score, coveragePercent, config) {
  if (score === null || coveragePercent < config.minimumCoveragePercent) return "Insufficient data";
  if (score >= config.thresholds.highlySuitable) return "Highly Suitable";
  if (score >= config.thresholds.moderatelySuitable) return "Moderately Suitable";
  if (score >= config.thresholds.lessSuitable) return "Less Suitable";
  return "Not Recommended";
}

function explainRainfall(total, requirement, availableTotal, coverageFraction) {
  if (requirement === null) return "Rainfall suitability cannot be assessed from the available crop profile or weather data.";
  if (total === null) {
    if (availableTotal === null || coverageFraction <= 0) {
      return "Rainfall suitability cannot be assessed from the available crop profile or weather data.";
    }
    const availableMinimum = requirement.minimum * coverageFraction;
    const availableMaximum = requirement.maximum * coverageFraction;
    return `Valid-day rainfall of ${rounded(availableTotal)} mm is compared with a proportional crop-guide range of ${rounded(availableMinimum)}–${rounded(availableMaximum)} mm using ${Math.round(coverageFraction * 100)}% weather coverage; the full-cycle rainfall total is unavailable.`;
  }
  if (total < requirement.minimum) {
    return `Estimated cycle rainfall of ${rounded(total)} mm is below the ${rounded(requirement.minimum)}–${rounded(requirement.maximum)} mm crop rainfall guide.`;
  }
  if (total > requirement.maximum) {
    return `Estimated cycle rainfall of ${rounded(total)} mm is above the ${rounded(requirement.minimum)}–${rounded(requirement.maximum)} mm crop rainfall guide.`;
  }
  return `Estimated cycle rainfall of ${rounded(total)} mm is within the ${rounded(requirement.minimum)}–${rounded(requirement.maximum)} mm crop rainfall guide.`;
}

function createRecommendation(crop, {
  farmerId,
  barangay,
  plantingDate,
  historicalClimate,
  weatherDays,
  config,
  calculatedAt,
}) {
  const { profile, error: profileError } = parseCropRequirements(crop);
  const maturity = profile ? cropMaturity(profile) : null;
  const ranges = profile ? cropRanges(profile) : { temperature: null, rainfall: null };
  const requirementsError = profileError ??
    (maturity ? null : "A valid reference growing duration is not recorded.");
  const cycleDays = maturity?.referenceDays ?? weatherDays.length;
  const cycle = weatherDays.slice(0, cycleDays);
  const cycleLength = Math.max(1, cycleDays);
  const validRainfall = cycle.filter((day) => day.rainfall !== null);
  const validTemperature = cycle.filter((day) =>
    day.average !== null && day.high !== null && day.low !== null);
  const completeDays = cycle.filter((day) =>
    day.rainfall !== null && day.average !== null && day.high !== null && day.low !== null);
  const availableRainfallTotal = validRainfall.length
    ? validRainfall.reduce((sum, day) => sum + day.rainfall, 0)
    : null;
  const rainfallTotal = validRainfall.length === cycleLength
    ? availableRainfallTotal
    : null;
  const rainfallCoverage = validRainfall.length / cycleLength;
  const temperatureCoverage = validTemperature.length / cycleLength;
  const completeCoverage = completeDays.length / cycleLength;
  const minTemperature = validTemperature.length
    ? Math.min(...validTemperature.map((day) => day.low))
    : null;
  const maxTemperature = validTemperature.length
    ? Math.max(...validTemperature.map((day) => day.high))
    : null;
  const temperature = ranges.temperature;
  let temperatureFitTotal = 0;
  let temperatureFitDays = 0;
  let hotDays = 0;
  let coldDays = 0;
  let humidityOutsideDays = 0;
  const humidityProfile = profile?.humidity;
  const minimumHumidity =
    number(humidityProfile?.monitor_min_percent) ??
    number(humidityProfile?.preferred_min_percent);
  const maximumHumidity =
    number(humidityProfile?.monitor_max_percent) ??
    number(humidityProfile?.preferred_max_percent);
  const temperatureProfile = profile?.temperature || {};
  const baseMinimum =
    number(temperatureProfile.base_min_c) ??
    number(temperatureProfile.minimum_celsius);
  const heatWarning =
    number(temperatureProfile.heat_warning_c) ??
    number(temperatureProfile.heat_warning_celsius);
  const severeHeat =
    number(temperatureProfile.severe_heat_warning_c) ??
    number(temperatureProfile.severe_heat_warning_celsius);
  let longestDrySpell = 0;
  let currentDrySpell = 0;

  for (const day of cycle) {
    if (day.rainfall === null) {
      currentDrySpell = 0;
    } else if (day.rainfall < (number(profile?.dry_spell?.rainfall_threshold_mm) ?? 1)) {
      currentDrySpell++;
      longestDrySpell = Math.max(longestDrySpell, currentDrySpell);
    } else {
      currentDrySpell = 0;
    }

    if (day.average !== null && day.high !== null && day.low !== null && temperature) {
      const fits = [
        rangeFit(day.average, temperature.dayMinimum, temperature.dayMaximum),
        rangeFit(day.high, temperature.dayMinimum, temperature.dayMaximum),
        rangeFit(day.low, temperature.nightMinimum, temperature.nightMaximum),
      ].filter((fit) => fit !== null);
      if (fits.length) {
        let dailyFit = fits.reduce((sum, fit) => sum + fit, 0) / fits.length;
        if (day.low !== null && baseMinimum !== null && day.low < baseMinimum) {
          dailyFit *= 0.5;
          coldDays++;
        }
        if (day.high !== null && severeHeat !== null && day.high >= severeHeat) {
          dailyFit *= 0.25;
          hotDays++;
        } else if (day.high !== null && heatWarning !== null && day.high >= heatWarning) {
          dailyFit *= 0.7;
          hotDays++;
        }
        temperatureFitTotal += dailyFit;
        temperatureFitDays++;
      }
    }
    if (day.humidity !== null && minimumHumidity !== null && maximumHumidity !== null &&
        (day.humidity < minimumHumidity || day.humidity > maximumHumidity)) {
      humidityOutsideDays++;
    }
  }

  const dryRisk = validRainfall.length
    ? drySpellRisk(longestDrySpell, profile?.dry_spell)
    : null;
  const dryPointsFraction = dryRisk === null ? null : config.drySpellPoints[dryRisk];
  const rainfallFactor = factorResult(
    ranges.rainfall && availableRainfallTotal !== null && rainfallCoverage > 0
      ? rainfallFit(
          availableRainfallTotal,
          ranges.rainfall.minimum * rainfallCoverage,
          ranges.rainfall.maximum * rainfallCoverage,
        )
      : null,
    config.weights.rainfall,
    rainfallCoverage,
  );
  const drySpellFactor = factorResult(
    dryPointsFraction ?? null,
    config.weights.drySpell,
    rainfallCoverage,
  );
  const temperatureFactor = factorResult(
    temperatureFitDays ? temperatureFitTotal / temperatureFitDays : null,
    config.weights.temperature,
    temperatureCoverage,
  );
  const growingPeriodFactor = factorResult(
    completeCoverage,
    config.weights.growingPeriod,
    1,
  );
  const factors = { rainfall: rainfallFactor, drySpell: drySpellFactor, temperature: temperatureFactor, growingPeriod: growingPeriodFactor };
  const totalPoints = Object.values(factors).reduce(
    (sum, factor) => sum + (factor.points ?? 0),
    0,
  );
  const allCoreFactorsScored = [
    rainfallFactor,
    drySpellFactor,
    temperatureFactor,
  ].every((factor) => factor.points !== null);
  const score = requirementsError || !allCoreFactorsScored ||
      completeCoverage * 100 < config.minimumCoveragePercent
    ? null
    : totalPoints;
  const coveragePercent = Math.round(completeCoverage * 100);
  const maturityDate = maturity ? addDays(plantingDate, maturity.referenceDays) : null;
  const sourceCounts = {
    actualObservations: cycle.filter((day) => day.source === "actual_observation").length,
    apiForecastDays: cycle.filter((day) => day.source === "api_forecast").length,
    historicalEstimateDays: cycle.filter((day) => day.source === "historical_based_estimate").length,
    noSourceDays: cycle.filter((day) => day.source === "missing").length,
    missingDays: cycle.filter((day) =>
      day.rainfall === null || day.average === null || day.high === null || day.low === null).length,
  };
  const pagasaMonths = new Map();
  for (const day of cycle) {
    if (day.pagasaMonth) pagasaMonths.set(day.pagasaMonth.monthKey, day.pagasaMonth);
  }
  const risks = [];
  if (rainfallTotal !== null && ranges.rainfall && rainfallTotal < ranges.rainfall.minimum) {
    risks.push("Estimated rainfall is below the crop-cycle guide; rainfall does not include irrigation or other water sources.");
  }
  if (rainfallCoverage > 0 && rainfallCoverage < 1) {
    risks.push("Rainfall suitability uses valid daily records only and scales the crop guide to available coverage; missing days are not counted as zero.");
  }
  if (dryRisk === "High" || dryRisk === "Very high" || dryRisk === "Severe") {
    risks.push(`The longest estimated dry spell is ${longestDrySpell} days; monitor the crop's sensitive growth stages.`);
  }
  if (hotDays) risks.push(`${hotDays} growing-period day(s) reach the crop profile's heat-warning range.`);
  if (coldDays) risks.push(`${coldDays} growing-period day(s) fall below the crop profile's base temperature.`);
  if (humidityOutsideDays) {
    risks.push(`Humidity is outside the profile's monitoring range on ${humidityOutsideDays} day(s).`);
  }
  if (sourceCounts.historicalEstimateDays) {
    risks.push("Historical-based daily estimates describe past climate patterns, not guaranteed future weather.");
  }
  if (sourceCounts.missingDays) {
    risks.push(`${sourceCounts.missingDays} growing-period day(s) have missing weather data; missing observations were not treated as zero.`);
    risks.push("A missing weather date may hide a longer consecutive dry spell.");
  }
  if (pagasaMonths.size) {
    risks.push("PAGASA outlook values are province-level Misamis Oriental guidance, not barangay-specific forecasts.");
  }
  if (profile?.crop_type?.toLowerCase().includes("vegetable")) {
    risks.push("This generalized vegetable profile may not match the requirements of every vegetable species or variety.");
  }

  const sourceNote = typeof profile?.data_basis === "string"
    ? profile.data_basis
    : typeof crop.note === "string"
    ? crop.note
    : null;
  const sourceReferences = Array.isArray(profile?.sources)
    ? profile.sources
    : profile?.source
    ? [profile.source]
    : [];
  const validationStatus = profile?.validation_status ??
    profile?.validationStatus ??
    "Source and local specialist validation are not recorded in this crop profile.";
  const reasons = [
    explainRainfall(rainfallTotal, ranges.rainfall, availableRainfallTotal, rainfallCoverage),
    dryRisk === null
      ? "Dry-spell risk cannot be estimated from the available rainfall values."
      : `Longest estimated dry spell: ${longestDrySpell} day(s) (${dryRisk.toLowerCase()} risk).`,
    temperatureFitDays
      ? `Temperature fit uses daily averages, minimums, and maximums from ${temperatureFitDays} day(s).`
      : "Temperature suitability cannot be assessed from the available daily values.",
    `Weather values cover ${coveragePercent}% of the ${cycleLength}-day reference growing period; ${sourceCounts.apiForecastDays} day(s) use API forecasts and ${sourceCounts.historicalEstimateDays} use historical-based estimates.`,
  ];

  return {
    recommendationId: randomUUID(),
    farmerId,
    barangay,
    cropId: crop.id ?? null,
    cropName: crop.name ?? profile?.crop_name ?? "Crop",
    cropType: profile?.crop_type ?? crop.crop_group ?? crop.group ?? "Crop guide",
    variety: profile?.variety ?? null,
    plantingDate,
    maturityDate,
    growingDurationDays: maturity?.referenceDays ?? null,
    growingDurationRangeDays: maturity
      ? { minimum: maturity.minimumDays, maximum: maturity.maximumDays }
      : null,
    rainfallRequirementMm: ranges.rainfall,
    waterRequirementMmPerCycle: profile?.water_requirement
      ? {
        minimum: number(profile.water_requirement.min_mm_per_cycle),
        maximum: number(profile.water_requirement.max_mm_per_cycle),
      }
      : null,
    expectedRainfallMm: rounded(rainfallTotal),
    availableDaysRainfallTotalMm: rounded(availableRainfallTotal),
    longestDrySpellDays: validRainfall.length ? longestDrySpell : null,
    forecastDrySpellRisk: dryRisk,
    temperatureSummaryC: {
      minimum: rounded(minTemperature),
      maximum: rounded(maxTemperature),
      preferredRange: temperature
        ? { dayMinimum: temperature.dayMinimum, dayMaximum: temperature.dayMaximum }
        : null,
      heatWarningDays: hotDays,
      coldWarningDays: coldDays,
    },
    humidityOutsideRangeDays: humidityOutsideDays,
    factorScores: factors,
    suitabilityScore: score,
    suitabilityClassification: classify(score, coveragePercent, config),
    dataCompleteness: {
      coveragePercent,
      totalDays: cycleLength,
      validRainfallDays: validRainfall.length,
      validTemperatureDays: validTemperature.length,
      validMeanTemperatureDays: cycle.filter((day) => day.average !== null).length,
      validMinimumTemperatureDays: cycle.filter((day) => day.low !== null).length,
      validMaximumTemperatureDays: cycle.filter((day) => day.high !== null).length,
      validHumidityDays: cycle.filter((day) => day.humidity !== null).length,
      completeWeatherDays: completeDays.length,
      ...sourceCounts,
    },
    sourceNote,
    sourceReferences,
    validationStatus,
    droughtSensitivity: profile?.drought_sensitivity ?? null,
    waterloggingSensitivity: profile?.waterlogging_sensitivity ?? null,
    criticalGrowthStages: Array.isArray(profile?.critical_growth_stages)
      ? profile.critical_growth_stages
      : [],
    reasons,
    risks,
    requirementsError,
    calculationDate: calculatedAt,
    weatherDaysUsed: {
      historicalPeriod: historicalClimate?.coverage ?? null,
      historicalSource: historicalClimate?.calculationMetadata?.source ??
        "Historical Master Dataset",
      historicalCalculationMetadata: historicalClimate?.calculationMetadata ?? null,
      apiForecastDateRange: (() => {
        const dates = cycle.filter((day) => day.source === "api_forecast").map((day) => day.date);
        return dates.length ? { start: dates[0], end: dates[dates.length - 1], count: dates.length } : null;
      })(),
      pagasaOutlookSourceIssue: historicalClimate?.pagasaOutlookSourceIssue ?? null,
      pagasaGeographicCoverage: historicalClimate?.pagasaGeographicCoverage ??
        "Misamis Oriental (province-level)",
      pagasaMonths: [...pagasaMonths.values()],
      sourceCounts,
      dailySourceTimeline: cycle.map((day) => ({
        date: day.date,
        source: day.source,
        rainfallAvailable: day.rainfall !== null,
        temperatureAvailable:
          day.average !== null && day.high !== null && day.low !== null,
        averageTemperatureAvailable: day.average !== null,
        minimumTemperatureAvailable: day.low !== null,
        maximumTemperatureAvailable: day.high !== null,
        humidityAvailable: day.humidity !== null,
        pagasaRainfallAdjustmentPercent: day.rainfallAdjustmentPercent,
        historicalObservationCounts: day.historicalObservationCounts,
        historicalYearsAvailableByVariable: day.historicalYearsAvailableByVariable,
      })),
    },
  };
}

export function generateCropRecommendations({
  crops,
  barangay,
  farmerId,
  plantingDate,
  historicalClimate,
  weather,
  config = defaultCropRecommendationConfig,
  now = new Date(),
}) {
  if (!Array.isArray(crops)) throw new TypeError("Crop records are required.");
  if (typeof barangay !== "string" || !barangay.trim()) {
    throw new TypeError("A barangay is required for crop recommendations.");
  }
  const today = manilaDateKey(now);
  validateCropPlantingDate(plantingDate, now);
  const calculatedAt = now.toISOString();
  const requirements = crops.map((crop) => {
    const parsed = parseCropRequirements(crop);
    const maturity = parsed.profile ? cropMaturity(parsed.profile) : null;
    return { crop, parsed, maturity };
  });
  const maxDays = Math.max(1, ...requirements.map(({ maturity }) => maturity?.referenceDays ?? 1));
  const weatherDays = buildCycleWeather({
    plantingDate,
    days: maxDays,
    historicalClimate,
    weather,
    today,
  });
  const pagasaMonths = new Map();
  for (const day of weatherDays) {
    if (day.pagasaMonth) pagasaMonths.set(day.pagasaMonth.monthKey, day.pagasaMonth);
  }
  const recommendations = requirements.map(({ crop }) => createRecommendation(crop, {
    farmerId,
    barangay: barangay.trim(),
    plantingDate,
    historicalClimate,
    weatherDays,
    config,
    calculatedAt,
  }));
  recommendations.sort((left, right) =>
    (right.suitabilityScore ?? -1) - (left.suitabilityScore ?? -1) ||
    left.cropName.localeCompare(right.cropName));
  return {
    farmerId,
    barangay: barangay.trim(),
    plantingDate,
    calculationDate: calculatedAt,
    scoringConfig: config,
    provisionalScoring: true,
    scoringDisclaimer:
      "Provisional weather-suitability scoring only; weights and thresholds require agricultural specialist review. It does not account for soil, irrigation, variety-specific needs, pests, farm practices, yields, or survival.",
    dataSources: {
      historicalCoverage: historicalClimate?.coverage ?? null,
      historicalSource: "Barangay Historical Master Dataset",
      historicalCalculationMetadata: historicalClimate?.calculationMetadata ?? null,
      apiForecastDates: Array.isArray(weather?.daily?.time) ? weather.daily.time : [],
      pagasaOutlookSourceIssue: historicalClimate?.pagasaOutlookSourceIssue ?? null,
      pagasaGeographicCoverage: historicalClimate?.pagasaGeographicCoverage ??
        "Misamis Oriental (province-level)",
      pagasaMonths: [...pagasaMonths.values()],
    },
    recommendations,
  };
}
