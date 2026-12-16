import type { SeasonalWeatherData } from "./weather";
import cassavaData from "../Crop data/cassava.json";
import cornData from "../Crop data/corn.json";
import riceData from "../Crop data/rice.json";
import vegetablesData from "../Crop data/vegetables.json";

export type CropGrowthStage = { name: string; startDay: number; endDay: number };
export type CropWaterRequirement = {
  min_mm_per_cycle: number;
  max_mm_per_cycle: number;
  min_daily_mm: number;
  max_daily_mm: number;
  critical_stage_min_mm: number;
  critical_stage_max_mm: number;
};
export type CropDrySpellProfile = {
  rainfall_threshold_mm: number;
  low_risk_max_days: number;
  moderate_risk_max_days: number;
  high_risk_max_days: number;
  very_high_risk_max_days: number;
  severe_risk_min_days: number;
};
export type CropDrySpellRisk = "Low" | "Moderate" | "High" | "Very high" | "Severe";
export type CropAlgorithmProfile = {
  waterRequirement: CropWaterRequirement | null;
  rainfallGuideOptimum: [number, number] | null;
  drySpell: CropDrySpellProfile;
  monthlyDrySpell?: {
    rainfallThresholdMm: number;
    preferredMaxMonths: number;
    highRiskMinMonths: number;
    severeRiskMinMonths: number;
  };
  maturityDays: [number, number];
  referenceMaturityDays: number;
  stages: CropGrowthStage[];
};
export type CropDailyForecastDay = { date: string; precipitationMm: number | null; rainChance: number | null };
export type CropAlgorithmMonth = {
  date: string;
  temperatureC: number | null;
  precipitationMm: number | null;
  score: number | null;
  potential: boolean;
};
export type CropHealthStatus = "Favorable" | "Watch" | "At risk" | "Insufficient data";
export type CropAlgorithmResult = {
  profile: CropAlgorithmProfile;
  monthly: CropAlgorithmMonth[];
  forecastDrySpellDays: number | null;
  forecastDrySpellRisk: CropDrySpellRisk | null;
  healthScore: number | null;
  healthStatus: CropHealthStatus;
};

type CropAlgorithmInput = {
  name: string;
  temperature: [number, number];
  monthlyRainfall: [number, number]; // Admin-managed monthly rainfall range used as a water-supply proxy.
};

type StandardCropAlgorithmData = {
  crop_name: string;
  scientific_name: string;
  crop_type: string;
  water_requirement: CropWaterRequirement;
  rainfall: {
    philippine_guide_optimum_min_mm: number;
    philippine_guide_optimum_max_mm: number;
  };
  dry_spell: CropDrySpellProfile;
  maturity: { min_days: number; reference_days: number; max_days: number };
  temperature: {
    base_min_c: number;
    preferred_day_min_c: number;
    preferred_day_max_c: number;
    preferred_night_min_c: number;
    preferred_night_max_c: number;
    heat_warning_c: number;
    severe_heat_warning_c: number;
  };
  humidity: { monitor_min_percent: number; monitor_max_percent: number };
  crop_coefficient: {
    initial: number;
    development: number;
    mid_season: number;
    late_season: number;
  };
  critical_growth_stages: string[];
  drought_sensitivity: string;
  waterlogging_sensitivity: string;
  growth_stages: { name: string; start_day: number; end_day: number }[];
  data_basis: string;
};

type AnnualRainfallCropAlgorithmData = {
  crop_name: string;
  scientific_name: string;
  crop_type: string;
  water_requirement: {
    min_mm_per_year: number;
    max_mm_per_year: number;
    preferred_min_mm_per_year: number;
    preferred_max_mm_per_year: number;
  };
  rainfall: {
    minimum_monthly_mm: number;
    preferred_min_annual_mm: number;
    preferred_max_annual_mm: number;
    suitable_min_annual_mm: number;
    suitable_max_annual_mm: number;
  };
  dry_spell: {
    rainfall_threshold_mm_per_month: number;
    preferred_max_consecutive_dry_months: number;
    maximum_consecutive_dry_months: number;
    high_risk_min_consecutive_dry_months: number;
    severe_risk_min_consecutive_dry_months: number;
    rainfall_threshold_mm_per_day: number;
  };
  maturity: {
    min_days_to_first_bearing: number;
    reference_days_to_first_bearing: number;
    max_days_to_first_bearing: number;
    unit: string;
    note?: string;
  };
  temperature: {
    minimum_celsius: number;
    maximum_celsius: number;
    preferred_min_celsius: number;
    preferred_max_celsius: number;
    heat_warning_celsius: number;
    severe_heat_warning_celsius: number;
    cold_stress_warning_celsius: number;
  };
  humidity: {
    minimum_percent: number;
    maximum_percent: number;
    preferred_min_percent: number;
    preferred_max_percent: number;
  };
  solar_radiation?: { monitor: boolean; note: string };
  wind?: { monitor: boolean; risk: string };
  crop_coefficient: {
    initial: number | null;
    development: number | null;
    mid_season: number | null;
    late_season: number | null;
    note?: string;
  };
  critical_growth_stages: string[];
  drought_sensitivity: string;
  waterlogging_sensitivity: string;
  growth_stages: { name: string; start_day: number; end_day: number | null }[];
  data_basis: string;
};

export type CropAlgorithmData = StandardCropAlgorithmData | AnnualRainfallCropAlgorithmData;

const cropDataFiles: Record<string, CropAlgorithmData> = {
  cassava: cassavaData,
  corn: cornData,
  rice: riceData,
  vegetables: vegetablesData,
};

const generalCropProfile: Omit<CropAlgorithmProfile, "waterRequirement" | "rainfallGuideOptimum"> = {
  drySpell: {
    rainfall_threshold_mm: 1,
    low_risk_max_days: 3,
    moderate_risk_max_days: 7,
    high_risk_max_days: 10,
    very_high_risk_max_days: 14,
    severe_risk_min_days: 15,
  },
  maturityDays: [90, 150],
  referenceMaturityDays: 120,
  stages: [
    { name: "Crop establishment", startDay: 0, endDay: 21 },
    { name: "Vegetative growth", startDay: 22, endDay: 60 },
    { name: "Flowering or harvest-part development", startDay: 61, endDay: 105 },
    { name: "Maturity and harvest", startDay: 90, endDay: 150 },
  ],
};

function isAnnualRainfallCropData(data: CropAlgorithmData): data is AnnualRainfallCropAlgorithmData {
  return "minimum_monthly_mm" in data.rainfall;
}

export function getCropAlgorithmProfile(cropName: string, importedData?: CropAlgorithmData | null): CropAlgorithmProfile {
  const cropData = importedData || cropDataFiles[cropName.trim().toLowerCase()];
  if (!cropData) return { ...generalCropProfile, waterRequirement: null, rainfallGuideOptimum: null };
  if (isAnnualRainfallCropData(cropData)) {
    return {
      waterRequirement: null,
      rainfallGuideOptimum: [
        cropData.rainfall.preferred_min_annual_mm / 12,
        cropData.rainfall.preferred_max_annual_mm / 12,
      ],
      drySpell: {
        ...generalCropProfile.drySpell,
        rainfall_threshold_mm: cropData.dry_spell.rainfall_threshold_mm_per_day,
      },
      monthlyDrySpell: {
        rainfallThresholdMm: cropData.dry_spell.rainfall_threshold_mm_per_month,
        preferredMaxMonths: cropData.dry_spell.preferred_max_consecutive_dry_months,
        highRiskMinMonths: cropData.dry_spell.high_risk_min_consecutive_dry_months,
        severeRiskMinMonths: cropData.dry_spell.severe_risk_min_consecutive_dry_months,
      },
      maturityDays: [
        cropData.maturity.min_days_to_first_bearing,
        cropData.maturity.max_days_to_first_bearing,
      ],
      referenceMaturityDays: cropData.maturity.reference_days_to_first_bearing,
      stages: cropData.growth_stages.map((stage) => ({
        name: stage.name,
        startDay: stage.start_day,
        endDay: stage.end_day ?? cropData.maturity.max_days_to_first_bearing,
      })),
    };
  }
  return {
    waterRequirement: cropData.water_requirement,
    rainfallGuideOptimum: [
      cropData.rainfall.philippine_guide_optimum_min_mm,
      cropData.rainfall.philippine_guide_optimum_max_mm,
    ],
    drySpell: cropData.dry_spell,
    maturityDays: [cropData.maturity.min_days, cropData.maturity.max_days],
    referenceMaturityDays: cropData.maturity.reference_days,
    stages: cropData.growth_stages.map((stage) => ({
      name: stage.name,
      startDay: stage.start_day,
      endDay: stage.end_day,
    })),
  };
}

function rangeFit(value: number, [minimum, maximum]: [number, number]): number {
  if (value >= minimum && value <= maximum) return 1;
  const distance = value < minimum ? minimum - value : value - maximum;
  return Math.max(0, 1 - distance / Math.max(1, (maximum - minimum) * 0.75));
}

function rainfallFit(value: number, [minimum, maximum]: [number, number]): number {
  if (value >= minimum && value <= maximum) return 1;
  return value < minimum
    ? Math.max(0, value / Math.max(1, minimum))
    : Math.max(0, maximum / Math.max(1, value));
}

function getMaxForecastDrySpellDays(
  dailyForecast: CropDailyForecastDay[],
  rainfallThresholdMm: number,
): number | null {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const forecast = dailyForecast.filter((day) => day.date >= today);
  if (!forecast.length) return null;
  let longest = 0;
  let current = 0;
  for (const day of forecast) {
    if (day.precipitationMm === null) return null;
    current = day.precipitationMm < rainfallThresholdMm ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
}

function getMaxForecastDrySpellMonths(
  months: CropAlgorithmMonth[],
  rainfallThresholdMm: number,
): number | null {
  if (!months.length) return null;
  let longest = 0;
  let current = 0;
  for (const month of months) {
    if (month.precipitationMm === null) return null;
    current = month.precipitationMm < rainfallThresholdMm ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
}

function getDrySpellRisk(days: number | null, profile: CropDrySpellProfile): CropDrySpellRisk | null {
  if (days === null) return null;
  if (days >= profile.severe_risk_min_days) return "Severe";
  if (days <= profile.low_risk_max_days) return "Low";
  if (days <= profile.moderate_risk_max_days) return "Moderate";
  if (days <= profile.high_risk_max_days) return "High";
  return "Very high";
}

function getMonthlyDrySpellRisk(
  months: number | null,
  profile: NonNullable<CropAlgorithmProfile["monthlyDrySpell"]>,
): CropDrySpellRisk | null {
  if (months === null) return null;
  if (months >= profile.severeRiskMinMonths) return "Severe";
  if (months >= profile.highRiskMinMonths) return "High";
  if (months > profile.preferredMaxMonths) return "Moderate";
  return "Low";
}

function daysInMonth(date: string): number {
  const match = /^(\d{4})-(\d{2})/.exec(date);
  if (!match) return 30;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return 30;
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function monthlyWaterRange(
  profile: CropAlgorithmProfile,
  date: string,
  fallbackRange: [number, number],
): [number, number] {
  if (!profile.waterRequirement) return fallbackRange;
  const days = daysInMonth(date);
  const minimumDailyMm = Math.max(
    profile.waterRequirement.min_daily_mm,
    profile.waterRequirement.min_mm_per_cycle / profile.referenceMaturityDays,
  );
  const maximumDailyMm = Math.min(
    profile.waterRequirement.max_daily_mm,
    profile.waterRequirement.max_mm_per_cycle / profile.referenceMaturityDays,
  );
  return [
    minimumDailyMm * days,
    maximumDailyMm * days,
  ];
}

export function evaluateCropAlgorithm(
  crop: CropAlgorithmInput,
  weather: SeasonalWeatherData | null,
  dailyForecast: CropDailyForecastDay[],
  importedData?: CropAlgorithmData | null,
  historicalMaxDrySpellDays?: number,
): CropAlgorithmResult {
  const profile = getCropAlgorithmProfile(crop.name, importedData);
  const monthly = weather?.monthly.time.map((date, index): CropAlgorithmMonth => {
    const temperatureC = weather.monthly.temperature_2m_mean[index];
    const precipitationMm = weather.monthly.precipitation_mean[index];
    const waterRange = monthlyWaterRange(profile, date, crop.monthlyRainfall);
    const score = temperatureC === null || precipitationMm === null
      ? null
      : Math.round((
        rangeFit(temperatureC, crop.temperature) * 0.4 +
        rainfallFit(precipitationMm, waterRange) * 0.6
      ) * 100);
    return { date, temperatureC, precipitationMm, score, potential: false };
  }) || [];
  const scoredMonths = monthly.filter((month): month is CropAlgorithmMonth & { score: number } =>
    month.score !== null);
  const topMonths = new Set([...scoredMonths]
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((month) => month.date));
  const historicalDrySpellDays = typeof historicalMaxDrySpellDays === "number" &&
    Number.isFinite(historicalMaxDrySpellDays) ? historicalMaxDrySpellDays : null;
  const forecastDrySpellDays = historicalDrySpellDays !== null
    ? historicalDrySpellDays
    : profile.monthlyDrySpell
      ? null
      : getMaxForecastDrySpellDays(dailyForecast, profile.drySpell.rainfall_threshold_mm);
  const forecastDrySpellRisk = historicalDrySpellDays !== null
    ? getDrySpellRisk(forecastDrySpellDays, profile.drySpell)
    : profile.monthlyDrySpell
      ? getMonthlyDrySpellRisk(
        getMaxForecastDrySpellMonths(monthly, profile.monthlyDrySpell.rainfallThresholdMm),
        profile.monthlyDrySpell,
      )
      : getDrySpellRisk(forecastDrySpellDays, profile.drySpell);
  const averageScore = scoredMonths.length
    ? Math.round(scoredMonths.reduce((sum, month) => sum + month.score, 0) / scoredMonths.length)
    : null;
  const healthScore = averageScore;
  const healthStatus: CropHealthStatus = healthScore === null
    ? "Insufficient data"
    : healthScore < 50 ? "At risk"
      : healthScore < 75 ? "Watch" : "Favorable";

  return {
    profile,
    monthly: monthly.map((month) => ({ ...month, potential: topMonths.has(month.date) })),
    forecastDrySpellDays,
    forecastDrySpellRisk,
    healthScore,
    healthStatus,
  };
}
