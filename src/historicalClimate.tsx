import type { SeasonalWeatherData } from "./weather";
import { rainfall, temperature } from "./weather";

export type HistoricalClimateMonth = {
  month: number;
  monthName: string;
  averageTemperatureC: number | null;
  averageMinimumTemperatureC: number | null;
  averageMaximumTemperatureC: number | null;
  averageRainfallMm: number | null;
  averageRainfallExactMm?: number | null;
  averageDryDays: number | null;
  yearsAvailable: number;
  rainfallYearsAvailable?: number;
  rainfallObservationCount?: number;
  rainfallTotalsByYear?: Array<{
    year: number;
    totalMm: number;
    totalMmExact?: number;
    validDays: number;
    expectedDays: number;
  }>;
  observationCounts?: Record<string, number>;
};

export type HistoricalClimateDailyNormal = {
  month: number;
  day: number;
  averageTemperatureC: number | null;
  averageMinimumTemperatureC: number | null;
  averageMaximumTemperatureC: number | null;
  averageRainfallMm: number | null;
  averageHumidityPercent?: number | null;
  averageWindSpeedKmh?: number | null;
  averageWindGustKmh?: number | null;
  averageCloudCoverPercent?: number | null;
  wetDayChancePercent: number | null;
  typicalCondition: string | null;
  typicalIcon: string | null;
  averageWeatherCode: number | null;
  yearsAvailable: number;
  observationCounts?: Record<string, number>;
};

export type HistoricalClimateMonthlyOutlook = {
  month: number;
  year: number;
  monthKey: string;
  rainfallOutlook: string;
  rainfallClassification?: string;
  rainfallPercentOfNormal?: number | null;
  forecastMeanRainfallMm?: number | null;
  historicalAverageRainfallMm?: number | null;
  historicalRainfallYearsAvailable?: number;
  percentageDifference?: number | null;
  estimatedMonthlyRainfallMm?: number | null;
  geographicCoverage?: string;
  sourceIssue?: string;
  temperatureOutlook: string | null;
  forecastDryDays: number | null;
  normalDryDays: number | null;
  dryDayIncrease: number | null;
};

export type HistoricalClimateData = {
  barangayName: string;
  filename: string;
  title: string;
  coverage: string;
  location: string;
  recordCount: number;
  yearsAvailable: number;
  averageAnnualMaxDrySpellDays: number | null;
  months: HistoricalClimateMonth[];
  dailyNormals: HistoricalClimateDailyNormal[];
  actualDaily?: Array<Record<string, unknown>>;
  calculationMetadata?: Record<string, unknown>;
  monthlyOutlook?: HistoricalClimateMonthlyOutlook[];
  pagasaOutlookSourceIssue?: string;
  pagasaGeographicCoverage?: string;
};
type HistoricalClimateUnits = "imperial" | "metric" | "hybrid";

export function historicalClimateToSeasonalWeather(
  climate: HistoricalClimateData,
): SeasonalWeatherData {
  const year = new Date().getUTCFullYear();
  return {
    latitude: 0,
    longitude: 0,
    elevation: 0,
    timezone: "UTC",
    daily: {
      time: [],
      weather_code: [],
      temperature_2m_max: [],
      temperature_2m_min: [],
      precipitation_sum: [],
    },
    monthly: {
      time: climate.months.map((month) =>
        `${year}-${String(month.month).padStart(2, "0")}-01`),
      temperature_2m_mean: climate.months.map((month) => month.averageTemperatureC),
      temperature_2m_anomaly: climate.months.map(() => null),
      precipitation_mean: climate.months.map((month) => month.averageRainfallMm),
      precipitation_anomaly: climate.months.map(() => null),
    },
  };
}

export function combineSeasonalAndHistoricalClimate(
  seasonal: SeasonalWeatherData | null,
  climate: HistoricalClimateData | null,
): SeasonalWeatherData | null {
  const historical = climate ? historicalClimateToSeasonalWeather(climate) : null;
  if (!seasonal && !historical) return null;

  const seasonalMonthly = seasonal?.monthly;
  const historicalMonthly = historical?.monthly;
  const dates = [...new Set([
    ...(seasonalMonthly?.time ?? []),
    ...(historicalMonthly?.time ?? []),
  ])].sort();
  const valueFor = (
    date: string,
    monthly: SeasonalWeatherData["monthly"] | undefined,
    field: "temperature_2m_mean" | "precipitation_mean",
  ) => {
    const index = monthly?.time.indexOf(date) ?? -1;
    return index >= 0 ? monthly?.[field][index] ?? null : null;
  };
  const average = (first: number | null, second: number | null) =>
    first === null ? second : second === null ? first : (first + second) / 2;

  return {
    latitude: seasonal?.latitude ?? 0,
    longitude: seasonal?.longitude ?? 0,
    elevation: seasonal?.elevation ?? 0,
    timezone: seasonal?.timezone ?? "UTC",
    daily: seasonal?.daily ?? {
      time: [],
      weather_code: [],
      temperature_2m_max: [],
      temperature_2m_min: [],
      precipitation_sum: [],
    },
    monthly: {
      time: dates,
      temperature_2m_mean: dates.map((date) =>
        average(
          valueFor(date, seasonalMonthly, "temperature_2m_mean"),
          valueFor(date, historicalMonthly, "temperature_2m_mean"),
        )),
      temperature_2m_anomaly: dates.map(() => null),
      precipitation_mean: dates.map((date) =>
        average(
          valueFor(date, seasonalMonthly, "precipitation_mean"),
          valueFor(date, historicalMonthly, "precipitation_mean"),
        )),
      precipitation_anomaly: dates.map(() => null),
    },
  };
}

export function HistoricalClimateOutlook({ climate, units }: {
  climate: HistoricalClimateData;
  units: HistoricalClimateUnits;
}) {
  const temperatureUnit = units === "imperial" ? "°F" : "°C";
  const rainfallUnit = units === "imperial" ? "in" : "mm";
  return (
    <>
      <section className="panel full-panel table-panel seasonal-table-panel">
        <div className="panel-heading">
          <div><div className="eyebrow">LONG-TERM CLIMATE NORMALS</div><h2>Monthly historical averages</h2></div>
        </div>
        <div className="table-scroll">
          <table className="seasonal-table">
            <thead><tr>
              <th>Month</th><th>Average temperature</th><th>Average minimum</th>
              <th>Average maximum</th><th>Average rainfall</th><th>Dry days (&lt;1 mm)</th>
              <th>Years represented</th>
            </tr></thead>
            <tbody>{climate.months.map((month) => (
              <tr key={month.month}>
                <td className="strong-cell">{month.monthName}</td>
                <td>{month.averageTemperatureC === null ? "—" : `${temperature(month.averageTemperatureC, units).toFixed(1)}${temperatureUnit}`}</td>
                <td>{month.averageMinimumTemperatureC === null ? "—" : `${temperature(month.averageMinimumTemperatureC, units).toFixed(1)}${temperatureUnit}`}</td>
                <td>{month.averageMaximumTemperatureC === null ? "—" : `${temperature(month.averageMaximumTemperatureC, units).toFixed(1)}${temperatureUnit}`}</td>
                <td>{month.averageRainfallMm === null ? "—" : `${rainfall(month.averageRainfallMm, units).toFixed(1)} ${rainfallUnit}`}</td>
                <td>{month.averageDryDays === null ? "—" : month.averageDryDays.toFixed(1)}</td>
                <td>{month.yearsAvailable}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className="table-note">
          Historical monthly averages are climate references, not a future weather forecast.
          Dry days are daily rainfall below 1 mm; crop-fit estimates do not guarantee yields or survival.
        </p>
      </section>
    </>
  );
}
