import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import AdminDashboard, { type AdminData, type AdminDataKey } from "./AdminDashboard";
import networkConfig from "../network.config.json";
import {
  Bar, BarChart, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { CircleMarker, MapContainer, TileLayer, Tooltip as LeafletTooltip, useMap } from "react-leaflet";
import { CropSustainability, type CropGuide, type FarmerView } from "./FarmerWorkspace";
import { TermsContent, type TermsDocument } from "./TermsContent";
import type { CropAlgorithmData, CropDailyForecastDay } from "./cropAlgorithm";
import {
  normalizeManualSeasonalForecast, SeasonalEstimateSelector,
  type ManualSeasonalForecast, type ManualSeasonalForecastJson, type SeasonalEstimateSource,
} from "./seasonalEstimate";
import {
  combineSeasonalAndHistoricalClimate, HistoricalClimateOutlook,
  type HistoricalClimateData,
} from "./historicalClimate";
import WeatherCalculations from "./WeatherCalculations";
import aniTayaLogo from "../images/AniTayaClaveria-Logo.png";
import claveriaHallImage from "../images/claveria municipality hall.jpg";
import farmerGroupImage from "../images/farmer-group.jpg";
import cornImage from "../images/corn.jpg";
import tomatoImage from "../images/tomato.jpg";
import vegetablesImage from "../images/vegetables.jpg";
import landingDevicesImage from "../images/nara-Picsart-BackgroundRemover.png";
import { usePreferences } from "./usePreferences";
import { apiRequest } from "./apiClient";
import { translate, type AppLanguage } from "./i18n";
import {
  cardinalOrDegrees, claveriaBarangays, fetchMapWeather, fetchSeasonalWeather, fetchWeather, formatTemperature, getCondition, initialPlace,
  formatWeatherTime, parseWeatherTime, pressure, pressureUnit, rainfall, rainUnit, speed, speedUnit, tempUnit, temperature,
  toDateLabel, type MapWeatherPoint, type Place, type SeasonalWeatherData, type WeatherData,
} from "./weather";

export type FarmerProfile = {
  name: string;
  phone?: string;
  barangay: string;
  preferredCrops: string[];
  farmPin?: FarmPin | null;
};
type FarmPin = { latitude: number; longitude: number };
type FarmerProfileDraft = FarmerProfile;
function farmPlaceFromProfile(
  profile: FarmerProfile | null | undefined,
  places: Place[] = claveriaBarangays,
): Place | null {
  if (!profile) return null;
  if (profile.farmPin) {
    return {
      name: profile.barangay || "Pinned farm",
      latitude: profile.farmPin.latitude,
      longitude: profile.farmPin.longitude,
      region: "Misamis Oriental",
    };
  }
  return places.find((place) =>
    place.name.trim().toLocaleLowerCase() === profile.barangay.trim().toLocaleLowerCase()) ?? null;
}
export type User = {
  id: string;
  email: string;
  role: "user" | "admin";
  status?: "active" | "inactive" | "banned";
  bannedUntil?: string | null;
  createdAt: string;
  favoriteLocation?: Place | null;
  farmerProfile?: FarmerProfile | null;
  lastSeenAt?: string | null;
  activeSessions?: number;
  reportCount?: number;
  requestCount?: number;
};

type TermsAcceptanceStatus = {
  version: number;
  acceptedVersion: number | null;
  accepted: boolean;
  acceptedAt: string | null;
};

function Brand({ administration = false }: { administration?: boolean }) {
  return (
    <>
      <img className="brand-logo" src={aniTayaLogo} alt="" aria-hidden="true" />
      <span className="brand-wordmark" aria-label="AniTaya Claveria">
        <span className="brand-wordmark-main"><span className="brand-ani">Ani</span><span className="brand-taya">Taya</span></span>
        <span className="brand-place">Claveria</span>
      </span>
      {administration && <span className="admin-brand-label"> · Administration</span>}
    </>
  );
}

export function LandingPage() {
  return (
    <div className="landing-page">
      <header className="landing-header">
        <a className="landing-brand" href="/" aria-label="AniTaya Claveria home">
          <img src={aniTayaLogo} alt="" />
          <span>
            <strong><span>Ani</span>Taya</strong>
            <small>Claveria</small>
          </span>
        </a>
        <a className="landing-join-link" href={`${import.meta.env.BASE_URL}admin`}>Administrator login</a>
      </header>
      <main>
        <section className="landing-hero" aria-labelledby="landing-heading">
          <img className="landing-hero-background" src={claveriaHallImage} alt="" />
          <div className="landing-hero-copy">
            <h1 id="landing-heading">
              <span>Agriculture</span>
              <br />
              with <strong>IT solutions</strong>
            </h1>
            <p>
              An application with farmer-focused benefits: six-month agricultural
              outlooks, marketplace, crop analysis, instant alerts, and suitable
              crop recommendations.
            </p>
            <div className="landing-hero-actions">
              <a className="landing-primary-action"
                href={`${import.meta.env.BASE_URL}downloads/ATC%20Version10.0.apk`}
                download="ATC Version10.0.apk"
                aria-label="Download the AniTaya Claveria Android APK">
                Download Android App
              </a>
              <a className="landing-secondary-action" href="#landing-about">Learn more</a>
            </div>
            <small className="landing-download-note">
              Local test build; your phone must be on the same trusted Wi-Fi as the running AniTaya services.
            </small>
          </div>
          <div className="landing-hero-photo">
            <img src={farmerGroupImage} alt="Claveria farmers working together in a field" />
          </div>
        </section>
        <section className="landing-device-showcase" aria-labelledby="landing-device-heading">
          <div className="landing-device-copy">
            <p className="landing-eyebrow">WEATHER AND CROP TOOLS, TOGETHER</p>
            <h2 id="landing-device-heading">AniTaya on web and mobile</h2>
            <p>Explore local weather outlooks, crop guidance, and farmer services wherever you are.</p>
          </div>
          <img
            src={landingDevicesImage}
            alt="AniTaya Claveria shown on a laptop and mobile phone"
            loading="lazy"
            decoding="async"
          />
        </section>
        <section className="landing-about" id="landing-about" aria-labelledby="landing-about-heading">
          <p className="landing-eyebrow">TOOLS FOR CLAVERIA FARMERS</p>
          <h2 id="landing-about-heading">Local insight for every growing season.</h2>
          <div className="landing-feature-grid">
            <article>
              <span aria-hidden="true">☀</span>
              <h3>Weather outlook</h3>
              <p>Use local forecasts and seasonal guidance to plan ahead.</p>
            </article>
            <article>
              <span aria-hidden="true">♧</span>
              <h3>Crop guidance</h3>
              <p>Explore crop recommendations and sustainability insights.</p>
            </article>
            <article>
              <span aria-hidden="true">⌂</span>
              <h3>Farmer services</h3>
              <p>Connect with marketplace updates and local support.</p>
            </article>
          </div>
        </section>
        <section className="landing-problem" aria-labelledby="landing-problem-heading">
          <div className="landing-problem-copy">
            <p className="landing-eyebrow">INTRODUCTION TO THE SYSTEM</p>
            <h2 id="landing-problem-heading">What is the problem?</h2>
            <p>
              Conversations with local farmers highlighted three challenges that
              can make each growing season harder to plan for:
            </p>
            <ul className="landing-problem-list">
              <li><strong>Weather uncertainty</strong> makes it difficult to know when rain will arrive and how crops may be affected.</li>
              <li><strong>Crop pests and diseases</strong> can threaten a harvest before farmers have the guidance they need.</li>
              <li><strong>Limited access to crop recommendations</strong> makes it harder to choose crops suited to upcoming seasonal conditions.</li>
            </ul>
          </div>
          <div className="landing-problem-image">
            <img src={cornImage} alt="Growing corn in a Claveria farm field" />
          </div>
        </section>
        <section className="landing-audience" aria-labelledby="landing-audience-heading">
          <div className="landing-audience-intro">
            <p className="landing-eyebrow">INTRODUCTION TO THE SYSTEM</p>
            <h2 id="landing-audience-heading">Who AniTaya is for</h2>
            <div className="landing-audience-card">
              <h3>Local farmers in Claveria, Misamis Oriental</h3>
              <p>
                Farmers and growers are at the center of AniTaya. The tools are
                designed around the local challenges and information needs they
                shared with us.
              </p>
              <img src={farmerGroupImage} alt="Local farmers gathered in a crop field" />
            </div>
          </div>
          <div className="landing-audience-list">
            <h3>Target users</h3>
            <article>
              <span>01</span>
              <p><strong>Smallholder farmers</strong> looking for local weather outlooks, crop alerts, and planting recommendations.</p>
            </article>
            <article>
              <span>02</span>
              <p><strong>New and aspiring farmers</strong> seeking practical, data-informed guidance on crops to plant each season.</p>
            </article>
            <article>
              <span>03</span>
              <p><strong>Agricultural cooperatives</strong> coordinating planting schedules and sharing useful climate advisories.</p>
            </article>
          </div>
        </section>
        <section className="landing-objectives" aria-labelledby="landing-objectives-heading">
          <div className="landing-objectives-copy">
            <p className="landing-eyebrow">OUR PURPOSE</p>
            <h2 id="landing-objectives-heading">Objectives of the study</h2>
            <ol>
              <li><strong>Develop a six-month agricultural outlook</strong> combining historical weather data and PAGASA seasonal forecasts to help farmers understand possible conditions and agricultural risks.</li>
              <li><strong>Provide crop recommendations</strong> by evaluating crop suitability against weather requirements and projected seasonal conditions.</li>
              <li><strong>Implement AI-powered crop disease detection</strong> to help identify possible crop diseases from uploaded plant images.</li>
              <li><strong>Evaluate functionality, usability, and performance</strong> to assess the system's effectiveness in providing agricultural information and decision support.</li>
            </ol>
          </div>
          <div className="landing-objectives-images" aria-label="Examples of crops supported by AniTaya">
            <img src={vegetablesImage} alt="Freshly harvested vegetables" />
            <img src={tomatoImage} alt="Tomatoes growing on a plant" />
            <img src={cornImage} alt="Corn growing in a field" />
          </div>
        </section>
        <section className="landing-bottom-cta" aria-labelledby="landing-cta-heading">
          <div>
            <p className="landing-eyebrow">START HERE</p>
            <h2 id="landing-cta-heading">Explore AniTaya Claveria</h2>
            <p>Administrator access is restricted to authorized accounts.</p>
          </div>
          <a className="landing-primary-action" href={`${import.meta.env.BASE_URL}admin`}>Administrator login <span aria-hidden="true">→</span></a>
        </section>
      </main>
    </div>
  );
}

export type Notice = {
  id: string;
  title: string;
  body: string;
  severity: "info" | "watch" | "warning";
  broadcast: number;
  active: number;
  createdAt: string;
};
export type AdminBenefitRequest = {
  id: string;
  category: string;
  barangay: string;
  details: string;
  status: "pending" | "approved" | "fulfilled" | "rejected";
  deliveryMethod: "delivery" | "pickup";
  creditCost: number;
  creditsRefunded: number;
  progressStage: number;
  farmerEmail: string;
  adminMessage: string | null;
  createdAt: string;
};
export type AdminBenefitOption = { category: string; costCredits: number };
export type AdminBenefitAccount = { id: string; email: string; credits: number };
type FarmerProfileEditStatus = "pending" | "approved" | "rejected" | "completed";
type FarmerSidebarAlertData = {
  profileEditStatus: FarmerProfileEditStatus | null;
  benefitStatus: AdminBenefitRequest["status"] | null;
  hasBenefitAdminMessage: boolean;
  diseaseReportStatus: "pending" | "published" | "hidden" | null;
};
type SidebarAlertColor = "blue" | "yellow" | "red";
type FarmerProfileEditRequest = {
  id: string;
  status: FarmerProfileEditStatus;
  requestedAt: string;
  reviewedAt?: string | null;
  completedAt?: string | null;
};
export type AdminFarmerProfileEditRequest = FarmerProfileEditRequest & {
  userId: string;
  farmerEmail: string;
  currentProfile: FarmerProfile | null;
  reviewedByEmail: string | null;
};
export type AdminFarmerProfileHistory = {
  id: string;
  userId: string;
  farmerEmail: string;
  previousProfile: FarmerProfile | null;
  updatedProfile: FarmerProfile | null;
  editorEmail: string;
  approvedByEmail: string | null;
  updatedAt: string;
};
export type AdminBarangay = Place & {
  id: string;
  active: number;
  historicalClimateAvailable: boolean;
  historicalClimateFilename: string | null;
  historicalClimateTitle: string | null;
  historicalClimateCoverage: string | null;
};
export type AdminCrop = {
  id: string;
  name: string;
  group: string;
  temperatureMin: number;
  temperatureMax: number;
  rainfallMin: number;
  rainfallMax: number;
  summary: string;
  note: string;
  active: number;
  algorithmData?: CropAlgorithmData | null;
  imageUrl?: string | null;
  imageHidden?: boolean;
};
export type AdminReport = {
  id: string;
  farmerName: string;
  barangay: string;
  crop: string;
  variety: string;
  symptoms: string;
  diagnosis: string | null;
  recommendation: string | null;
  status: "pending" | "published" | "hidden";
  authorEmail: string;
  createdAt: string;
  hasPhoto: boolean;
};
export type AdminMapLayer = { id: MapLayer; active: number };
export type AdminManualSeasonalForecast = {
  id: string;
  filename: string;
  title: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};
type View = "today" | "hourly" | "daily" | "seasonal" | "map" | "analysis" | "farmer-main" | "farmer-crops" | "farmer-calendar" | "farmer-notifications" | "farmer-reports" | "farmer-diagnosis" | "farmer-benefits" | "settings" | "information" | "farmer-profile";
export type Units = "imperial" | "metric" | "hybrid";
type TextSize = "small" | "normal" | "large" | "extra-large";
const textSizeScales: Record<TextSize, number> = {
  small: 0.9,
  normal: 1,
  large: 1.15,
  "extra-large": 1.3,
};
export type MapLayer = "radar" | "cyclones" | "pagasa" | "zoom-earth" | "windy" | "meteoblue" | "msn" | "weather-com" | "temperature" | "rain" | "wind" | "clouds";
type SidebarExperience = { key: View; label: string; icon: string; group: "weather" | "farmer" };
const MAP_ZOOM = 11;

const mapLayers: { value: MapLayer; label: string; title: string; description: string }[] = [
  { value: "radar", label: "Rain radar", title: "Rainfall radar", description: "Recent precipitation observed by RainViewer around the selected location." },
  { value: "cyclones", label: "Tropical cyclones", title: "Tropical cyclone tracker", description: "Windy map showing active tropical cyclones and forecast tracks where available." },
  { value: "pagasa", label: "PAGASA map (external)", title: "Official PAGASA radar and satellite map", description: "Open PAGASA's detailed nationwide radar and satellite map in a new tab." },
  { value: "zoom-earth", label: "Zoom Earth", title: "Zoom Earth weather map", description: "Interactive satellite and weather layers focused on the selected location." },
  { value: "windy", label: "Windy.com", title: "Windy.com weather map", description: "Interactive wind, rain, radar, and other weather layers focused on the selected location." },
  { value: "meteoblue", label: "meteoblue.com", title: "meteoblue weather maps", description: "Interactive satellite, radar, rain, wind, and other weather maps centered on your farm location." },
  { value: "msn", label: "MSN.com", title: "MSN Weather map", description: "Open the MSN Weather map at the selected location." },
  { value: "weather-com", label: "Weather.com", title: "Weather.com interactive radar", description: "Open The Weather Channel's interactive radar at the selected location." },
  { value: "temperature", label: "Temperature", title: "Air temperature", description: "Current model temperature at available barangay locations." },
  { value: "rain", label: "Rain forecast", title: "Rain forecast · next 3 hours", description: "Forecast rainfall over the next three hours at available barangay locations." },
  { value: "wind", label: "Wind", title: "Wind speed", description: "Current model wind speed at available barangay locations." },
  { value: "clouds", label: "Cloud cover", title: "Cloud cover", description: "Current model cloud cover at available barangay locations." },
];

function externalMapForPlace(
  layer: MapLayer,
  place: Place,
): ({ value: MapLayer; label: string; title: string; description: string; externalUrl: string; embedUrl?: string } | undefined) {
  if (!["cyclones", "zoom-earth", "windy", "meteoblue", "msn", "weather-com"].includes(layer)) return undefined;
  const externalMap = mapLayers.find((item) => item.value === layer);
  if (!externalMap) return undefined;
  const { latitude, longitude } = place;
  const coordinates = `${latitude},${longitude}`;
  if (layer === "zoom-earth") {
    return { ...externalMap, externalUrl: `https://zoom.earth/maps/radar/#view=${latitude},${longitude},10z` };
  }
  if (layer === "windy" || layer === "cyclones") {
    const overlay = layer === "cyclones" ? "tc" : "wind";
    const zoom = layer === "cyclones" ? "5" : "10";
    const params = new URLSearchParams({
      lat: String(latitude), lon: String(longitude), detailLat: String(latitude), detailLon: String(longitude),
      width: "640", height: "560", zoom, level: "surface", overlay, product: "ecmwf",
      menu: "", message: "true", marker: "true", calendar: "now", pressure: "true", type: "map",
      location: "coordinates", detail: "false", metricWind: "default", metricTemp: "default", radarRange: "-1",
    });
    return {
      ...externalMap,
      externalUrl: layer === "cyclones"
        ? `https://www.windy.com/?tc,${latitude},${longitude},${zoom}`
        : `https://www.windy.com/?${latitude},${longitude},${zoom}`,
      embedUrl: `https://embed.windy.com/embed2.html?${params.toString()}`,
    };
  }
  if (layer === "meteoblue") {
    const mapHash = `#coords=17/${latitude}/${longitude}`;
    return {
      ...externalMap,
      externalUrl: `https://www.meteoblue.com/en/weather/maps/claveria_philippines_1717351${mapHash}`,
      embedUrl: `https://www.meteoblue.com/en/weather/maps/widget/claveria_philippines_1717351?zoom=17${mapHash}`,
    };
  }
  if (layer === "msn") {
    return { ...externalMap, externalUrl: `https://www.msn.com/en-ph/weather/maps?loc=${encodeURIComponent(coordinates)}&weadegreetype=C` };
  }
  if (layer === "weather-com") {
    return { ...externalMap, externalUrl: `https://weather.com/weather/radar/interactive/l/${coordinates}?par=google` };
  }
  return undefined;
}
const farmerViews: { key: View; view: FarmerView; label: string; icon: string }[] = [
  { key: "farmer-main", view: "main", label: "Main", icon: "⌂" },
  { key: "farmer-crops", view: "crops", label: "Crop sustainability", icon: "♧" },
  { key: "farmer-calendar", view: "calendar", label: "Crop calendar", icon: "▦" },
  { key: "farmer-notifications", view: "notifications", label: "Admin News", icon: "♢" },
  { key: "farmer-reports", view: "reports", label: "Disease reports", icon: "⚑" },
  { key: "farmer-diagnosis", view: "diagnosis", label: "Crop analysis", icon: "⌕" },
];
const navItems: { key: View; label: string; icon: string }[] = [
  { key: "today", label: "Today", icon: "◷" },
  { key: "daily", label: "Weather calendar", icon: "▦" },
  { key: "map", label: "Radar & map", icon: "⌖" },
];
const sidebarExperiences: SidebarExperience[] = [
  ...navItems.map((item) => ({ ...item, group: "weather" as const })),
  ...farmerViews.map(({ key, label, icon }) => ({ key, label, icon, group: "farmer" as const })),
];
const defaultSidebarItems = sidebarExperiences.map((item) => item.key);

function isExternalMapLayer(layer: MapLayer): boolean {
  return ["pagasa", "zoom-earth", "msn", "weather-com"].includes(layer);
}

function isEmbeddedProviderMap(layer: MapLayer): boolean {
  return ["cyclones", "windy", "meteoblue"].includes(layer);
}

function mapReading(point: MapWeatherPoint, layer: MapLayer): number | null {
  if (layer === "temperature") return point.temperature;
  if (layer === "rain") return point.rainfall;
  if (layer === "wind") return point.windSpeed;
  if (layer === "clouds") return point.cloudCover;
  return null;
}

function mapReadingLabel(value: number, layer: MapLayer, units: Units): string {
  if (layer === "temperature") {
    return `${Math.round(temperature(value, units))}°${units === "imperial" ? "F" : "C"}`;
  }
  if (layer === "rain") {
    return `${rainfall(value, units).toFixed(1)} ${units === "imperial" ? "in" : "mm"}`;
  }
  if (layer === "wind") {
    return `${Math.round(speed(value, units))} ${speedUnit(units)}`;
  }
  return `${Math.round(value)}%`;
}

function mapReadingColor(value: number, layer: MapLayer): string {
  if (layer === "temperature") {
    if (value < 23) return "#4b8fc9";
    if (value < 26) return "#50b5c2";
    if (value < 29) return "#73b96f";
    if (value < 32) return "#d8bc4e";
    if (value < 35) return "#e58a42";
    return "#d4524c";
  }
  if (layer === "rain") {
    if (value < 0.1) return "#7e9aaa";
    if (value < 1) return "#58a9dc";
    if (value < 3) return "#4eb7a2";
    if (value < 7) return "#85bd55";
    if (value < 12) return "#e0bd48";
    return "#df7044";
  }
  if (layer === "wind") {
    if (value < 10) return "#50a886";
    if (value < 20) return "#55b8c2";
    if (value < 30) return "#ddc44d";
    if (value < 45) return "#e38c43";
    return "#d4524c";
  }
  return value < 20 ? "#9cc9df" : value < 40 ? "#75aeca" : value < 60 ? "#6889a8" : value < 80 ? "#526983" : "#3e4f68";
}

function mapLegend(layer: MapLayer, units: Units): { low: string; high: string; source: string } {
  if (layer === "radar") return { low: "Light", high: "Heavy", source: "RainViewer radar · recent precipitation" };
  if (layer === "pagasa") return { low: "", high: "", source: "PAGASA / PANaHON · its external map has its own layer menu and timeline" };
  if (isExternalMapLayer(layer)) {
    const source = mapLayers.find((item) => item.value === layer)?.label ?? "External provider";
    return { low: "", high: "", source: `${source} · location focus from app` };
  }
  if (isEmbeddedProviderMap(layer)) {
    const source = mapLayers.find((item) => item.value === layer)?.label ?? "Embedded provider";
    return { low: "", high: "", source: `${source} · provider-hosted map` };
  }
  if (layer === "temperature") {
    const unit = units === "imperial" ? "F" : "C";
    return { low: `Cool · ${Math.round(temperature(20, units))}°${unit}`, high: `Warm · ${Math.round(temperature(36, units))}°${unit}`, source: "Open-Meteo · current model values" };
  }
  if (layer === "rain") {
    const unit = units === "imperial" ? "in" : "mm";
    return { low: `0 ${unit}`, high: `${rainfall(12, units).toFixed(1)} ${unit}`, source: "Open-Meteo · next 3-hour total" };
  }
  if (layer === "wind") {
    return { low: `0 ${speedUnit(units)}`, high: `${Math.round(speed(45, units))} ${speedUnit(units)}`, source: "Open-Meteo · current model values" };
  }
  return { low: "0% · Clearer", high: "100% · Cloudier", source: "Open-Meteo · current model values" };
}

async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  return apiRequest<T>(url, options);
}

function TermsAgreementGate({ user, theme, terms, termsLoading, termsError, statusLoading, statusError,
  accepting, onRetry, onAccept, onSignOut }: {
  user: User;
  theme: "light" | "dark";
  terms: TermsDocument | null;
  termsLoading: boolean;
  termsError: string;
  statusLoading: boolean;
  statusError: string;
  accepting: boolean;
  onRetry: () => void;
  onAccept: () => Promise<boolean>;
  onSignOut: () => void;
}) {
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const termsAvailable = Boolean(terms && terms.version > 0);
  const error = termsError || statusError;

  return (
    <div className={`app-shell theme-${theme} terms-gate-shell`}>
      <header className="topbar terms-gate-topbar">
        <div className="brand"><Brand administration={user.role === "admin"} /></div>
        <div className="terms-gate-account">
          <span>{user.email}</span>
          <button className="text-button signout-button" onClick={onSignOut}>Sign out</button>
        </div>
      </header>
      <main className="terms-gate-main">
        <section className="panel terms-gate-card" aria-labelledby="terms-gate-heading">
          <div className="eyebrow">ACCOUNT REQUIREMENT</div>
          <h1 id="terms-gate-heading">Terms and Conditions of Use</h1>
          <p>Review the current terms to continue to your {user.role === "admin" ? "administrator" : "farmer"} workspace.</p>
          {terms && <div className="terms-version-label">Current version {terms.version}</div>}
          {termsLoading || statusLoading ? (
            <div className="loading-panel terms-gate-loading" role="status">
              <div className="loading-orbit" /><strong>{termsLoading ? "Loading current terms" : "Checking your agreement"}</strong>
            </div>
          ) : terms ? (
            <div className="terms-document-scroll" role="region" aria-label="Terms and Conditions" tabIndex={0}>
              <TermsContent content={terms.content} />
            </div>
          ) : null}
          {error && <div className="form-error" role="alert">{error}</div>}
          {error && <button className="outline-button terms-retry-button" onClick={onRetry}>Try again</button>}
          <button className="primary-button full-width terms-agree-button" disabled={!termsAvailable || termsLoading ||
            statusLoading || Boolean(error) || accepting} onClick={() => setConfirmationOpen(true)}>
            I agree to the Terms and Conditions
          </button>
        </section>
      </main>
      {confirmationOpen && (
        <div className="modal-backdrop">
          <section className="auth-modal terms-confirmation-modal" role="dialog" aria-modal="true"
            aria-labelledby="terms-confirmation-heading">
            <div className="eyebrow">CONFIRM YOUR AGREEMENT</div>
            <h2 id="terms-confirmation-heading">Do you accept these Terms and Conditions?</h2>
            <p>Your agreement to version {terms?.version} will be recorded for this account. You must accept again if the terms are updated.</p>
            {statusError && <div className="form-error" role="alert">{statusError}</div>}
            <div className="terms-confirmation-actions">
              <button type="button" className="outline-button" disabled={accepting}
                onClick={() => setConfirmationOpen(false)}>Review terms</button>
              <button type="button" className="primary-button" disabled={accepting}
                onClick={() => void onAccept().then((accepted) => {
                  if (accepted) setConfirmationOpen(false);
                })}>{accepting ? "Saving agreement…" : "Confirm and continue"}</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function weatherLabel(code: number, isDay = true): string {
  return getCondition(code, isDay).label;
}

function prettyTime(time: string, _timezone: string, options?: Intl.DateTimeFormatOptions): string {
  return formatWeatherTime(time, options);
}

function prettyDate(date: string): string {
  return toDateLabel(date, { weekday: "short", month: "short", day: "numeric" });
}

function DegreeDial({ value, unit, label }: { value: number; unit: string; label: string }) {
  const bounded = Math.max(0, Math.min(100, value));
  const dash = 151;
  const fill = dash * bounded / 100;
  return (
    <div className="dial-wrap" aria-label={`${label}: ${Math.round(value)} ${unit}`}>
      <svg viewBox="0 0 120 78" role="img" aria-hidden="true">
        <path d="M 12 68 A 48 48 0 0 1 108 68" className="dial-track" />
        <path d="M 12 68 A 48 48 0 0 1 108 68" className="dial-fill" strokeDasharray={`${fill} ${dash}`} />
        <line x1="60" y1="68" x2={60 + Math.cos(Math.PI * (1 - bounded / 100)) * 37}
          y2={68 - Math.sin(Math.PI * (1 - bounded / 100)) * 37} className="dial-needle" />
        <circle cx="60" cy="68" r="4" className="dial-dot" />
      </svg>
      <div className="dial-value">{Math.round(value)}<span>{unit}</span></div>
      <div className="dial-caption">{label}</div>
    </div>
  );
}

function MapCenter({ layer, place }: { layer: MapLayer; place: Place }) {
  const map = useMap();
  useEffect(() => {
    map.setView([place.latitude, place.longitude], MAP_ZOOM, { animate: true, duration: 0.8 });
  }, [map, layer, place.latitude, place.longitude]);
  return null;
}

function WeatherMap({ radarUrl, layer, points, units, place }: {
  radarUrl: string | null;
  layer: MapLayer;
  points: MapWeatherPoint[];
  units: Units;
  place: Place;
}) {
  if (layer === "pagasa") {
    const coordinates = `${place.latitude.toFixed(4)}°N, ${Math.abs(place.longitude).toFixed(4)}°E`;
    return (
      <div className="external-map-launch">
        <div className="eyebrow">OFFICIAL PHILIPPINE WEATHER MAP</div>
        <h2>PAGASA / PANaHON</h2>
        <p>Official nationwide radar mosaic, rainfall rate, and satellite layers, with an interactive time control. Selected location: <strong>{place.name}</strong> ({coordinates}).</p>
        <p>When the provider's map opens, navigate to the selected location above. The nationwide provider map does not accept a location from this app.</p>
        <div className="external-map-links">
          <a className="external-map-link" href="https://www.pagasa.dost.gov.ph/radar" target="_blank" rel="noopener noreferrer">
            Open PAGASA radar ↗
          </a>
          <a className="external-map-secondary" href="https://panahon.gov.ph/?trg=iframe&amp;req=radar.rain-rate" target="_blank" rel="noopener noreferrer">
            Open PANaHON map ↗
          </a>
        </div>
        <small>The map opens on the official provider's site. Observations may have gaps or errors; follow PAGASA alerts for safety.</small>
      </div>
    );
  }
  const externalMap = externalMapForPlace(layer, place);
  if (externalMap?.embedUrl) {
    return (
      <div className="provider-map-container">
        <div className="provider-map-frame">
          <iframe
            title={`${externalMap.label} weather map focused on ${place.name}`}
            src={externalMap.embedUrl}
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
        <div className="provider-map-attribution">
          <span>{layer === "meteoblue"
            ? `Map centered at farm coordinates ${place.latitude.toFixed(6)}, ${place.longitude.toFixed(6)} · Map and data by ${externalMap.label}.`
            : `Map and data by ${externalMap.label}.`}</span>
          <a href={externalMap.externalUrl} target="_blank" rel="noopener noreferrer">Open full map ↗</a>
        </div>
      </div>
    );
  }
  if (externalMap?.externalUrl) {
    return (
      <div className="external-map-launch">
        <div className="eyebrow">PROVIDER MAP · OPENS SEPARATELY</div>
        <h2>{externalMap.title}</h2>
        <p>{externalMap.description}</p>
        <p>This provider's map cannot be displayed reliably inside this app. Open the map focused on {place.name} on the provider's site.</p>
        <div className="external-map-links">
          <a className="external-map-link" href={externalMap.externalUrl} target="_blank" rel="noopener noreferrer">
            Open {externalMap.label} map ↗
          </a>
        </div>
        <small>Weather data and map layers are provided by {externalMap.label}. Follow PAGASA advisories for official warnings.</small>
      </div>
    );
  }
  return (
    <div className="map-frame">
      <MapContainer center={[place.latitude, place.longitude]} zoom={MAP_ZOOM} scrollWheelZoom>
        <MapCenter layer={layer} place={place} />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {layer === "radar" && radarUrl && <TileLayer key={radarUrl} attribution='Weather radar &copy; <a href="https://www.rainviewer.com/">RainViewer</a>'
          url={radarUrl} opacity={0.78} maxNativeZoom={6} />}
        {layer !== "radar" && points.map((point) => {
          const value = mapReading(point, layer);
          if (value === null) return null;
          const color = mapReadingColor(value, layer);
          return (
            <CircleMarker key={point.place.name} center={[point.place.latitude, point.place.longitude]} radius={11}
              pathOptions={{ color, weight: 1, opacity: 0.85, fillColor: color, fillOpacity: 0.68 }}>
              <LeafletTooltip sticky>{point.place.name}: {mapReadingLabel(value, layer, units)}</LeafletTooltip>
            </CircleMarker>
          );
        })}
        <CircleMarker center={[place.latitude, place.longitude]} radius={14}
          pathOptions={{ color: "#fff", weight: 3, opacity: 1, fillColor: "#e8783d", fillOpacity: 0 }}>
          <LeafletTooltip sticky>Selected location: {place.name}</LeafletTooltip>
        </CircleMarker>
      </MapContainer>
    </div>
  );
}

function App() {
  const [place, setPlace] = useState<Place>(initialPlace);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [loading, setLoading] = useState(true);
  const [weatherError, setWeatherError] = useState("");
  const [seasonalWeather, setSeasonalWeather] = useState<SeasonalWeatherData | null>(null);
  const [seasonalLoading, setSeasonalLoading] = useState(false);
  const [seasonalError, setSeasonalError] = useState("");
  const [seasonalRetry, setSeasonalRetry] = useState(0);
  const [manualSeasonalForecast, setManualSeasonalForecast] = useState<ManualSeasonalForecast | null>(null);
  const [manualForecastLoading, setManualForecastLoading] = useState(false);
  const [manualForecastError, setManualForecastError] = useState("");
  const [historicalClimate, setHistoricalClimate] = useState<HistoricalClimateData | null>(null);
  const [historicalClimateLoading, setHistoricalClimateLoading] = useState(false);
  const [historicalClimateError, setHistoricalClimateError] = useState("");
  const [historicalClimateRetry, setHistoricalClimateRetry] = useState(0);
  const [adminDataSection, setAdminDataSection] = useState<
    "seasonal-outlook" | "weather-calculations" | "crops" | null
  >(null);
  const historicalClimateCache = useRef(new Map<string, HistoricalClimateData>());
  const [view, setView] = useState<View>("today");
  const [seasonalEstimateSource, setSeasonalEstimateSource] = usePreferences<SeasonalEstimateSource>(
    "mw-seasonal-estimate-source",
    "open-meteo",
  );
  const [user, setUser] = useState<User | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [terms, setTerms] = useState<TermsDocument | null>(null);
  const [termsLoading, setTermsLoading] = useState(true);
  const [termsError, setTermsError] = useState("");
  const [termsStatus, setTermsStatus] = useState<TermsAcceptanceStatus | null>(null);
  const [termsStatusLoading, setTermsStatusLoading] = useState(false);
  const [termsStatusError, setTermsStatusError] = useState("");
  const [termsAccepting, setTermsAccepting] = useState(false);
  const [passwordResetToken, setPasswordResetToken] = useState(() => new URLSearchParams(window.location.search).get("resetToken") || "");
  const [passwordResetChallenge, setPasswordResetChallenge] = useState<{
    challengeId: string;
    email: string;
  } | null>(null);
  const [passwordResetCode, setPasswordResetCode] = useState("");
  const [authOpen, setAuthOpen] = useState(() => new URLSearchParams(window.location.search).has("resetToken"));
  const [authMode, setAuthMode] = useState<"login" | "forgot" | "reset">(() =>
    new URLSearchParams(window.location.search).has("resetToken") ? "reset" : "login");
  const [authError, setAuthError] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const refreshTerms = useCallback(async () => {
    setTermsLoading(true);
    setTermsError("");
    try {
      const current = await api<TermsDocument>("/api/terms");
      setTerms(current);
      return true;
    } catch (error) {
      setTerms(null);
      setTermsError(error instanceof Error ? error.message : "Terms and Conditions could not be loaded.");
      return false;
    } finally {
      setTermsLoading(false);
    }
  }, []);
  const refreshTermsStatus = useCallback(async () => {
    if (!user) return;
    setTermsStatusLoading(true);
    setTermsStatusError("");
    try {
      const status = await api<TermsAcceptanceStatus>("/api/user/terms-status");
      setTermsStatus(status);
    } catch (error) {
      setTermsStatus(null);
      setTermsStatusError(error instanceof Error ? error.message : "Your agreement status could not be checked.");
    } finally {
      setTermsStatusLoading(false);
    }
  }, [user?.id]);
  useEffect(() => {
    document.title = "AniTaya Claveria";
    let favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!favicon) {
      favicon = document.createElement("link");
      favicon.rel = "icon";
      document.head.appendChild(favicon);
    }
    favicon.type = "image/png";
    favicon.href = aniTayaLogo;
  }, []);
  const [units, setUnits] = usePreferences<Units>("mw-units", "metric");
  const [windMode, setWindMode] = usePreferences<"cardinal" | "degrees">("mw-wind-mode", "cardinal");
  const [theme, setTheme] = usePreferences<"light" | "dark">("mw-theme", "light");
  const [textSize, setTextSize] = usePreferences<TextSize>("mw-text-size", "normal");
  const [language, setLanguage] = usePreferences<AppLanguage>("mw-language", "en");
  const activeTextSize: TextSize = textSize in textSizeScales ? textSize : "normal";
  const activeLanguage: AppLanguage = language === "ceb" ? "ceb" : "en";
  const t = (text: string) => translate(text, activeLanguage);
  useEffect(() => {
    document.documentElement.style.setProperty(
      "--app-text-scale",
      String(textSizeScales[activeTextSize]),
    );
    document.documentElement.lang = activeLanguage;
  }, [activeLanguage, activeTextSize]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [adminNewsReadState, setAdminNewsReadState] = useState<{ readerKey: string; noticeId: string | null } | null>(null);
  const [dismissedBroadcastState, setDismissedBroadcastState] = useState<{ readerKey: string; noticeId: string | null } | null>(null);
  const [farmerSidebarAlertData, setFarmerSidebarAlertData] = useState<FarmerSidebarAlertData | null>(null);
  const [barangays, setBarangays] = useState<Place[]>(claveriaBarangays);
  const selectedClimateBarangay = user?.farmerProfile?.barangay?.trim() || place.name;
  const retryHistoricalClimate = useCallback(() => {
    historicalClimateCache.current.delete(selectedClimateBarangay);
    setHistoricalClimate(null);
    setHistoricalClimateRetry((value) => value + 1);
  }, [selectedClimateBarangay]);
  const selectedClimateBarangayInfo = barangays.find((barangay) =>
    barangay.name.trim().toLocaleLowerCase() === selectedClimateBarangay.toLocaleLowerCase());
  const historicalClimateAvailable = selectedClimateBarangayInfo?.historicalClimateAvailable === true;
  const [crops, setCrops] = useState<CropGuide[]>([]);
  const [enabledMapLayers, setEnabledMapLayers] = useState<MapLayer[]>(mapLayers.map((layer) => layer.value));
  const [radarUrl, setRadarUrl] = useState<string | null>(null);
  const [mapLayer, setMapLayer] = usePreferences<MapLayer>("mw-map-layer", "radar");
  const mapPageRef = useRef<HTMLDivElement>(null);
  const [mapFullscreen, setMapFullscreen] = useState(false);
  const [mapFullscreenError, setMapFullscreenError] = useState("");
  const [visibleSidebarItems, setVisibleSidebarItems] = usePreferences<View[]>("mw-visible-sidebar-items", defaultSidebarItems);
  const sidebarItemsMigrationDone = useRef(false);
  const adminNewsReaderKey = user?.id ?? "guest";
  const adminNewsReadStorageKey = `mw-admin-news-last-read:${adminNewsReaderKey}`;
  const dismissedBroadcastStorageKey = `mw-dismissed-admin-broadcast:${adminNewsReaderKey}`;

  useEffect(() => {
    if (sidebarItemsMigrationDone.current) return;
    sidebarItemsMigrationDone.current = true;
    try {
      const updatedSidebarItems = visibleSidebarItems.filter((item) =>
        item !== "seasonal" && item !== "analysis" && item !== "farmer-benefits");
      let changed = updatedSidebarItems.length !== visibleSidebarItems.length;
      if (updatedSidebarItems.length === 0) {
        updatedSidebarItems.push("today");
        changed = true;
      }
      const mainMigrationKey = "mw-farmer-main-sidebar-v1";
      if (localStorage.getItem(mainMigrationKey) !== "true") {
        if (!updatedSidebarItems.includes("farmer-main")) {
          updatedSidebarItems.unshift("farmer-main");
          changed = true;
        }
        localStorage.setItem(mainMigrationKey, "true");
      }
      const calendarMigrationKey = "mw-crop-calendar-sidebar-v1";
      if (localStorage.getItem(calendarMigrationKey) !== "true") {
        if (!updatedSidebarItems.includes("farmer-calendar")) {
          updatedSidebarItems.push("farmer-calendar");
          changed = true;
        }
        localStorage.setItem(calendarMigrationKey, "true");
      }
      const notificationsMigrationKey = "mw-farmer-notifications-sidebar-v1";
      if (localStorage.getItem(notificationsMigrationKey) !== "true") {
        if (!updatedSidebarItems.includes("farmer-notifications")) {
          updatedSidebarItems.push("farmer-notifications");
          changed = true;
        }
        localStorage.setItem(notificationsMigrationKey, "true");
      }
      if (changed) setVisibleSidebarItems(updatedSidebarItems);
    } catch (error) {
      console.warn("Could not add new Farmer Workspace items to saved sidebar preferences.", error);
    }
  }, [visibleSidebarItems, setVisibleSidebarItems]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("resetToken")) return;
    url.searchParams.delete("resetToken");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);
  const [mapPoints, setMapPoints] = useState<MapWeatherPoint[]>([]);
  const [mapDataLoading, setMapDataLoading] = useState(false);
  const [mapDataError, setMapDataError] = useState("");
  const refreshSystemConfig = useCallback(async () => {
    const config = await api<{ barangays: Place[]; crops: CropGuide[]; mapLayers: MapLayer[] }>("/api/config");
    setBarangays(config.barangays);
    setCrops(config.crops);
    setEnabledMapLayers(config.mapLayers);
  }, []);
  const refreshManualSeasonalForecast = useCallback(async () => {
    setManualForecastLoading(true);
    setManualForecastError("");
    try {
      const result = await api<{ forecast: ManualSeasonalForecastJson }>("/api/seasonal-estimate/manual");
      setManualSeasonalForecast(normalizeManualSeasonalForecast(result.forecast));
    } catch (error) {
      setManualSeasonalForecast(null);
      setManualForecastError(error instanceof Error ? error.message : "The active manual seasonal forecast could not be loaded.");
    } finally {
      setManualForecastLoading(false);
    }
  }, []);
  useEffect(() => {
    const isAdminForecastTool = user?.role === "admin" &&
      (adminDataSection === "seasonal-outlook" || adminDataSection === "weather-calculations");
    const shouldLoadManualForecast = isAdminForecastTool ||
      (seasonalEstimateSource === "pagasa-manual" && view === "seasonal");
    if (shouldLoadManualForecast) void refreshManualSeasonalForecast();
  }, [adminDataSection, refreshManualSeasonalForecast, seasonalEstimateSource, user?.role, view]);
  useEffect(() => {
    const shouldLoadForDailyCalendar = view === "daily";
    const isAdminClimateSection = user?.role === "admin" &&
      (adminDataSection === "seasonal-outlook" || adminDataSection === "weather-calculations");
    const shouldLoadForClimateViews =
      (view === "seasonal" && seasonalEstimateSource === "barangay-history") ||
      view === "farmer-crops" || isAdminClimateSection;
    if (!shouldLoadForDailyCalendar && !shouldLoadForClimateViews) return;
    let active = true;
    setHistoricalClimateError("");
    if (!historicalClimateAvailable) {
      historicalClimateCache.current.delete(selectedClimateBarangay);
      setHistoricalClimate(null);
      if (!shouldLoadForDailyCalendar) {
        setHistoricalClimateError(`No historical climate dataset is available for ${selectedClimateBarangay}.`);
      }
      setHistoricalClimateLoading(false);
      return () => { active = false; };
    }
    const cachedClimate = historicalClimateCache.current.get(selectedClimateBarangay);
    if (cachedClimate) {
      setHistoricalClimate(cachedClimate);
      setHistoricalClimateLoading(false);
      return () => { active = false; };
    }
    setHistoricalClimate(null);
    setHistoricalClimateLoading(true);
    void api<HistoricalClimateData>(
      `/api/seasonal-estimate/historical?barangay=${encodeURIComponent(selectedClimateBarangay)}`,
    ).then((climate) => {
      if (active) {
        historicalClimateCache.current.set(selectedClimateBarangay, climate);
        setHistoricalClimate(climate);
      }
    }).catch((error: unknown) => {
      if (active) {
        historicalClimateCache.current.delete(selectedClimateBarangay);
        setHistoricalClimate(null);
        setHistoricalClimateError(error instanceof Error
          ? error.message
          : "The historical climate baseline could not be loaded.");
      }
    }).finally(() => {
      if (active) setHistoricalClimateLoading(false);
    });
    return () => { active = false; };
  }, [adminDataSection, historicalClimateAvailable, historicalClimateRetry, seasonalEstimateSource, selectedClimateBarangay, user?.role, view]);
  useEffect(() => {
    const isAdminSeasonalSection = user?.role === "admin" && adminDataSection === "seasonal-outlook";
    if (seasonalEstimateSource !== "pagasa-manual" || (view !== "seasonal" && !isAdminSeasonalSection)) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshManualSeasonalForecast();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const interval = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [adminDataSection, refreshManualSeasonalForecast, seasonalEstimateSource, user?.role, view]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setMapFullscreen(document.fullscreenElement === mapPageRef.current);
      setMapFullscreenError("");
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  async function toggleMapFullscreen() {
    const element = mapPageRef.current;
    if (!element) return;
    setMapFullscreenError("");
    try {
      if (document.fullscreenElement === element) await document.exitFullscreen();
      else if (element.requestFullscreen) await element.requestFullscreen();
      else setMapFullscreenError("Fullscreen is not supported by this browser.");
    } catch (error) {
      console.error("Could not change weather map fullscreen state.", error);
      setMapFullscreenError("Fullscreen could not be changed. Check your browser permissions.");
    }
  }

  useEffect(() => {
    if (sessionLoading || user?.role === "admin") return;
    void refreshSystemConfig().catch((error: Error) => console.error("Could not load system configuration.", error));
  }, [refreshSystemConfig, sessionLoading, user?.role]);

  useEffect(() => {
    if (!user || user.role === "admin") return;
    const profilePlace = farmPlaceFromProfile(user.farmerProfile, barangays) || initialPlace;
    setPlace((current) =>
      current.latitude === profilePlace.latitude && current.longitude === profilePlace.longitude
        ? current
        : profilePlace);
  }, [
    barangays,
    user?.id,
    user?.role,
    user?.farmerProfile?.barangay,
    user?.farmerProfile?.farmPin?.latitude,
    user?.farmerProfile?.farmPin?.longitude,
  ]);

  useEffect(() => {
    if (sessionLoading || user?.role === "admin" || view !== "farmer-crops") return;
    const refreshCropConfig = () => {
      void refreshSystemConfig().catch((error: Error) => console.error("Could not refresh crop configuration.", error));
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshCropConfig();
    };
    refreshCropConfig();
    const interval = window.setInterval(refreshCropConfig, 60_000);
    window.addEventListener("focus", refreshCropConfig);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshCropConfig);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refreshSystemConfig, sessionLoading, user?.role, view]);

  useEffect(() => {
    if (enabledMapLayers.length && !enabledMapLayers.includes(mapLayer)) setMapLayer(enabledMapLayers[0]);
  }, [enabledMapLayers, mapLayer, setMapLayer]);

  const refreshWeather = useCallback(async () => {
    setWeatherError("");
    try {
      const result = await fetchWeather(place);
      setWeather(result);
    } catch (error) {
      setWeatherError(error instanceof Error ? error.message : "Weather data could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [place]);

  useEffect(() => {
    if (sessionLoading || user?.role === "admin") {
      setLoading(false);
      setWeather(null);
      return;
    }
    setLoading(true);
    setWeather(null);
    void refreshWeather();
    const timer = window.setInterval(() => void refreshWeather(), 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [refreshWeather, sessionLoading, user?.role]);

  useEffect(() => {
    let active = true;
    void api<{ user: User | null }>("/api/auth/me").then(({ user: current }) => {
      if (!active || !current || current.role !== "admin") return;
      setUser(current);
      setView("today");
    }).catch((error: Error) => {
      if (!error.message.includes("sign in")) console.error("Could not restore account session.", error);
    }).finally(() => {
      if (active) setSessionLoading(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    void refreshTerms();
  }, [refreshTerms]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      setTermsStatus(null);
      setTermsStatusError("");
      setTermsStatusLoading(false);
      return;
    }
    if (termsLoading || !terms) return;
    void refreshTermsStatus();
  }, [refreshTermsStatus, sessionLoading, terms?.version, termsLoading, user?.id]);

  useEffect(() => {
    if (sessionLoading) return;
    let active = true;
    const refreshNotices = async () => {
      try {
        const { notices: current } = await api<{ notices: Notice[] }>("/api/notices");
        if (active) setNotices(current);
      } catch (error) {
        if (active) console.error("Could not load weather notices.", error);
      }
    };
    void refreshNotices();
    const timer = window.setInterval(() => void refreshNotices(), 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sessionLoading]);

  useEffect(() => {
    try {
      setAdminNewsReadState({
        readerKey: adminNewsReaderKey,
        noticeId: localStorage.getItem(adminNewsReadStorageKey),
      });
    } catch (error) {
      console.warn("Could not read Admin News notification state.", error);
      setAdminNewsReadState({ readerKey: adminNewsReaderKey, noticeId: null });
    }
  }, [adminNewsReadStorageKey, adminNewsReaderKey]);

  useEffect(() => {
    try {
      setDismissedBroadcastState({
        readerKey: adminNewsReaderKey,
        noticeId: localStorage.getItem(dismissedBroadcastStorageKey),
      });
    } catch (error) {
      console.warn("Could not read dismissed admin broadcast state.", error);
      setDismissedBroadcastState({ readerKey: adminNewsReaderKey, noticeId: null });
    }
  }, [dismissedBroadcastStorageKey, adminNewsReaderKey]);

  useEffect(() => {
    if (sessionLoading || !user || user.role === "admin" || !termsStatus?.accepted ||
      termsStatus.version !== terms?.version) {
      setFarmerSidebarAlertData(null);
      return;
    }
    let active = true;
    const refreshSidebarAlerts = async () => {
      try {
        const result = await api<FarmerSidebarAlertData>("/api/user/sidebar-alerts");
        if (active) setFarmerSidebarAlertData(result);
      } catch (error) {
        if (active) console.error("Could not load farmer sidebar alerts.", error);
      }
    };
    void refreshSidebarAlerts();
    const timer = window.setInterval(() => void refreshSidebarAlerts(), 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sessionLoading, terms?.version, termsStatus?.accepted, termsStatus?.version, user?.id, user?.role, view]);

  useEffect(() => {
    if (sessionLoading || user?.role === "admin") return;
    let active = true;
    const refreshRadar = async () => {
      try {
        const response = await fetch(`${networkConfig.providers.rainViewer}/public/weather-maps.json`);
        if (!response.ok) throw new Error(`Radar service returned ${response.status}.`);
        const data = await response.json() as { host: string; radar?: { past?: { path: string }[] } };
        const pastFrames = data.radar?.past || [];
        const latestFrame = pastFrames[pastFrames.length - 1];
        if (!latestFrame || !data.host) throw new Error("No recent radar frame is available.");
        if (active) {
          setRadarUrl(`${data.host}${latestFrame.path}/256/{z}/{x}/{y}/2/1_1.png`);
        }
      } catch (error) {
        console.warn("Radar overlay unavailable.", error);
        if (active) setRadarUrl(null);
      }
    };
    void refreshRadar();
    const timer = window.setInterval(() => void refreshRadar(), 10 * 60 * 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [sessionLoading, user?.role]);

  const refreshMapWeather = useCallback(async () => {
    setMapDataLoading(true);
    setMapDataError("");
    try {
      setMapPoints(await fetchMapWeather(barangays));
    } catch (error) {
      setMapDataError(error instanceof Error ? error.message : "Regional weather map data is unavailable.");
    } finally {
      setMapDataLoading(false);
    }
  }, [barangays]);

  const needsForecastMapData = mapLayer !== "radar" && !isExternalMapLayer(mapLayer) && !isEmbeddedProviderMap(mapLayer);
  useEffect(() => {
    if (view !== "map" || !needsForecastMapData) return;
    void refreshMapWeather();
    const timer = window.setInterval(() => void refreshMapWeather(), 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [view, needsForecastMapData, refreshMapWeather]);

  useEffect(() => {
    const isAdminForecastView = user?.role === "admin" &&
      (adminDataSection === "seasonal-outlook" || adminDataSection === "crops");
    if (!isAdminForecastView && view !== "seasonal" && view !== "farmer-main" && view !== "farmer-crops" && view !== "farmer-calendar") return;
    if (seasonalEstimateSource === "barangay-history" &&
        view !== "farmer-main" && view !== "farmer-calendar" && !isAdminForecastView) return;
    if (seasonalEstimateSource === "pagasa-manual" && (view === "seasonal" || isAdminForecastView)) return;
    let active = true;
    const refresh = async () => {
      setSeasonalLoading(true);
      setSeasonalError("");
      setSeasonalWeather(null);
      try {
        const result = await fetchSeasonalWeather(place);
        if (active) setSeasonalWeather(result);
      } catch (error) {
        if (active) setSeasonalError(error instanceof Error ? error.message : "Seasonal forecast data could not be loaded.");
      } finally {
        if (active) setSeasonalLoading(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 24 * 60 * 60 * 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [adminDataSection, view, place, seasonalRetry, seasonalEstimateSource, user?.role]);

  const current = weather?.current;
  const daily = weather?.daily;
  const cropDailyForecast = useMemo<CropDailyForecastDay[]>(() => daily
    ? daily.time.map((date, index) => ({
      date,
      precipitationMm: daily.precipitation_sum[index],
      rainChance: daily.precipitation_probability_max[index],
    }))
    : [], [daily]);
  const hourlyRows = useMemo(() => {
    if (!weather) return [];
    const now = parseWeatherTime(weather.current.time).getTime();
    const firstFutureIndex = weather.hourly.time.findIndex((time) => parseWeatherTime(time).getTime() >= now);
    const firstIndex = Math.max(0, firstFutureIndex - 1);
    return weather.hourly.time.map((time, index) => ({ time, index, stamp: parseWeatherTime(time).getTime() }))
      .filter(({ index }) => index >= firstIndex)
      .slice(0, 24)
      .map(({ time, index }) => ({
        time,
        label: prettyTime(time, weather.timezone),
        temperature: weather.hourly.temperature_2m[index] === null ? null : temperature(weather.hourly.temperature_2m[index], units),
        feelsLike: weather.hourly.apparent_temperature[index] === null ? null : temperature(weather.hourly.apparent_temperature[index], units),
        rainChance: weather.hourly.precipitation_probability[index],
        precipitation: weather.hourly.precipitation[index] === null ? null : rainfall(weather.hourly.precipitation[index], units),
        condition: weather.hourly.weather_code[index],
        wind: weather.hourly.wind_speed_10m[index] === null ? null : speed(weather.hourly.wind_speed_10m[index], units),
        windDirection: weather.hourly.wind_direction_10m[index],
        humidity: weather.hourly.relative_humidity_2m[index],
      }))
      .filter((row): row is HourRow => row.temperature !== null && row.feelsLike !== null && row.condition !== null);
  }, [weather, units]);

  const forecast = useMemo(() => {
    if (!daily) return [];
    return daily.time.flatMap((date, index) => {
      const condition = daily.weather_code[index];
      const high = daily.temperature_2m_max[index];
      const low = daily.temperature_2m_min[index];
      if (condition === null || high === null || low === null) return [];
      return [{
        date,
        index,
        condition,
        high,
        low,
        rainChance: daily.precipitation_probability_max[index],
        precipitation: daily.precipitation_sum[index],
        wind: daily.wind_speed_10m_max[index],
        windDirection: daily.wind_direction_10m_dominant[index],
        sunrise: daily.sunrise[index],
        sunset: daily.sunset[index],
        uv: daily.uv_index_max[index],
      }];
    });
  }, [daily]);

  const weatherIcon = current ? getCondition(current.weather_code, current.is_day === 1).icon : "☁";

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    setAuthMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await api<{ user: User }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: form.get("email"),
          password: form.get("password"),
        }),
      });
      if (result.user.role !== "admin") {
        throw new Error("Administrator access is restricted to authorized accounts.");
      }
      setUser(result.user);
      setView("today");
      setAuthOpen(false);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Could not sign in.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function submitForgotPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (passwordResetChallenge) {
      setAuthBusy(true);
      setAuthError("");
      setAuthMessage("");
      try {
        const result = await api<{ resetToken: string }>("/api/auth/forgot-password/verify", {
          method: "POST",
          body: JSON.stringify({
            challengeId: passwordResetChallenge.challengeId,
            code: passwordResetCode,
          }),
        });
        setPasswordResetToken(result.resetToken);
        setPasswordResetChallenge(null);
        setPasswordResetCode("");
        setAuthMode("reset");
        setAuthMessage("Your email was verified. Choose a new password.");
      } catch (error) {
        setAuthError(error instanceof Error ? error.message : "Could not verify the reset code.");
      } finally {
        setAuthBusy(false);
      }
      return;
    }
    setAuthBusy(true);
    setAuthError("");
    setAuthMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await api<{
        message: string;
        verificationRequired?: boolean;
        challengeId?: string;
        email?: string;
      }>("/api/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email: form.get("email") }),
      });
      if (result.verificationRequired && result.challengeId && result.email) {
        setPasswordResetChallenge({ challengeId: result.challengeId, email: result.email });
        setAuthMessage(`We sent a 6-digit verification code to ${result.email}.`);
        return;
      }
      setAuthMessage(result.message);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Could not request a password reset.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function resendPasswordResetCode() {
    if (!passwordResetChallenge) return;
    setAuthBusy(true);
    setAuthError("");
    setAuthMessage("");
    try {
      const result = await api<{ message: string }>("/api/auth/forgot-password/resend", {
        method: "POST",
        body: JSON.stringify({ challengeId: passwordResetChallenge.challengeId }),
      });
      setAuthMessage(result.message);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Could not resend the verification code.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function submitResetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    setAuthMessage("");
    const form = new FormData(event.currentTarget);
    const password = form.get("password");
    if (password !== form.get("confirmPassword")) {
      setAuthError("Passwords do not match.");
      setAuthBusy(false);
      return;
    }
    try {
      const result = await api<{ message: string }>("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token: passwordResetToken, password }),
      });
      setPasswordResetToken("");
      setUser(null);
      setView("today");
      setAuthMode("login");
      setAuthMessage(result.message);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Could not reset the password.");
    } finally {
      setAuthBusy(false);
    }
  }

  const authPanel = (
    <section className="auth-modal auth-page-card" aria-labelledby="auth-title">
      {authOpen && user && <button className="modal-close" onClick={() => setAuthOpen(false)} aria-label="Close">×</button>}
      <div className="auth-mark">☀</div>
      <h2 id="auth-title">
        {authMode === "login" ? "Administrator sign in"
          : authMode === "forgot" ? passwordResetChallenge ? "Verify your email" : "Forgot password?"
            : "Reset your password"}
      </h2>
      <p>{authMode === "forgot" ? passwordResetChallenge
          ? `Enter the 6-digit code sent to ${passwordResetChallenge.email}. It expires in 10 minutes.`
          : "Enter your account email and we’ll send a verification code." :
          authMode === "reset" ? "Choose a new password for your account." :
            "Sign in with the administrator account provided by your system administrator."}</p>
      <form onSubmit={(event) => void (
        authMode === "forgot" ? submitForgotPassword(event) :
          authMode === "reset" ? submitResetPassword(event) : submitAuth(event)
      )}>
        {authMode !== "reset" && !(authMode === "forgot" && passwordResetChallenge) && (
          <label>Email address<input name="email" type="email" autoComplete="email"
            placeholder="e.g. admin@example.com"
            required maxLength={254} /></label>
        )}
        {authMode === "forgot" && passwordResetChallenge && (
          <label>Verification code<input name="passwordResetCode" type="text" inputMode="numeric"
            autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} minLength={6}
            placeholder="Enter 6-digit code" required value={passwordResetCode}
            onChange={(event) => setPasswordResetCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
        )}
        {authMode !== "forgot" && (
          <label>{authMode === "reset" ? "New password" : "Password"}
            <span className="password-input-wrap">
              <input name="password" type={showAuthPassword ? "text" : "password"}
                autoComplete={authMode === "login" ? "current-password" : "new-password"}
                placeholder={authMode === "login" ? "Enter your password" : "At least 12 characters"}
                minLength={12} maxLength={128} required />
              <button type="button" className="password-toggle" aria-label={showAuthPassword ? "Hide password" : "Show password"}
                aria-pressed={showAuthPassword} onClick={() => setShowAuthPassword((visible) => !visible)}>
                {showAuthPassword ? "Hide" : "Show"}
              </button>
            </span>
          </label>
        )}
        {authMode === "reset" && (
          <label>Confirm new password
            <span className="password-input-wrap">
              <input name="confirmPassword" type={showAuthPassword ? "text" : "password"} autoComplete="new-password"
                minLength={12} maxLength={128} required />
              <button type="button" className="password-toggle" aria-label={showAuthPassword ? "Hide password" : "Show password"}
                aria-pressed={showAuthPassword} onClick={() => setShowAuthPassword((visible) => !visible)}>
                {showAuthPassword ? "Hide" : "Show"}
              </button>
            </span>
          </label>
        )}
        {authMode === "login" && (
          <button className="auth-forgot-link" type="button" onClick={() => {
            setAuthMode("forgot");
            setAuthError("");
            setAuthMessage("");
          }}>Forgot password?</button>
        )}
        {authError && <div className="form-error" role="alert">{authError}</div>}
        {authMessage && <div className="inline-message" role="status">{authMessage}</div>}
        <button className="primary-button full-width" type="submit" disabled={authBusy}>
          {authBusy ? "Please wait…" : authMode === "login" ? "Sign in" :
            authMode === "forgot" ? passwordResetChallenge ? "Verify code" : "Send verification code" : "Reset password"}
        </button>
        {authMode === "forgot" && passwordResetChallenge && (
          <div className="verification-actions">
            <button type="button" disabled={authBusy} onClick={() => void resendPasswordResetCode()}>Resend code</button>
            <button type="button" disabled={authBusy} onClick={() => {
              setPasswordResetChallenge(null);
              setPasswordResetCode("");
              setAuthError("");
              setAuthMessage("");
            }}>Use a different email</button>
          </div>
        )}
      </form>
      <div className="auth-switch">
        {authMode === "login" ? (
          <span>Administrator accounts are managed by your system administrator.</span>
        ) : (
          <button type="button" onClick={() => {
            setAuthMode("login");
            setAuthError("");
            setAuthMessage("");
          }}>Back to sign in</button>
        )}
      </div>
    </section>
  );

  async function signOut() {
    try {
      await api("/api/auth/logout", { method: "POST" });
      setUser(null);
      setPlace(initialPlace);
      setView("today");
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not sign out.");
    }
  }

  async function retryTermsAgreement() {
    if (await refreshTerms()) await refreshTermsStatus();
  }

  async function acceptCurrentTerms(): Promise<boolean> {
    if (!terms) return false;
    setTermsAccepting(true);
    setTermsStatusError("");
    try {
      const result = await api<{ accepted: true; version: number; acceptedAt: string }>("/api/user/terms-acceptance", {
        method: "POST",
        body: JSON.stringify({ version: terms.version }),
      });
      setTermsStatus({
        version: result.version,
        acceptedVersion: result.version,
        accepted: true,
        acceptedAt: result.acceptedAt,
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Your agreement could not be saved.";
      setTermsStatusError(message);
      if (message.includes("Terms and Conditions have changed")) await retryTermsAgreement();
      return false;
    } finally {
      setTermsAccepting(false);
    }
  }

  async function persistRole(id: string, role: "user" | "admin") {
    await api(`/api/admin/users/${encodeURIComponent(id)}/role`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    });
  }

  const loadAdmin = useCallback(async () => {
    const [userResult, noticeResult, summaryResult, benefitsResult, profileEditResult, barangayResult, cropResult, manualForecastResult, reportResult, mapResult] = await Promise.all([
      api<{ users: User[] }>("/api/admin/users"),
      api<{ notices: Notice[] }>("/api/admin/notices"),
      api<{ users: { total: number; admins: number }; notices: { total: number; active: number } }>("/api/admin/summary"),
      api<{
        requests: AdminBenefitRequest[];
        options: AdminBenefitOption[];
        accounts: AdminBenefitAccount[];
      }>("/api/admin/benefits"),
      api<{ requests: AdminFarmerProfileEditRequest[]; history: AdminFarmerProfileHistory[] }>("/api/admin/farmer-profile-edit-requests"),
      api<{ barangays: AdminBarangay[] }>("/api/admin/barangays"),
      api<{ crops: AdminCrop[] }>("/api/admin/crops"),
      api<{ forecasts: AdminManualSeasonalForecast[] }>("/api/admin/manual-seasonal-forecasts"),
      api<{ reports: AdminReport[] }>("/api/admin/reports"),
      api<{ layers: AdminMapLayer[] }>("/api/admin/map-layers"),
    ]);
    return {
      users: userResult.users,
      notices: noticeResult.notices,
      summary: summaryResult,
      benefitRequests: benefitsResult.requests,
      benefitOptions: benefitsResult.options,
      benefitAccounts: benefitsResult.accounts,
      profileEditRequests: profileEditResult.requests,
      profileHistory: profileEditResult.history,
      barangays: barangayResult.barangays,
      crops: cropResult.crops,
      manualSeasonalForecasts: manualForecastResult.forecasts,
      reports: reportResult.reports,
      mapLayers: mapResult.layers,
    };
  }, []);
  const loadAdminSection = useCallback(async (sections: AdminDataKey[]): Promise<Partial<AdminData>> => {
    const results = await Promise.all([...new Set(sections)].map(async (section): Promise<Partial<AdminData>> => {
      switch (section) {
        case "users": {
          const [users, summary] = await Promise.all([
            api<{ users: User[] }>("/api/admin/users"),
            api<AdminData["summary"]>("/api/admin/summary"),
          ]);
          return { users: users.users, summary };
        }
        case "notices": {
          const [notices, summary] = await Promise.all([
            api<{ notices: Notice[] }>("/api/admin/notices"),
            api<AdminData["summary"]>("/api/admin/summary"),
          ]);
          return { notices: notices.notices, summary };
        }
        case "benefits": {
          const result = await api<{
            requests: AdminBenefitRequest[];
            options: AdminBenefitOption[];
            accounts: AdminBenefitAccount[];
          }>("/api/admin/benefits");
          return {
            benefitRequests: result.requests,
            benefitOptions: result.options,
            benefitAccounts: result.accounts,
          };
        }
        case "profileEdits": {
          const result = await api<{
            requests: AdminFarmerProfileEditRequest[];
            history: AdminFarmerProfileHistory[];
          }>("/api/admin/farmer-profile-edit-requests");
          return { profileEditRequests: result.requests, profileHistory: result.history };
        }
        case "barangays": {
          const result = await api<{ barangays: AdminBarangay[] }>("/api/admin/barangays");
          return { barangays: result.barangays };
        }
        case "crops": {
          const result = await api<{ crops: AdminCrop[] }>("/api/admin/crops");
          return { crops: result.crops };
        }
        case "manualSeasonalForecasts": {
          const result = await api<{ forecasts: AdminManualSeasonalForecast[] }>(
            "/api/admin/manual-seasonal-forecasts",
          );
          return { manualSeasonalForecasts: result.forecasts };
        }
        case "reports": {
          const result = await api<{ reports: AdminReport[] }>("/api/admin/reports");
          return { reports: result.reports };
        }
        case "mapLayers": {
          const result = await api<{ layers: AdminMapLayer[] }>("/api/admin/map-layers");
          return { mapLayers: result.layers };
        }
      }
    }));
    return Object.assign({}, ...results);
  }, []);

  const changeView = (next: View) => {
    setView(next);
  };

  const visibleSidebarSet = new Set(visibleSidebarItems);
  const visibleNavItems = navItems.filter((item) => visibleSidebarSet.has(item.key));
  const visibleFarmerViews = farmerViews.filter((item) => visibleSidebarSet.has(item.key));
  const isFarmerView = farmerViews.some((item) => item.key === view);
  const latestAdminNews = notices.reduce<Notice | null>((latest, notice) =>
    !latest || notice.createdAt > latest.createdAt ? notice : latest, null);
  const latestAdminNewsUnread = Boolean(latestAdminNews) &&
    (adminNewsReadState?.readerKey !== adminNewsReaderKey || adminNewsReadState.noticeId !== latestAdminNews?.id);
  const visibleBroadcastNotices = notices.filter((notice) =>
    notice.broadcast && (dismissedBroadcastState?.readerKey !== adminNewsReaderKey ||
      dismissedBroadcastState.noticeId !== notice.id));
  const markAdminNewsAsRead = useCallback((noticeId: string) => {
    setAdminNewsReadState({ readerKey: adminNewsReaderKey, noticeId });
    try {
      localStorage.setItem(adminNewsReadStorageKey, noticeId);
    } catch (error) {
      console.warn("Could not save Admin News notification state.", error);
    }
  }, [adminNewsReadStorageKey, adminNewsReaderKey]);

  const dismissAdminBroadcast = useCallback((noticeId: string) => {
    setDismissedBroadcastState({ readerKey: adminNewsReaderKey, noticeId });
    try {
      localStorage.setItem(dismissedBroadcastStorageKey, noticeId);
    } catch (error) {
      console.warn("Could not save dismissed admin broadcast state.", error);
    }
  }, [dismissedBroadcastStorageKey, adminNewsReaderKey]);

  useEffect(() => {
    if (user?.role !== "admin" && view === "farmer-notifications" && latestAdminNews && latestAdminNewsUnread) {
      markAdminNewsAsRead(latestAdminNews.id);
    }
  }, [view, latestAdminNews?.id, latestAdminNewsUnread, markAdminNewsAsRead, user?.role]);

  const sidebarAlertColor = (key: View): SidebarAlertColor | null => {
    if (key === "farmer-profile") {
      if (farmerSidebarAlertData?.profileEditStatus === "rejected") return "red";
      if (farmerSidebarAlertData?.profileEditStatus === "approved") return "yellow";
    }
    if (key === "farmer-benefits") {
      if (farmerSidebarAlertData?.benefitStatus === "rejected") return "red";
      if (farmerSidebarAlertData?.benefitStatus === "approved" ||
          farmerSidebarAlertData?.benefitStatus === "fulfilled" ||
          farmerSidebarAlertData?.hasBenefitAdminMessage) return "yellow";
    }
    if (key === "farmer-reports") {
      if (farmerSidebarAlertData?.diseaseReportStatus === "hidden") return "red";
      if (farmerSidebarAlertData?.diseaseReportStatus === "published") return "yellow";
    }
    if (key === "farmer-notifications") {
      if (!latestAdminNews || !latestAdminNewsUnread) return null;
      if (latestAdminNews.severity === "warning") return "red";
      if (latestAdminNews.severity === "watch") return "yellow";
      return "blue";
    }
    return null;
  };
  const sidebarAlertTitle = (key: View, color: SidebarAlertColor): string => {
    if (key === "farmer-profile") return color === "red" ? "Profile edit request denied" : "Profile edit request approved";
    if (key === "farmer-benefits") return color === "red" ? "Subscription request denied" : "Subscription request has an admin update";
    if (key === "farmer-reports") return color === "red" ? "Disease report not approved" : "Disease report approved";
    if (key === "farmer-notifications") return `New Admin News: ${latestAdminNews?.title ?? "new notice"}`;
    if (color === "red") return "Admin warning";
    if (color === "yellow") return "Admin watch";
    return "Admin information";
  };
  const farmerProfileAlertColor = sidebarAlertColor("farmer-profile");
  const farmerProfileAlertTitle = farmerProfileAlertColor
    ? sidebarAlertTitle("farmer-profile", farmerProfileAlertColor)
    : undefined;

  if (sessionLoading) {
    return (
      <div className={`app-shell theme-${theme}`}>
        <header className="topbar">
          <div className="brand"><Brand /></div>
        </header>
        <main className="main-content"><div className="loading-panel"><div className="loading-orbit" /><strong>Loading your workspace</strong></div></main>
      </div>
    );
  }

  if (!user) {
    return (
      <div className={`app-shell theme-${theme} auth-page-shell`}>
        <header className="auth-page-header">
          <div className="auth-page-brand-group">
            <a className="auth-page-back" href="/" aria-label="Back to landing page">
              <span aria-hidden="true">←</span> Back
            </a>
            <div className="brand"><Brand /></div>
          </div>
          <span className="auth-page-label">Administrator access</span>
        </header>
        <main className="auth-page-main">
          <section className="auth-page-intro" aria-labelledby="auth-page-heading">
            <div className="eyebrow">ANITAYA CLAVERIA</div>
            <h1 id="auth-page-heading">Administrator dashboard</h1>
            <p>Sign in with an authorized administrator account to manage the AniTaya website.</p>
            <div className="auth-page-location"><span aria-hidden="true">⌖</span> Claveria, Misamis Oriental</div>
          </section>
          {authPanel}
        </main>
        <footer className="auth-page-footer">Administrator accounts are provisioned separately.</footer>
      </div>
    );
  }

  if (termsLoading || termsStatusLoading || termsError || termsStatusError ||
    !terms || !termsStatus?.accepted || termsStatus.version !== terms.version) {
    return <TermsAgreementGate user={user} theme={theme} terms={terms} termsLoading={termsLoading}
      termsError={termsError} statusLoading={termsStatusLoading} statusError={termsStatusError}
      accepting={termsAccepting} onRetry={() => void retryTermsAgreement()} onAccept={acceptCurrentTerms}
      onSignOut={() => void signOut()} />;
  }

  if (user?.role === "admin") {
    const adminCropLoading = seasonalLoading || historicalClimateLoading;
    const adminCropError = combineSeasonalAndHistoricalClimate(seasonalWeather, historicalClimate)
      ? ""
      : seasonalError || historicalClimateError;
    return (
      <div className={`app-shell theme-${theme}`}>
        <header className="topbar admin-topbar">
          <div className="brand"><Brand administration /></div>
          <div className="topbar-right">
            <div className="account-actions">
              <span className="account-pill"><span className="avatar">{user.email.slice(0, 1).toUpperCase()}</span><span className="account-name">{user.email}</span></span>
              <button className="text-button signout-button" onClick={() => void signOut()}>Sign out</button>
            </div>
          </div>
        </header>
        <div className="app-content admin-app-content">
          <main className="main-content">
            <AdminDashboard api={api} isExternalMapLayer={isExternalMapLayer} mapLayers={mapLayers} mapLegend={mapLegend}
              loadAdmin={loadAdmin} loadAdminSection={loadAdminSection}
              persistRole={persistRole} refreshSystemConfig={refreshSystemConfig}
              terms={terms} refreshTerms={refreshTerms}
              userEmail={user.email} theme={theme} setTheme={setTheme}
              onAdminDataSectionChange={setAdminDataSection}
              renderWeatherCalculations={<WeatherCalculations api={api} barangays={barangays}
                initialClimate={historicalClimate} manualForecast={manualSeasonalForecast} />}
              renderWeatherTool={(tool) => tool === "seasonal"
                ? <SeasonalForecastView place={place} data={seasonalWeather} loading={seasonalLoading}
                  error={seasonalError} retry={() => setSeasonalRetry((value) => value + 1)} units={units}
                  estimateSource={seasonalEstimateSource} onEstimateSourceChange={setSeasonalEstimateSource}
                  manualForecast={manualSeasonalForecast} manualForecastLoading={manualForecastLoading}
                  manualForecastError={manualForecastError} retryManualForecast={() => void refreshManualSeasonalForecast()}
                  historicalClimate={historicalClimate} historicalClimateLoading={historicalClimateLoading}
                  historicalClimateError={historicalClimateError}
                  retryHistoricalClimate={retryHistoricalClimate}
                  historicalClimateAvailable={historicalClimateAvailable} />
                : tool === "analysis"
                  ? <AnalysisView place={place} weather={weather} units={units} windMode={windMode} />
                  : tool === "hourly"
                    ? <HourlyDetailsTable rows={hourlyRows} weather={weather} units={units}
                      windMode={windMode} language={activeLanguage} />
                    : historicalClimate
                      ? <HistoricalClimateOutlook climate={historicalClimate} units={units} />
                      : <div className="loading-panel"><strong>Historical climate data unavailable</strong>
                        <span>{historicalClimateError || "Load the selected barangay's historical dataset to view it here."}</span></div>}
              renderCropModelDetails={<CropSustainability data={seasonalWeather} loading={adminCropLoading}
                error={adminCropError}
                retry={() => {
                  setSeasonalRetry((value) => value + 1);
                  retryHistoricalClimate();
                }}
                units={units} language={activeLanguage} crops={crops} dailyForecast={cropDailyForecast}
                preferredCropName={user.farmerProfile?.preferredCrops[0] ?? null}
                onSelectCrop={() => undefined} historicalClimate={historicalClimate}
                presentation="admin-details" />} />
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className={`app-shell theme-${theme} ${view === "map" ? "map-page-shell" : ""}`}>
      <header className="topbar">
        <a href="#" className="brand" onClick={(event) => { event.preventDefault(); changeView("today"); }}>
          <Brand />
        </a>
        <div className="topbar-right">
          <div className="freshness"><span className="live-dot" />{t("Live forecast data")}</div>
        </div>
      </header>

      <div className={`app-content ${view === "map" ? "map-page-content" : ""}`}>
        <aside className="sidebar">
          {visibleFarmerViews.length > 0 && (
            <>
              <div className="sidebar-section-label farmer-nav-label">{t("FARMER WORKSPACE")}</div>
              <nav className="side-nav farmer-side-nav" aria-label={t("Farmer workspace")}>
                {visibleFarmerViews.map((item) => {
                  const alertColor = sidebarAlertColor(item.key);
                  const alertTitle = alertColor ? sidebarAlertTitle(item.key, alertColor) : undefined;
                  return (
                    <button key={item.key} className={`nav-item ${view === item.key ? "active" : ""} ${alertColor ? `nav-alert-${alertColor}` : ""}`}
                      title={alertTitle}
                      aria-label={alertTitle ? `${item.label}: ${alertTitle}` : undefined}
                      onClick={() => changeView(item.key)}>
                      <span className="nav-icon">{item.icon}</span><span>{t(item.label)}</span>
                      {alertColor && <span className="nav-alert-indicator" aria-hidden="true" />}
                    </button>
                  );
                })}
              </nav>
            </>
          )}
          {visibleNavItems.length > 0 && (
            <>
              <div className="sidebar-section-label weather-nav-label">{t("WEATHER")}</div>
              <nav className="side-nav" aria-label={t("Weather sections")}>
                {visibleNavItems.map((item) => (
                  <button key={item.key} className={`nav-item ${view === item.key ? "active" : ""}`}
                    onClick={() => changeView(item.key)}>
                    <span className="nav-icon">{item.icon}</span><span>{t(item.label)}</span>
                    {item.key === "map" && <span className="nav-live-dot" />}
                  </button>
                ))}
              </nav>
            </>
          )}
          <div className="sidebar-section-label settings-label">{t("PREFERENCES")}</div>
          <button className={`nav-item ${view === "information" ? "active" : ""}`} onClick={() => changeView("information")}>
            <span className="nav-icon">ⓘ</span><span>{t("Information")}</span>
          </button>
          <button className={`nav-item ${view === "settings" ? "active" : ""}`} onClick={() => changeView("settings")}>
            <span className="nav-icon">⚙</span><span>{t("Settings")}</span>
          </button>
          <button className={`nav-item ${view === "farmer-profile" ? "active" : ""} ${farmerProfileAlertColor ? `nav-alert-${farmerProfileAlertColor}` : ""}`}
            title={farmerProfileAlertTitle}
            aria-label={farmerProfileAlertTitle ? `Farmer Profile: ${farmerProfileAlertTitle}` : undefined}
            onClick={() => changeView("farmer-profile")}>
            <span className="nav-icon">♙</span><span>{t("Farmer Profile")}</span>
            {farmerProfileAlertColor && <span className="nav-alert-indicator" aria-hidden="true" />}
          </button>
        </aside>

        <main className={`main-content ${view === "map" ? "map-page-main" : ""}`}>
          {view !== "settings" && view !== "information" && view !== "farmer-profile" && !isFarmerView && (
            <>


            </>
          )}

          {view !== "map" && view !== "farmer-notifications" && view !== "farmer-profile" && visibleBroadcastNotices.length > 0 && (
            <section className="notice-stack" aria-label="Weather notices">
              {visibleBroadcastNotices.map((notice) => (
                <div key={notice.id} className={`weather-notice notice-${notice.severity}`}>
                  <span>{notice.severity === "warning" ? "⚠" : notice.severity === "watch" ? "◉" : "ⓘ"}</span>
                  <div><strong>{notice.title}</strong><p>{notice.body}</p></div>
                  <button type="button" className="notice-dismiss" aria-label={`Dismiss broadcast: ${notice.title}`}
                    title="Dismiss this broadcast" onClick={() => dismissAdminBroadcast(notice.id)}>×</button>
                </div>
              ))}
            </section>
          )}

          {weatherError && !isFarmerView && view !== "settings" && view !== "information" && view !== "farmer-profile" && view !== "seasonal" && view !== "map" && (
            <div className="error-banner" role="alert">
              <span>Weather update unavailable: {weatherError}</span>
              <button onClick={() => { setLoading(true); void refreshWeather(); }}>Try again</button>
            </div>
          )}

          {isFarmerView ? null : view === "settings" || view === "farmer-profile" ? (
            <SettingsView units={units} setUnits={setUnits} windMode={windMode} setWindMode={setWindMode}
              theme={theme} setTheme={setTheme} mapLayer={mapLayer} setMapLayer={setMapLayer}
              textSize={activeTextSize} setTextSize={setTextSize}
              language={activeLanguage} setLanguage={setLanguage}
              profileOnly={view === "farmer-profile"}
              enabledMapLayers={enabledMapLayers}
              experiences={sidebarExperiences} visibleSidebarItems={visibleSidebarItems}
              setVisibleSidebarItems={setVisibleSidebarItems} user={user} crops={crops}
              barangays={barangays.map((place) => place.name)}
              onSignOut={() => void signOut()}
              onRequireAuth={() => {
                setAuthError("");
                setAuthMessage("");
                setAuthMode("login");
                setAuthOpen(true);
              }}
              onProfileSaved={(farmerProfile) => {
                setUser((current) => current ? { ...current, farmerProfile } : current);
                setPlace(farmPlaceFromProfile(farmerProfile, barangays) || initialPlace);
              }} />
          ) : view === "information" ? (
            <InformationView terms={terms} />
          ) : view === "seasonal" ? (
            <SeasonalForecastView place={place} data={seasonalWeather} loading={seasonalLoading}
              error={seasonalError} retry={() => setSeasonalRetry((value) => value + 1)} units={units}
              estimateSource={seasonalEstimateSource} onEstimateSourceChange={setSeasonalEstimateSource}
              manualForecast={manualSeasonalForecast} manualForecastLoading={manualForecastLoading}
              manualForecastError={manualForecastError} retryManualForecast={() => void refreshManualSeasonalForecast()}
              historicalClimate={historicalClimate} historicalClimateLoading={historicalClimateLoading}
              historicalClimateError={historicalClimateError}
              retryHistoricalClimate={retryHistoricalClimate}
              historicalClimateAvailable={historicalClimateAvailable} />
          ) : loading && !weather ? (
            <div className="loading-panel"><div className="loading-orbit" /><strong>Loading live conditions</strong><span>Connecting to weather forecast data…</span></div>
          ) : view === "map" ? (
            <div className="map-page-view" ref={mapPageRef}>
              <MapView radarUrl={radarUrl} layer={mapLayer} setLayer={setMapLayer}
                points={mapPoints} loading={mapDataLoading} error={mapDataError} retry={() => void refreshMapWeather()}
                units={units} enabledMapLayers={enabledMapLayers} place={place} fullscreen={mapFullscreen}
                fullscreenError={mapFullscreenError} onToggleFullscreen={() => void toggleMapFullscreen()} />
            </div>
          ) : view === "analysis" ? (
            <AnalysisView place={place} weather={weather} units={units} windMode={windMode} />
          ) : view === "daily" ? (
            <DailyView forecast={forecast} shortTermDaily={daily ?? null}
              historicalClimate={historicalClimate} historicalClimateLoading={historicalClimateLoading}
              historicalClimateError={historicalClimateError}
              retryHistoricalClimate={retryHistoricalClimate}
              historicalClimateAvailable={historicalClimateAvailable}
              historicalClimateBarangay={selectedClimateBarangay}
              language={activeLanguage} units={units} />
          ) : (
            <TodayView place={place} weather={weather} forecast={forecast} hourlyRows={hourlyRows} units={units}
              windMode={windMode} weatherIcon={weatherIcon} language={activeLanguage}
              onShowMap={() => changeView("map")} />
          )}
        </main>
      </div>

      {authOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAuthOpen(false); }}
          role="dialog" aria-modal="true" aria-labelledby="auth-title">
          {authPanel}
        </div>
      )}

    </div>
  );
}

type ForecastDay = {
  date: string;
  index: number;
  condition: number;
  high: number;
  low: number;
  rainChance: number | null;
  precipitation: number | null;
  wind: number | null;
  windDirection: number | null;
  sunrise: string;
  sunset: string;
  uv: number | null;
};
type CalendarForecastDay = {
  date: string;
  condition: number | null;
  conditionLabel: string | null;
  typicalIcon: string | null;
  high: number | null;
  low: number | null;
  rainChance: number | null;
  precipitation: number | null;
  source: "forecast" | "historical";
};
type HourRow = {
  time: string;
  label: string;
  temperature: number;
  feelsLike: number;
  rainChance: number | null;
  precipitation: number | null;
  condition: number;
  wind: number | null;
  windDirection: number | null;
  humidity: number | null;
};

function TodayView({ place, weather, forecast, hourlyRows, units, windMode, weatherIcon, language, onShowMap }:
  { place: Place; weather: WeatherData | null; forecast: ForecastDay[]; hourlyRows: HourRow[]; units: Units;
    windMode: "cardinal" | "degrees"; weatherIcon: string; language: AppLanguage; onShowMap: () => void }) {
  const t = (text: string) => translate(text, language);
  if (!weather) return <EmptyWeather />;
  const current = weather.current;
  const today = forecast[0];
  const chartRows = hourlyRows.slice(0, 12);
  const rainValues = hourlyRows.slice(0, 6).map((row) => row.rainChance).filter((value): value is number => value !== null);
  const nextRain = rainValues.length ? Math.max(...rainValues) : null;
  return (
    <>
      <section className="hero-weather">
        <div className="hero-main">
          <div className="hero-heading">
            <div className="eyebrow">{prettyDate(today?.date ?? current.time.slice(0, 10))}</div>
            <h1>{t("Weather in")} {place.name}</h1>
          </div>
          <div className="hero-kicker"><span className="hero-sun">{weatherIcon}</span><span>{t(weatherLabel(current.weather_code, current.is_day === 1))}</span></div>
          <div className="hero-temperature">{formatTemperature(current.temperature_2m, units)}<span>{units === "imperial" ? "F" : "C"}</span></div>
          <div className="hero-feels">{t("Feels like")} {formatTemperature(current.apparent_temperature, units)}</div>
          <div className="hero-high-low">
            <span><i className="temp-up">↑</i> {formatTemperature(today?.high ?? current.temperature_2m, units)}</span>
            <span><i className="temp-down">↓</i> {formatTemperature(today?.low ?? current.temperature_2m, units)}</span>
          </div>
        </div>
        <div className="hero-divider" />
        <div className="hero-side">
          <div className="hero-side-heading">
            <span><span className="live-dot" /> {t("RIGHT NOW")}</span>
            <button className="hero-map-button" onClick={onShowMap}>{t("Open weather map")} <span>↗</span></button>
          </div>
          <div className="hero-side-grid">
            <Metric icon="◌" label={t("Humidity")} value={`${current.relative_humidity_2m}%`} />
            <Metric icon="➤" label={t("Wind")} value={`${Math.round(speed(current.wind_speed_10m, units))} ${speedUnit(units)}`}
              detail={cardinalOrDegrees(current.wind_direction_10m, windMode)} />
            <Metric icon="☂" label={t("Rain next 6h")} value={nextRain === null ? "—" : `${nextRain}%`} />
            <Metric icon="◉" label={t("Pressure")} value={`${units === "imperial" ? pressure(current.pressure_msl, units).toFixed(2) : Math.round(pressure(current.pressure_msl, units))} ${pressureUnit(units)}`} />
            <Metric icon="☁" label={t("Cloud cover")} value={`${current.cloud_cover}%`} />
            <Metric icon="◷" label={t("Updated")} value={prettyTime(current.time, weather.timezone)} />
            {today?.sunrise && <Metric icon="↗" label={t("Sunrise")} value={prettyTime(today.sunrise, weather.timezone)} />}
            {today?.sunset && <Metric icon="↘" label={t("Sunset")} value={prettyTime(today.sunset, weather.timezone)} />}
          </div>
        </div>
      </section>

      <div className="dashboard-grid">
        <section className="panel hourly-panel">
          <div className="panel-heading">
            <div><div className="eyebrow">{t("THE NEXT 12 HOURS")}</div><h2>{t("Hourly forecast")}</h2></div>
            <div className="chart-legend"><span /> {t("Temperature")}</div>
          </div>
          <div className="chart-container">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartRows} margin={{ top: 10, right: 12, bottom: 0, left: -18 }}>
                <CartesianGrid strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis yAxisId="temp" domain={["dataMin - 2", "dataMax + 2"]} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(value: number) => `${Math.round(value)}°`} />
                <YAxis yAxisId="rain" orientation="right" hide domain={[0, 100]} />
                <Tooltip content={<WeatherTooltip units={units} />} />
                <Bar yAxisId="rain" dataKey="rainChance" barSize={13} fill="var(--blue)" opacity={0.25} radius={[4, 4, 0, 0]} />
                <Line yAxisId="temp" type="monotone" dataKey="temperature" stroke="var(--orange)" strokeWidth={3}
                  dot={{ r: 3, fill: "var(--orange)", strokeWidth: 0 }} activeDot={{ r: 5 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="hour-strip">
            {chartRows.slice(0, 6).map((row, index) => (
              <div className="hour-chip" key={row.time}>
                <span>{index === 0 ? t("Now") : row.label}</span><strong>{getCondition(row.condition).icon}</strong>
                <b>{formatTemperature(row.temperature, units)}</b>
              </div>
            ))}
          </div>
        </section>

        <section className="panel day-panel">
          <div className="panel-heading">
            <div><div className="eyebrow">{t("A QUICK LOOK AHEAD")}</div><h2>{t("Daily forecast")}</h2></div>
            <span className="tiny-source">{t("Next 5 days")}</span>
          </div>
          <div className="compact-forecast">
            {forecast.slice(0, 5).map((day, index) => (
              <div className="compact-day" key={day.date}>
                <span className="compact-day-name">{index === 0 ? t("Today") : toDateLabel(day.date, { weekday: "short" })}</span>
                <span className="compact-condition">{getCondition(day.condition).icon}</span>
                <span className="rain-chance">{day.rainChance === null ? "—" : `${day.rainChance}%`}</span>
                <span className="compact-temps"><strong>{formatTemperature(day.high, units)}</strong><span>{formatTemperature(day.low, units)}</span></span>
              </div>
            ))}
          </div>
          <div className="panel-footnote">{t("Chance of precipitation · high / low")}</div>
        </section>
      </div>

    </>
  );
}

function Metric({ icon, label, value, detail }: { icon: string; label: string; value: string; detail?: string }) {
  return <div className="metric-item"><span className="metric-icon">{icon}</span><div>
    <span className="metric-label">{label}</span><strong>{value}{detail && <small> · {detail}</small>}</strong>
  </div></div>;
}

function WeatherTooltip({ active, payload, label, units }: {
  active?: boolean;
  payload?: { name?: string; value?: number }[];
  label?: string;
  units: Units;
}) {
  if (!active || !payload?.length) return null;
  const temp = payload.find((item) => item.name === "temperature")?.value;
  const rain = payload.find((item) => item.name === "rainChance")?.value;
  return <div className="chart-tooltip"><strong>{label}</strong>
    {typeof temp === "number" && <span>Temperature: {Math.round(temp)}{tempUnit(units)}</span>}
    {typeof rain === "number" && <span>Rain chance: {Math.round(rain)}%</span>}
  </div>;
}

function HourlyDetailsTable({ rows, weather, units, windMode, language }: {
  rows: HourRow[]; weather: WeatherData | null; units: Units; windMode: "cardinal" | "degrees"; language: AppLanguage;
}) {
  const t = (text: string) => translate(text, language);
  if (!weather) return <EmptyWeather />;
  return (
    <section className="panel full-panel table-panel">
        <div className="panel-heading"><div><div className="eyebrow">{t("DETAILED CONDITIONS")}</div><h2>{t("Hour by hour")}</h2></div></div>
        <div className="table-scroll"><table><thead><tr>
          <th>{t("Time")}</th><th>{t("Conditions")}</th><th>{t("Temp")}</th><th>{t("Feels like")}</th><th>{t("Rain chance")}</th><th>{t("Rain")}</th><th>{t("Humidity")}</th><th>{t("Wind")}</th>
        </tr></thead><tbody>
          {rows.map((row, index) => (
            <tr key={row.time}><td>{index === 0 ? t("Now") : row.label}</td>
              <td><span className="table-condition">{getCondition(row.condition).icon} {t(weatherLabel(row.condition))}</span></td>
              <td className="strong-cell">{formatTemperature(row.temperature, units)}</td>
              <td>{formatTemperature(row.feelsLike, units)}</td>
              <td><span className="rain-cell">{row.rainChance === null ? "—" : `${row.rainChance}%`}</span></td>
              <td>{row.precipitation === null ? "—" : `${row.precipitation.toFixed(1)} ${units === "imperial" ? "in" : "mm"}`}</td>
              <td>{row.humidity === null ? "—" : `${row.humidity}%`}</td>
              <td>{row.wind === null ? "—" : `${Math.round(row.wind)} ${speedUnit(units)}`}
                {row.windDirection !== null && ` ${cardinalOrDegrees(row.windDirection, windMode)}`}</td>
            </tr>
          ))}
        </tbody></table></div>
        <p className="table-note">{t("Forecast values are supplied by the selected numerical weather model. Local observations may differ.")}</p>
    </section>
  );
}

function DailyView({ forecast, shortTermDaily, historicalClimate, historicalClimateLoading,
  historicalClimateError, retryHistoricalClimate, historicalClimateAvailable,
  historicalClimateBarangay, language, units }: {
  forecast: ForecastDay[];
  shortTermDaily: WeatherData["daily"] | null;
  historicalClimate: HistoricalClimateData | null;
  historicalClimateLoading: boolean;
  historicalClimateError: string;
  retryHistoricalClimate: () => void;
  historicalClimateAvailable: boolean;
  historicalClimateBarangay: string;
  language: AppLanguage;
  units: Units;
}) {
  const t = (text: string) => translate(text, language);
  const shortTermDays: CalendarForecastDay[] = shortTermDaily
    ? shortTermDaily.time.map((date, index) => ({
      date,
      condition: shortTermDaily.weather_code[index] ?? null,
      conditionLabel: null,
      typicalIcon: null,
      high: shortTermDaily.temperature_2m_max[index] ?? null,
      low: shortTermDaily.temperature_2m_min[index] ?? null,
      rainChance: shortTermDaily.precipitation_probability_max[index] ?? null,
      precipitation: shortTermDaily.precipitation_sum[index] ?? null,
      source: "forecast",
    }))
    : forecast.map((day) => ({
      date: day.date,
      condition: day.condition,
      conditionLabel: null,
      typicalIcon: null,
      high: day.high,
      low: day.low,
      rainChance: day.rainChance,
      precipitation: day.precipitation,
      source: "forecast",
    }));
  const today = new Date();
  const startDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const start = new Date(`${startDate}T12:00:00Z`);
  const dailyNormalsByMonthDay = new Map(
    (historicalClimate?.dailyNormals ?? []).map((normal) => [
      `${String(normal.month).padStart(2, "0")}-${String(normal.day).padStart(2, "0")}`,
      normal,
    ]),
  );
  const conditionByIcon: Record<string, string> = {
    rain: "Rain",
    "partly-cloudy-day": "Partly cloudy",
    cloudy: "Cloudy",
    "clear-day": "Clear",
    wind: "Windy",
  };
  const historicalDays: CalendarForecastDay[] = historicalClimate
    ? Array.from({ length: 183 }, (_, offset): CalendarForecastDay | null => {
      const date = new Date(start.getTime() + offset * 24 * 60 * 60 * 1000);
      const dateKey = date.toISOString().slice(0, 10);
      const normal = dailyNormalsByMonthDay.get(dateKey.slice(5));
      if (!normal) return null;
      const typicalCondition = normal.typicalCondition?.trim() ||
        conditionByIcon[normal.typicalIcon ?? ""] ||
        (normal.averageWeatherCode === null
          ? null
          : weatherLabel(normal.averageWeatherCode));
      return {
        date: dateKey,
        condition: normal.averageWeatherCode,
        conditionLabel: typicalCondition ?? "Typical conditions unavailable",
        typicalIcon: normal.typicalIcon,
        high: normal.averageMaximumTemperatureC,
        low: normal.averageMinimumTemperatureC,
        rainChance: normal.wetDayChancePercent,
        precipitation: normal.averageRainfallMm,
        source: "historical",
      };
    }).filter((day): day is CalendarForecastDay => day !== null)
    : [];
  const shortTermByDate = new Map(shortTermDays.map((day) => [day.date, day]));
  const historicalByDate = new Map(historicalDays.map((day) => [day.date, day]));
  const calendarDates = [...new Set([...shortTermByDate.keys(), ...historicalByDate.keys()])]
    .sort()
    .slice(0, 183);
  const forecastByDate = new Map(calendarDates.map((date) => [
    date,
    shortTermByDate.get(date) || historicalByDate.get(date)!,
  ]));
  const hasHistoricalEstimate = historicalDays.length > 0;
  const calendarMonths = calendarDates.reduce<Array<{ key: string; dates: string[] }>>((months, date) => {
    const monthKey = date.slice(0, 7);
    const currentMonth = months[months.length - 1];
    if (currentMonth?.key === monthKey) currentMonth.dates.push(date);
    else months.push({ key: monthKey, dates: [date] });
    return months;
  }, []);
  const calendarRangeStart = calendarDates.length
    ? toDateLabel(calendarDates[0], { month: "long", day: "numeric" })
    : "";
  const calendarRangeEnd = calendarDates.length
    ? toDateLabel(calendarDates[calendarDates.length - 1], { month: "long", day: "numeric", year: "numeric" })
    : "";
  const weekdayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">{language === "ceb" ? "KAHIMTANG KADA ADLAW · MINDANAO" : "DAILY CONDITIONS · MINDANAO"}</div>
        <h1>{t("Weather calendar")}</h1></div></div>
      {historicalClimateAvailable && historicalClimateLoading && !historicalClimate && (
        <div className="loading-panel"><div className="loading-orbit" /><strong>{t("Loading historical daily estimates")}</strong>
          <span>Reading {historicalClimateBarangay}'s historical daily climate dataset…</span></div>
      )}
      {historicalClimateAvailable && historicalClimateError && !historicalClimate && (
        <div className="error-banner" role="alert"><span>{language === "ceb"
          ? `Walay magamit nga banabana sa kasaysayan kada adlaw: ${historicalClimateError}`
          : `Historical daily estimates unavailable: ${historicalClimateError}`}</span>
          <button type="button" onClick={retryHistoricalClimate}>{t("Try again")}</button></div>
      )}
      {!calendarDates.length ? <EmptyWeather /> : (
      <section className="panel weather-calendar">
        <div className="calendar-toolbar">
          <div><span className="calendar-toolbar-label">{hasHistoricalEstimate
            ? language === "ceb" ? "KALENDARYO SA KASAYSAYAN · 6 KA BULAN" : "SIX-MONTH HISTORICAL CALENDAR"
            : language === "ceb" ? "PANAGNA SA 16 KA ADLAW" : "16-DAY FORECAST"}</span>
            <strong>{calendarRangeStart} – {calendarRangeEnd}</strong></div>
        </div>
        {calendarMonths.map((month) => {
          const monthLeadingBlankCount = parseWeatherTime(`${month.dates[0]}T12:00`).getUTCDay();
          const monthTrailingBlankCount = (7 - ((monthLeadingBlankCount + month.dates.length) % 7)) % 7;
          return (
            <section className="calendar-month" key={month.key}
              aria-label={`${toDateLabel(`${month.key}-01`, { month: "long", year: "numeric" })} weather calendar`}>
              <h2 className="calendar-month-heading">{toDateLabel(`${month.key}-01`, { month: "long", year: "numeric" })}</h2>
              <div className="calendar-weekdays" aria-hidden="true">
                {weekdayLabels.map((label) => <div key={label}>{label}</div>)}
              </div>
              <div className="calendar-grid">
                {Array.from({ length: monthLeadingBlankCount }, (_, index) => <div className="calendar-cell calendar-cell-empty" key={`leading-${month.key}-${index}`} />)}
                {month.dates.map((date) => {
                  const day = forecastByDate.get(date);
                  const isToday = date === calendarDates[0];
                  const hasData = day && (day.condition !== null || day.high !== null ||
                    day.low !== null || day.precipitation !== null || day.rainChance !== null);
                  if (!hasData) {
                    return (
                      <div className="calendar-cell calendar-cell-unavailable" key={date}>
                        <div className="calendar-date"><strong>{parseWeatherTime(`${date}T12:00`).getUTCDate()}</strong></div>
                        <div className="calendar-unavailable-icon">·</div>
                        <span>{t("Unavailable")}</span>
                      </div>
                    );
                  }
                  const conditionLabel = day.source === "historical"
                    ? day.conditionLabel ?? "Typical conditions unavailable"
                    : day.condition === null ? "Conditions unavailable" : weatherLabel(day.condition);
                  const localizedConditionLabel = t(conditionLabel);
                  const weatherIcon = day.source === "historical" && day.typicalIcon === "wind"
                    ? "💨"
                    : getCondition(day.condition ?? -1).icon;
                  return (
                    <div className={`calendar-cell ${isToday ? "calendar-cell-today" : ""} ${day.source === "historical" ? "calendar-cell-historical" : ""}`}
                      key={date} title={day.source === "historical" ? "Historical daily climate estimate (2006–2025)" : "16-day forecast"}
                      aria-label={`${toDateLabel(date, { weekday: "long", month: "long", day: "numeric" })}${isToday ? language === "ceb" ? ", karon" : ", today" : ""}: ${day.source === "historical" ? language === "ceb" ? "banabana sa kasaysayan kada adlaw" : "historical daily estimate" : t("16-day forecast")}, ${localizedConditionLabel}, high ${day.high === null ? t("Unavailable") : formatTemperature(day.high, units)}, low ${day.low === null ? t("Unavailable") : formatTemperature(day.low, units)}, ${day.source === "historical"
                        ? `typical wet-day frequency ${day.rainChance === null ? "unavailable" : `${day.rainChance}%`}, average rainfall ${day.precipitation === null ? "unavailable" : `${rainfall(day.precipitation, units).toFixed(1)} ${rainUnit(units)}`}`
                        : `rain chance ${day.rainChance === null ? "unavailable" : `${day.rainChance}%`}`} `}>
                      <div className="calendar-date">
                        <strong>{parseWeatherTime(`${date}T12:00`).getUTCDate()}</strong>
                        {isToday && <span>{t("Today")}</span>}
                      </div>
                      <div className="calendar-condition" aria-hidden="true">
                        <span className="calendar-weather-icon">{weatherIcon}</span>
                        <span className="calendar-condition-label">{localizedConditionLabel}</span>
                      </div>
                      <div className="calendar-temperatures">
                        <strong>{day.high === null ? "—" : formatTemperature(day.high, units)}</strong>
                        <span>{day.low === null ? "—" : formatTemperature(day.low, units)}</span>
                      </div>
                      <div className="calendar-precipitation">
                        {day.source === "forecast"
                          ? language === "ceb"
                            ? `${day.rainChance === null ? "Tsansa sa ulan —" : `${day.rainChance}% tsansa`} · ${day.precipitation === null ? "—" : `${rainfall(day.precipitation, units).toFixed(1)} ${rainUnit(units)}`}`
                            : `${day.rainChance === null ? "Rain chance —" : `${day.rainChance}% chance`} · ${day.precipitation === null ? "—" : `${rainfall(day.precipitation, units).toFixed(1)} ${rainUnit(units)}`}`
                          : language === "ceb"
                            ? `${day.rainChance === null ? "Adlaw nga moulan —" : `${day.rainChance}% adlaw nga moulan`} · ${day.precipitation === null ? "—" : `${rainfall(day.precipitation, units).toFixed(1)} ${rainUnit(units)} kasagaran`}`
                            : `${day.rainChance === null ? "Wet days —" : `${day.rainChance}% wet days`} · ${day.precipitation === null ? "—" : `${rainfall(day.precipitation, units).toFixed(1)} ${rainUnit(units)} avg`}`}
                      </div>
                    </div>
                  );
                })}
                {Array.from({ length: monthTrailingBlankCount }, (_, index) => <div className="calendar-cell calendar-cell-empty" key={`trailing-${month.key}-${index}`} />)}
              </div>
            </section>
          );
        })}
      </section>
      )}
    </>
  );
}

function MapView({ radarUrl, layer, setLayer, points, loading, error, retry, units, enabledMapLayers, place,
  fullscreen, fullscreenError, onToggleFullscreen }: {
  radarUrl: string | null;
  layer: MapLayer;
  setLayer: (layer: MapLayer) => void;
  points: MapWeatherPoint[];
  loading: boolean;
  error: string;
  retry: () => void;
  units: Units;
  enabledMapLayers: MapLayer[];
  place: Place;
  fullscreen: boolean;
  fullscreenError: string;
  onToggleFullscreen: () => void;
}) {
  const selectedLayer = mapLayers.find((item) => item.value === layer) || mapLayers.find((item) => item.value === "radar")!;
  const legend = mapLegend(layer, units);
  const externalLayer = isExternalMapLayer(layer);
  const externalMap = externalMapForPlace(layer, place);
  const embeddedProviderMap = isEmbeddedProviderMap(layer);
  const forecastLayer = layer !== "radar" && !externalLayer && !embeddedProviderMap;
  const hasLiveData = layer === "radar" ? Boolean(radarUrl) : forecastLayer && points.length > 0;
  return (
    <>
      <div className="page-heading weather-map-heading"><div><div className="eyebrow">MISAMIS ORIENTAL · MINDANAO · PHILIPPINES</div>
        <h1>Weather map</h1></div>
        <span className="radar-badge">
          <span className={hasLiveData ? "live-dot" : "status-muted"} />
          {layer === "pagasa"
            ? "Official PAGASA map"
            : externalLayer
              ? "External weather map"
              : embeddedProviderMap
                ? "Embedded provider map"
                : layer === "radar"
                  ? (radarUrl ? "Rain radar available" : "Radar unavailable")
                  : (points.length ? "Live forecast maps" : "Forecast map")}
        </span>
      </div>
      <section className="weather-map-card panel">
        <div className="map-topline">
          <div><strong>{selectedLayer.title}</strong><span>{selectedLayer.description} Map focus: {place.name} ({place.latitude.toFixed(6)}, {place.longitude.toFixed(6)}).</span></div>
          <div className="map-topline-controls">
            <label className="map-layer-select">
              <span>Weather layer</span>
              <select aria-label="Weather map layer" value={layer} onChange={(event) => setLayer(event.target.value as MapLayer)}>
                <optgroup label="Internal · opens within the app">
                  {enabledMapLayers.filter((value) => !isExternalMapLayer(value)).map((value) => {
                    const item = mapLayers.find((candidate) => candidate.value === value);
                    return item && <option key={item.value} value={item.value}>{item.label}</option>;
                  })}
                </optgroup>
                <optgroup label="External · opens on provider site">
                  {enabledMapLayers.filter(isExternalMapLayer).map((value) => {
                    const item = mapLayers.find((candidate) => candidate.value === value);
                    return item && <option key={item.value} value={item.value}>{item.label}</option>;
                  })}
                </optgroup>
              </select>
            </label>
            <button type="button" className="map-fullscreen-button" onClick={onToggleFullscreen}
              aria-label={fullscreen ? "Minimize weather map" : "Maximize weather map"}
              title={fullscreen ? "Minimize map" : "Maximize map"}>
              <span aria-hidden="true">{fullscreen ? "⤢" : "⛶"}</span>
              {fullscreen ? "Minimize" : "Maximize"}
            </button>
          </div>
          {fullscreenError && <small className="map-fullscreen-error" role="alert">{fullscreenError}</small>}
        </div>
        <WeatherMap radarUrl={radarUrl} layer={layer} points={points} units={units} place={place} />
        {forecastLayer && loading && <div className="map-data-message" role="status">Loading live model data for map locations…</div>}
        {forecastLayer && error && <div className="map-data-message map-data-error" role="alert">
          {error} <button type="button" onClick={retry}>Try again</button>
        </div>}
        <div className="map-legend">
          {externalLayer || embeddedProviderMap ? <span className="map-legend-source">{legend.source}</span> : <>
            <span>{legend.low}</span><div className={`map-legend-scale map-legend-${layer}`} /><span>{legend.high}</span>
            <span className="map-legend-source">{legend.source}</span>
          </>}
        </div>
      </section>
      <div className="map-footnote">
        {externalLayer
          ? <>{layer === "pagasa"
            ? "The PAGASA / PANaHON map opens on the provider's site. "
            : externalMap?.embedUrl
              ? `The ${selectedLayer.label} map is embedded from the provider. `
              : `The ${selectedLayer.label} map opens on the provider's site. `}</>
          : embeddedProviderMap
            ? <>{layer === "cyclones"
              ? "Cyclone tracks and forecasts are third-party guidance, not official warnings. "
              : `The ${selectedLayer.label} map is embedded from the provider. `}</>
          : <>Colored points show model values at representative locations in Claveria's barangays, not measurements between them. Rain radar is provided by RainViewer; forecast layers use Open-Meteo data. </>}
        For official warnings, check <a href="https://www.pagasa.dost.gov.ph/" target="_blank" rel="noreferrer">PAGASA advisories ↗</a>.
      </div>
    </>
  );
}

function AnalysisView({ place, weather, units, windMode }: {
  place: Place; weather: WeatherData | null; units: Units; windMode: "cardinal" | "degrees";
}) {
  if (!weather) return <EmptyWeather />;
  const current = weather.current;
  const upcoming = weather.hourly.precipitation_probability.slice(0, 6)
    .filter((value): value is number => value !== null);
  const maxRain = upcoming.length ? Math.max(...upcoming) : null;
  const nextRainLabel = maxRain === null ? "Rain data unavailable" : maxRain >= 70 ? "Rain likely" : maxRain >= 40 ? "Rain possible" : "Low near-term rain signal";
  const nextRainDetail = maxRain === null
    ? "Precipitation probability is not available for the next six hours."
    : maxRain >= 70
    ? `The model indicates up to ${maxRain}% precipitation probability in the next six hours.`
    : maxRain >= 40
      ? `There is a moderate precipitation signal (up to ${maxRain}%) in the next six hours.`
      : `No strong precipitation signal (maximum ${maxRain}%) in the next six hours.`;
  const uv = weather.daily.uv_index_max[0] ?? null;
  const uvText = uv === null ? "Unavailable" : uv >= 8 ? "Very high" : uv >= 6 ? "High" : uv >= 3 ? "Moderate" : "Low";
  const wind = speed(current.wind_speed_10m, units);
  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">MODEL-BASED CONDITIONS</div>
        <h1>Weather analysis</h1><p>Plain-language signals for {place.name}, based on the latest forecast data.</p></div></div>
      <div className="analysis-cards">
        <section className="panel analysis-card rain-analysis">
          <div className="analysis-card-icon">☂</div><div className="eyebrow">PRECIPITATION · NEXT 6 HOURS</div>
          <h2>{nextRainLabel}</h2><p>{nextRainDetail}</p>
          <div className="analysis-meter"><i style={{ width: `${maxRain ?? 0}%` }} /></div><div className="meter-label"><span>0%</span><strong>Peak {maxRain === null ? "—" : `${maxRain}%`}</strong><span>100%</span></div>
        </section>
        <section className="panel analysis-card">
          <div className="analysis-card-icon">☀</div><div className="eyebrow">UV INDEX · TODAY</div>
          <h2>{uvText} {uv !== null && <span className="analysis-number">{uv.toFixed(1)}</span>}</h2>
          <p>{uv === null ? "The forecast provider has no UV index estimate for this date." : uv >= 6 ? "UV exposure can be strong around midday. Consider shade, protective clothing, and sunscreen." : "Check local conditions around midday; UV strength varies with cloud cover and location."}</p>
          {uv !== null && <DegreeDial value={Math.min(uv * 10, 100)} unit="" label="UV index" />}
        </section>
        <section className="panel analysis-card">
          <div className="analysis-card-icon">➤</div><div className="eyebrow">WIND · CURRENT</div>
          <h2>{wind.toFixed(0)} {speedUnit(units)}</h2>
          <p>Direction {cardinalOrDegrees(current.wind_direction_10m, windMode)} · From the forecast model's current conditions.</p>
          <DegreeDial value={Math.min(wind / 100 * 100, 100)} unit={speedUnit(units)} label="Wind speed" />
        </section>
        <section className="panel analysis-card">
          <div className="analysis-card-icon">◌</div><div className="eyebrow">HEAT & HUMIDITY</div>
          <h2>{current.relative_humidity_2m}% <span className="analysis-number">humidity</span></h2>
          <p>Air temperature {formatTemperature(current.temperature_2m, units)} · feels like {formatTemperature(current.apparent_temperature, units)}. Apparent temperature is a model estimate.</p>
          <div className="analysis-pair"><span>Cloud cover <strong>{current.cloud_cover}%</strong></span>
            <span>Pressure <strong>{units === "imperial" ? pressure(current.pressure_msl, units).toFixed(2) : Math.round(pressure(current.pressure_msl, units))} {pressureUnit(units)}</strong></span></div>
        </section>
      </div>
      <section className="panel analysis-hours">
        <div className="panel-heading"><div><div className="eyebrow">RAINFALL CHANCE</div><h2>Next 12 hours</h2></div></div>
        <div className="analysis-chart"><ResponsiveContainer width="100%" height="100%">
          <BarChart data={weather.hourly.time.slice(0, 12).map((time, index) => ({
            time: prettyTime(time, weather.timezone), chance: weather.hourly.precipitation_probability[index],
          }))}>
            <CartesianGrid strokeDasharray="3 5" vertical={false} />
            <XAxis dataKey="time" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
            <YAxis domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tickLine={false} axisLine={false} />
            <Tooltip formatter={(value) => [`${value}%`, "Precipitation chance"]} />
            <Bar dataKey="chance" fill="var(--blue)" radius={[5, 5, 0, 0]} />
          </BarChart>
        </ResponsiveContainer></div>
      </section>
    </>
  );
}

function seasonalAnomaly(value: number | null, kind: "temperature" | "rainfall", units: Units): string {
  if (value === null) return "—";
  const converted = kind === "temperature"
    ? (units === "imperial" ? value * 9 / 5 : value)
    : rainfall(value, units);
  const sign = converted > 0 ? "+" : converted < 0 ? "−" : "";
  const amount = Math.abs(converted).toFixed(1);
  const unit = kind === "temperature" ? (units === "imperial" ? "°F" : "°C") : (units === "imperial" ? "in" : "mm");
  return `${sign}${amount} ${unit}`;
}

function ManualSeasonalOutlook({ outlook }: { outlook: ManualSeasonalForecast }) {
  return (
    <>
      <section className="panel full-panel table-panel seasonal-table-panel manual-seasonal-panel">
        <div className="panel-heading"><div><div className="eyebrow">MANUAL PAGASA OUTLOOK</div><h2>{outlook.metadata.title}</h2></div></div>
        <p className="table-note">
          {outlook.metadata.study_area_and_forecast_period} · {outlook.metadata.historical_reference_and_pagasa_issue_date}
          {outlook.metadata.geographic_coverage ? ` · Coverage: ${outlook.metadata.geographic_coverage}` : ""}
        </p>
        <div className="table-scroll"><table className="seasonal-table manual-seasonal-table"><thead><tr>
          <th>Month</th><th>PAGASA forecast mean rainfall (mm)</th><th>Rainfall % of normal</th>
          <th>PAGASA classification</th><th>Geographic coverage</th><th>Additional guidance</th>
        </tr></thead><tbody>{outlook.months.map((month) => (
          <tr key={month.date}>
            <td className="strong-cell">{month.label}</td>
            <td>{month.forecastMeanRainfallMm === null ? "—" : month.forecastMeanRainfallMm.toFixed(1)}</td>
            <td>{month.rainfallPercentOfNormal === null ? "—" : `${month.rainfallPercentOfNormal.toFixed(1)}%`}</td>
            <td>{month.rainfallClassification ?? "—"}</td>
            <td>{outlook.metadata.geographic_coverage ?? "Not specified"}</td>
            <td>{month.interpretation ?? month.temperatureOutlook ?? "—"}</td>
          </tr>
        ))}</tbody></table></div>
        <div className="forecast-disclaimer manual-seasonal-disclaimer"><span>ⓘ</span><div>
          <strong>Province-level seasonal guidance, not a barangay or daily forecast</strong>
          <p>{outlook.metadata.notes.join(" ")} Compare these published values with each barangay's separately calculated historical rainfall average.</p>
        </div></div>
      </section>
      <details className="panel full-panel table-panel manual-seasonal-details">
        <summary>Agricultural interpretation, historical baseline, and methodology</summary>
        {outlook.interpretation.length > 0 && <div className="manual-seasonal-detail-section">
          <h2>Agricultural interpretation</h2>
          <dl>{outlook.interpretation.map((item) => (
            <div key={item.topic}><dt>{item.topic}</dt><dd>{item.details}</dd></div>
          ))}</dl>
        </div>}
        {outlook.historicalBaseline.length > 0 && <div className="manual-seasonal-detail-section">
          <h2>Historical six-month baseline</h2>
          <div className="table-scroll"><table className="seasonal-table"><thead><tr>
            <th>Month</th><th>Rainfall avg. (mm)</th><th>Temperature avg. (°C)</th><th>Daily min / max (°C)</th>
            <th>Dry days avg.</th><th>Years represented</th>
          </tr></thead><tbody>{outlook.historicalBaseline.map((month) => (
            <tr key={month.month}><td className="strong-cell">{month.month}</td><td>{month.rainfallMm.toFixed(1)}</td>
              <td>{month.temperatureC.toFixed(1)}</td><td>{month.minimumTemperatureC.toFixed(1)} / {month.maximumTemperatureC.toFixed(1)}</td>
              <td>{month.dryDays.toFixed(1)}</td><td>{month.yearsRepresented}</td></tr>
          ))}</tbody></table></div>
        </div>}
        <div className="manual-seasonal-detail-section">
          <h2>Methodology and limitations</h2>
          <dl>{outlook.methodology.map((item) => (
            <div key={item.topic}><dt>{item.topic}</dt><dd>{item.details}</dd></div>
          ))}</dl>
        </div>
      </details>
    </>
  );
}

function SeasonalForecastView({ place, data, loading, error, retry, units, estimateSource, onEstimateSourceChange,
  manualForecast, manualForecastLoading, manualForecastError, retryManualForecast, historicalClimate,
  historicalClimateLoading, historicalClimateError, retryHistoricalClimate, historicalClimateAvailable }: {
  place: Place;
  data: SeasonalWeatherData | null;
  loading: boolean;
  error: string;
  retry: () => void;
  units: Units;
  estimateSource: SeasonalEstimateSource;
  onEstimateSourceChange: (source: SeasonalEstimateSource) => void;
  manualForecast: ManualSeasonalForecast | null;
  manualForecastLoading: boolean;
  manualForecastError: string;
  retryManualForecast: () => void;
  historicalClimate: HistoricalClimateData | null;
  historicalClimateLoading: boolean;
  historicalClimateError: string;
  retryHistoricalClimate: () => void;
  historicalClimateAvailable: boolean;
}) {
  const rows = useMemo(() => {
    if (!data) return [];
    return data.monthly.time.map((date, index) => {
      const temperatureMean = data.monthly.temperature_2m_mean[index];
      const temperatureAnomaly = data.monthly.temperature_2m_anomaly[index];
      const precipitationMean = data.monthly.precipitation_mean[index];
      const precipitationAnomaly = data.monthly.precipitation_anomaly[index];
      return {
        date,
        label: toDateLabel(date, { month: "short", year: "2-digit" }),
        temperatureMean,
        temperatureAnomaly,
        temperatureNormal: temperatureMean !== null && temperatureAnomaly !== null
          ? temperatureMean - temperatureAnomaly
          : null,
        precipitationMean,
        precipitationAnomaly,
        precipitationNormal: precipitationMean !== null && precipitationAnomaly !== null
          ? Math.max(0, precipitationMean - precipitationAnomaly)
          : null,
      };
    });
  }, [data]);

  if (estimateSource === "barangay-history") {
    return (
      <>
        <div className="page-heading seasonal-page-heading">
          <div><div className="eyebrow">LONG-TERM CLIMATE HISTORY · CLAVERIA</div>
            <h1>Seasonal weather forecast</h1>
            <p>Historical monthly climate averages for {historicalClimate?.barangayName ?? place.name}; this is a climate reference, not a forecast.</p>
          </div>
          <div className="seasonal-page-actions">
            <SeasonalEstimateSelector value={estimateSource} onChange={onEstimateSourceChange}
              historicalClimateAvailable={historicalClimateAvailable} />
            <button className="outline-button" onClick={retryHistoricalClimate} disabled={historicalClimateLoading}>
              {historicalClimateLoading ? "Loading…" : "↻ Refresh history"}
            </button>
          </div>
        </div>
        {historicalClimateLoading && !historicalClimate
            ? <div className="loading-panel"><div className="loading-orbit" /><strong>Loading historical climate baseline</strong></div>
            : historicalClimateError && !historicalClimate
              ? <div className="error-banner" role="alert"><span>Historical climate data unavailable: {historicalClimateError}</span>
                <button onClick={retryHistoricalClimate}>Try again</button></div>
              : null}
      </>
    );
  }

  return (
    <>
      <div className="page-heading seasonal-page-heading">
        <div><div className="eyebrow">{estimateSource === "open-meteo" ? "LONG-RANGE MODEL GUIDANCE · CLAVERIA" : "MANUAL PAGASA GUIDANCE · CLAVERIA"}</div>
          <h1>Seasonal weather forecast</h1>
          <p>{estimateSource === "open-meteo"
            ? `Monthly temperature and rainfall outlook for ${place.name}, Misamis Oriental.`
            : manualForecast?.metadata.study_area_and_forecast_period ?? "Loading the active manual forecast."}</p>
        </div>
        <div className="seasonal-page-actions">
          <SeasonalEstimateSelector value={estimateSource} onChange={onEstimateSourceChange}
            historicalClimateAvailable={historicalClimateAvailable} />
          {estimateSource === "open-meteo" &&
            <button className="outline-button" onClick={retry} disabled={loading}>{loading ? "Updating…" : "↻ Refresh outlook"}</button>}
        </div>
      </div>
      {estimateSource === "pagasa-manual" ? (
        manualForecast ? <ManualSeasonalOutlook outlook={manualForecast} /> :
          manualForecastLoading
            ? <div className="loading-panel"><div className="loading-orbit" /><strong>Loading manual seasonal forecast</strong></div>
            : <div className="error-banner" role="alert"><span>Manual seasonal forecast unavailable: {manualForecastError}</span>
              <button onClick={retryManualForecast}>Try again</button></div>
      ) : <>
        {loading && !data && <div className="loading-panel"><div className="loading-orbit" /><strong>Loading seasonal forecast</strong><span>Connecting to the ECMWF seasonal outlook…</span></div>}
        {error && <div className="error-banner" role="alert"><span>Seasonal forecast unavailable: {error}</span><button onClick={retry}>Try again</button></div>}
        {data && rows.length > 0 && (
        <>
          <div className="seasonal-source-note panel">
            <span className="seasonal-source-icon">◡</span>
            <div><strong>ECMWF SEAS5 51-member seasonal guidance · up to {rows.length} months</strong>
              <span>Nearest model grid cell: {data.latitude.toFixed(2)}°N, {data.longitude.toFixed(2)}°E · about 36 km resolution · elevation {Math.round(data.elevation)} m</span></div>
            <a href="https://open-meteo.com/en/docs/seasonal-forecast-api" target="_blank" rel="noreferrer">About this forecast ↗</a>
          </div>
          <div className="seasonal-chart-grid">
            <section className="panel seasonal-chart-panel">
              <div className="panel-heading"><div><div className="eyebrow">MONTHLY MEAN</div><h2>Temperature</h2></div>
                <div className="seasonal-chart-legend"><span className="seasonal-legend-forecast" /> Forecast <span className="seasonal-legend-normal" /> Model normal</div></div>
              <div className="seasonal-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={rows} margin={{ top: 10, right: 8, bottom: 0, left: -20 }}>
                    <CartesianGrid strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                    <YAxis domain={["dataMin - 2", "dataMax + 2"]} tick={{ fontSize: 10 }} tickLine={false} axisLine={false}
                      tickFormatter={(value: number) => `${Math.round(temperature(value, units))}°`} />
                    <Tooltip formatter={(value, name) => [
                      `${Math.round(temperature(Number(value), units))}${tempUnit(units)}`,
                      name === "Model normal" ? "Model normal" : "Forecast mean",
                    ]} />
                    <Bar dataKey="temperatureMean" name="Forecast mean" fill="#e9954d" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="temperatureNormal" name="Model normal" fill="#7198b8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
            <section className="panel seasonal-chart-panel">
              <div className="panel-heading"><div><div className="eyebrow">MONTHLY TOTAL</div><h2>Precipitation</h2></div>
                <div className="seasonal-chart-legend"><span className="seasonal-legend-forecast" /> Forecast <span className="seasonal-legend-normal" /> Model normal</div></div>
              <div className="seasonal-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={rows} margin={{ top: 10, right: 8, bottom: 0, left: -20 }}>
                    <CartesianGrid strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                    <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false}
                      tickFormatter={(value: number) => `${Math.round(rainfall(value, units))}`} />
                    <Tooltip formatter={(value, name) => [
                      `${rainfall(Number(value), units).toFixed(1)} ${units === "imperial" ? "in" : "mm"}`,
                      name === "Model normal" ? "Model normal" : "Forecast total",
                    ]} />
                    <Bar dataKey="precipitationMean" name="Forecast total" fill="#5798d7" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="precipitationNormal" name="Model normal" fill="#8bb6a5" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>
          <section className="panel full-panel table-panel seasonal-table-panel">
            <div className="panel-heading"><div><div className="eyebrow">MONTH-BY-MONTH OUTLOOK</div><h2>Forecast and model-climate differences</h2></div></div>
            <div className="table-scroll"><table className="seasonal-table"><thead><tr>
              <th>Month</th><th>Mean temperature</th><th>Temperature anomaly</th><th>Rainfall total</th><th>Rainfall anomaly</th>
            </tr></thead><tbody>{rows.map((row) => (
              <tr key={row.date}>
                <td className="strong-cell">{toDateLabel(row.date, { month: "long", year: "numeric" })}</td>
                <td>{row.temperatureMean === null ? "—" : `${Math.round(temperature(row.temperatureMean, units))}${tempUnit(units)}`}</td>
                <td><span className={`seasonal-anomaly ${row.temperatureAnomaly !== null && row.temperatureAnomaly > 0 ? "anomaly-warm" : row.temperatureAnomaly !== null && row.temperatureAnomaly < 0 ? "anomaly-cool" : ""}`}>
                  {seasonalAnomaly(row.temperatureAnomaly, "temperature", units)}
                </span></td>
                <td>{row.precipitationMean === null ? "—" : `${rainfall(row.precipitationMean, units).toFixed(1)} ${units === "imperial" ? "in" : "mm"}`}</td>
                <td><span className={`seasonal-anomaly ${row.precipitationAnomaly !== null && row.precipitationAnomaly > 0 ? "anomaly-wet" : row.precipitationAnomaly !== null && row.precipitationAnomaly < 0 ? "anomaly-dry" : ""}`}>
                  {seasonalAnomaly(row.precipitationAnomaly, "rainfall", units)}
                </span></td>
              </tr>
            ))}</tbody></table></div>
            <p className="table-note">Anomaly = seasonal forecast minus the provider's model-climate baseline. “Model normal” is derived from the forecast and anomaly, not an observation from a local weather station.</p>
          </section>
          <div className="map-footnote seasonal-footnote">
            Source: <a href="https://open-meteo.com/en/docs/seasonal-forecast-api" target="_blank" rel="noreferrer">Open-Meteo Seasonal Forecast API</a> · ECMWF SEAS5. Updated monthly (around the 5th); model output is not bias-corrected and may not represent local valley or barangay conditions. For short-range planning, use the daily forecast. For official warnings, check <a href="https://www.pagasa.dost.gov.ph/" target="_blank" rel="noreferrer">PAGASA ↗</a>.
          </div>
        </>
        )}
      </>}
    </>
  );
}

function EmptyWeather() {
  return <div className="loading-panel empty-weather"><div className="error-icon">!</div><strong>Weather data is unavailable</strong>
    <span>Check your connection or try again in a moment.</span></div>;
}

function InformationView({ terms }: { terms: TermsDocument }) {
  return (
    <>
      <div className="page-heading">
        <div><div className="eyebrow">PREFERENCES · ABOUT THIS APP</div>
          <h1>Information</h1>
          <p>Learn where the weather guidance comes from and how to use it.</p>
        </div>
      </div>
      <section className="panel information-advisory">
        <span className="information-advisory-icon" aria-hidden="true">ⓘ</span>
        <div>
          <h2>Official weather advisories</h2>
          <p>For official warnings and the latest public advisories, check PAGASA. AniTaya Claveria does not issue official weather warnings.</p>
          <a href="https://www.pagasa.dost.gov.ph/" target="_blank" rel="noreferrer">
            Official PAGASA weather advisories ↗
          </a>
        </div>
      </section>
      <div className="information-grid">
        <section className="panel information-card">
          <h2>How AniTaya Claveria works</h2>
          <ol className="information-steps">
            <li><strong>Start from Main.</strong> The first item in Farmer Workspace brings your preferred crop sustainability, monthly crop-calendar preview, today’s weather summary, and next-12-hour temperature and rain chart together.</li>
            <li><strong>Choose a location.</strong> Weather forecasts use the selected Claveria location. Farmers can save their barangay in Farmer Profile.</li>
            <li><strong>Review current and near-term weather.</strong> Today, Hourly, and Weather calendar show Open-Meteo forecast data. The calendar keeps the 16-day forecast and adds historical daily climate context for up to six months when available; these averages are not future predictions.</li>
            <li><strong>Explore maps.</strong> The map can show model estimates for barangay locations and recent RainViewer radar frames when available, as well as external provider maps.</li>
            <li><strong>Compare crop fit.</strong> Crop sustainability and the crop calendar compare seasonal model guidance with broad crop ranges and growing-stage information. These are planning estimates, not yield predictions or agronomic advice.</li>
          </ol>
        </section>
        <section className="panel information-card">
          <h2>Sources and limitations</h2>
          <p>Forecast values are model-based and may differ from actual conditions, especially at a specific farm or barangay. Map markers are representative model estimates, not readings from local weather stations.</p>
          <p>Seasonal outlooks are uncertain and intended for broad planning. Crop scores are not validated probabilities of crop survival or yield. Confirm farm decisions with local agriculture staff.</p>
          <div className="information-sources">
            <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo forecast data ↗</a>
            <a href="https://www.rainviewer.com/" target="_blank" rel="noreferrer">RainViewer radar ↗</a>
            <a href="https://www.pagasa.dost.gov.ph/" target="_blank" rel="noreferrer">PAGASA ↗</a>
          </div>
        </section>
      </div>
      <details className="panel information-card information-terms-card">
        <summary className="information-terms-summary">
          <span><h2>Terms and Conditions of Use</h2>
            <p>Current version {terms.version}. Click to read.</p></span>
          <span className="information-terms-chevron" aria-hidden="true">⌄</span>
        </summary>
        <TermsContent content={terms.content} />
      </details>
    </>
  );
}

function SettingsView({ units, setUnits, windMode, setWindMode, theme, setTheme, mapLayer, setMapLayer,
  textSize, setTextSize, language, setLanguage,
  experiences, visibleSidebarItems, setVisibleSidebarItems, enabledMapLayers, user, crops, barangays,
  onRequireAuth, onProfileSaved, onSignOut, profileOnly }: {
  units: Units;
  setUnits: (units: Units) => void;
  windMode: "cardinal" | "degrees";
  setWindMode: (mode: "cardinal" | "degrees") => void;
  theme: "light" | "dark";
  setTheme: (mode: "light" | "dark") => void;
  mapLayer: MapLayer;
  setMapLayer: (layer: MapLayer) => void;
  textSize: TextSize;
  setTextSize: (size: TextSize) => void;
  language: AppLanguage;
  setLanguage: (language: AppLanguage) => void;
  experiences: SidebarExperience[];
  visibleSidebarItems: View[];
  setVisibleSidebarItems: (items: View[]) => void;
  enabledMapLayers: MapLayer[];
  user: User | null;
  crops: CropGuide[];
  barangays: string[];
  onRequireAuth: () => void;
  onProfileSaved: (profile: FarmerProfile) => void;
  onSignOut: () => void;
  profileOnly: boolean;
}) {
  const t = (text: string) => translate(text, language);
  const [profileDraft, setProfileDraft] = useState<FarmerProfileDraft>({
    name: "",
    barangay: "",
    preferredCrops: [],
    farmPin: null,
  });
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileMessage, setProfileMessage] = useState("");
  const [profileEditRequest, setProfileEditRequest] = useState<FarmerProfileEditRequest | null>(null);
  const [profileRequestUserId, setProfileRequestUserId] = useState<string | null>(null);
  const [profileRequestBusy, setProfileRequestBusy] = useState(false);
  const [profileRequestLoaded, setProfileRequestLoaded] = useState(false);
  const [profileRequestError, setProfileRequestError] = useState("");
  useEffect(() => {
    const savedProfile = user?.farmerProfile;
    setProfileDraft({
      name: savedProfile?.name || "",
      barangay: savedProfile?.barangay || "",
      preferredCrops: savedProfile?.preferredCrops || [],
      farmPin: savedProfile?.farmPin || null,
    });
  }, [user?.id, user?.farmerProfile]);
  useEffect(() => {
    let active = true;
    if (!profileOnly || !user) {
      setProfileEditRequest(null);
      setProfileRequestUserId(null);
      setProfileRequestLoaded(true);
      return () => { active = false; };
    }
    setProfileEditRequest(null);
    setProfileRequestUserId(null);
    setProfileRequestBusy(true);
    setProfileRequestLoaded(false);
    setProfileRequestError("");
    api<{ request: FarmerProfileEditRequest | null }>("/api/user/farmer-profile-edit-request")
      .then(({ request }) => {
        if (active) {
          setProfileEditRequest(request);
          setProfileRequestUserId(user.id);
        }
      })
      .catch((problem) => {
        if (active) setProfileRequestError(problem instanceof Error ? problem.message : "Could not load profile request status.");
      })
      .finally(() => {
        if (active) {
          setProfileRequestBusy(false);
          setProfileRequestLoaded(true);
        }
      });
    return () => { active = false; };
  }, [profileOnly, user?.id]);

  async function refreshProfileEditRequest() {
    if (!user) return;
    setProfileRequestBusy(true);
    setProfileRequestError("");
    try {
      const result = await api<{ request: FarmerProfileEditRequest | null }>("/api/user/farmer-profile-edit-request");
      setProfileEditRequest(result.request);
      setProfileRequestUserId(user.id);
    } catch (problem) {
      setProfileRequestError(problem instanceof Error ? problem.message : "Could not load profile request status.");
    } finally {
      setProfileRequestBusy(false);
      setProfileRequestLoaded(true);
    }
  }

  async function requestFarmerProfileEdit() {
    if (!user) { onRequireAuth(); return; }
    setProfileRequestBusy(true);
    setProfileRequestError("");
    setProfileError("");
    setProfileMessage("");
    try {
      const result = await api<{ request: FarmerProfileEditRequest }>("/api/user/farmer-profile-edit-request", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setProfileEditRequest(result.request);
      setProfileRequestUserId(user.id);
      setProfileMessage("Your profile edit request has been sent to an administrator.");
    } catch (problem) {
      setProfileRequestError(problem instanceof Error ? problem.message : "Could not submit a profile edit request.");
    } finally {
      setProfileRequestBusy(false);
      setProfileRequestLoaded(true);
    }
  }

  async function saveFarmerProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) { onRequireAuth(); return; }
    if (profileEditRequest?.status !== "approved") {
      setProfileError("An administrator must approve your profile edit request before you can save changes.");
      return;
    }
    if (!profileDraft.preferredCrops.length) {
      setProfileError("Select at least one preferred crop.");
      setProfileMessage("");
      return;
    }
    setProfileBusy(true);
    setProfileError("");
    setProfileMessage("");
    try {
      const result = await api<{ farmerProfile: FarmerProfile; requestStatus: "completed" }>("/api/user/farmer-profile", {
        method: "PUT",
        body: JSON.stringify({
          ...profileDraft,
          name: profileDraft.name.trim(),
        }),
      });
      setProfileDraft(result.farmerProfile);
      onProfileSaved(result.farmerProfile);
      setProfileEditRequest((request) => request ? { ...request, status: result.requestStatus } : request);
      setProfileMessage("Your approved profile changes have been saved. Request approval again before making another edit.");
    } catch (problem) {
      setProfileError(problem instanceof Error ? problem.message : "Could not save your farmer profile.");
    } finally {
      setProfileBusy(false);
    }
  }

  const toggleExperience = (key: View) => {
    const isVisible = visibleSidebarItems.includes(key);
    if (isVisible && new Set(visibleSidebarItems).size <= 1) return;
    setVisibleSidebarItems(isVisible
      ? visibleSidebarItems.filter((item) => item !== key)
      : [...visibleSidebarItems, key]);
  };
  const weatherExperiences = experiences.filter((item) => item.group === "weather");
  const farmerExperiences = experiences.filter((item) => item.group === "farmer");
  const canEditFarmerProfile = profileRequestUserId === user?.id && profileEditRequest?.status === "approved";
  const profileCropNames = [...new Set([...crops.map((crop) => crop.name), ...profileDraft.preferredCrops])].sort();

  return (
    <>
      <div className={`page-heading${profileOnly ? " farmer-profile-page-heading" : ""}`}><div><div className="eyebrow">{t("PREFERENCES")}</div>
        <h1>{profileOnly ? t("Farmer Profile") : t("Settings")}</h1>
        <p>{profileOnly ? t("Manage your name, barangay, and preferred crops.") : t("Customize how weather information is displayed.")}</p></div></div>
      <div className="settings-grid">
        {profileOnly && <section className="panel settings-card settings-profile-card">
          {user && <div className="farmer-profile-account-actions">
            <span className="avatar">{user.email.slice(0, 1).toUpperCase()}</span>
            <span className="farmer-profile-account-email">{user.email}</span>
            <button type="button" className="text-button farmer-profile-signout" onClick={onSignOut}>Sign out</button>
          </div>}
          {!user ? <div className="farmer-signin-prompt">Sign in to save and access your farmer profile.
            <button type="button" className="primary-button" onClick={onRequireAuth}>Sign in</button>
          </div> : <>
          <form className="farmer-profile-form" onSubmit={(event) => void saveFarmerProfile(event)}>
            <div className="farmer-profile-fields">
              <label>Farmer name<input value={profileDraft.name} maxLength={100} required readOnly={!canEditFarmerProfile}
                onChange={(event) => setProfileDraft({ ...profileDraft, name: event.target.value })} /></label>
              <label>Barangay<select value={profileDraft.barangay} required disabled={!canEditFarmerProfile}
                onChange={(event) => setProfileDraft({ ...profileDraft, barangay: event.target.value })}>
                <option value="" disabled>Select barangay</option>
                <option value="Claveria">Claveria municipality</option>
                {barangays.map((barangay) => <option key={barangay} value={barangay}>{barangay}</option>)}
              </select></label>
            </div>
            <fieldset className="farmer-profile-crops">
              <legend>Preferred crops</legend>
              <div className="farmer-profile-crop-options">
                {profileCropNames.map((cropName) => <label key={cropName}>
                  <input type="checkbox" checked={profileDraft.preferredCrops.includes(cropName)} disabled={!canEditFarmerProfile}
                    onChange={(event) => setProfileDraft({
                      ...profileDraft,
                      preferredCrops: event.target.checked
                        ? [...profileDraft.preferredCrops, cropName]
                        : profileDraft.preferredCrops.filter((name) => name !== cropName),
                    })} />
                  <span>{cropName}{!crops.some((crop) => crop.name === cropName) ? " (unavailable)" : ""}</span>
                </label>)}
              </div>
              {!profileCropNames.length && <small className="farmer-profile-crop-empty">Crop choices are not available right now.</small>}
            </fieldset>
            {profileError && <div className="form-error" role="alert">{profileError}</div>}
            {profileMessage && <div className="inline-message" role="status">{profileMessage}</div>}
            {canEditFarmerProfile && <button type="submit" className="primary-button" disabled={profileBusy || !crops.length}>
              {profileBusy ? "Saving profile…" : "Save approved profile changes"}
            </button>}
          </form>
          <div className="farmer-profile-edit-access">
            {!profileRequestLoaded && <p role="status">Checking profile edit request status…</p>}
            {profileRequestError && <div className="form-error" role="alert">{profileRequestError}</div>}
            {profileRequestLoaded && !profileRequestError && !profileEditRequest && (
              <p>Your profile is read-only. Request an edit and wait for administrator approval to change it.</p>
            )}
            {profileEditRequest?.status === "pending" && <div className="farmer-profile-request-status" role="status">
              <span>Your profile edit request is awaiting administrator review.</span>
              <button type="button" className="outline-button" disabled={profileRequestBusy}
                onClick={() => void refreshProfileEditRequest()}>{profileRequestBusy ? "Checking…" : "Refresh status"}</button>
            </div>}
            {profileEditRequest?.status === "approved" && <div className="farmer-profile-request-status approved" role="status">
              <span>Your request was approved. You may edit and save your profile once.</span>
              <button type="button" className="outline-button" disabled={profileRequestBusy}
                onClick={() => void refreshProfileEditRequest()}>{profileRequestBusy ? "Checking…" : "Refresh status"}</button>
            </div>}
            {profileEditRequest?.status === "rejected" && <p role="status">Your last profile edit request was declined. You can submit a new request.</p>}
            {profileEditRequest?.status === "completed" && <p role="status">Your last approved edit was saved. Request approval again before making another change.</p>}
            {profileRequestLoaded && profileRequestError && <button type="button" className="outline-button"
              disabled={profileRequestBusy} onClick={() => void refreshProfileEditRequest()}>
              {profileRequestBusy ? "Checking…" : "Retry status check"}
            </button>}
            {profileRequestLoaded && !profileRequestError &&
              (!profileEditRequest || ["rejected", "completed"].includes(profileEditRequest.status)) && (
                <button type="button" className="outline-button" disabled={profileRequestBusy}
                  onClick={() => void requestFarmerProfileEdit()}>
                  {profileRequestBusy ? "Submitting…" : "Request profile edit"}
                </button>
              )}
          </div>
          </>}
        </section>}
        {!profileOnly && <>
        <section className="panel settings-card">
          <div className="settings-card-heading">
            <span className="settings-card-icon">⌁</span>
            <div><h2>{t("Weather display")}</h2><p>{t("Choose the units and wind direction format used across forecasts.")}</p></div>
          </div>
          <label className="settings-row">
            <span><strong>{t("Temperature and measurement units")}</strong><small>{t("Applies to temperatures, wind speed, and rainfall.")}</small></span>
            <select value={units} onChange={(event) => setUnits(event.target.value as Units)}>
              <option value="metric">Metric · °C / km/h / mm</option>
              <option value="imperial">Imperial · °F / mph / in</option>
              <option value="hybrid">Hybrid · °C / mph / mm</option>
            </select>
          </label>
          <label className="settings-row">
            <span><strong>{t("Wind direction")}</strong><small>{t("Show wind direction as compass points or degrees.")}</small></span>
            <select value={windMode} onChange={(event) => setWindMode(event.target.value as "cardinal" | "degrees")}>
              <option value="cardinal">Cardinal · NW</option>
              <option value="degrees">Degrees · 315°</option>
            </select>
          </label>
        </section>
        <section className="panel settings-card">
          <div className="settings-card-heading">
            <span className="settings-card-icon">Aa</span>
            <div><h2>{t("Text size and language")}</h2><p>{t("Adjust text size and choose your preferred language.")}</p></div>
          </div>
          <label className="settings-row">
            <span><strong>{t("Text size")}</strong><small>{t("Adjust text size to make app content easier to read.")}</small></span>
            <select value={textSize} onChange={(event) => {
              const next = event.target.value;
              if (next in textSizeScales) setTextSize(next as TextSize);
            }}>
              <option value="small">{t("Small")}</option>
              <option value="normal">{t("Default")}</option>
              <option value="large">{t("Large")}</option>
              <option value="extra-large">{t("Extra large")}</option>
            </select>
          </label>
          <label className="settings-row">
            <span><strong>{t("Language")}</strong><small>{t("Choose the language used in the app.")}</small></span>
            <select value={language} onChange={(event) => setLanguage(event.target.value === "ceb" ? "ceb" : "en")}>
              <option value="en">{t("English")}</option>
              <option value="ceb">Cebuano</option>
            </select>
          </label>
        </section>
        <section className="panel settings-card">
          <div className="settings-card-heading">
            <span className="settings-card-icon">☼</span>
            <div><h2>{t("Appearance")}</h2><p>{t("Set the color theme for the weather app.")}</p></div>
          </div>
          <div className="settings-row settings-appearance-row">
            <span><strong>{t("Color theme")}</strong><small>{t(`Currently using ${theme} mode.`)}</small></span>
            <button type="button" className="settings-theme-toggle" onClick={() => setTheme(theme === "light" ? "dark" : "light")}>
              <span aria-hidden="true">{theme === "light" ? "☾" : "☀"}</span>
              {t(`Switch to ${theme === "light" ? "dark" : "light"} mode`)}
            </button>
          </div>
        </section>
        <section className="panel settings-card">
          <div className="settings-card-heading">
            <span className="settings-card-icon">⌖</span>
            <div><h2>{t("Default weather map")}</h2><p>{t("Choose which map layer opens when you visit Radar & map. Your choice is saved on this device.")}</p></div>
          </div>
          <label className="settings-row">
            <span><strong>{t("Map layer")}</strong><small>{t("Change this at any time from the map page too.")}</small></span>
            <select value={mapLayer} onChange={(event) => setMapLayer(event.target.value as MapLayer)}>
              {mapLayers.filter((layer) => enabledMapLayers.includes(layer.value)).map((layer) =>
                <option key={layer.value} value={layer.value}>{layer.label}</option>)}
            </select>
          </label>
        </section>
        <section className="panel settings-card settings-experiences-card">
          <div className="settings-card-heading">
            <span className="settings-card-icon">☷</span>
            <div><h2>{t("Manage experiences")}</h2><p>{t("Choose which section buttons appear in your sidebar. These preferences are saved on this device.")}</p></div>
          </div>
          <div className="experience-groups">
            {[{ title: "Weather", items: weatherExperiences }, { title: "Farmer workspace", items: farmerExperiences }].map((group) => (
              <div className="experience-group" key={group.title}>
                <h3>{t(group.title)}</h3>
                <div className="experience-options">
                  {group.items.map((item) => {
                    const checked = visibleSidebarItems.includes(item.key);
                    return (
                      <label className="experience-option" key={item.key}>
                        <input type="checkbox" checked={checked}
                          disabled={checked && new Set(visibleSidebarItems).size <= 1}
                          onChange={() => toggleExperience(item.key)} />
                        <span className="nav-icon" aria-hidden="true">{item.icon}</span>
                        <span>{t(item.label)}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
        </>}
      </div>
    </>
  );
}

export default App;
