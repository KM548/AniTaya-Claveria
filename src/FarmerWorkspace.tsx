import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import {
  getCondition, parseWeatherTime, rainfall, rainUnit, speed, speedUnit, temperature, tempUnit, toDateLabel,
  type SeasonalWeatherData, type WeatherData,
} from "./weather";
import {
  evaluateCropAlgorithm, type CropAlgorithmData, type CropAlgorithmMonth, type CropAlgorithmProfile, type CropAlgorithmResult, type CropDailyForecastDay, type CropHealthStatus,
} from "./cropAlgorithm";
import type { SeasonalEstimateSource } from "./seasonalEstimate";
import {
  combineSeasonalAndHistoricalClimate,
  type HistoricalClimateData,
} from "./historicalClimate";
import { analyzeLeafLocally, checkLeafModel, type LeafDiagnosis } from "./leafModel";
import { translate, type AppLanguage } from "./i18n";
import cassavaImage from "../images/casavva.jpg";
import cornImage from "../images/corn.jpg";
import riceImage from "../images/rice.jpg";
import tomatoImage from "../images/tomato.jpg";
import vegetablesImage from "../images/vegetables.jpg";

export type FarmerView = "main" | "crops" | "calendar" | "notifications" | "reports" | "diagnosis";

type FarmerUser = {
  id: string;
  email: string;
  farmerProfile?: { name: string; barangay: string; preferredCrops: string[] } | null;
};
export type FarmerNotice = {
  id: string;
  title: string;
  body: string;
  severity: "info" | "watch" | "warning";
  broadcast: number;
  createdAt: string;
};
type Diagnosis = LeafDiagnosis;
type DiseaseReport = {
  id: string;
  author: string;
  barangay: string;
  crop: string;
  variety: string;
  symptoms: string;
  diagnosis: string | null;
  recommendation: string | null;
  createdAt: string;
  hasPhoto: boolean;
};
type BenefitRequest = {
  id: string;
  category: string;
  barangay: string;
  details: string;
  status: "pending" | "approved" | "fulfilled" | "rejected";
  deliveryMethod: "delivery" | "pickup";
  creditCost: number;
  creditsRefunded: number;
  progressStage: number;
  adminMessage: string | null;
  createdAt: string;
};
type BenefitOption = { category: string; costCredits: number };
export type CropGuide = {
  id: string;
  name: string;
  group: string;
  temperature: [number, number];
  monthlyRainfall: [number, number];
  summary: string;
  note: string;
  algorithmData?: CropAlgorithmData | null;
  imageUrl?: string | null;
  imageHidden?: boolean;
};
type FarmerUnits = "imperial" | "metric" | "hybrid";
type CropSustainabilityOutlook = {
  months: {
    date: string;
    temperature: number | null;
    temperatureAnomaly: number | null;
    rainfall: number | null;
    rainfallAnomaly: number | null;
  }[];
  samples: { date: string; temperature: number; rainfall: number }[];
  meanTemperature: number;
  drierMonths: number;
  rainfallAnomalyMonths: number;
  ranked: (CropGuide & { algorithm: CropAlgorithmResult })[];
};
const excludedCropPlanningNames = new Set(["banana", "coconut", "coffee"]);

function FarmerNotifications({ notices }: { notices: FarmerNotice[] }) {
  return (
    <>
      <PageHeading className="farmer-readable-heading" eyebrow="FARMER WORKSPACE · UPDATES" title="Notifications"
        description="Keep up with weather notices and updates published by your administrators." />
      {!notices.length
        ? <div className="panel farmer-empty"><span>♢</span><strong>No notifications yet</strong><p>Administrator notices will appear here when published.</p></div>
        : <section className="farmer-notification-list" aria-label="Administrator notices">
            {notices.map((notice) => (
              <article className={`weather-notice notice-${notice.severity} farmer-notification-card`} key={notice.id}>
                <span aria-hidden="true">{notice.severity === "warning" ? "⚠" : notice.severity === "watch" ? "◉" : "ⓘ"}</span>
                <div><div className="farmer-notification-heading"><strong>{notice.title}</strong>
                  <span className="farmer-notice-mode">{notice.broadcast ? "Broadcast" : "Notifications only"}</span>
                  <time dateTime={notice.createdAt}>{new Date(`${notice.createdAt.replace(" ", "T")}Z`).toLocaleString()}</time></div>
                  <p>{notice.body}</p></div>
              </article>
            ))}
          </section>}
    </>
  );
}

function formatCropCalendarDate(plantingDate: string, offsetDays: number): string {
  const [year, month, day] = plantingDate.split("-").map(Number);
  const date = new Date(year, month - 1, day + offsetDays);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatDateInputValue(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function getMonthsAfter(date: Date, months: number): Date {
  const result = new Date(date);
  const day = result.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() + months);
  result.setDate(Math.min(day, new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate()));
  return result;
}

function getCalendarMonthStart(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})/.exec(value);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return new Date(Number(match[1]), month - 1, 1);
}

function getCropCalendarMonths(
  forecastMonths: CropAlgorithmMonth[],
  plantingDate: string,
): CropAlgorithmMonth[] {
  const monthsByDate = new Map(forecastMonths.map((month) => [month.date.slice(0, 7), month]));
  const forecastDates = forecastMonths
    .map((month) => getCalendarMonthStart(month.date))
    .filter((date): date is Date => date !== null)
    .sort((a, b) => a.getTime() - b.getTime());
  const plantingMonth = plantingDate ? getCalendarMonthStart(plantingDate) : null;
  const currentMonth = getCalendarMonthStart(formatDateInputValue(new Date()));
  const forecastStart = forecastDates[0] || currentMonth;
  const previousMonth = forecastStart ? getMonthsAfter(forecastStart, -1) : null;
  const rangeStart = [previousMonth, plantingMonth]
    .filter((date): date is Date => date !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  if (!rangeStart) return forecastMonths;

  const rangeEnd = getMonthsAfter(rangeStart, 13);

  const months: CropAlgorithmMonth[] = [];
  const cursor = new Date(rangeStart);
  while (cursor <= rangeEnd) {
    const year = cursor.getFullYear();
    const monthNumber = cursor.getMonth() + 1;
    const monthKey = `${year}-${String(monthNumber).padStart(2, "0")}`;
    months.push(monthsByDate.get(monthKey) || {
      date: `${monthKey}-01`,
      temperatureC: null,
      precipitationMm: null,
      score: null,
      potential: false,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return months;
}

function getCropCalendarStageCoverage(
  profile: CropAlgorithmProfile,
  plantingDate: string,
  calendarMonths: CropAlgorithmMonth[],
): boolean[][] {
  if (!plantingDate) return [];
  const [year, month, day] = plantingDate.split("-").map(Number);
  const planted = new Date(year, month - 1, day);
  return profile.stages.map((stage) => {
    const stageStart = new Date(planted);
    stageStart.setDate(stageStart.getDate() + stage.startDay);
    const stageEnd = new Date(planted);
    stageEnd.setDate(stageEnd.getDate() + stage.endDay);
    return calendarMonths.map(({ date }) => {
      const [calendarYear, calendarMonth] = date.slice(0, 7).split("-").map(Number);
      const monthStart = new Date(calendarYear, calendarMonth - 1, 1);
      const monthEnd = new Date(calendarYear, calendarMonth, 0, 23, 59, 59, 999);
      return stageStart <= monthEnd && stageEnd >= monthStart;
    });
  });
}

function getPredictedRainPercentage(dailyForecast: CropDailyForecastDay[]): number | null {
  const chances = dailyForecast
    .map((day) => day.rainChance)
    .filter((chance): chance is number => chance !== null);
  if (!chances.length) return null;
  return Math.round(chances.reduce((sum, chance) => sum + chance, 0) / chances.length);
}

function getWeatherBasedRecommendation(
  status: CropHealthStatus,
  rainPercentage: number | null,
): string {
  if (status === "Insufficient data" || rainPercentage === null) {
    return "Enough forecast data is not available for a clear recommendation. Check again when the weather outlook refreshes.";
  }
  if (status === "Favorable" && rainPercentage >= 50) {
    return "Suitable for planning. Rainfall conditions look favorable, but continue to monitor the forecast.";
  }
  if (status === "Favorable" && rainPercentage < 50) {
    return "Planting may be considered, but prepare irrigation and reduce water stress during dry periods.";
  }
  if (status === "Watch") {
    return "Planting is possible with care. Arrange irrigation, mulch the soil, and watch for changing rain forecasts.";
  }
  return "Current weather conditions look unfavorable. Consider delaying planting or consult the municipal agriculture office.";
}

function formatFarmerHour(time: string): string {
  const hour = Number(time.slice(11, 13));
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return time;
  return `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
}

function FarmerMainDashboard({ weather, weatherLoading, weatherError, retryWeather, seasonalWeather, seasonalLoading,
  seasonalError, retrySeasonal, dailyForecast, units, crops, preferredCropName, farmerName, barangay,
  onOpenSustainability, onOpenCalendar }: {
  weather: WeatherData | null;
  weatherLoading: boolean;
  weatherError: string;
  retryWeather: () => void;
  seasonalWeather: SeasonalWeatherData | null;
  seasonalLoading: boolean;
  seasonalError: string;
  retrySeasonal: () => void;
  dailyForecast: CropDailyForecastDay[];
  units: FarmerUnits;
  crops: CropGuide[];
  preferredCropName: string | null;
  farmerName: string;
  barangay: string;
  onOpenSustainability: () => void;
  onOpenCalendar: (cropName: string) => void;
}) {
  const [activeCategory, setActiveCategory] = useState("All");
  const categories = useMemo(
    () => ["All", ...new Set(crops.map((item) => item.group.trim() || "Field crops"))],
    [crops],
  );
  const selectedCategory = categories.includes(activeCategory) ? activeCategory : "All";
  const visibleCrops = useMemo(() => [...crops]
    .filter((item) => selectedCategory === "All" || (item.group.trim() || "Field crops") === selectedCategory)
    .sort((left, right) => {
      const leftPreferred = left.name.trim().toLocaleLowerCase() === preferredCropName?.trim().toLocaleLowerCase();
      const rightPreferred = right.name.trim().toLocaleLowerCase() === preferredCropName?.trim().toLocaleLowerCase();
      return leftPreferred === rightPreferred ? 0 : leftPreferred ? -1 : 1;
    }), [crops, preferredCropName, selectedCategory]);
  const crop = preferredCropName
    ? crops.find((item) => item.name.trim().toLocaleLowerCase() === preferredCropName.trim().toLocaleLowerCase())
    : undefined;
  const cropEstimates = useMemo(
    () => new Map(crops.map((item) => [
      item.id,
      evaluateCropAlgorithm(item, seasonalWeather, dailyForecast, item.algorithmData),
    ])),
    [crops, dailyForecast, seasonalWeather],
  );
  const cropEstimate = crop ? cropEstimates.get(crop.id) ?? null : null;
  const plantingWindows = cropEstimate
    ? [...cropEstimate.monthly]
      .filter((month): month is CropAlgorithmMonth & { score: number } => month.score !== null)
      .sort((left, right) => right.score - left.score)
      .slice(0, 3)
    : [];
  const daily = weather?.daily;
  const current = weather?.current;
  const hourlyRows = useMemo(() => {
    if (!weather) return [];
    const now = parseWeatherTime(weather.current.time).getTime();
    const firstFutureIndex = weather.hourly.time.findIndex((time) => parseWeatherTime(time).getTime() >= now);
    const start = Math.max(0, firstFutureIndex);
    return weather.hourly.time.slice(start, start + 12).map((time, offset) => {
      const index = start + offset;
      const rawTemperature = weather.hourly.temperature_2m[index];
      return {
        time,
        label: formatFarmerHour(time),
        temperature: rawTemperature === null ? null : temperature(rawTemperature, units),
        rainChance: weather.hourly.precipitation_probability[index],
      };
    }).filter((row): row is typeof row & { temperature: number } => row.temperature !== null);
  }, [weather, units]);
  const todayHigh = daily?.temperature_2m_max[0] ?? null;
  const todayLow = daily?.temperature_2m_min[0] ?? null;
  const currentDate = new Date();
  const today = formatDateInputValue(currentDate);
  const monthDays = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  const calendarDates: (string | null)[] = [
    ...Array.from({ length: new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay() }, () => null),
    ...Array.from({ length: monthDays }, (_, index) => {
      const date = formatDateInputValue(new Date(currentDate.getFullYear(), currentDate.getMonth(), index + 1));
      return date < today ? null : date;
    }),
  ];
  calendarDates.push(...Array.from({ length: (7 - calendarDates.length % 7) % 7 }, () => null));
  const shortForecastIndexes = new Map((daily?.time ?? []).map((date, index) => [date, index]));
  const seasonalForecastIndexes = new Map((seasonalWeather?.daily.time ?? []).map((date, index) => [date, index]));
  const firstName = farmerName.trim().split(/\s+/)[0];

  return (
    <>
      <div className="farmer-mobile-main">
        <div className="farmer-main-welcome">
          <div>
            <div className="eyebrow">FARMER HOME · CLAVERIA</div>
            <h1>{firstName ? `Good morning, ${firstName}` : "Good morning"}</h1>
            <p><span aria-hidden="true">⌖</span> {barangay || "Claveria"} <span aria-hidden="true">·</span> {currentDate.toLocaleDateString(undefined, {
              weekday: "long", month: "long", day: "numeric",
            })}</p>
          </div>
          <span className="farmer-main-day-badge"><span aria-hidden="true">☀</span> FARM DAY</span>
        </div>

        <section className="farmer-main-weather-hero" aria-label="Today's local forecast">
          <div className="farmer-main-weather-heading">
            <div className="farmer-main-weather-title">
              <span className="farmer-main-weather-symbol" aria-hidden="true">
                {current ? getCondition(current.weather_code, current.is_day === 1).icon : "☁"}
              </span>
              <div><span>YOUR LOCAL FORECAST</span><strong>Today’s weather · {weather?.timezone.replaceAll("_", " ") ?? "Claveria"}</strong></div>
            </div>
            <span className={`farmer-main-live-status${weather && !weatherError ? " is-live" : ""}`}>
              <i /> {weather && !weatherError ? "LIVE" : weatherLoading ? "UPDATING" : "UNAVAILABLE"}
            </span>
          </div>
          {current ? (
            <div className="farmer-main-weather-body">
              <div className="farmer-main-current-weather">
                <strong>{Math.round(temperature(current.temperature_2m, units))}{tempUnit(units)}</strong>
                <span>{getCondition(current.weather_code, current.is_day === 1).label}</span>
                <small>High {todayHigh === null ? "—" : `${Math.round(temperature(todayHigh, units))}${tempUnit(units)}`} · Low {todayLow === null ? "—" : `${Math.round(temperature(todayLow, units))}${tempUnit(units)}`}</small>
              </div>
              <div className="farmer-main-weather-icon" aria-hidden="true">
                {getCondition(current.weather_code, current.is_day === 1).icon}
              </div>
              <div className="farmer-main-weather-metrics">
                <div><span>HUMIDITY</span><strong>{current.relative_humidity_2m}%</strong></div>
                <div><span>PRECIPITATION</span><strong>{rainfall(current.precipitation, units).toFixed(1)} {rainUnit(units)}</strong></div>
                <div><span>WIND</span><strong>{Math.round(speed(current.wind_speed_10m, units))} {speedUnit(units)}</strong></div>
              </div>
            </div>
          ) : (
            <div className="farmer-main-weather-unavailable">
              {weatherLoading ? "Weather data is loading…" : weatherError ? `Today’s weather is unavailable: ${weatherError}` : "Today’s weather summary is unavailable."}
              {!weatherLoading && <button type="button" className="text-button" onClick={retryWeather}>Refresh weather</button>}
            </div>
          )}
        </section>

        <section className="farmer-main-fields-section">
          <div className="farmer-main-section-heading">
            <div><div className="eyebrow">YOUR FARM OVERVIEW</div><h2>My Fields</h2></div>
            <button type="button" className="text-button" onClick={onOpenSustainability}>See all <span aria-hidden="true">→</span></button>
          </div>
          <div className="farmer-main-category-list" role="group" aria-label="Filter fields by crop group">
            {categories.map((category) => (
              <button key={category} type="button" className={`farmer-main-category${selectedCategory === category ? " is-selected" : ""}`}
                aria-pressed={selectedCategory === category} onClick={() => setActiveCategory(category)}>
                {category}
              </button>
            ))}
          </div>
          {visibleCrops.length ? (
            <div className="farmer-main-field-list">
              {visibleCrops.map((item) => {
                const estimate = cropEstimates.get(item.id);
                const image = getCropImage(item.name, item.imageUrl, item.imageHidden);
                const preferred = item.name.trim().toLocaleLowerCase() === preferredCropName?.trim().toLocaleLowerCase();
                return (
                  <button type="button" className="farmer-main-field-card" key={item.id} onClick={onOpenSustainability}>
                    <span className="farmer-main-field-image">
                      {image && <img src={image} alt="" />}
                      <span className="farmer-main-field-badge">{preferred ? "MY PREFERRED CROP" : (item.group.trim() || "Field crops").toUpperCase()}</span>
                      <span className="farmer-main-field-open" aria-hidden="true">↗</span>
                    </span>
                    <span className="farmer-main-field-details">
                      <span><strong>{item.name}</strong><small>{estimate?.healthScore === null || !estimate ? "Season outlook loading" : `${estimate.healthStatus} · ${item.group}`}</small></span>
                      {estimate?.healthScore !== null && estimate && <b>{estimate.healthScore}%</b>}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="panel farmer-main-empty-state">
              <strong>{preferredCropName ? "No crops in this group yet" : "Choose your crops to get started"}</strong>
              <p>{preferredCropName ? "Try another crop group or view all crops." : "Select preferred crops in your farmer profile to build your farm overview."}</p>
              <button type="button" className="text-button" onClick={onOpenSustainability}>Open crop sustainability →</button>
            </div>
          )}
        </section>

        <section className="panel farmer-main-planner-card">
          <div className="farmer-main-section-heading">
            <div><div className="eyebrow">SEASONAL GUIDANCE</div><h2>Season planner</h2></div>
          </div>
          {crop && cropEstimate ? (
            <>
              <div className="farmer-main-planner-title">
                <span aria-hidden="true">▦</span>
                <div><strong>Best planting windows</strong><small>Weather-fit outlook for {crop.name}</small></div>
              </div>
              {plantingWindows.length ? (
                <div className="farmer-main-planting-windows">
                  {plantingWindows.map((month) => (
                    <div className="farmer-main-planting-window" key={month.date}>
                      <strong>{toDateLabel(month.date, { month: "short" })}</strong>
                      <span>{month.score}% fit</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="farmer-main-empty-copy">{seasonalLoading ? "Loading forecast months for the planting planner…" : "Planting guidance will appear when seasonal forecast data is available."}</p>
              )}
              {seasonalError && !seasonalWeather && <div className="farmer-main-inline-error" role="status">
                Seasonal forecast unavailable: {seasonalError} <button type="button" className="text-button" onClick={retrySeasonal}>Try again</button>
              </div>}
              <button type="button" className="text-button farmer-main-link" onClick={() => onOpenCalendar(crop.name)}>
                Open full crop calendar <span aria-hidden="true">→</span>
              </button>
            </>
          ) : (
            <div className="farmer-main-empty-copy">
              <p>{preferredCropName ? "Your preferred crop does not have an active crop guide yet." : "Choose a preferred crop to see planting guidance."}</p>
              <button type="button" className="text-button" onClick={onOpenSustainability}>Open my farm →</button>
            </div>
          )}
        </section>

        <section className="panel farmer-main-hourly-card">
          <div className="panel-heading"><div><div className="eyebrow">TEMPERATURE & RAIN PROBABILITY</div>
            <h2>Next 12 hours</h2></div>
            <div className="farmer-main-chart-legend"><span className="farmer-main-temp-key" /> Temperature
              <span className="farmer-main-rain-key" /> Rain chance</div></div>
          {hourlyRows.length ? (
            <div className="farmer-main-chart">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={hourlyRows} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
                  <CartesianGrid strokeDasharray="3 5" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <YAxis yAxisId="temp" domain={["dataMin - 2", "dataMax + 2"]} tick={{ fontSize: 11 }}
                    tickLine={false} axisLine={false} tickFormatter={(value: number) => `${Math.round(value)}°`} />
                  <YAxis yAxisId="rain" orientation="right" hide domain={[0, 100]} />
                  <Tooltip formatter={(value, name) => [name === "temperature" ? `${Math.round(Number(value))}${tempUnit(units)}` : `${Math.round(Number(value))}%`, name === "temperature" ? "Temperature" : "Rain chance"]} />
                  <Bar yAxisId="rain" dataKey="rainChance" barSize={16} fill="#9abbd2" opacity={0.45} radius={[4, 4, 0, 0]} />
                  <Line yAxisId="temp" type="monotone" dataKey="temperature" stroke="#dc9735" strokeWidth={3}
                    dot={{ r: 3, fill: "#dc9735", strokeWidth: 0 }} activeDot={{ r: 5 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          ) : <p>{weatherLoading ? "Loading hourly weather…" : "Hourly weather data is unavailable."}</p>}
        </section>

        <section className="panel farmer-main-month-card">
          <div className="farmer-main-section-heading">
            <div><div className="eyebrow">WEATHER CALENDAR</div><h2>{currentDate.toLocaleDateString(undefined, { month: "long", year: "numeric" })} outlook</h2></div>
          </div>
          <div className="farmer-main-month-grid" role="group" aria-label={`${currentDate.toLocaleDateString(undefined, { month: "long" })} weather outlook`}>
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <span className="farmer-main-month-weekday" key={day}>{day}</span>)}
            {calendarDates.map((date, index) => {
              if (!date) return <span className="farmer-main-month-day is-empty" key={`empty-${index}`} />;
              const shortIndex = shortForecastIndexes.get(date);
              const seasonalIndex = seasonalForecastIndexes.get(date);
              const useShortForecast = shortIndex !== undefined;
              const dataIndex = useShortForecast ? shortIndex : seasonalIndex;
              const code = dataIndex === undefined
                ? null
                : useShortForecast ? daily?.weather_code[dataIndex] ?? null : seasonalWeather?.daily.weather_code[dataIndex] ?? null;
              const high = dataIndex === undefined
                ? null
                : useShortForecast ? daily?.temperature_2m_max[dataIndex] ?? null : seasonalWeather?.daily.temperature_2m_max[dataIndex] ?? null;
              const low = dataIndex === undefined
                ? null
                : useShortForecast ? daily?.temperature_2m_min[dataIndex] ?? null : seasonalWeather?.daily.temperature_2m_min[dataIndex] ?? null;
              const rainfallAmount = dataIndex === undefined
                ? null
                : useShortForecast ? daily?.precipitation_sum[dataIndex] ?? null : seasonalWeather?.daily.precipitation_sum[dataIndex] ?? null;
              const rainChance = shortIndex === undefined ? null : daily?.precipitation_probability_max[shortIndex] ?? null;
              const dateObject = new Date(`${date}T12:00:00`);
              return (
                <span role="group" className={`farmer-main-month-day${date === today ? " is-today" : ""}${dataIndex === undefined ? " has-no-forecast" : ""}`}
                  key={date} title={dataIndex === undefined ? `${date}: forecast unavailable` :
                    `${dateObject.toLocaleDateString(undefined, { weekday: "long" })} · ${useShortForecast ? "16-day forecast" : "Seasonal estimate"} · ${code === null ? "Conditions unavailable" : getCondition(code).label} · ${high === null ? "—" : Math.round(temperature(high, units))}° / ${low === null ? "—" : Math.round(temperature(low, units))}° · ${useShortForecast ? `${rainChance ?? "—"}% rain chance` : `${rainfallAmount === null ? "—" : rainfall(rainfallAmount, units).toFixed(1)} ${rainUnit(units)} rain`}`}>
                  <strong>{dateObject.getDate()}</strong>
                  <span aria-hidden="true">{code === null ? "·" : getCondition(code).icon}</span>
                  <small>{high === null ? "—" : Math.round(temperature(high, units))}°/{low === null ? "—" : Math.round(temperature(low, units))}°</small>
                  <small>{dataIndex === undefined ? "—" : useShortForecast ? `${rainChance ?? "—"}%` : `${rainfallAmount === null ? "—" : rainfall(rainfallAmount, units).toFixed(0)} ${rainUnit(units)}`}</small>
                </span>
              );
            })}
          </div>
          {weatherLoading && !weather && <p className="farmer-main-empty-copy">Loading the local weather outlook…</p>}
          {weatherError && !weather && <p className="farmer-main-inline-error">Weather outlook unavailable: {weatherError}
            <button type="button" className="text-button" onClick={retryWeather}>Try again</button></p>}
          {seasonalLoading && !seasonalWeather && <p className="farmer-main-empty-copy">Seasonal estimates are updating.</p>}
          {seasonalError && !seasonalWeather && <p className="farmer-main-inline-error">Seasonal estimate unavailable: {seasonalError}
            <button type="button" className="text-button" onClick={retrySeasonal}>Try again</button></p>}
        </section>
      </div>
      <p className="farmer-main-footnote">Weather and crop-fit values are model estimates, not local observations or guarantees. Follow PAGASA for official advisories.</p>
    </>
  );
}

function getCropCalendarSummary(result: CropAlgorithmResult): string {
  if (result.healthScore === null) {
    return "There isn't enough forecast data to assess planting or estimate crop health.";
  }
  const recommendation = result.healthStatus === "Favorable"
    ? "Weather looks suitable for planting"
    : result.healthStatus === "Watch"
      ? "Planting may be possible with care"
      : "Weather may be challenging for this crop";
  const drySpellRisk = result.forecastDrySpellRisk?.toLowerCase() || "unavailable";
  return `${recommendation} (${result.healthScore}% health estimate, ${result.healthStatus.toLowerCase()}); dry-spell risk is ${drySpellRisk}. This estimate uses forecast temperature, rainfall, and dry-spell conditions.`;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await fetch(url, { ...options, headers, credentials: "same-origin" });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

async function preparePhoto(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.size > 12 * 1024 * 1024) throw new Error("Choose an image smaller than 12 MB.");
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("This image could not be opened."));
    });
    const scale = Math.min(1, 768 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image processing is unavailable in this browser.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
    if (dataUrl.length > 600_000) throw new Error("The photo is too large after compression. Try a smaller image.");
    return dataUrl;
  } finally {
    URL.revokeObjectURL(source);
  }
}

function usePhoto() {
  const [photo, setPhoto] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  async function pickPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError("");
    try {
      setPhoto(await preparePhoto(file));
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : "Could not read the selected photo.");
    } finally {
      setPhotoBusy(false);
    }
  }

  return { photo, setPhoto, photoBusy, photoError, inputRef, pickPhoto };
}

function useLocalModelAvailability() {
  const [available, setAvailable] = useState(false);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    setChecking(true);
    setError("");
    try {
      setAvailable(Boolean(await checkLeafModel()));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not check the local model files.");
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return { available, checking, error, refresh };
}

function PageHeading({ eyebrow, title, description, className = "" }: {
  eyebrow: string; title: string; description: string; className?: string;
}) {
  return <div className={`page-heading ${className}`}><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div></div>;
}

export function getCropImage(name: string, imageUrl?: string | null, imageHidden = false): string | null {
  if (imageHidden) return null;
  if (imageUrl) return imageUrl;
  const normalizedName = name.toLowerCase();
  if (normalizedName.includes("cassava")) return cassavaImage;
  if (normalizedName.includes("corn") || normalizedName.includes("maize")) return cornImage;
  if (normalizedName.includes("rice")) return riceImage;
  if (normalizedName.includes("tomato")) return tomatoImage;
  if (normalizedName.includes("vegetable")) return vegetablesImage;
  return null;
}

export function CropSustainability({ data, loading, error, retry, units, language, crops, dailyForecast, preferredCropName, onSelectCrop, historicalClimate, presentation = "farmer" }: {
  data: SeasonalWeatherData | null;
  loading: boolean;
  error: string;
  retry: () => void;
  units: FarmerUnits;
  language: AppLanguage;
  crops: CropGuide[];
  dailyForecast: CropDailyForecastDay[];
  preferredCropName: string | null;
  onSelectCrop: (cropName: string) => void;
  historicalClimate?: HistoricalClimateData | null;
  presentation?: "farmer" | "admin-details";
}) {
  const t = (text: string) => translate(text, language);
  const combinedData = useMemo(
    () => combineSeasonalAndHistoricalClimate(data, historicalClimate ?? null),
    [data, historicalClimate],
  );
  const outlook = useMemo<CropSustainabilityOutlook | null>(() => {
    if (!combinedData) return null;
    const monthly = combinedData.monthly;
    const months = monthly.time.map((date, index) => ({
      date,
      temperature: monthly.temperature_2m_mean[index],
      temperatureAnomaly: monthly.temperature_2m_anomaly[index],
      rainfall: monthly.precipitation_mean[index],
      rainfallAnomaly: monthly.precipitation_anomaly[index],
    }));
    const samples = months.filter((month): month is typeof month & { temperature: number; rainfall: number } =>
      month.temperature !== null && month.rainfall !== null);
    if (!samples.length) return null;
    const meanTemperature = samples.reduce((sum, month) => sum + month.temperature, 0) / samples.length;
    const rainfallAnomalyMonths = months.filter((month) => month.rainfallAnomaly !== null);
    const drierMonths = rainfallAnomalyMonths.filter((month) =>
      month.rainfallAnomaly !== null && month.rainfallAnomaly < 0).length;
    const rankedByWeatherFit = crops.map((crop) => ({
      ...crop,
      algorithm: evaluateCropAlgorithm(
        crop, combinedData, dailyForecast, crop.algorithmData,
        historicalClimate?.averageAnnualMaxDrySpellDays ?? undefined,
      ),
    })).sort((a, b) => (b.algorithm.healthScore ?? -1) - (a.algorithm.healthScore ?? -1));
    const preferredCrop = preferredCropName
      ? rankedByWeatherFit.find((crop) => crop.name.trim().toLocaleLowerCase() === preferredCropName.trim().toLocaleLowerCase())
      : undefined;
    const ranked = preferredCrop
      ? [preferredCrop, ...rankedByWeatherFit.filter((crop) => crop !== preferredCrop)]
      : rankedByWeatherFit;
    return {
      months, samples, meanTemperature, drierMonths, rainfallAnomalyMonths: rainfallAnomalyMonths.length,
      ranked,
    };
  }, [combinedData, crops, dailyForecast, preferredCropName, historicalClimate]);

  if (presentation === "admin-details") {
    return (
      <>
        {loading && !outlook && <div className="loading-panel"><div className="loading-orbit" /><strong>{t("Loading combined crop estimate")}</strong></div>}
        {error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={retry}>{t("Try again")}</button></div>}
        {!loading && !error && !outlook && <div className="loading-panel"><strong>{t("Crop comparison inputs unavailable")}</strong><span>{t("No usable monthly data was returned. Try again shortly.")}</span><button className="outline-button" onClick={retry}>{t("Refresh outlook")}</button></div>}
        {outlook && <CropModelDetails outlook={outlook} units={units} historicalClimate={historicalClimate} />}
      </>
    );
  }

  return (
    <>
      <div className="farmer-estimate-heading">
        <PageHeading eyebrow={t("FARMER WORKSPACE · CLAVERIA")} title={t("Crop sustainability (estimation)")}
          description={t("Compare crop temperature and rainfall ranges using the combined seasonal forecast and barangay historical averages.")} />
      </div>
      {loading && !outlook && <div className="loading-panel"><div className="loading-orbit" /><strong>{t("Loading combined crop estimate")}</strong><span>{t("Loading seasonal and barangay historical averages…")}</span></div>}
      {error && <div className="error-banner" role="alert"><span>{t("Combined crop estimate unavailable")}: {error}</span><button onClick={retry}>{t("Try again")}</button></div>}
      {!loading && !error && !outlook && <div className="loading-panel"><strong>{t("Combined crop estimate unavailable")}</strong><span>{t("No usable monthly data was returned. Try again shortly.")}</span><button className="outline-button" onClick={retry}>{t("Refresh outlook")}</button></div>}
      {outlook && (
        <>
          <div className="farmer-outlook-summary panel">
            <div><span className="eyebrow">{t("COMBINED WINDOW")}</span><strong>{outlook.samples.length} {t("months")}</strong>
              <span>{toDateLabel(outlook.samples[0].date, { month: "short", year: "numeric" })} – {toDateLabel(outlook.samples[outlook.samples.length - 1].date, { month: "short", year: "numeric" })}</span></div>
            <div><span className="eyebrow">{t("MEAN TEMPERATURE")}</span><strong>{temperature(outlook.meanTemperature, units).toFixed(1)}{units === "imperial" ? "°F" : "°C"}</strong><span>{t("Monthly combined mean")}</span></div>
            <div><span className="eyebrow">{t("REFERENCE DATA")}</span><strong>{historicalClimate?.recordCount.toLocaleString() ?? "—"} {t("daily records")}</strong><span>{t("Historical baseline + seasonal model")}</span></div>
          </div>
          <div className="crop-guide-grid">
            {outlook.ranked.map((crop) => {
              const cropImage = getCropImage(crop.name, crop.imageUrl, crop.imageHidden);
              return (
                <article className={`panel crop-guide-card${cropImage ? " has-image" : ""}`} key={crop.name}
                  role="button" tabIndex={0} aria-label={`Open ${crop.name} crop calendar`}
                  onClick={() => onSelectCrop(crop.name)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectCrop(crop.name);
                    }
                  }}>
                  <div className={`crop-guide-hero${cropImage ? " has-image" : ""}`}>
                    {cropImage && <img className="crop-guide-image" src={cropImage} alt="" />}
                    <div className="crop-guide-hero-content">
                    <div className="crop-guide-top"><div><span className="eyebrow">{crop.group.toUpperCase()}</span><h2>{crop.name}</h2></div>
                      <div className="crop-guide-badges">
                        {preferredCropName && crop.name.trim().toLocaleLowerCase() === preferredCropName.trim().toLocaleLowerCase() &&
                          <span className="crop-match-badge">{t("Preferred crop")}</span>}
                      </div>
                    </div>
                    <div className="crop-score-line"><span>{t("Crop health estimate")}</span><strong>{crop.algorithm.healthScore === null ? "—" : `${crop.algorithm.healthScore}%`}</strong></div>
                    <div className={`crop-health-status health-${crop.algorithm.healthStatus.toLowerCase().replace(/\s+/g, "-")}`}>{t(crop.algorithm.healthStatus)}</div>
                    <div className={`analysis-meter health-${crop.algorithm.healthStatus.toLowerCase().replace(/\s+/g, "-")}`}>
                      <i style={{ width: `${crop.algorithm.healthScore ?? 0}%` }} />
                    </div>
                    </div>
                  </div>
                  <div className="crop-guide-content">
                    {(() => {
                      const rainPercentage = getPredictedRainPercentage(dailyForecast);
                      return <p>{getWeatherBasedRecommendation(crop.algorithm.healthStatus, rainPercentage)}</p>;
                    })()}
                    {crop.algorithm.forecastDrySpellRisk && (
                      <p className="crop-dry-spell-risk">
                        Dry-spell risk: {crop.algorithm.forecastDrySpellRisk}
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

function CropModelDetails({ outlook, units, historicalClimate }: {
  outlook: CropSustainabilityOutlook;
  units: FarmerUnits;
  historicalClimate?: HistoricalClimateData | null;
}) {
  return (
    <>
      <section className="panel full-panel table-panel seasonal-table-panel">
        <div className="panel-heading"><div><div className="eyebrow">COMBINED CLIMATE INPUT</div><h2>Monthly averages used for crop comparison</h2></div></div>
        <div className="table-scroll"><table className="seasonal-table"><thead><tr>
          <th>Month</th><th>Mean temperature</th><th>Rainfall</th>
        </tr></thead><tbody>{outlook.months.map((month) => (
          <tr key={month.date}>
            <td className="strong-cell">{toDateLabel(month.date, { month: "long", year: "numeric" })}</td>
            <td>{month.temperature === null ? "—" : `${Math.round(temperature(month.temperature, units))}${units === "imperial" ? "°F" : "°C"}`}</td>
            <td>{month.rainfall === null ? "—" : `${rainfall(month.rainfall, units).toFixed(1)} ${units === "imperial" ? "in" : "mm"}`}</td>
          </tr>
        ))}</tbody></table></div>
        <p className="table-note">Monthly temperature and rainfall values average the ECMWF seasonal forecast with the selected barangay's long-term historical normals.</p>
      </section>
      <div className="forecast-disclaimer crop-health-methodology"><span>ⓘ</span><div>
        <strong>How the crop-health percentage is estimated</strong>
        <p>{`For each month with both temperature and rainfall data, the system combines temperature-range fit (40%) and rainfall or water-range fit (60%) using the selected crop's profile, then averages the available monthly scores. Dry-spell risk (${historicalClimate?.averageAnnualMaxDrySpellDays?.toFixed(1) ?? "—"} average longest days) is shown separately and does not alter this percentage. This is a weather-fit index, not a probability of survival or a yield prediction; seasonal forecasts, historical normals, and crop ranges are uncertain.`}</p>
      </div></div>
      <p className="table-note">Crop examples and broad planning ranges are general references, not an official Claveria crop census or agronomic prescription. Combined model guidance can change and is not bias-corrected.</p>
    </>
  );
}

function CropCalendar({ data, loading, error, retry, crops, dailyForecast, selectedCropName, onSelectedCropChange, estimateSource,
  calendarFullscreen, calendarFullscreenError, onToggleCalendarFullscreen }: {
  data: SeasonalWeatherData | null;
  loading: boolean;
  error: string;
  retry: () => void;
  crops: CropGuide[];
  dailyForecast: CropDailyForecastDay[];
  selectedCropName: string;
  onSelectedCropChange: (cropName: string) => void;
  estimateSource: SeasonalEstimateSource;
  calendarFullscreen: boolean;
  calendarFullscreenError: string;
  onToggleCalendarFullscreen: () => void;
}) {
  const plantingDateInput = useRef<HTMLInputElement>(null);
  const calendarNavigationRef = useRef<HTMLDivElement>(null);
  const calendarScrollRef = useRef<HTMLDivElement>(null);
  const [plantingDate, setPlantingDate] = useState(() => formatDateInputValue(new Date()));
  const [canScrollCalendarBackward, setCanScrollCalendarBackward] = useState(false);
  const [canScrollCalendarForward, setCanScrollCalendarForward] = useState(false);
  const today = new Date();
  const minimumPlantingDate = formatDateInputValue(new Date(today.getFullYear(), today.getMonth() - 1, 1));
  const maximumPlantingDate = formatDateInputValue(getMonthsAfter(today, 3));
  const updatePlantingDate = (value: string) => {
    if (!value) {
      setPlantingDate("");
    } else if (value < minimumPlantingDate) {
      setPlantingDate(minimumPlantingDate);
    } else if (value > maximumPlantingDate) {
      setPlantingDate(maximumPlantingDate);
    } else {
      setPlantingDate(value);
    }
  };
  const selectedCrop = crops.find((crop) => crop.name === selectedCropName) || crops[0] || null;
  const selectedCropImage = selectedCrop
    ? getCropImage(selectedCrop.name, selectedCrop.imageUrl, selectedCrop.imageHidden)
    : null;
  const algorithm = useMemo(
    () => selectedCrop ? evaluateCropAlgorithm(selectedCrop, data, dailyForecast, selectedCrop.algorithmData) : null,
    [data, dailyForecast, selectedCrop],
  );
  const profile = algorithm?.profile || null;
  const calendarMonths: CropAlgorithmMonth[] = useMemo(
    () => profile ? getCropCalendarMonths(algorithm?.monthly || [], plantingDate) : [],
    [algorithm, plantingDate, profile],
  );
  const updateCalendarNavigation = useCallback(() => {
    const navigation = calendarNavigationRef.current;
    const element = calendarScrollRef.current;
    if (!navigation || !element) return;
    const grid = element.querySelector(".crop-calendar-grid");
    const stageCell = grid?.querySelector<HTMLElement>(".crop-calendar-grid-corner");
    const stageWidth = stageCell ? Number.parseFloat(getComputedStyle(stageCell).width) || stageCell.offsetWidth : 0;
    const arrows = navigation.querySelectorAll<HTMLElement>(".crop-calendar-scroll-arrow");
    const availableWidth = navigation.clientWidth
      - (arrows[0]?.offsetWidth || 0)
      - (arrows[1]?.offsetWidth || 0)
      - 16;
    element.style.width = availableWidth > stageWidth ? `${availableWidth}px` : "";
    element.style.scrollPaddingLeft = `${stageWidth}px`;
    setCanScrollCalendarBackward(element.scrollLeft > 1);
    setCanScrollCalendarForward(element.scrollLeft + element.clientWidth < element.scrollWidth - 1);
  }, []);
  const scrollCalendarByMonth = useCallback((direction: -1 | 1) => {
    const element = calendarScrollRef.current;
    if (!element) return;
    const monthCell = element.querySelector<HTMLElement>(".crop-calendar-grid-month");
    const monthWidth = monthCell
      ? Number.parseFloat(getComputedStyle(monthCell).width) || monthCell.offsetWidth
      : 105;
    element.scrollBy({ left: direction * monthWidth, behavior: "auto" });
  }, []);
  useEffect(() => {
    const element = calendarScrollRef.current;
    const navigation = calendarNavigationRef.current;
    if (!element || !navigation) return;
    updateCalendarNavigation();
    const observer = new ResizeObserver(updateCalendarNavigation);
    observer.observe(navigation);
    observer.observe(element);
    return () => observer.disconnect();
  }, [calendarMonths, updateCalendarNavigation]);
  const forecastDataMonths = calendarMonths.filter((month) => month.score !== null).length;
  const currentMonthKey = formatDateInputValue(new Date()).slice(0, 7);
  const calendarGridColumns = `var(--crop-calendar-stage-width) repeat(${calendarMonths.length}, var(--crop-calendar-month-width))`;
  const stageMonthCoverage = profile
    ? getCropCalendarStageCoverage(profile, plantingDate, calendarMonths)
    : [];

  return (
    <>
      <PageHeading eyebrow="FARMER WORKSPACE · PLANNING" title="Crop calendar (estimation)"
        description="Explore weather-fit planting windows, growing stages, and an estimated harvest schedule for Claveria." />
      {estimateSource !== "open-meteo" && <div className="forecast-disclaimer crop-health-methodology"><span>ⓘ</span><div>
        <strong>The crop calendar still uses Open-Meteo</strong>
        <p>{estimateSource === "pagasa-manual"
          ? "The selected PAGASA source has no daily forecast series or exact rainfall totals for planting-window and crop-cycle scoring."
          : "The selected barangay history describes past climate, not future weather, so calendar planting-window and crop-cycle scoring uses the Open-Meteo forecast."}</p>
      </div></div>}
      {!selectedCrop ? (
        <div className="panel farmer-empty"><span>♧</span><strong>No crop guides available</strong><p>Ask an administrator to add an active crop guide before planning a crop cycle.</p></div>
      ) : profile ? (
        <>
          <section className={`panel crop-calendar-combined-panel${calendarFullscreen ? " is-expanded" : ""}`}>
            <div className={`crop-calendar-plan-column${selectedCropImage ? " has-image" : ""}`}>
              {selectedCropImage && <img className="crop-calendar-plan-background" src={selectedCropImage} alt="" />}
              <div className="crop-calendar-plan-content">
                <div className="panel-heading crop-calendar-plan-heading">
                  <div><div className="eyebrow">CROP PLAN</div><h2>{selectedCrop.name} plan</h2></div>
                </div>
                <div className="crop-calendar-fields">
                  <label htmlFor="crop-calendar-crop">Crop
                    <select id="crop-calendar-crop" value={selectedCrop.name} onChange={(event) => onSelectedCropChange(event.target.value)}>
                      {crops.map((crop) => <option key={crop.id} value={crop.name}>{crop.name}</option>)}
                    </select>
                  </label>
                  <div className="crop-calendar-date-field" onClick={(event) => {
                    if (event.target !== plantingDateInput.current) {
                      const input = plantingDateInput.current;
                      if (input?.showPicker) input.showPicker();
                      else input?.click();
                    }
                  }}>
                    <label htmlFor="crop-calendar-date">Planned planting date</label>
                    <div className="crop-calendar-date-input">
                      <span>{plantingDate
                        ? new Date(`${plantingDate}T00:00:00`).toLocaleDateString()
                        : "Choose a date"}</span>
                      <span aria-hidden="true">▦</span>
                      <input ref={plantingDateInput} id="crop-calendar-date" type="date" aria-label="Planned planting date"
                        min={minimumPlantingDate} max={maximumPlantingDate} value={plantingDate}
                        onClick={(event) => {
                          event.preventDefault();
                          if (event.currentTarget.showPicker) event.currentTarget.showPicker();
                        }}
                        onChange={(event) => updatePlantingDate(event.target.value)} />
                    </div>
                  </div>
                </div>
                <div className="crop-calendar-harvest">
                  <span className="eyebrow">ESTIMATED HARVEST WINDOW</span>
                  <strong>{plantingDate
                    ? `${formatCropCalendarDate(plantingDate, profile.maturityDays[0])} – ${formatCropCalendarDate(plantingDate, profile.maturityDays[1])}`
                    : "Set a planting date"}</strong>
                  <span>Broad crop-cycle estimate: {profile.maturityDays[0]}–{profile.maturityDays[1]} days after planting.</span>
                </div>
                {algorithm && <div className="crop-calendar-planting-outlook">
                  <span className="eyebrow">PLANTING OUTLOOK</span>
                  <p className="crop-calendar-algorithm-summary">{getCropCalendarSummary(algorithm)}</p>
                </div>}
              </div>
            </div>
            <div className="crop-calendar-grid-section">
              <div className="crop-calendar-grid-layout">
                <div id="crop-calendar-grid-main" className="crop-calendar-grid-main">
              <div className="panel-heading">
              <div><div className="eyebrow">MONTH-BY-MONTH PLAN</div><h2>Estimated growing stages</h2></div>
              <div className="crop-calendar-grid-heading-tools">
                {calendarFullscreenError && <span className="crop-calendar-fullscreen-message" role="status">{calendarFullscreenError}</span>}
                <span className="crop-calendar-variety-note">{forecastDataMonths
                  ? `Forecast data · ${forecastDataMonths} of ${calendarMonths.length} months`
                  : "No monthly forecast data"}</span>
                <button type="button" className="outline-button crop-calendar-expand-button"
                  aria-expanded={calendarFullscreen} aria-controls="crop-calendar-grid-main"
                  aria-label={calendarFullscreen ? "Minimize crop calendar" : "Maximize crop calendar"}
                  onClick={onToggleCalendarFullscreen}>
                  <span aria-hidden="true">{calendarFullscreen ? "⤢" : "⛶"}</span>
                  {calendarFullscreen ? "Minimize" : "Maximize"}
                </button>
              </div>
            </div>
            {error && <div className="crop-calendar-weather-message" role="status">
              Seasonal outlook unavailable: {error} <button type="button" className="text-button" onClick={retry}>Try again</button>
            </div>}
            {loading && !forecastDataMonths && !error && <div className="crop-calendar-weather-message" role="status">
              Loading seasonal data; months marked “No data” are not scored.
            </div>}
            {calendarMonths.length ? (
              <>
                <div ref={calendarNavigationRef} className="crop-calendar-grid-navigation">
                  <button type="button" className="crop-calendar-scroll-arrow"
                    aria-label="Scroll one month toward past months"
                    aria-controls="crop-calendar-month-grid" disabled={!canScrollCalendarBackward}
                    onClick={() => scrollCalendarByMonth(-1)}>&larr;</button>
                  <div ref={calendarScrollRef} id="crop-calendar-month-grid" className="crop-calendar-grid-scroll" tabIndex={0}
                    onScroll={updateCalendarNavigation}>
                  <div className="crop-calendar-grid" role="table" aria-label={`${selectedCrop.name} monthly planting and growing-stage calendar`}
                    style={{ gridTemplateColumns: calendarGridColumns }}>
                    <div className="crop-calendar-grid-header" role="row" style={{ gridTemplateColumns: calendarGridColumns }}>
                      <div className="crop-calendar-grid-corner" role="columnheader">Stage / month</div>
                      {calendarMonths.map((month) => {
                        const isCurrentMonth = month.date.slice(0, 7) === currentMonthKey;
                        return <div className={`crop-calendar-grid-month${month.score === null ? " is-unavailable" : ""}${isCurrentMonth ? " is-current-month" : ""}`}
                          role="columnheader" key={month.date}>
                          {toDateLabel(month.date, { month: "short", year: "numeric" })}
                          {(month.score === null || isCurrentMonth) && <small>{isCurrentMonth
                            ? month.score === null ? "Current · No data" : "Current month"
                            : "No data"}</small>}
                        </div>;
                      })}
                    </div>
                    <div className="crop-calendar-grid-row crop-calendar-window-row" role="row" style={{ gridTemplateColumns: calendarGridColumns }}>
                      <div className="crop-calendar-grid-stage-name" role="rowheader">Potential planting window</div>
                      {calendarMonths.map((month) => <div className={`crop-calendar-grid-window${month.potential ? " is-potential" : ""}${month.score === null ? " is-unavailable" : ""}`}
                        role="cell" key={month.date}
                        aria-label={`${toDateLabel(month.date, { month: "long", year: "numeric" })}: ${month.score === null ? "no forecast data" : `${month.score}% weather fit${month.potential ? ", potential planting window" : ""}`}`}>
                        <strong>{month.score === null ? "—" : `${month.score}%`}</strong>
                        {month.score === null ? <span>No data</span> : month.potential && <span>Potential</span>}
                      </div>)}
                    </div>
                    {profile.stages.map((stage, index) => {
                      const monthCoverage = stageMonthCoverage[index] || [];
                      return (
                        <div className="crop-calendar-grid-row" role="row" key={stage.name} style={{ gridTemplateColumns: calendarGridColumns }}>
                          <div className="crop-calendar-grid-stage-name" role="rowheader">
                            <span className="crop-calendar-grid-stage-index">{String(index + 1).padStart(2, "0")}</span>
                            <span className="crop-calendar-grid-stage-label">
                              <span>{stage.name}</span>
                              <small>{plantingDate
                                ? `${formatCropCalendarDate(plantingDate, stage.startDay)} – ${formatCropCalendarDate(plantingDate, stage.endDay)}`
                                : "Choose a planting date"}</small>
                            </span>
                          </div>
                          {calendarMonths.map((month, monthIndex) => (
                            <div className={`crop-calendar-grid-stage-cell${monthCoverage[monthIndex] ? " has-stage" : ""}${month.score === null ? " is-unavailable" : ""}`}
                              role="cell" key={month.date}
                              aria-label={`${stage.name} ${monthCoverage[monthIndex] ? "overlaps" : "does not overlap"} ${toDateLabel(month.date, { month: "long", year: "numeric" })}`}>
                              {monthCoverage[monthIndex] && <span className={`crop-calendar-grid-stage-bar stage-color-${index % 4}`} />}
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                </div>
                  <button type="button" className="crop-calendar-scroll-arrow"
                    aria-label="Scroll one month toward future months"
                    aria-controls="crop-calendar-month-grid" disabled={!canScrollCalendarForward}
                    onClick={() => scrollCalendarByMonth(1)}>&rarr;</button>
                </div>
                <p className="table-note">Stage bars show when each growing stage overlaps the selected crop cycle, including months outside the forecast. Only months with forecast data are scored; “No data” months do not imply a planting recommendation.</p>
              </>
            ) : <div className="crop-calendar-weather-message" role="status">
              {loading ? "Loading seasonal data for the calendar grid…" : error
                ? <>Seasonal outlook unavailable: {error} <button type="button" className="text-button" onClick={retry}>Try again</button></>
                : "No seasonal months are available for the calendar grid yet."}
            </div>}
                </div>
              </div>
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}

function PhotoPicker({ photo, setPhoto, photoBusy, photoError, inputRef, pickPhoto }: ReturnType<typeof usePhoto>) {
  return (
    <div className="farmer-photo-picker">
      <input ref={inputRef} className="farmer-file-input" type="file" accept="image/*" capture="environment" onChange={(event) => void pickPhoto(event)} />
      {photo ? <div className="farmer-photo-preview"><img src={photo} alt="Selected crop leaf" />
        <button type="button" className="outline-button" onClick={() => { setPhoto(""); if (inputRef.current) inputRef.current.value = ""; }}>Remove photo</button></div> : (
        <button type="button" className="farmer-photo-button" onClick={() => inputRef.current?.click()} disabled={photoBusy}>
          <span className="farmer-photo-icon">{photoBusy ? "…" : "＋"}</span><strong>{photoBusy ? "Preparing photo…" : "Add a leaf photo"}</strong>
          <small>Choose an image or take a photo on your device · JPEG image is compressed on this device</small>
        </button>
      )}
      {photoError && <p className="form-error" role="alert">{photoError}</p>}
    </div>
  );
}

function DiagnosisCard({ diagnosis }: { diagnosis: Diagnosis }) {
  return (
    <section className="panel farmer-diagnosis-card" aria-live="polite">
      <div className="eyebrow">AI IMAGE-MODEL ESTIMATE</div>
      <h2>{diagnosis.disease}</h2>
      <p>Model confidence: {Math.round(diagnosis.confidence * 100)}%. This score is not a probability that the diagnosis is correct.</p>
      {diagnosis.alternatives.length > 0 && <p className="diagnosis-alternatives">Other model matches: {diagnosis.alternatives.map((item) =>
        `${item.label} (${Math.round(item.confidence * 100)}%)`).join(" · ")}</p>}
      <h3>General prevention and next steps</h3><p>{diagnosis.prevention}</p>
      <small>Model trained on PlantVillage leaf images; local varieties and field conditions may differ. Ask an agriculture technician to confirm before treatment.</small>
    </section>
  );
}

function CropSelect({ id = "crop", defaultValue, crops }: { id?: string; defaultValue?: string; crops: CropGuide[] }) {
  return <select id={id} name="crop" defaultValue={defaultValue || ""} required>
    <option value="" disabled>Select a crop</option>
    {crops.map((crop) => <option key={crop.id} value={crop.name}>{crop.name}</option>)}
    <option value="Other">Other</option>
  </select>;
}

function DiseaseReports({ user, onRequireAuth, barangays, crops }: {
  user: FarmerUser | null; onRequireAuth: () => void; barangays: string[]; crops: CropGuide[];
}) {
  const [reports, setReports] = useState<DiseaseReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [publishFormOpen, setPublishFormOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [formError, setFormError] = useState("");
  const photo = usePhoto();
  const model = useLocalModelAvailability();

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await request<{ reports: DiseaseReport[] }>("/api/farmer/reports");
      setReports(result.reports);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load community reports.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function analyze(formElement: HTMLFormElement) {
    if (!photo.photo) { setFormError("Add a leaf photo before requesting an analysis."); return; }
    const form = new FormData(formElement);
    setAnalyzing(true);
    setFormError("");
    setDiagnosis(null);
    try {
      setDiagnosis(await analyzeLeafLocally(photo.photo, String(form.get("crop"))));
    } catch (problem) {
      setFormError(problem instanceof Error ? problem.message : "Leaf analysis is unavailable.");
    } finally {
      setAnalyzing(false);
    }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) { onRequireAuth(); return; }
    if (!photo.photo) { setFormError("Add a leaf photo to publish a disease report."); return; }
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true);
    setFormError("");
    setMessage("");
    try {
      await request("/api/farmer/reports", {
        method: "POST",
        body: JSON.stringify({
          barangay: form.get("barangay"), crop: form.get("crop"), variety: form.get("variety"),
          symptoms: form.get("symptoms"), image: photo.photo,
          diagnosis: diagnosis ? `${diagnosis.disease} (${Math.round(diagnosis.confidence * 100)}% model confidence)` : null,
          recommendation: diagnosis?.prevention || null,
        }),
      });
      formElement.reset();
      photo.setPhoto("");
      setDiagnosis(null);
      setMessage("Your report was submitted for administrator review.");
      await refresh();
    } catch (problem) {
      setFormError(problem instanceof Error ? problem.message : "Could not publish the report.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeading className="farmer-readable-heading" eyebrow="FARMER WORKSPACE · COMMUNITY" title="Disease reports"
        description="Share crop symptoms with farmers across Claveria and check recent community reports." />
      <div className="farmer-report-layout">
        <section className="farmer-report-feed">
          <div className="panel-heading"><div><div className="eyebrow">CLAVERIA COMMUNITY</div><h2>Recent reports</h2></div>
            <button className="outline-button" onClick={() => void refresh()}>↻ Refresh</button></div>
          {loading && <div className="loading-panel farmer-feed-loading"><div className="loading-orbit" /><strong>Loading reports</strong></div>}
          {error && <div className="form-error" role="alert">{error}</div>}
          {!loading && !error && !reports.length && <div className="panel farmer-empty"><span>◉</span><strong>No reports yet</strong><p>Be the first to share an observation with local farmers.</p></div>}
          {reports.map((report) => <article className={`panel farmer-report-card${report.hasPhoto ? " has-photo" : ""}`} key={report.id}>
            <div className="farmer-report-content">
              <div className="farmer-report-meta"><span>Reported by {report.author}</span>
                <time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString()}</time></div>
              <div className="farmer-report-details">
                <div className="farmer-report-field"><strong>Barangay</strong><span>{report.barangay || "Not provided"}</span></div>
                <div className="farmer-report-field"><strong>Crop type</strong><span>{report.crop || "Not provided"}</span></div>
                <div className="farmer-report-field"><strong>Variety</strong><span>{report.variety || "Not provided"}</span></div>
                <div className="farmer-report-field"><strong>Observed symptoms</strong><p>{report.symptoms}</p></div>
                {report.diagnosis && <div className="farmer-report-diagnosis">
                  <strong>AI-determined disease (unverified)</strong><p>{report.diagnosis}</p>
                </div>}
                {report.recommendation && <div className="farmer-report-diagnosis">
                  <strong>AI situation recommendation (unverified)</strong><p>{report.recommendation}</p>
                </div>}
              </div>
            </div>
            {report.hasPhoto && <img className="farmer-report-image" src={`/api/farmer/reports/${encodeURIComponent(report.id)}/photo`}
              alt={`${report.crop} leaf reported in ${report.barangay}`} loading="lazy" />}
          </article>)}
        </section>
      </div>
      <button type="button" className="primary-button farmer-report-launcher" aria-expanded={publishFormOpen}
        aria-controls="disease-report-form" onClick={() => setPublishFormOpen(true)}>
        Publish disease report
      </button>
      {publishFormOpen && <div className="farmer-report-modal-backdrop" role="presentation"
        onMouseDown={(event) => { if (event.target === event.currentTarget) setPublishFormOpen(false); }}>
        <section className="panel farmer-report-modal" role="dialog" aria-modal="true" aria-labelledby="disease-report-dialog-title"
          onKeyDown={(event) => { if (event.key === "Escape") setPublishFormOpen(false); }}>
          <div className="panel-heading farmer-report-modal-heading">
            <div><div className="eyebrow">COMMUNITY ALERT</div><h2 id="disease-report-dialog-title">Post a crop report</h2></div>
            <button type="button" className="icon-button" aria-label="Close report form" onClick={() => setPublishFormOpen(false)}>×</button>
          </div>
          <form id="disease-report-form" className="notice-form farmer-form" onSubmit={(event) => void publish(event)}>
            {!user && <div className="farmer-signin-prompt">Sign in is required to publish a report. <button type="button" className="text-button" onClick={onRequireAuth}>Sign in</button></div>}
            <label>Barangay<select name="barangay" required defaultValue="">{["Claveria", ...barangays].map((place) =>
              <option key={place} value={place}>{place}</option>)}</select></label>
            <label>Crop<CropSelect crops={crops} /></label>
            <label>Variety, if known<input name="variety" maxLength={80} placeholder="e.g. local variety or seed name" /></label>
            <label>Observed symptoms<textarea name="symptoms" minLength={8} maxLength={600} rows={3} required
              placeholder="Describe what you see, when symptoms started, and how many plants are affected." /></label>
            <PhotoPicker {...photo} />
            <p className="farmer-consent-copy">Optional AI analysis runs on this device. The image is not sent to an AI service. The model must be installed and downloaded once before it can analyze photos offline.</p>
            {model.error && <div className="form-error" role="alert">Could not check the local model: {model.error} <button type="button" className="text-button" onClick={() => void model.refresh()}>Retry</button></div>}
            {!model.checking && !model.available && !model.error && <p className="farmer-consent-copy">The on-device model is not installed yet. Disease reports can still be posted without an AI estimate.</p>}
            <button type="button" className="outline-button" disabled={analyzing || model.checking || !model.available || photo.photoBusy || !photo.photo}
              onClick={(event) => { const form = event.currentTarget.form; if (form) void analyze(form); }}>
              {model.checking ? "Checking local model…" : analyzing ? "Analyzing on this device…" : model.available ? "Analyze photo on device" : "Local model unavailable"}
            </button>
            {diagnosis && <DiagnosisCard diagnosis={diagnosis} />}
            {formError && <div className="form-error" role="alert">{formError}</div>}
            {message && <div className="inline-message" role="status">{message}</div>}
            <button className="primary-button" disabled={busy || photo.photoBusy}>{busy ? "Publishing…" : "Submit disease report"}</button>
          </form>
        </section>
      </div>}
    </>
  );
}

function CropDiagnosis({ crops }: { crops: CropGuide[] }) {
  const photo = usePhoto();
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const model = useLocalModelAvailability();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!photo.photo) { setError("Add a leaf photo to request an analysis."); return; }
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setDiagnosis(null);
    try {
      setDiagnosis(await analyzeLeafLocally(photo.photo, String(form.get("crop"))));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Leaf analysis is unavailable.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeading className="farmer-readable-heading" eyebrow="FARMER WORKSPACE · IMAGE CHECK" title="Crop analysis"
        description="Run a lightweight leaf classifier directly in your browser, including after its model files have been cached for offline use." />
      <div className="farmer-diagnosis-layout">
        <section className="panel farmer-form-card">
          <div className="panel-heading"><div><div className="eyebrow">ON-DEVICE MOBILENETV2 · PLANTVILLAGE</div><h2>Check a leaf photo</h2></div></div>
          <form className="notice-form farmer-form" onSubmit={(event) => void submit(event)}>
            <label>Crop<CropSelect crops={crops} /></label>
            <PhotoPicker {...photo} />
            {error && <div className="form-error" role="alert">{error}</div>}
            {model.error && <div className="form-error" role="alert">Could not check the local model: {model.error} <button type="button" className="text-button" onClick={() => void model.refresh()}>Retry</button></div>}
            {!model.checking && !model.available && !model.error && <div className="form-error" role="status">The on-device model is not installed yet. Train and export the model bundle, then copy it into <code>public/models/leaf-disease/</code>.</div>}
            <button className="primary-button" disabled={busy || model.checking || !model.available || photo.photoBusy || !photo.photo}>
              {model.checking ? "Checking local model…" : busy ? "Analyzing on this device…" : model.available ? "Analyze leaf on device" : "Local model unavailable"}
            </button>
          </form>
        </section>
        {diagnosis ? <DiagnosisCard diagnosis={diagnosis} /> : <section className="panel farmer-empty farmer-diagnosis-placeholder">
          <span>✦</span><strong>Diagnosis and prevention guidance</strong><p>Choose the crop, add a clear leaf photo, then start the analysis.</p>
        </section>}
      </div>
    </>
  );
}

export function BenefitRequests({ user, onRequireAuth, barangays }: {
  user: FarmerUser | null; onRequireAuth: () => void; barangays: string[];
}) {
  const [requests, setRequests] = useState<BenefitRequest[]>([]);
  const [supportOptions, setSupportOptions] = useState<BenefitOption[]>([]);
  const [credits, setCredits] = useState<number | null>(null);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [optionsError, setOptionsError] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const selectedOption = supportOptions.find((option) => option.category === selectedCategory);

  useEffect(() => {
    let active = true;
    request<{ options: BenefitOption[] }>("/api/benefit-options")
      .then((result) => { if (active) setSupportOptions(result.options); })
      .catch((problem) => {
        if (active) setOptionsError(problem instanceof Error ? problem.message : "Could not load support costs.");
      });
    return () => { active = false; };
  }, []);

  const refresh = useCallback(async () => {
    if (!user) { setRequests([]); setCredits(null); return; }
    setLoading(true);
    setError("");
    try {
      const result = await request<{ requests: BenefitRequest[]; credits: number }>("/api/farmer/benefits");
      setRequests(result.requests);
      setCredits(result.credits);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load your requests.");
    } finally {
      setLoading(false);
    }
  }, [user]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) { onRequireAuth(); return; }
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await request("/api/farmer/benefits", {
        method: "POST",
        body: JSON.stringify({
          category: form.get("category"),
          barangay: form.get("barangay"),
          details: form.get("details"),
          deliveryMethod: form.get("deliveryMethod"),
        }),
      });
      formElement.reset();
      setSelectedCategory("");
      setMessage("Your request has been submitted to the municipal review queue.");
      await refresh();
    } catch (problem) {
      const errorMessage = problem instanceof Error ? problem.message : "Could not submit your request.";
      await refresh();
      setError(errorMessage);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeading className="farmer-readable-heading" eyebrow="FARMER WORKSPACE · MUNICIPAL SUPPORT" title="Subscriptions"
        description="Request farm supplies, choose delivery or pickup, and track each package checkpoint." />
      <div className="farmer-benefits-layout">
        <section className="panel farmer-form-card">
          <div className="panel-heading"><div><div className="eyebrow">MUNICIPAL REQUEST</div><h2>Request a farm benefit</h2></div></div>
          {!user && <div className="farmer-signin-prompt">Sign in is required to submit and track a request. <button className="text-button" onClick={onRequireAuth}>Sign in</button></div>}
          <div className="benefit-credit-balance">
            <div><span className="eyebrow">AVAILABLE CREDITS</span><strong>{!user ? "Sign in to view" : credits === null ? "Loading…" : credits.toLocaleString()}</strong></div>
            <span>{selectedOption ? `${selectedOption.costCredits} credits per ${selectedOption.category} request` : "Each support option's cost appears below."}</span>
          </div>
          <form className="notice-form farmer-form" onSubmit={(event) => void submit(event)}>
            <label>Support requested<select name="category" required value={selectedCategory}
              onChange={(event) => setSelectedCategory(event.target.value)} disabled={!supportOptions.length}>
              <option value="" disabled>{supportOptions.length ? "Choose support" : "Loading support options…"}</option>
              {supportOptions.map((option) =>
                <option key={option.category} value={option.category}>{option.category} · {option.costCredits} credits</option>)}
            </select></label>
            <label>Barangay<select name="barangay" required defaultValue="">{["Claveria", ...barangays].map((place) =>
              <option key={place} value={place}>{place}</option>)}</select></label>
            <label>Request details<textarea name="details" minLength={10} maxLength={800} rows={4} required
              placeholder="Include quantity, intended use, farm size, and any timing constraints." /></label>
            <label>Package handoff<select name="deliveryMethod" defaultValue="delivery" required>
              <option value="delivery">Deliver the package</option>
              <option value="pickup">I will pick it up</option>
            </select></label>
            {optionsError && <div className="form-error" role="alert">Support options unavailable: {optionsError}</div>}
            {user && selectedOption && credits !== null && credits < selectedOption.costCredits &&
              <div className="form-error" role="status">This request costs {selectedOption.costCredits} credits; your balance is {credits}. Contact an administrator to request more credits.</div>}
            {error && <div className="form-error" role="alert">{error}</div>}
            {message && <div className="inline-message" role="status">{message}</div>}
            <button className="primary-button" disabled={busy || !supportOptions.length ||
              (Boolean(user) && (credits === null || Boolean(selectedOption && credits < selectedOption.costCredits)))}>
              {busy ? "Submitting…" : "Submit request"}
            </button>
          </form>
        </section>
        <section className="farmer-request-list">
          <div className="panel-heading"><div><div className="eyebrow">YOUR SUBMISSIONS</div><h2>Request status</h2></div>
            {user && <button className="outline-button" onClick={() => void refresh()}>↻ Refresh</button>}</div>
          {!user ? <div className="panel farmer-empty"><strong>Sign in to track requests</strong><p>Only you can see your submitted requests and status.</p></div>
            : loading ? <div className="loading-panel farmer-feed-loading"><div className="loading-orbit" /><strong>Loading requests</strong></div>
              : error ? <div className="form-error" role="alert">{error}</div>
                : !requests.length ? <div className="panel farmer-empty"><span>⌂</span><strong>No requests yet</strong><p>Submitted requests will appear here.</p></div>
                  : requests.map((item) => <article className="panel farmer-request-card" key={item.id}>
                    <div className="farmer-request-heading"><strong>{item.category}</strong><span className={`request-status status-${item.status}`}>
                      {item.status === "approved" ? "Accepted" : item.status === "fulfilled" ? "Completed" : item.status}</span></div>
                    <span>{item.barangay} · {new Date(item.createdAt).toLocaleDateString()} · {item.deliveryMethod === "pickup" ? "Pickup" : "Delivery"} · {item.creditCost ? `${item.creditCost} credits` : "No credits charged"}{item.creditsRefunded ? " · Credits refunded" : ""}</span><p>{item.details}</p>
                    <BenefitProgress item={item} />
                    {item.adminMessage && <div className="farmer-admin-message"><strong>Administrator message</strong><p>{item.adminMessage}</p></div>}
                  </article>)}
        </section>
      </div>
    </>
  );
}

function BenefitProgress({ item }: { item: BenefitRequest }) {
  const steps = [
    "Request accepted",
    "Preparing package",
    item.deliveryMethod === "pickup" ? "Waiting for package to be picked" : "Delivering package",
    item.deliveryMethod === "pickup" ? "Package picked up" : "Package delivered",
    "Package completed",
  ];
  const activeStage = item.status === "fulfilled"
    ? 4
    : item.status === "approved"
      ? Math.max(0, Math.min(4, item.progressStage))
      : -1;
  const progressValue = activeStage < 0 ? 0 : activeStage;
  const statusText = item.status === "pending"
    ? "Awaiting request acceptance"
    : item.status === "rejected"
      ? "Request declined"
      : steps[activeStage];

  return (
    <div className="benefit-progress">
      <div className="benefit-progress-bar" role="progressbar" aria-label="Package fulfillment progress"
        aria-valuemin={0} aria-valuemax={steps.length - 1} aria-valuenow={progressValue} aria-valuetext={statusText}>
        <span style={{ width: `${(progressValue / (steps.length - 1)) * 100}%` }} />
      </div>
      <ol className="benefit-progress-steps" aria-label="Package checkpoints">
        {steps.map((step, index) => (
          <li key={step} className={index < activeStage ? "complete" : index === activeStage ? "current" : ""}
            aria-current={index === activeStage ? "step" : undefined}>
            <span className="benefit-progress-dot" aria-hidden="true">{index < activeStage ? "✓" : index + 1}</span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      {(item.status === "pending" || item.status === "rejected") && <small className="benefit-progress-message">{statusText}</small>}
    </div>
  );
}

export function FarmerWorkspace({ view, seasonalWeather, seasonalLoading, seasonalError, retrySeasonal, dailyForecast, weather,
  weatherLoading, weatherError, retryWeather, units, language,
  user, seasonalEstimateSource, historicalClimate, historicalClimateLoading, historicalClimateError,
  retryHistoricalClimate, onRequireAuth, onNavigateToCalendar, onNavigateToCrops, barangays, crops, notices,
  calendarFullscreen, calendarFullscreenError, onToggleCalendarFullscreen }: {
  view: FarmerView;
  seasonalWeather: SeasonalWeatherData | null;
  seasonalLoading: boolean;
  seasonalError: string;
  retrySeasonal: () => void;
  dailyForecast: CropDailyForecastDay[];
  weather: WeatherData | null;
  weatherLoading: boolean;
  weatherError: string;
  retryWeather: () => void;
  units: FarmerUnits;
  language: AppLanguage;
  user: FarmerUser | null;
  seasonalEstimateSource: SeasonalEstimateSource;
  historicalClimate: HistoricalClimateData | null;
  historicalClimateLoading: boolean;
  historicalClimateError: string;
  retryHistoricalClimate: () => void;
  onRequireAuth: () => void;
  onNavigateToCalendar: () => void;
  onNavigateToCrops: () => void;
  barangays: string[];
  crops: CropGuide[];
  notices: FarmerNotice[];
  calendarFullscreen: boolean;
  calendarFullscreenError: string;
  onToggleCalendarFullscreen: () => void;
}) {
  const [selectedCalendarCropName, setSelectedCalendarCropName] = useState("");
  const planningCrops = useMemo(
    () => crops.filter((crop) => !excludedCropPlanningNames.has(crop.name.trim().toLocaleLowerCase())),
    [crops],
  );
  const preferredCropName = user?.farmerProfile?.preferredCrops[0] ?? null;
  const selectCropAndOpenCalendar = (cropName: string) => {
    setSelectedCalendarCropName(cropName);
    onNavigateToCalendar();
  };
  if (view === "main") return <FarmerMainDashboard weather={weather} weatherLoading={weatherLoading}
    weatherError={weatherError} retryWeather={retryWeather} seasonalWeather={seasonalWeather}
    seasonalLoading={seasonalLoading} seasonalError={seasonalError} retrySeasonal={retrySeasonal}
    dailyForecast={dailyForecast} units={units} crops={planningCrops} preferredCropName={preferredCropName}
    farmerName={user?.farmerProfile?.name ?? ""} barangay={user?.farmerProfile?.barangay ?? ""}
    onOpenSustainability={onNavigateToCrops} onOpenCalendar={selectCropAndOpenCalendar} />;
  if (view === "notifications") return <FarmerNotifications notices={notices} />;
  if (view === "crops") return <CropSustainability data={seasonalWeather}
    loading={seasonalLoading || historicalClimateLoading}
    error={combineSeasonalAndHistoricalClimate(seasonalWeather, historicalClimate)
      ? ""
      : seasonalError || historicalClimateError}
    retry={() => {
      retrySeasonal();
      retryHistoricalClimate();
    }}
    units={units} crops={planningCrops} dailyForecast={dailyForecast}
    language={language}
    preferredCropName={preferredCropName} onSelectCrop={selectCropAndOpenCalendar}
    historicalClimate={historicalClimate} />;
  if (view === "calendar") return <CropCalendar data={seasonalWeather} loading={seasonalLoading}
    error={seasonalError} retry={retrySeasonal} crops={planningCrops} dailyForecast={dailyForecast}
    selectedCropName={selectedCalendarCropName} onSelectedCropChange={setSelectedCalendarCropName}
    estimateSource={seasonalEstimateSource} calendarFullscreen={calendarFullscreen}
    calendarFullscreenError={calendarFullscreenError} onToggleCalendarFullscreen={onToggleCalendarFullscreen} />;
  if (view === "reports") return <DiseaseReports user={user} onRequireAuth={onRequireAuth} barangays={barangays} crops={crops} />;
  if (view === "diagnosis") return <CropDiagnosis crops={crops} />;
  return null;
}
