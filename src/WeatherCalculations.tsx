import { useEffect, useMemo, useState } from "react";
import type { HistoricalClimateData, HistoricalClimateDailyNormal } from "./historicalClimate";
import type { ManualSeasonalForecast } from "./seasonalEstimate";
import type { Place } from "./weather";
import "./WeatherCalculations.css";

type WeatherCalculationsProps = {
  api: <T>(url: string, options?: RequestInit) => Promise<T>;
  barangays: Place[];
  initialClimate: HistoricalClimateData | null;
  manualForecast?: ManualSeasonalForecast | null;
};

const metricDefinitions = [
  { key: "temperatureC", label: "Average temperature", unit: "°C" },
  { key: "minimumTemperatureC", label: "Minimum temperature", unit: "°C" },
  { key: "maximumTemperatureC", label: "Maximum temperature", unit: "°C" },
  { key: "rainfallMm", label: "Rainfall", unit: "mm" },
  { key: "humidityPercent", label: "Humidity", unit: "%" },
  { key: "windSpeedKmh", label: "Wind speed", unit: "km/h" },
  { key: "windGustKmh", label: "Wind gust", unit: "km/h" },
  { key: "cloudCoverPercent", label: "Cloud cover", unit: "%" },
] as const;

const dailyValueKey: Record<(typeof metricDefinitions)[number]["key"], keyof HistoricalClimateDailyNormal> = {
  temperatureC: "averageTemperatureC",
  minimumTemperatureC: "averageMinimumTemperatureC",
  maximumTemperatureC: "averageMaximumTemperatureC",
  rainfallMm: "averageRainfallMm",
  humidityPercent: "averageHumidityPercent",
  windSpeedKmh: "averageWindSpeedKmh",
  windGustKmh: "averageWindGustKmh",
  cloudCoverPercent: "averageCloudCoverPercent",
};

function formatNumber(value: number | null | undefined, digits = 1) {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : "—";
}

function formatMonthKey(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);
  if (!year || !month) return monthKey;
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function WeatherCalculationSummary({
  availableBarangays,
  selectedBarangay,
  onSelectBarangay,
  loading,
  error,
}: {
  availableBarangays: Place[];
  selectedBarangay: string;
  onSelectBarangay: (barangay: string) => void;
  loading: boolean;
  error: string;
}) {
  return (
    <>
      <section className="panel weather-calculation-intro">
        <div className="panel-heading">
          <div><div className="eyebrow">WEATHER CALCULATIONS</div><h2>AniTaya Weather Calculation – Short Summary</h2></div>
          <label className="weather-calculation-selector">
            <span>Barangay dataset</span>
            <select value={selectedBarangay} disabled={!availableBarangays.length || loading}
              onChange={(event) => onSelectBarangay(event.target.value)}>
              {!availableBarangays.length && <option value="">No historical datasets available</option>}
              {availableBarangays.map((barangay) => (
                <option key={barangay.name} value={barangay.name}>{barangay.name}</option>
              ))}
            </select>
          </label>
        </div>
        <p>
          AniTaya uses three weather sources to provide farmers with a practical local weather and
          six-month agricultural outlook.
        </p>
        {loading && <p className="weather-calculation-status">Loading the selected barangay's stored observations…</p>}
        {error && <p className="weather-calculation-status error" role="alert">{error}</p>}
      </section>

      <section className="weather-source-grid" aria-label="AniTaya weather sources">
        <article>
          <span>1</span>
          <h3>Historical data (2006–2026)</h3>
          <p>Calculates past weather patterns for each barangay, including daily normals and complete monthly rainfall averages.</p>
        </article>
        <article>
          <span>2</span>
          <h3>Weather API (approximately 16 days)</h3>
          <p>Provides short-term weather forecasts for the next available forecast period.</p>
        </article>
        <article>
          <span>3</span>
          <h3>PAGASA (6 months)</h3>
          <p>Provides province-level seasonal rainfall outlooks for Misamis Oriental.</p>
        </article>
      </section>

      <section className="weather-formula-grid" aria-label="Calculation formulas">
        <article>
          <span>1</span>
          <h3>Daily historical average</h3>
          <div className="weather-formula">X̄d = Σ Xy,d / n</div>
          <p>Calculates average daily weather using the same month and day across different years. Missing values are not counted as zero.</p>
        </article>
        <article>
          <span>2</span>
          <h3>Historical monthly average rainfall</h3>
          <div className="weather-formula">Hm = Σ Ry,m / N</div>
          <p>Calculates average monthly rainfall using complete monthly records. Only complete months are included.</p>
        </article>
        <article>
          <span>3</span>
          <h3>Percentage difference</h3>
          <div className="weather-formula">Dm = (Pm − Hm) / Hm × 100</div>
          <p>Compares PAGASA's forecast mean rainfall with the barangay's historical average.</p>
        </article>
        <article>
          <span>4</span>
          <h3>Estimated monthly rainfall</h3>
          <div className="weather-formula">Em = Hm × Qm / 100</div>
          <p>Estimates barangay rainfall using the historical average adjusted by PAGASA's percentage of normal.</p>
        </article>
      </section>

      <section className="panel table-panel weather-calculation-section">
        <div className="panel-heading">
          <div><div className="eyebrow">DAILY WEATHER DATA PRIORITY</div><h2>Which weather source is displayed?</h2></div>
        </div>
        <div className="table-scroll">
          <table className="seasonal-table weather-calculation-table">
            <thead><tr><th>Date</th><th>Data source</th></tr></thead>
            <tbody>
              <tr><td className="strong-cell">Past dates</td><td>Actual historical observations</td></tr>
              <tr><td className="strong-cell">Next 16 days</td><td>Weather API forecast</td></tr>
              <tr><td className="strong-cell">Beyond 16 days</td><td>Historical daily averages</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel weather-calculation-rules">
        <div className="panel-heading">
          <div><div className="eyebrow">IMPORTANT RULES</div><h2>How AniTaya uses the calculations</h2></div>
        </div>
        <ul>
          <li>Missing values are not counted as zero.</li>
          <li>Use only complete monthly records.</li>
          <li>Calculate separately for each barangay.</li>
          <li>Do not mix historical averages with PAGASA forecasts.</li>
          <li>PAGASA classifications use its official percentage of normal.</li>
          <li>Historical averages are estimates, not guaranteed forecasts.</li>
        </ul>
      </section>

      <section className="panel weather-calculation-explanation">
        <div className="panel-heading">
          <div><div className="eyebrow">SIMPLE EXPLANATION</div><h2>What each source tells us</h2></div>
        </div>
        <div className="weather-explanation-grid">
          <p><strong>Historical data</strong> tells us what usually happened.</p>
          <p><strong>Weather API</strong> tells us what is expected soon.</p>
          <p><strong>PAGASA</strong> tells us the expected seasonal rainfall conditions.</p>
          <p><strong>AniTaya</strong> combines all three to help farmers make better agricultural decisions.</p>
        </div>
      </section>
    </>
  );
}

function WeatherCalculations({
  api,
  barangays,
  initialClimate,
  manualForecast,
}: WeatherCalculationsProps) {
  const availableBarangays = useMemo(
    () => barangays.filter((barangay) => barangay.historicalClimateAvailable),
    [barangays],
  );
  const [selectedBarangay, setSelectedBarangay] = useState(
    () => availableBarangays.find((barangay) => barangay.name === "Poblacion")?.name ??
      availableBarangays[0]?.name ??
      initialClimate?.barangayName ??
      "",
  );
  const [climate, setClimate] = useState<HistoricalClimateData | null>(initialClimate);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!selectedBarangay) {
      const defaultBarangay = availableBarangays.find((barangay) => barangay.name === "Poblacion") ??
        availableBarangays[0];
      if (defaultBarangay) setSelectedBarangay(defaultBarangay.name);
    }
  }, [availableBarangays, selectedBarangay]);

  useEffect(() => {
    if (!selectedBarangay) return;
    if (initialClimate?.barangayName === selectedBarangay) {
      setClimate(initialClimate);
      setError("");
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError("");
    setClimate(null);
    void api<HistoricalClimateData>(
      `/api/seasonal-estimate/historical?barangay=${encodeURIComponent(selectedBarangay)}`,
    ).then((result) => {
      if (active) setClimate(result);
    }).catch((reason: unknown) => {
      if (active) {
        setClimate(null);
        setError(reason instanceof Error
          ? reason.message
          : `The historical calculation data for ${selectedBarangay} could not be loaded.`);
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [api, initialClimate, selectedBarangay]);

  const [selectedDailyKey, setSelectedDailyKey] = useState(
    () => climate?.dailyNormals[0] ? `${climate.dailyNormals[0].month}-${climate.dailyNormals[0].day}` : "",
  );

  useEffect(() => {
    const firstNormal = climate?.dailyNormals[0];
    setSelectedDailyKey(firstNormal ? `${firstNormal.month}-${firstNormal.day}` : "");
  }, [climate]);

  const selectedDaily = useMemo(
    () => climate?.dailyNormals.find((normal) =>
      `${normal.month}-${normal.day}` === selectedDailyKey) ?? climate?.dailyNormals[0] ?? null,
    [climate, selectedDailyKey],
  );

  const outlookRows = useMemo(() => {
    if (!climate) return [];
    if (climate.monthlyOutlook?.length) {
      return climate.monthlyOutlook.map((outlook) => ({
        key: outlook.monthKey,
        month: formatMonthKey(outlook.monthKey),
        historical: outlook.historicalAverageRainfallMm ?? null,
        forecast: outlook.forecastMeanRainfallMm ?? null,
        percent: outlook.rainfallPercentOfNormal ?? null,
        classification: outlook.rainfallClassification ?? outlook.rainfallOutlook,
        difference: outlook.percentageDifference ?? null,
        estimate: outlook.estimatedMonthlyRainfallMm ?? null,
      }));
    }
    return (manualForecast?.months ?? []).map((month) => {
      const monthNumber = Number(month.date.slice(5, 7));
      const historical = climate.months.find((item) => item.month === monthNumber)?.averageRainfallMm ?? null;
      const forecast = month.forecastMeanRainfallMm;
      const percent = month.rainfallPercentOfNormal;
      return {
        key: month.date,
        month: month.label,
        historical,
        forecast,
        percent,
        classification: month.rainfallClassification,
        difference: historical && forecast !== null
          ? (forecast - historical) / historical * 100
          : null,
        estimate: historical !== null && percent !== null
          ? historical * percent / 100
          : null,
      };
    });
  }, [climate, manualForecast]);

  if (!climate) {
    return (
      <div className="weather-calculation-page">
        <WeatherCalculationSummary availableBarangays={availableBarangays}
          selectedBarangay={selectedBarangay} onSelectBarangay={setSelectedBarangay}
          loading={loading} error={error} />
        <section className="panel weather-calculation-empty">
          <strong>{loading ? "Calculating from stored observations…" : "Live barangay calculations are not loaded"}</strong>
          <p>{loading
            ? "The selected dataset is being read and its daily and monthly calculations are being prepared."
            : "Choose a barangay with historical climate data to display its daily, monthly, and PAGASA comparison calculations."}</p>
        </section>
      </div>
    );
  }

  return (
    <div className="weather-calculation-page">
      <WeatherCalculationSummary availableBarangays={availableBarangays}
        selectedBarangay={selectedBarangay} onSelectBarangay={setSelectedBarangay}
        loading={loading} error={error} />
      <section className="panel weather-calculation-intro">
        <div className="panel-heading">
          <div><div className="eyebrow">LIVE BARANGAY CALCULATIONS</div><h2>Historical calculation details</h2></div>
          <span className="count-pill">{climate.barangayName}</span>
        </div>
        <p>
          These formulas explain how AniTaya turns historical observations and PAGASA seasonal
          values into daily normals and monthly rainfall comparisons.
        </p>
      </section>

      <section className="panel table-panel weather-calculation-section">
        <div className="panel-heading">
          <div><div className="eyebrow">FORMULA 1 · DAILY NORMALS</div><h2>Daily historical average calculation</h2></div>
          <label className="weather-calculation-date">
            <span>Month and day</span>
            <select value={selectedDailyKey} onChange={(event) => setSelectedDailyKey(event.target.value)}>
              {climate.dailyNormals.map((normal) => (
                <option key={`${normal.month}-${normal.day}`} value={`${normal.month}-${normal.day}`}>
                  {normal.month}/{normal.day}
                </option>
              ))}
            </select>
          </label>
        </div>
        {selectedDaily ? (
          <>
            <p className="table-note">
              For {selectedDaily.month}/{selectedDaily.day}, AniTaya averages valid observations for this calendar date.
              Each metric uses its own valid observation count, n.
            </p>
            <div className="table-scroll">
              <table className="seasonal-table weather-calculation-table">
                <thead><tr><th>Weather metric</th><th>Valid observations (n)</th><th>Calculation</th><th>Daily average</th></tr></thead>
                <tbody>{metricDefinitions.map((metric) => {
                  const value = selectedDaily[dailyValueKey[metric.key]] as number | null | undefined;
                  const count = selectedDaily.observationCounts?.[metric.key] ?? 0;
                  return (
                    <tr key={metric.key}>
                      <td className="strong-cell">{metric.label}</td>
                      <td>{count}</td>
                      <td>Σ X<sub>y,d</sub> / {count}</td>
                      <td>{value === null || value === undefined ? "—" : `${formatNumber(value)} ${metric.unit}`}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          </>
        ) : <p className="table-note">No daily normal records are available.</p>}
      </section>

      <section className="panel table-panel weather-calculation-section">
        <div className="panel-heading">
          <div><div className="eyebrow">FORMULA 2 · MONTHLY RAINFALL</div><h2>Historical monthly average rainfall</h2></div>
        </div>
        <p className="table-note">
          Only complete monthly records are included. N is the number of complete years represented by the dataset.
        </p>
        <div className="table-scroll">
          <table className="seasonal-table weather-calculation-table">
            <thead><tr><th>Month</th><th>Complete years (N)</th><th>Yearly rainfall totals</th><th>Calculation</th><th>Hm</th></tr></thead>
            <tbody>{climate.months.map((month) => {
              const totals = month.rainfallTotalsByYear ?? [];
              const total = totals.reduce((sum, item) => sum + (item.totalMmExact ?? item.totalMm), 0);
              const count = totals.length;
              return (
                <tr key={month.month}>
                  <td className="strong-cell">{month.monthName}</td>
                  <td>{count}</td>
                  <td>{totals.length
                    ? totals.map((item) => `${item.year}: ${formatNumber(item.totalMmExact ?? item.totalMm)} mm`).join("; ")
                    : "—"}</td>
                  <td>{count ? `${formatNumber(total)} / ${count}` : "—"}</td>
                  <td>{formatNumber(month.averageRainfallMm)} mm</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </section>

      <section className="panel table-panel weather-calculation-section">
        <div className="panel-heading">
          <div><div className="eyebrow">FORMULAS 3 AND 4 · PAGASA COMPARISON</div><h2>Six-month seasonal rainfall calculations</h2></div>
        </div>
        {outlookRows.length ? (
          <>
            <p className="table-note">
              Pm is PAGASA forecast mean rainfall, Hm is this barangay's historical monthly average,
              and Qm is PAGASA's published percentage of normal.
            </p>
            <div className="table-scroll">
              <table className="seasonal-table weather-calculation-table">
                <thead><tr>
                  <th>Month</th><th>Hm (mm)</th><th>Pm (mm)</th><th>Qm</th><th>PAGASA classification</th>
                  <th>Dm</th><th>Em (mm)</th>
                </tr></thead>
                <tbody>{outlookRows.map((row) => (
                  <tr key={row.key}>
                    <td className="strong-cell">{row.month}</td>
                    <td>{formatNumber(row.historical)}</td>
                    <td>{formatNumber(row.forecast)}</td>
                    <td>{row.percent === null ? "—" : `${formatNumber(row.percent)}%`}</td>
                    <td>{row.classification ?? "—"}</td>
                    <td>{row.difference === null ? "—" : `${formatNumber(row.difference)}%`}</td>
                    <td>{formatNumber(row.estimate)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </>
        ) : <p className="table-note">No PAGASA seasonal outlook is currently attached to this barangay's historical dataset.</p>}
      </section>

      <section className="panel weather-calculation-note">
        <strong>Important distinction</strong>
        <p>
          Historical averages describe what usually happened. The weather API provides short-term forecasts,
          and PAGASA provides province-level seasonal rainfall guidance. AniTaya's barangay estimate is not
          an official PAGASA barangay forecast.
        </p>
      </section>
    </div>
  );
}

export default WeatherCalculations;
