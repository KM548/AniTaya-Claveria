export type SeasonalEstimateSource = "open-meteo" | "pagasa-manual" | "barangay-history";
export type ManualSeasonalForecastJson = {
  metadata: {
    title: string;
    study_area_and_forecast_period: string;
    historical_reference_and_pagasa_issue_date: string;
    issue_date?: string;
    geographic_coverage?: string;
    notes: string[];
  };
  forecast_months: Array<{
    "Forecast month": string;
    "Month number": number;
    "Rainfall % of Normal"?: number;
    Classification?: string;
    "Forecast Mean Rainfall (mm)"?: number;
    "PAGASA rainfall outlook category"?: string;
    "PAGASA temperature outlook"?: string;
    "Historical average rainfall (mm), Poblacion 2006–2025"?: number;
    "Historical average temperature (°C), Poblacion 2006–2025"?: number;
    "Historical average daily minimum temperature (°C)"?: number;
    "Historical average daily maximum temperature (°C)"?: number;
    "Historical average dry days (<1 mm/day), Poblacion 2006–2025"?: number;
    "Misamis Oriental normal dry days (1991–2020)"?: number;
    "Misamis Oriental PAGASA forecast dry days"?: number;
    "Dry-day increase vs normal"?: number;
    "Lowlands Mindanao Tmax minimum (°C)"?: number;
    "Lowlands Mindanao Tmax maximum (°C)"?: number;
    "Lowlands Mindanao Tmin minimum (°C)"?: number;
    "Lowlands Mindanao Tmin maximum (°C)"?: number;
    "Agricultural interpretation / monitoring note"?: string;
  }>;
  agricultural_interpretation: Array<{
    Topic: string;
    "Interpretation / limitation": string;
  }>;
  historical_6_month_baseline: Array<{
    Month: string;
    "Historical avg rainfall (mm)": number;
    "Historical avg temp (°C)": number;
    "Avg daily min (°C)": number;
    "Avg daily max (°C)": number;
    "Avg dry days (<1 mm/day)": number;
    "Years represented": number | string;
  }>;
  methodology_and_limitations: Array<{
    Topic: string;
    Details: string;
  }>;
};

const optionalNumber = (value: number | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export function normalizeManualSeasonalForecast(manualForecast: ManualSeasonalForecastJson) {
  return {
    metadata: manualForecast.metadata,
    months: manualForecast.forecast_months.map((month) => ({
      date: `${String(month["Forecast month"]).slice(-4)}-${String(month["Month number"]).padStart(2, "0")}-01`,
      label: month["Forecast month"],
      monthNumber: month["Month number"],
      historicalRainfallMm: optionalNumber(month["Historical average rainfall (mm), Poblacion 2006–2025"]),
      historicalTemperatureC: optionalNumber(month["Historical average temperature (°C), Poblacion 2006–2025"]),
      historicalMinimumTemperatureC: optionalNumber(month["Historical average daily minimum temperature (°C)"]),
      historicalMaximumTemperatureC: optionalNumber(month["Historical average daily maximum temperature (°C)"]),
      historicalDryDays: optionalNumber(month["Historical average dry days (<1 mm/day), Poblacion 2006–2025"]),
      rainfallOutlook: month.Classification ?? month["PAGASA rainfall outlook category"] ?? null,
      rainfallClassification: month.Classification ?? month["PAGASA rainfall outlook category"] ?? null,
      rainfallPercentOfNormal: optionalNumber(month["Rainfall % of Normal"]),
      forecastMeanRainfallMm: optionalNumber(month["Forecast Mean Rainfall (mm)"]),
      temperatureOutlook: month["PAGASA temperature outlook"] ?? null,
      normalDryDays: optionalNumber(month["Misamis Oriental normal dry days (1991–2020)"]),
      forecastDryDays: optionalNumber(month["Misamis Oriental PAGASA forecast dry days"]),
      dryDayIncrease: optionalNumber(month["Dry-day increase vs normal"]),
      regionalMaximumTemperatureMinC: optionalNumber(month["Lowlands Mindanao Tmax minimum (°C)"]),
      regionalMaximumTemperatureMaxC: optionalNumber(month["Lowlands Mindanao Tmax maximum (°C)"]),
      regionalMinimumTemperatureMinC: optionalNumber(month["Lowlands Mindanao Tmin minimum (°C)"]),
      regionalMinimumTemperatureMaxC: optionalNumber(month["Lowlands Mindanao Tmin maximum (°C)"]),
      interpretation: month["Agricultural interpretation / monitoring note"] ?? null,
    })),
    interpretation: (manualForecast.agricultural_interpretation ?? []).map((item) => ({
      topic: item.Topic,
      details: item["Interpretation / limitation"],
    })),
    historicalBaseline: (manualForecast.historical_6_month_baseline ?? []).map((month) => ({
      month: month.Month,
      rainfallMm: month["Historical avg rainfall (mm)"],
      temperatureC: month["Historical avg temp (°C)"],
      minimumTemperatureC: month["Avg daily min (°C)"],
      maximumTemperatureC: month["Avg daily max (°C)"],
      dryDays: month["Avg dry days (<1 mm/day)"],
      yearsRepresented: month["Years represented"],
    })),
    methodology: (manualForecast.methodology_and_limitations ?? []).map((item) => ({
      topic: item.Topic,
      details: item.Details,
    })),
  };
}

export type ManualSeasonalForecast = ReturnType<typeof normalizeManualSeasonalForecast>;

export function SeasonalEstimateSelector({ value, onChange, historicalClimateAvailable = false, showManualForecast = true }: {
  value: SeasonalEstimateSource;
  onChange: (source: SeasonalEstimateSource) => void;
  historicalClimateAvailable?: boolean;
  showManualForecast?: boolean;
}) {
  return (
    <label className="seasonal-estimate-control">
      <span>Estimation source</span>
      <select aria-label="Estimation source" value={value}
        onChange={(event) => {
          if (event.target.value === "open-meteo" || event.target.value === "pagasa-manual" ||
              event.target.value === "barangay-history") {
            onChange(event.target.value);
          }
        }}>
        <option value="open-meteo">Open-Meteo seasonal model</option>
        {showManualForecast && <option value="pagasa-manual">Manual PAGASA forecast</option>}
        <option value="barangay-history" disabled={!historicalClimateAvailable}>
          Barangay historical dataset (PAGASA)
        </option>
      </select>
    </label>
  );
}
