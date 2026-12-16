const monthNames = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const round = (value) => Math.round(value * 100) / 100;
const monthNumbers = new Map(monthNames.map((name, index) => [name.toLowerCase(), index + 1]));
const firstHistoryYear = 2006;
const lastHistoryYear = 2026;

const weatherVariables = [
  { key: "temperatureC", fields: ["temp_c"], min: -50, max: 60, dailyField: "averageTemperatureC", monthlyField: "averageTemperatureC" },
  { key: "minimumTemperatureC", fields: ["tempmin_c"], min: -50, max: 60, dailyField: "averageMinimumTemperatureC", monthlyField: "averageMinimumTemperatureC" },
  { key: "maximumTemperatureC", fields: ["tempmax_c"], min: -50, max: 60, dailyField: "averageMaximumTemperatureC", monthlyField: "averageMaximumTemperatureC" },
  { key: "feelsLikeTemperatureC", fields: ["feelslike_c"], min: -100, max: 100, dailyField: "averageFeelsLikeTemperatureC", monthlyField: "averageFeelsLikeTemperatureC" },
  { key: "minimumFeelsLikeTemperatureC", fields: ["feelslikemin_c"], min: -100, max: 100, dailyField: "averageMinimumFeelsLikeTemperatureC", monthlyField: "averageMinimumFeelsLikeTemperatureC" },
  { key: "maximumFeelsLikeTemperatureC", fields: ["feelslikemax_c"], min: -100, max: 100, dailyField: "averageMaximumFeelsLikeTemperatureC", monthlyField: "averageMaximumFeelsLikeTemperatureC" },
  { key: "dewPointC", fields: ["dew_c"], min: -100, max: 100, dailyField: "averageDewPointC", monthlyField: "averageDewPointC" },
  { key: "rainfallMm", fields: ["precip_mm"], min: 0, max: 10_000, dailyField: "averageRainfallMm", monthlyField: "averageRainfallMm" },
  { key: "precipitationProbabilityPercent", fields: ["precipprob"], min: 0, max: 100, dailyField: "averagePrecipitationProbabilityPercent", monthlyField: "averagePrecipitationProbabilityPercent" },
  { key: "precipitationCoverPercent", fields: ["precipcover"], min: 0, max: 100, dailyField: "averagePrecipitationCoverPercent", monthlyField: "averagePrecipitationCoverPercent" },
  { key: "snowMm", fields: ["snow"], min: 0, max: 10_000, dailyField: "averageSnowMm", monthlyField: "averageSnowMm" },
  { key: "snowDepthMm", fields: ["snowdepth"], min: 0, max: 10_000, dailyField: "averageSnowDepthMm", monthlyField: "averageSnowDepthMm" },
  { key: "humidityPercent", fields: ["humidity"], min: 0, max: 100, dailyField: "averageHumidityPercent", monthlyField: "averageHumidityPercent" },
  { key: "windSpeedKmh", fields: ["windspeed_kmh"], min: 0, max: 1_000, dailyField: "averageWindSpeedKmh", monthlyField: "averageWindSpeedKmh" },
  { key: "windGustKmh", fields: ["windgust_kmh"], min: 0, max: 1_000, dailyField: "averageWindGustKmh", monthlyField: "averageWindGustKmh" },
  { key: "windDirectionDegrees", fields: ["winddir"], min: 0, max: 360, dailyField: "averageWindDirectionDegrees", monthlyField: "averageWindDirectionDegrees", circular: true },
  { key: "pressureHpa", fields: ["sealevelpressure"], min: 0, max: 2_000, dailyField: "averagePressureHpa", monthlyField: "averagePressureHpa" },
  { key: "cloudCoverPercent", fields: ["cloudcover"], min: 0, max: 100, dailyField: "averageCloudCoverPercent", monthlyField: "averageCloudCoverPercent" },
  { key: "visibilityKm", fields: ["visibility_km", "visibility"], min: 0, max: 1_000, dailyField: "averageVisibilityKm", monthlyField: "averageVisibilityKm" },
  { key: "solarRadiationWm2", fields: ["solarradiation"], min: 0, max: 10_000, dailyField: "averageSolarRadiationWm2", monthlyField: "averageSolarRadiationWm2" },
  { key: "solarEnergyKwhM2", fields: ["solarenergy"], min: 0, max: 1_000, dailyField: "averageSolarEnergyKwhM2", monthlyField: "averageSolarEnergyKwhM2" },
  { key: "uvIndex", fields: ["uvindex"], min: 0, max: 100, dailyField: "averageUvIndex", monthlyField: "averageUvIndex" },
  { key: "severeRisk", fields: ["severerisk"], min: 0, max: 100, dailyField: "averageSevereRisk", monthlyField: "averageSevereRisk" },
];

export class HistoricalClimateValidationError extends Error {}

function optionalNumber(record, keys, label, min, max) {
  for (const key of keys) {
    const value = record[key];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new HistoricalClimateValidationError(`${label} must be a valid number from ${min} to ${max}.`);
    }
    return value;
  }
  return null;
}

function createMetricStats() {
  return Object.fromEntries(weatherVariables.map(({ key }) => [
    key,
    { total: 0, count: 0, sineTotal: 0, cosineTotal: 0, years: new Set() },
  ]));
}

function addMetricValues(stats, values, year) {
  for (const variable of weatherVariables) {
    const value = values[variable.key];
    if (value === null) continue;
    const metric = stats[variable.key];
    metric.total += value;
    metric.count += 1;
    metric.years.add(year);
    if (variable.circular) {
      const radians = (value * Math.PI) / 180;
      metric.sineTotal += Math.sin(radians);
      metric.cosineTotal += Math.cos(radians);
    }
  }
}

function metricAverage(stats, variable) {
  const metric = stats[variable.key];
  if (!metric?.count) return null;
  if (variable.circular) {
    const meanSine = metric.sineTotal / metric.count;
    const meanCosine = metric.cosineTotal / metric.count;
    if (Math.hypot(meanSine, meanCosine) < 1e-8) return null;
    return (Math.atan2(meanSine, meanCosine) * 180 / Math.PI + 360) % 360;
  }
  return metric.total / metric.count;
}

function mergeMetricStats(groups, variable) {
  const merged = {
    total: 0,
    count: 0,
    sineTotal: 0,
    cosineTotal: 0,
    years: new Set(),
  };
  for (const group of groups) {
    const metric = group.metrics[variable.key];
    merged.total += metric.total;
    merged.count += metric.count;
    merged.sineTotal += metric.sineTotal;
    merged.cosineTotal += metric.cosineTotal;
    for (const year of metric.years) merged.years.add(year);
  }
  return merged;
}

function modalValue(values) {
  const counts = new Map();
  for (const value of values) {
    if (typeof value !== "string" || !value.trim()) continue;
    const normalized = value.trim();
    counts.set(normalized, (counts.get(normalized) || 0) + 1);
  }
  return [...counts.entries()].sort((left, right) =>
    right[1] - left[1] || left[0].localeCompare(right[0]))[0]?.[0] || null;
}

export function normalizePagasaMonthlyOutlook(dataset) {
  const records = dataset?.forecast_months;
  if (!Array.isArray(records) || records.length === 0 || records.length > 24) {
    throw new HistoricalClimateValidationError("Provide monthly PAGASA outlook data in forecast_months.");
  }
  const months = [];
  const seenMonths = new Set();
  for (const record of records) {
    if (!isObject(record) || typeof record["Forecast month"] !== "string") {
      throw new HistoricalClimateValidationError("Every PAGASA outlook record must include a forecast month.");
    }
    const match = /^([A-Za-z]+) (\d{4})$/.exec(record["Forecast month"].trim());
    const month = match ? monthNumbers.get(match[1].toLowerCase()) : null;
    const year = match ? Number(match[2]) : null;
    if (!month || !year || record["Month number"] !== month) {
      throw new HistoricalClimateValidationError(`PAGASA forecast month "${record["Forecast month"]}" is invalid.`);
    }
    const monthKey = `${year}-${String(month).padStart(2, "0")}`;
    if (seenMonths.has(monthKey)) {
      throw new HistoricalClimateValidationError(`The PAGASA outlook contains a duplicate forecast month ${monthKey}.`);
    }
    seenMonths.add(monthKey);
    const classification = record.Classification ??
      record["PAGASA rainfall outlook category"];
    if (typeof classification !== "string" || !classification.trim()) {
      throw new HistoricalClimateValidationError(`PAGASA forecast month ${monthKey} is missing its published rainfall classification.`);
    }
    const rainfallPercentOfNormal = optionalNumber(
      record,
      ["Rainfall % of Normal", "PAGASA percentage of normal"],
      `PAGASA rainfall percentage for ${monthKey}`,
      0,
      1_000,
    );
    const forecastMeanRainfallMm = optionalNumber(
      record,
      ["Forecast Mean Rainfall (mm)", "PAGASA forecast mean rainfall (mm)"],
      `PAGASA forecast mean rainfall for ${monthKey}`,
      0,
      10_000,
    );
    const temperatureOutlook = record["PAGASA temperature outlook"];
    months.push({
      month,
      year,
      monthKey,
      rainfallOutlook: classification.trim(),
      rainfallClassification: classification.trim(),
      rainfallPercentOfNormal,
      forecastMeanRainfallMm,
      temperatureOutlook: typeof temperatureOutlook === "string" && temperatureOutlook.trim()
        ? temperatureOutlook.trim()
        : null,
      forecastDryDays: Number.isFinite(record["Misamis Oriental PAGASA forecast dry days"])
        ? record["Misamis Oriental PAGASA forecast dry days"]
        : null,
      normalDryDays: Number.isFinite(record["Misamis Oriental normal dry days (1991–2020)"])
        ? record["Misamis Oriental normal dry days (1991–2020)"]
        : null,
      dryDayIncrease: Number.isFinite(record["Dry-day increase vs normal"])
        ? record["Dry-day increase vs normal"]
        : null,
    });
  }
  const metadata = isObject(dataset.metadata) ? dataset.metadata : {};
  return {
    sourceIssue: typeof metadata.issue_date === "string" && metadata.issue_date.trim()
      ? metadata.issue_date.trim()
      : typeof metadata.historical_reference_and_pagasa_issue_date === "string"
        ? metadata.historical_reference_and_pagasa_issue_date.trim()
        : "",
    geographicCoverage: typeof metadata.geographic_coverage === "string" && metadata.geographic_coverage.trim()
      ? metadata.geographic_coverage.trim()
      : "Misamis Oriental (province-level)",
    months,
  };
}

export function attachPagasaMonthlyOutlook(climate, pagasaDataset) {
  const pagasa = normalizePagasaMonthlyOutlook(pagasaDataset);
  const historicalMonths = Array.isArray(climate.months) ? climate.months : [];
  const monthlyOutlook = pagasa.months.map((outlook) => {
    const historical = historicalMonths.find((month) => month.month === outlook.month);
    const historicalAverageRainfallMm = Number.isFinite(historical?.averageRainfallExactMm)
      ? historical.averageRainfallExactMm
      : Number.isFinite(historical?.averageRainfallMm)
        ? historical.averageRainfallMm
      : null;
    const percentageDifference = historicalAverageRainfallMm !== null &&
        historicalAverageRainfallMm !== 0 &&
        outlook.forecastMeanRainfallMm !== null
      ? round((outlook.forecastMeanRainfallMm - historicalAverageRainfallMm) /
        historicalAverageRainfallMm * 100)
      : null;
    const estimatedMonthlyRainfallMm = historicalAverageRainfallMm !== null &&
        outlook.rainfallPercentOfNormal !== null
      ? round(historicalAverageRainfallMm * outlook.rainfallPercentOfNormal / 100)
      : null;
    return {
      ...outlook,
      dataSource: "PAGASA",
      sourceIssue: pagasa.sourceIssue,
      geographicCoverage: pagasa.geographicCoverage,
      historicalAverageRainfallMm,
      historicalRainfallYearsAvailable: historical?.rainfallYearsAvailable ?? 0,
      historicalRainfallObservationCount: historical?.rainfallObservationCount ?? 0,
      historicalRainfallTotalsByYear: historical?.rainfallTotalsByYear ?? [],
      percentageDifference,
      estimatedMonthlyRainfallMm,
      estimateLabel: "Estimated Monthly Rainfall",
    };
  });
  return {
    ...climate,
    monthlyOutlook,
    pagasaOutlookSourceIssue: pagasa.sourceIssue,
    pagasaGeographicCoverage: pagasa.geographicCoverage,
    calculationMetadata: {
      ...(climate.calculationMetadata || {}),
      pagasaCalculationDate: new Date().toISOString(),
    },
  };
}

export function normalizeHistoricalClimateData(dataset, pagasaDataset = null) {
  const records = dataset?.sheets?.Master_Daily_Data;
  if (!isObject(dataset) || !Array.isArray(records) || records.length < 365 || records.length > 100_000) {
    throw new HistoricalClimateValidationError("Provide at least one complete year of daily records in sheets.Master_Daily_Data.");
  }

  const dates = new Set();
  const monthGroups = new Map();
  const dailyGroups = new Map();
  const yearDays = new Map();
  const sortedRecords = [];
  let validTemperatureObservations = 0;

  for (const record of records) {
    if (!isObject(record) || typeof record.datetime !== "string") {
      throw new HistoricalClimateValidationError("Every daily record must include a datetime value.");
    }
    const date = record.datetime.slice(0, 10);
    const parsedDate = new Date(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== date) {
      throw new HistoricalClimateValidationError("Daily record dates must use valid YYYY-MM-DD values.");
    }
    const year = Number(date.slice(0, 4));
    if (year < firstHistoryYear || year > lastHistoryYear) continue;
    if (dates.has(date)) {
      throw new HistoricalClimateValidationError(`The dataset contains a duplicate daily record for ${date}.`);
    }
    dates.add(date);

    const month = Number(date.slice(5, 7));
    const values = Object.fromEntries(weatherVariables.map((variable) => [
      variable.key,
      optionalNumber(
        record,
        variable.fields,
        `Daily record ${date} ${variable.key}`,
        variable.min,
        variable.max,
      ),
    ]));
    if (values.minimumTemperatureC !== null && values.maximumTemperatureC !== null &&
        values.minimumTemperatureC > values.maximumTemperatureC) {
      throw new HistoricalClimateValidationError(`Daily record ${date} has a minimum temperature above its maximum.`);
    }
    if (values.temperatureC !== null) validTemperatureObservations += 1;

    const monthKey = `${year}-${month}`;
    const monthGroup = monthGroups.get(monthKey) || {
      year,
      month,
      days: [],
      metrics: createMetricStats(),
      dryDays: 0,
    };
    monthGroup.days.push(date);
    addMetricValues(monthGroup.metrics, values, year);
    if (values.rainfallMm !== null && values.rainfallMm < 1) monthGroup.dryDays += 1;
    monthGroups.set(monthKey, monthGroup);

    const monthDay = date.slice(5);
    const dailyGroup = dailyGroups.get(monthDay) || {
      years: new Set(),
      metrics: createMetricStats(),
      wetDays: 0,
      icons: [],
      conditions: [],
    };
    dailyGroup.years.add(year);
    addMetricValues(dailyGroup.metrics, values, year);
    if (values.rainfallMm !== null && values.rainfallMm >= 1) dailyGroup.wetDays += 1;
    if (typeof record.icon === "string" && record.icon.trim()) dailyGroup.icons.push(record.icon);
    if (typeof record.conditions === "string" && record.conditions.trim()) {
      dailyGroup.conditions.push(record.conditions);
    }
    dailyGroups.set(monthDay, dailyGroup);
    sortedRecords.push({
      date,
      year,
      values,
      conditions: typeof record.conditions === "string" ? record.conditions : null,
      description: typeof record.description === "string" ? record.description : null,
      icon: typeof record.icon === "string" ? record.icon : null,
    });
  }

  if (!validTemperatureObservations) {
    throw new HistoricalClimateValidationError("Provide at least one valid average-temperature observation.");
  }

  const orderedDates = [...dates].sort();
  const firstDate = orderedDates[0];
  const lastDate = orderedDates[orderedDates.length - 1];
  for (const group of monthGroups.values()) {
    const expectedDays = new Date(Date.UTC(group.year, group.month, 0)).getUTCDate();
    if (group.days.length === expectedDays) continue;

    const days = group.days
      .map((date) => Number(date.slice(-2)))
      .sort((left, right) => left - right);
    const isContiguous = days.every((day, index) =>
      index === 0 || day === days[index - 1] + 1);
    const isLeadingPartial = group.days.includes(firstDate) &&
      !group.days.includes(lastDate) &&
      days[days.length - 1] === expectedDays;
    const isTrailingPartial = group.days.includes(lastDate) &&
      !group.days.includes(firstDate) &&
      days[0] === 1;
    if (!isContiguous || (!isLeadingPartial && !isTrailingPartial)) {
      throw new HistoricalClimateValidationError(`${monthNames[group.month - 1]} ${group.year} must have one record for each calendar day.`);
    }
  }

  for (const record of sortedRecords) {
    const days = yearDays.get(record.year) || [];
    days.push(record);
    yearDays.set(record.year, days);
  }

  const completeYears = [];
  for (const days of yearDays.values()) {
    const year = days[0].year;
    const expectedDays = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
    if (days.length !== expectedDays ||
        days[0].date !== `${year}-01-01` ||
        days[days.length - 1].date !== `${year}-12-31`) continue;
    completeYears.push(days);
  }
  if (!completeYears.length) {
    throw new HistoricalClimateValidationError("Provide at least one complete calendar year of daily records.");
  }

  const longestDrySpells = [];
  for (const days of completeYears) {
    if (days.some((record) => record.values.rainfallMm === null)) continue;
    let longest = 0;
    let current = 0;
    let previousDate = null;
    for (const record of days) {
      const dateValue = Date.parse(`${record.date}T00:00:00Z`);
      if (previousDate !== null && dateValue - previousDate !== 86_400_000) current = 0;
      current = record.values.rainfallMm < 1 ? current + 1 : 0;
      longest = Math.max(longest, current);
      previousDate = dateValue;
    }
    longestDrySpells.push(longest);
  }

  const months = monthNames.map((monthName, index) => {
    const month = index + 1;
    const completeGroups = [...monthGroups.values()].filter((group) =>
      group.month === month &&
      group.days.length === new Date(Date.UTC(group.year, group.month, 0)).getUTCDate());
    const rainfallVariable = weatherVariables.find((variable) => variable.key === "rainfallMm");
    const completeRainfallGroups = completeGroups.filter((group) =>
      group.metrics.rainfallMm.count === group.days.length);
    const rainfallTotalsByYear = completeRainfallGroups
      .map((group) => ({
        year: group.year,
        totalMm: round(group.metrics.rainfallMm.total),
        totalMmExact: group.metrics.rainfallMm.total,
        validDays: group.metrics.rainfallMm.count,
        expectedDays: group.days.length,
      }))
      .sort((left, right) => left.year - right.year);
    const observationCounts = {};
    const yearsAvailableByVariable = {};
    const averages = {};
    for (const variable of weatherVariables) {
      const eligibleGroups = variable.key === "rainfallMm"
        ? completeRainfallGroups
        : completeGroups.filter((group) =>
          group.metrics[variable.key].count === group.days.length);
      const merged = mergeMetricStats(eligibleGroups, variable);
      averages[variable.monthlyField] = metricAverage(merged, variable);
      observationCounts[variable.key] = merged.count;
      yearsAvailableByVariable[variable.key] = eligibleGroups.length;
    }
    const averageDryDays = completeRainfallGroups.length
      ? completeRainfallGroups.reduce((sum, group) => sum + group.dryDays, 0) /
        completeRainfallGroups.length
      : null;
    const rainfallTotal = rainfallTotalsByYear.length
      ? completeRainfallGroups.reduce((sum, group) =>
        sum + group.metrics.rainfallMm.total, 0) /
        rainfallTotalsByYear.length
      : null;
    return {
      month,
      monthName,
      dataSource: "Historical Master Dataset",
      ...Object.fromEntries(Object.entries(averages).map(([key, value]) => [
        key,
        value === null ? null : round(value),
      ])),
      averageRainfallMm: rainfallTotal === null ? null : round(rainfallTotal),
      averageRainfallExactMm: rainfallTotal,
      averageDryDays: averageDryDays === null ? null : round(averageDryDays),
      yearsAvailable: completeGroups.length,
      rainfallYearsAvailable: rainfallTotalsByYear.length,
      rainfallObservationCount: observationCounts[rainfallVariable.key],
      rainfallTotalsByYear,
      observationCounts,
      yearsAvailableByVariable,
    };
  });

  const dailyNormals = [...dailyGroups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([monthDay, group]) => {
      const [month, day] = monthDay.split("-").map(Number);
      const values = {};
      const observationCounts = {};
      const yearsByVariable = {};
      for (const variable of weatherVariables) {
        const metric = group.metrics[variable.key];
        const value = metricAverage(group.metrics, variable);
        values[variable.dailyField] = value === null ? null : round(value);
        observationCounts[variable.key] = metric.count;
        yearsByVariable[variable.key] = metric.years.size;
      }
      const averageRainfallMm = values.averageRainfallMm;
      const typicalIcon = modalValue(group.icons);
      const typicalCondition = ({
        rain: "Rain",
        "partly-cloudy-day": "Partly cloudy",
        cloudy: "Cloudy",
        "clear-day": "Clear",
        wind: "Windy",
      })[typicalIcon] || modalValue(group.conditions);
      const averageWeatherCode = typicalIcon === "rain" && averageRainfallMm !== null
        ? averageRainfallMm >= 7.5 ? 65 : averageRainfallMm >= 2.5 ? 63 : 61
        : typicalIcon === "partly-cloudy-day" ? 2
          : typicalIcon === "cloudy" ? 3
            : typicalIcon === "clear-day" ? 0 : null;
      const rainfallCount = observationCounts.rainfallMm;
      return {
        month,
        day,
        source: "historical_based_estimate",
        dataSource: "Historical Master Dataset",
        ...values,
        wetDayChancePercent: rainfallCount
          ? round(group.wetDays / rainfallCount * 100)
          : null,
        typicalCondition,
        typicalIcon,
        averageWeatherCode,
        yearsAvailable: yearsByVariable.temperatureC,
        observationCounts,
        yearsAvailableByVariable: yearsByVariable,
      };
    });

  const location = typeof dataset.metadata?.location === "string"
    ? dataset.metadata.location.trim().slice(0, 200)
    : "";
  const title = typeof dataset.metadata?.title === "string" && dataset.metadata.title.trim()
    ? dataset.metadata.title.trim().slice(0, 200)
    : `Historical climate baseline${location ? ` for ${location}` : ""}`;
  const sourceFile = typeof dataset.metadata?.source_file === "string"
    ? dataset.metadata.source_file.trim().slice(0, 300)
    : typeof dataset.metadata?.sourceFile === "string"
      ? dataset.metadata.sourceFile.trim().slice(0, 300)
      : "";
  const latestYear = Number(lastDate.slice(0, 4));
  const actualDaily = sortedRecords
    .filter((record) => record.year === latestYear)
    .map((record) => ({
      date: record.date,
      source: "actual_observation",
      dataSource: "Historical Master Dataset",
      ...Object.fromEntries(weatherVariables.map((variable) => [
        variable.key,
        record.values[variable.key],
      ])),
      weatherCondition: record.conditions,
      description: record.description,
      icon: record.icon,
    }));
  const calculationDate = new Date().toISOString();
  const climate = {
    title,
    location,
    coverage: `${firstDate} to ${lastDate}`,
    recordCount: orderedDates.length,
    yearsAvailable: completeYears.length,
    averageAnnualMaxDrySpellDays: longestDrySpells.length
      ? round(longestDrySpells.reduce((sum, value) => sum + value, 0) /
        longestDrySpells.length)
      : null,
    months,
    dailyNormals,
    actualDaily,
    actualDailyYear: latestYear,
    monthlyOutlook: [],
    pagasaOutlookSourceIssue: "",
    calculationMetadata: {
      version: 2,
      calculationDate,
      calculationPeriod: { start: firstDate, end: lastDate },
      requestedCalculationPeriod: {
        start: `${firstHistoryYear}-01-01`,
        end: `${lastHistoryYear}-12-31`,
      },
      sourceRecordCount: records.length,
      source: "Historical Master Dataset",
      sourceFile,
      dailyAverageMethod: "Same calendar month and day across years; missing values omitted separately per variable.",
      monthlyRainfallMethod: "Average of complete monthly rainfall totals; incomplete months and missing daily rainfall values are excluded.",
    },
  };
  return pagasaDataset
    ? attachPagasaMonthlyOutlook(climate, pagasaDataset)
    : climate;
}
