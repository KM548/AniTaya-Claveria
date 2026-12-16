import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  HistoricalClimateValidationError,
  normalizeHistoricalClimateData,
  normalizePagasaMonthlyOutlook,
} from "./historical-climate.js";
import {
  db,
  refreshBuiltInPagasaOutlook,
  refreshStoredHistoricalClimate,
} from "./db.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const datasetPath = path.join(
  root,
  "manual seasonal forecast",
  "anitaya_Poblacion_Claveria_Master_2006_2025.json",
);
const pagasaPath = path.join(
  root,
  "manual seasonal forecast",
  "anitaya_source_pagasa.json",
);

test("combines the latest PAGASA rainfall source with barangay monthly normals", () => {
  const dataset = JSON.parse(readFileSync(datasetPath, "utf8"));
  const pagasa = JSON.parse(readFileSync(pagasaPath, "utf8"));
  const climate = normalizeHistoricalClimateData(dataset, pagasa);

  assert.equal(climate.monthlyOutlook.length, 6);
  assert.deepEqual(
    climate.monthlyOutlook.map((month) => [
      month.monthKey,
      month.rainfallPercentOfNormal,
      month.rainfallClassification,
      month.forecastMeanRainfallMm,
    ]),
    [
      ["2026-12", 69.4, "Below normal", 151.3],
      ["2027-01", 41.5, "Below normal", 92.8],
      ["2027-02", 15.3, "Way below normal", 27.3],
      ["2027-03", 5.4, "Way below normal", 7.9],
      ["2027-04", 20.7, "Way below normal", 31.1],
      ["2027-05", 84, "Near normal", 126.5],
    ],
  );
  assert.equal(climate.pagasaOutlookSourceIssue, "2026-11-25");
  assert.equal(climate.pagasaGeographicCoverage, "Misamis Oriental, Philippines (province-level)");
  const december = climate.monthlyOutlook.find((month) => month.monthKey === "2026-12");
  assert.equal(december?.rainfallClassification, "Below normal");
  assert.equal(december?.rainfallPercentOfNormal, 69.4);
  assert.equal(december?.forecastMeanRainfallMm, 151.3);
  assert.equal(december?.dataSource, "PAGASA");
  assert.equal(december?.historicalRainfallYearsAvailable, 20);
  assert.equal(december?.historicalRainfallTotalsByYear.length, 20);
  assert.equal(december?.historicalRainfallTotalsByYear.some((year) => year.year === 2026), false);

  const historicalAverage = climate.months.find((month) => month.month === 12).averageRainfallExactMm;
  assert.equal(december?.historicalAverageRainfallMm, historicalAverage);
  assert.equal(
    december?.percentageDifference,
    Math.round((151.3 - historicalAverage) / historicalAverage * 10_000) / 100,
  );
  assert.equal(
    december?.estimatedMonthlyRainfallMm,
    Math.round(historicalAverage * 69.4) / 100,
  );
});

test("refreshes stored barangay comparisons when the active PAGASA outlook changes", () => {
  const active = db.prepare(`
    SELECT id, forecast_json AS forecastJson
    FROM manual_seasonal_forecasts WHERE active = 1
  `).get();
  const updatedForecast = JSON.parse(active.forecastJson);
  updatedForecast.metadata.issue_date = "2026-11-26";
  updatedForecast.forecast_months[0]["Forecast Mean Rainfall (mm)"] = 200;
  try {
    db.prepare(`
      UPDATE manual_seasonal_forecasts SET forecast_json = ? WHERE id = ?
    `).run(JSON.stringify(updatedForecast), active.id);
    refreshStoredHistoricalClimate();
    const stored = JSON.parse(db.prepare(`
      SELECT historical_climate_json AS climate
      FROM barangays WHERE name = 'Poblacion'
    `).get().climate);
    const december = stored.monthlyOutlook.find((month) => month.monthKey === "2026-12");
    const historicalAverage = stored.months.find((month) => month.month === 12)
      .averageRainfallExactMm;
    assert.equal(stored.pagasaOutlookSourceIssue, "2026-11-26");
    assert.equal(december.forecastMeanRainfallMm, 200);
    assert.equal(december.historicalAverageRainfallMm, historicalAverage);
    assert.equal(
      december.percentageDifference,
      Math.round((200 - historicalAverage) / historicalAverage * 10_000) / 100,
    );
    assert.equal(december.rainfallClassification, "Below normal");
  } finally {
    db.prepare(`
      UPDATE manual_seasonal_forecasts SET forecast_json = ? WHERE id = ?
    `).run(active.forecastJson, active.id);
    refreshStoredHistoricalClimate();
  }
});

test("activates the built-in PAGASA source when it is newer than the active issue", () => {
  const builtIn = db.prepare(`
    SELECT id, filename, forecast_json AS forecastJson
    FROM manual_seasonal_forecasts WHERE filename = 'anitaya_source_pagasa.json'
  `).get();
  const olderForecast = JSON.parse(builtIn.forecastJson);
  olderForecast.metadata.issue_date = "2026-10-21";
  const olderId = "older-pagasa-outlook-test";
  db.prepare("UPDATE manual_seasonal_forecasts SET active = 0 WHERE active = 1").run();
  db.prepare(`
    INSERT INTO manual_seasonal_forecasts (id, filename, title, forecast_json, active)
    VALUES (?, ?, ?, ?, 1)
  `).run(olderId, "older-pagasa-outlook-test.json", "Older PAGASA outlook",
    JSON.stringify(olderForecast));
  try {
    assert.equal(refreshBuiltInPagasaOutlook(), true);
    const active = db.prepare(`
      SELECT filename FROM manual_seasonal_forecasts WHERE active = 1
    `).get();
    assert.equal(active.filename, "anitaya_source_pagasa.json");
  } finally {
    db.prepare("DELETE FROM manual_seasonal_forecasts WHERE id = ?").run(olderId);
    db.prepare("UPDATE manual_seasonal_forecasts SET active = 0 WHERE active = 1").run();
    db.prepare("UPDATE manual_seasonal_forecasts SET active = 1 WHERE id = ?")
      .run(builtIn.id);
    refreshStoredHistoricalClimate();
  }
});

test("normalizes the Poblacion daily dataset with separate counts and traceability", () => {
  const dataset = JSON.parse(readFileSync(datasetPath, "utf8"));
  const climate = normalizeHistoricalClimateData(dataset);

  assert.equal(climate.recordCount, 7305);
  assert.equal(climate.yearsAvailable, 20);
  assert.match(climate.coverage, /^2006-01-01 to 2025-12-31$/);
  assert.equal(climate.months.length, 12);
  assert.equal(climate.months.every((month) => month.yearsAvailable === 20), true);
  assert.equal(climate.months.every((month) => month.rainfallYearsAvailable === 20), true);
  assert.equal(climate.dailyNormals.length, 366);
  assert.equal(
    climate.dailyNormals.find((normal) => normal.month === 2 && normal.day === 29)
      .observationCounts.temperatureC,
    5,
  );
  const januaryFirstRecords = dataset.sheets.Master_Daily_Data.filter((record) =>
    record.datetime.slice(5, 10) === "01-01");
  const januaryFirstNormal = climate.dailyNormals.find((normal) =>
    normal.month === 1 && normal.day === 1);
  const expectedJanuaryFirstRainfall = Math.round(
    januaryFirstRecords.reduce((sum, record) => sum + record.precip_mm, 0) /
      januaryFirstRecords.length * 100,
  ) / 100;
  assert.equal(januaryFirstNormal.averageRainfallMm, expectedJanuaryFirstRainfall);
  assert.equal(januaryFirstNormal.observationCounts.rainfallMm, 20);
  assert.equal(januaryFirstNormal.observationCounts.humidityPercent, 20);
  assert.equal(
    januaryFirstNormal.averageHumidityPercent,
    Math.round(
      januaryFirstRecords.reduce((sum, record) => sum + record.humidity, 0) /
        januaryFirstRecords.length * 100,
    ) / 100,
  );
  const validGustRecords = januaryFirstRecords.filter((record) =>
    Number.isFinite(record.windgust_kmh));
  assert.equal(januaryFirstNormal.observationCounts.windGustKmh, validGustRecords.length);
  assert.equal(januaryFirstNormal.observationCounts.cloudCoverPercent, 20);
  assert.equal(
    januaryFirstNormal.wetDayChancePercent,
    Math.round(
      januaryFirstRecords.filter((record) => record.precip_mm >= 1).length /
        januaryFirstRecords.length * 10_000,
    ) / 100,
  );
  assert.ok(climate.dailyNormals.every((normal) =>
    normal.averageMinimumTemperatureC <= normal.averageMaximumTemperatureC &&
    normal.wetDayChancePercent >= 0 &&
    normal.wetDayChancePercent <= 100));
  assert.ok(climate.averageAnnualMaxDrySpellDays > 0);
  assert.equal(climate.actualDailyYear, 2025);
  assert.equal(climate.actualDaily.length, 365);
  assert.equal(climate.actualDaily[0].source, "actual_observation");
  assert.equal(climate.calculationMetadata.source, "Historical Master Dataset");
  assert.equal(climate.calculationMetadata.calculationPeriod.start, "2006-01-01");
});

test("averages each variable over its own valid observations without treating null as zero", () => {
  const dataset = JSON.parse(readFileSync(datasetPath, "utf8"));
  const januaryFirst = dataset.sheets.Master_Daily_Data.filter((record) =>
    record.datetime.slice(5, 10) === "01-01");
  for (const record of januaryFirst.slice(0, 5)) record.temp_c = null;
  for (const record of januaryFirst.slice(0, 10)) record.humidity = null;
  for (const record of januaryFirst.slice(0, 2)) record.precip_mm = null;

  const climate = normalizeHistoricalClimateData(dataset);
  const normal = climate.dailyNormals.find((item) =>
    item.month === 1 && item.day === 1);
  const validTemperatures = januaryFirst.slice(5).map((record) => record.temp_c);
  const validHumidity = januaryFirst.slice(10).map((record) => record.humidity);
  const validRainfall = januaryFirst.slice(2).map((record) => record.precip_mm);

  assert.equal(normal.observationCounts.temperatureC, 15);
  assert.equal(normal.averageTemperatureC, Math.round(
    validTemperatures.reduce((sum, value) => sum + value, 0) /
      validTemperatures.length * 100,
  ) / 100);
  assert.equal(normal.observationCounts.humidityPercent, 10);
  assert.equal(normal.averageHumidityPercent, Math.round(
    validHumidity.reduce((sum, value) => sum + value, 0) /
      validHumidity.length * 100,
  ) / 100);
  assert.equal(normal.observationCounts.rainfallMm, 18);
  assert.equal(normal.averageRainfallMm, Math.round(
    validRainfall.reduce((sum, value) => sum + value, 0) /
      validRainfall.length * 100,
  ) / 100);
  const januaryMonthlyNormal = climate.months.find(
    (month) => month.month === 1,
  );
  assert.equal(januaryMonthlyNormal.rainfallYearsAvailable, 18);
  assert.equal(
    januaryMonthlyNormal.rainfallTotalsByYear.some((year) => year.year === 2006 || year.year === 2007),
    false,
  );
});

test("limits the historical calculation period to 2006 through 2026", () => {
  const dataset = JSON.parse(readFileSync(datasetPath, "utf8"));
  dataset.sheets.Master_Daily_Data.push(
    { ...dataset.sheets.Master_Daily_Data[0], datetime: "2005-12-31" },
    { ...dataset.sheets.Master_Daily_Data[0], datetime: "2027-01-01" },
  );
  const climate = normalizeHistoricalClimateData(dataset);

  assert.equal(climate.recordCount, 7305);
  assert.equal(climate.calculationMetadata.sourceRecordCount, 7307);
  assert.equal(climate.coverage, "2006-01-01 to 2025-12-31");
});

test("averages monthly rainfall totals only from complete months with valid daily rainfall", () => {
  for (const filename of [
    "Mat-i_Claveria_Historical_Climate_2006_2026.json",
    "Aposkahoy_Claveria_Historical_Climate_2006_2026.json",
  ]) {
    const dataset = JSON.parse(readFileSync(path.join(
      root,
      "manual seasonal forecast",
      filename,
    ), "utf8"));
    const climate = normalizeHistoricalClimateData(dataset);
    const december = climate.months.find((month) => month.month === 12);
    const january = climate.months.find((month) => month.month === 1);

    assert.equal(climate.coverage, "2006-01-01 to 2026-12-13");
    assert.equal(climate.yearsAvailable, 20);
    assert.equal(december.rainfallYearsAvailable, 20);
    assert.equal(december.rainfallTotalsByYear.some((entry) => entry.year === 2026), false);
    assert.equal(january.rainfallYearsAvailable, 21);
    assert.equal(january.rainfallTotalsByYear.some((entry) => entry.year === 2026), true);
  }
});

test("uses a circular mean for wind direction rather than an arithmetic mean", () => {
  const dataset = JSON.parse(readFileSync(datasetPath, "utf8"));
  const januaryFirst = dataset.sheets.Master_Daily_Data.filter((record) =>
    record.datetime.slice(5, 10) === "01-01");
  januaryFirst.forEach((record, index) => {
    record.winddir = index < 10 ? 359 : 1;
  });
  const normal = normalizeHistoricalClimateData(dataset).dailyNormals.find((item) =>
    item.month === 1 && item.day === 1);

  assert.ok(
    Math.min(normal.averageWindDirectionDegrees, 360 - normal.averageWindDirectionDegrees) < 0.01,
  );
});

test("rejects malformed or duplicate PAGASA forecast months", () => {
  assert.throws(() => normalizePagasaMonthlyOutlook({ forecast_months: [] }),
    HistoricalClimateValidationError);
  const pagasa = JSON.parse(readFileSync(pagasaPath, "utf8"));
  pagasa.forecast_months.push({ ...pagasa.forecast_months[0] });
  assert.throws(() => normalizePagasaMonthlyOutlook(pagasa), /duplicate forecast month/);
  pagasa.forecast_months.pop();
  pagasa.forecast_months[0].Classification = "";
  assert.throws(() => normalizePagasaMonthlyOutlook(pagasa), /published rainfall classification/);
});

test("rejects historical datasets without the daily-record sheet", () => {
  assert.throws(
    () => normalizeHistoricalClimateData({ sheets: {} }),
    HistoricalClimateValidationError,
  );
});

test("keeps historical wind conditions categorical instead of averaging descriptions", () => {
  const dataset = JSON.parse(readFileSync(datasetPath, "utf8"));
  for (const record of dataset.sheets.Master_Daily_Data) {
    if (record.datetime.slice(5, 10) === "01-01") record.icon = "wind";
  }

  const normal = normalizeHistoricalClimateData(dataset).dailyNormals.find((item) =>
    item.month === 1 && item.day === 1);
  assert.equal(normal.typicalCondition, "Windy");
  assert.equal(normal.averageWeatherCode, null);
});

test("rejects a collection of complete months that contains no complete year", () => {
  const dataset = JSON.parse(readFileSync(datasetPath, "utf8"));
  dataset.sheets.Master_Daily_Data = dataset.sheets.Master_Daily_Data.filter((record) => {
    const year = Number(record.datetime.slice(0, 4));
    const month = Number(record.datetime.slice(5, 7));
    return (year === 2006 && month <= 6) || (year === 2007 && month >= 7);
  });

  assert.throws(
    () => normalizeHistoricalClimateData(dataset),
    /complete calendar year/,
  );
});

test("rejects duplicate daily records", () => {
  const dataset = JSON.parse(readFileSync(datasetPath, "utf8"));
  dataset.sheets.Master_Daily_Data.push({ ...dataset.sheets.Master_Daily_Data[0] });

  assert.throws(
    () => normalizeHistoricalClimateData(dataset),
    /duplicate daily record/,
  );
});
