import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { getCropImage } from "./FarmerWorkspace";
import type { CropAlgorithmData } from "./cropAlgorithm";
import type { ManualSeasonalForecastJson } from "./seasonalEstimate";
import cornCropTemplate from "../Crop data/corn.json";
import type {
  AdminBenefitAccount, AdminBenefitOption, AdminBenefitRequest, AdminBarangay, AdminCrop,
  AdminFarmerProfileEditRequest, AdminFarmerProfileHistory, AdminManualSeasonalForecast,
  AdminMapLayer, AdminReport, FarmerProfile, MapLayer, Notice, Units, User,
} from "./App";
import type { TermsDocument } from "./TermsContent";
import { usePreferences } from "./usePreferences";
import "./AdminDashboard.css";

type AdminApi = <T>(url: string, options?: RequestInit) => Promise<T>;
type AdminMapLayerInfo = { value: MapLayer; label: string; title: string; description: string };
type AdminLegend = { low: string; high: string; source: string };

type AdminSection = "home" | "overview" | "barangays" | "crops" | "seasonal-outlook" | "weather-calculations" | "seasonal-forecasts" | "reports" | "subscriptions" | "profile-edits" | "users" | "sources" | "terms" | "settings";
type AdminSearchKey = "barangays" | "crops" | "reports" | "subscriptions" | "profileEdits" | "users";
const adminSections: { key: AdminSection; label: string }[] = [
  { key: "home", label: "Home page" },
  { key: "overview", label: "Admin News" },
  { key: "barangays", label: "Barangays" },
  { key: "crops", label: "Crop sustainability" },
  { key: "seasonal-outlook", label: "Seasonal forecast" },
  { key: "weather-calculations", label: "Weather calculations" },
  { key: "seasonal-forecasts", label: "Manual seasonal data" },
  { key: "reports", label: "Disease reports" },
  { key: "profile-edits", label: "Profile edits" },
  { key: "users", label: "Monitor users" },
  { key: "sources", label: "Data & weather maps" },
  { key: "terms", label: "Terms & Conditions" },
];
const adminSectionIcons: Record<AdminSection, string> = {
  home: "⌂",
  overview: "◷",
  barangays: "⌖",
  crops: "♧",
  "seasonal-outlook": "◡",
  "weather-calculations": "∑",
  "seasonal-forecasts": "◡",
  reports: "⚑",
  subscriptions: "⌂",
  "profile-edits": "♙",
  users: "♙",
  sources: "⌁",
  terms: "▤",
  settings: "⚙",
};
function getOrderedAdminSections(keys: AdminSection[]) {
  const seen = new Set<AdminSection>();
  const ordered = keys.flatMap((key) => {
    if (seen.has(key)) return [];
    const item = adminSections.find((section) => section.key === key);
    if (!item) return [];
    seen.add(key);
    return [item];
  });
  return [...ordered, ...adminSections.filter((item) => !seen.has(item.key))];
}

export type AdminData = {
  users: User[];
  notices: Notice[];
  benefitRequests: AdminBenefitRequest[];
  benefitOptions: AdminBenefitOption[];
  benefitAccounts: AdminBenefitAccount[];
  profileEditRequests: AdminFarmerProfileEditRequest[];
  profileHistory: AdminFarmerProfileHistory[];
  barangays: AdminBarangay[];
  crops: AdminCrop[];
  manualSeasonalForecasts: AdminManualSeasonalForecast[];
  reports: AdminReport[];
  mapLayers: AdminMapLayer[];
  summary: { users: { total: number; admins: number }; notices: { total: number; active: number } };
};
export type AdminDataKey = "users" | "notices" | "benefits" | "profileEdits" | "barangays" |
  "crops" | "manualSeasonalForecasts" | "reports" | "mapLayers";

function AdminSearchField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="admin-search">
      <input type="search" aria-label={`Search ${label}`} placeholder={`Search ${label}...`}
        value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function AdminFarmerProfileSnapshot({ profile }: { profile: FarmerProfile | null }) {
  const farmLocation = profile?.farmPin
    ? `${profile.farmPin.latitude.toFixed(6)}, ${profile.farmPin.longitude.toFixed(6)}`
    : "Not set";
  return (
    <dl className="admin-profile-snapshot">
      <div><dt>Farmer name</dt><dd>{profile?.name || "—"}</dd></div>
      <div><dt>Barangay</dt><dd>{profile?.barangay || "—"}</dd></div>
      <div><dt>Farm coordinates</dt><dd>{farmLocation}</dd></div>
      <div><dt>Preferred crops</dt><dd>{profile?.preferredCrops?.join(", ") || "—"}</dd></div>
    </dl>
  );
}

function AdminPackageCheckpointBar({ item, disabled, onSelect }: {
  item: AdminBenefitRequest;
  disabled: boolean;
  onSelect: (stage: number) => void;
}) {
  const checkpoints = [
    "Request accepted",
    "Preparing package",
    item.deliveryMethod === "pickup" ? "Waiting for pickup" : "Delivering package",
    item.deliveryMethod === "pickup" ? "Package picked up" : "Package delivered",
    "Package completed",
  ];
  const activeStage = ["approved", "fulfilled"].includes(item.status)
    ? Math.max(0, Math.min(4, item.progressStage))
    : -1;

  return (
    <div className="admin-subscription-progress">
      <span className="admin-subscription-progress-label">Package checkpoint</span>
      <div className="admin-package-checkpoint-scroll">
        <ol className="admin-package-checkpoints" aria-label={`Package checkpoints for ${item.farmerEmail}`}>
          {checkpoints.map((checkpoint, index) => (
            <li className={`admin-package-checkpoint${index < activeStage ? " is-complete" : ""}${index === activeStage ? " is-current" : ""}`}
              key={checkpoint}>
              <button type="button" disabled={disabled || activeStage < 0}
                aria-label={`Set package checkpoint: ${checkpoint}`}
                aria-current={index === activeStage ? "step" : undefined}
                onClick={() => onSelect(index)}>
                <span className="admin-package-checkpoint-dot" aria-hidden="true">
                  {index < activeStage ? "✓" : index + 1}
                </span>
                <span className="admin-package-checkpoint-name">{checkpoint}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function downloadJsonFile(filename: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

const cropJsonTemplate: CropAlgorithmData = cornCropTemplate;
const manualForecastJsonTemplate: ManualSeasonalForecastJson = {
  metadata: {
    title: "Replace with your forecast title",
    study_area_and_forecast_period: "Replace with the study area and forecast period",
    historical_reference_and_pagasa_issue_date: "Replace with the historical reference and PAGASA issue date",
    issue_date: "YYYY-MM-DD",
    geographic_coverage: "Province or region and geographic level",
    notes: ["Replace with an important note or limitation"],
  },
  forecast_months: [{
    "Forecast month": "January 2027",
    "Month number": 1,
    "Rainfall % of Normal": 0,
    Classification: "Use the published PAGASA classification",
    "Forecast Mean Rainfall (mm)": 0,
  }],
  agricultural_interpretation: [{
    Topic: "Overall period",
    "Interpretation / limitation": "Replace with a concise interpretation and limitation",
  }],
  historical_6_month_baseline: [],
  methodology_and_limitations: [{
    Topic: "Forecast source",
    Details: "Replace with the forecast source and methodology",
  }],
};
function historicalClimateJsonTemplate(barangayName: string) {
  return {
    metadata: {
      title: `Historical climate baseline for ${barangayName}`,
      location: barangayName,
      instructions: "Replace the sample with at least one complete year of daily observations. Include one record per date without gaps.",
    },
    sheets: {
      Master_Daily_Data: [{
        datetime: "YYYY-MM-DD",
        temp_c: null,
        tempmin_c: null,
        tempmax_c: null,
        precip_mm: null,
      }],
    },
  };
}

function AdminDashboard({ api, isExternalMapLayer, mapLayers, mapLegend, loadAdmin, loadAdminSection, persistRole, refreshSystemConfig,
  terms, refreshTerms, userEmail, theme, setTheme, onAdminDataSectionChange, renderWeatherTool, renderWeatherCalculations, renderCropModelDetails }: {
  api: AdminApi;
  isExternalMapLayer: (layer: MapLayer) => boolean;
  mapLayers: AdminMapLayerInfo[];
  mapLegend: (layer: MapLayer, units: Units) => AdminLegend;
  loadAdmin: () => Promise<AdminData>;
  loadAdminSection: (sections: AdminDataKey[]) => Promise<Partial<AdminData>>;
  persistRole: (id: string, role: "user" | "admin") => Promise<void>;
  refreshSystemConfig: () => Promise<void>;
  terms: TermsDocument;
  refreshTerms: () => Promise<boolean>;
  userEmail: string;
  theme: "light" | "dark";
  setTheme: (theme: "light" | "dark") => void;
  onAdminDataSectionChange: (section: "seasonal-outlook" | "weather-calculations" | "crops" | null) => void;
  renderWeatherTool: (tool: "seasonal" | "analysis" | "hourly" | "historical") => ReactNode;
  renderWeatherCalculations: ReactNode;
  renderCropModelDetails: ReactNode;
}) {
  const [data, setData] = useState<AdminData | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [benefitAdminMessage, setBenefitAdminMessage] = useState("");
  const [cropImportMessage, setCropImportMessage] = useState("");
  const [manualForecastMessage, setManualForecastMessage] = useState("");
  const [historicalClimateMessage, setHistoricalClimateMessage] = useState("");
  const [editingManualForecastId, setEditingManualForecastId] = useState<string | null>(null);
  const [manualForecastFilename, setManualForecastFilename] = useState("");
  const [manualForecastJson, setManualForecastJson] = useState("");
  const [termsDraft, setTermsDraft] = useState(terms.content);
  const [termsSaveMessage, setTermsSaveMessage] = useState("");
  const [noticeBusy, setNoticeBusy] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState("");
  const [editingNoticeId, setEditingNoticeId] = useState<string | null>(null);
  const [defaultSection, setDefaultSection] = usePreferences<AdminSection>("mw-admin-start-section", "home");
  const [adminExperienceKeys, setAdminExperienceKeys] = usePreferences<AdminSection[]>(
    "mw-admin-dashboard-experiences", adminSections.map((item) => item.key));
  const visibleAdminSections = getOrderedAdminSections(adminExperienceKeys);
  const [draggedAdminExperience, setDraggedAdminExperience] = useState<AdminSection | null>(null);
  const [dropTargetAdminExperience, setDropTargetAdminExperience] = useState<AdminSection | null>(null);
  const [section, setSection] = useState<AdminSection>(() =>
    visibleAdminSections.some((item) => item.key === defaultSection) ? defaultSection : visibleAdminSections[0].key);
  const quickAccessScrollPending = useRef(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [editingBarangayId, setEditingBarangayId] = useState<string | null>(null);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [banDurationHours, setBanDurationHours] = useState(24);
  const [creditTarget, setCreditTarget] = useState("all");
  const [searchTerms, setSearchTerms] = useState<Record<AdminSearchKey, string>>({
    barangays: "", crops: "", reports: "", subscriptions: "", profileEdits: "", users: "",
  });

  useEffect(() => {
    setTermsDraft(terms.content);
    setTermsSaveMessage("");
  }, [terms.content, terms.version]);

  useEffect(() => {
    const dataSection = section === "seasonal-outlook" ||
      section === "weather-calculations" || section === "crops" ? section : null;
    onAdminDataSectionChange(dataSection);
    return () => onAdminDataSectionChange(null);
  }, [onAdminDataSectionChange, section]);

  function matchesSearch(key: AdminSearchKey, ...values: Array<string | number | null | undefined>) {
    const term = searchTerms[key].trim().toLocaleLowerCase();
    return !term || values.some((value) => String(value ?? "").toLocaleLowerCase().includes(term));
  }

  function updateSearch(key: AdminSearchKey, value: string) {
    setSearchTerms((current) => ({ ...current, [key]: value }));
  }

  function navigateToAdminSection(next: AdminSection) {
    const scrollToDashboardMain = () => document.getElementById("admin-dashboard-main")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (section === next) {
      scrollToDashboardMain();
      return;
    }
    quickAccessScrollPending.current = true;
    setSection(next);
  }

  useEffect(() => {
    if (!quickAccessScrollPending.current) return;
    quickAccessScrollPending.current = false;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById("admin-dashboard-main")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [section]);

  function moveAdminExperience(key: AdminSection, offset: -1 | 1) {
    const currentIndex = visibleAdminSections.findIndex((item) => item.key === key);
    const nextIndex = currentIndex + offset;
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= visibleAdminSections.length) return;
    const next = [...visibleAdminSections];
    [next[currentIndex], next[nextIndex]] = [next[nextIndex], next[currentIndex]];
    setAdminExperienceKeys(next.map((item) => item.key));
  }

  function reorderAdminExperience(sourceKey: AdminSection, targetKey: AdminSection) {
    if (sourceKey === targetKey) return;
    const next = [...visibleAdminSections];
    const sourceIndex = next.findIndex((item) => item.key === sourceKey);
    const targetIndex = next.findIndex((item) => item.key === targetKey);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const [moved] = next.splice(sourceIndex, 1);
    next.splice(targetIndex, 0, moved);
    setAdminExperienceKeys(next.map((item) => item.key));
  }

  const filteredBarangays = data?.barangays.filter((item) =>
    matchesSearch("barangays", item.name, item.latitude, item.longitude, item.active ? "visible" : "hidden")) ?? [];
  const filteredCrops = data?.crops.filter((crop) =>
    matchesSearch("crops", crop.name, crop.group, crop.summary, crop.note, crop.active ? "visible" : "hidden")) ?? [];
  const filteredReports = data?.reports.filter((report) =>
    matchesSearch("reports", report.farmerName, report.crop, report.barangay, report.variety, report.symptoms,
      report.diagnosis, report.recommendation, report.status, report.authorEmail)) ?? [];
  const filteredSubscriptions = data?.benefitRequests.filter((item) =>
    matchesSearch("subscriptions", item.category, item.barangay, item.details, item.status, item.farmerEmail,
      item.adminMessage)) ?? [];
  const filteredProfileEditRequests = data?.profileEditRequests.filter((item) =>
    matchesSearch("profileEdits", item.farmerEmail, item.status, item.currentProfile?.name,
      item.currentProfile?.barangay)) ?? [];
  const filteredProfileHistory = data?.profileHistory.filter((item) =>
    matchesSearch("profileEdits", item.farmerEmail, item.editorEmail, item.updatedProfile?.name,
      item.updatedProfile?.barangay)) ?? [];
  const filteredUsers = data?.users.filter((account) =>
    matchesSearch("users", account.email, account.role, account.status || "active", account.favoriteLocation?.name,
      account.lastSeenAt)) ?? [];

  const refresh = useCallback(async (section?: AdminDataKey | AdminDataKey[]) => {
    setBusy(true);
    setError("");
    try {
      if (section) {
        const updatedData = await loadAdminSection(Array.isArray(section) ? section : [section]);
        setData((current) => current ? { ...current, ...updatedData } : current);
      } else {
        setData(await loadAdmin());
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load admin data.");
    } finally {
      setBusy(false);
    }
  }, [loadAdmin, loadAdminSection]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function mutate(action: () => Promise<unknown>, section: AdminDataKey | AdminDataKey[], refreshConfig = false): Promise<boolean> {
    setActionBusy(true);
    setError("");
    try {
      await action();
      await Promise.all([
        refresh(section),
        ...(refreshConfig ? [refreshSystemConfig()] : []),
      ]);
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The update could not be saved.");
      return false;
    } finally {
      setActionBusy(false);
    }
  }

  async function addNotice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNoticeBusy(true);
    setNoticeMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const broadcast = form.get("broadcast") === "broadcast";
    try {
      await api("/api/admin/notices", {
        method: "POST",
        body: JSON.stringify({
          title: form.get("title"),
          body: form.get("body"),
          severity: form.get("severity"),
          broadcast,
        }),
      });
      formElement.reset();
      setNoticeMessage(broadcast
        ? "Notice broadcast to visitors and added to notifications."
        : "Notification published.");
      await refresh("notices");
    } catch (problem) {
      setNoticeMessage(problem instanceof Error ? problem.message : "Could not publish notice.");
    } finally {
      setNoticeBusy(false);
    }
  }

  async function saveNotice(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const saved = await mutate(() => api(`/api/admin/notices/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: String(form.get("title") || ""),
        body: String(form.get("body") || ""),
        severity: String(form.get("severity") || ""),
        active: form.get("active") === "active",
        broadcast: form.get("broadcast") === "broadcast",
      }),
    }), "notices");
    if (saved) setEditingNoticeId(null);
  }

  async function deleteNotice(id: string) {
    const deleted = await mutate(() => api(`/api/admin/notices/${encodeURIComponent(id)}`, { method: "DELETE" }), "notices");
    if (deleted) setEditingNoticeId(null);
  }

  async function changeRole(id: string, role: "user" | "admin") {
    await mutate(() => persistRole(id, role), "users");
  }

  async function changeAccountStatus(id: string, action: "activate" | "deactivate" | "temporary-ban" | "permanent-ban") {
    const saved = await mutate(() => api(`/api/admin/users/${encodeURIComponent(id)}/status`, {
      method: "PATCH",
      body: JSON.stringify({
        action,
        ...(action === "temporary-ban" ? { durationHours: banDurationHours } : {}),
      }),
    }), "users");
    if (saved) setEditingUserId(null);
  }

  async function deleteAccount(account: User) {
    if (!window.confirm(`Permanently delete the account for ${account.email}?`)) return;
    const deleted = await mutate(() => api(`/api/admin/users/${encodeURIComponent(account.id)}`, { method: "DELETE" }),
      ["users", "benefits", "profileEdits", "reports"]);
    if (deleted) setEditingUserId(null);
  }

  async function saveBarangay(event: FormEvent<HTMLFormElement>, id?: string) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const body = {
      name: form.get("name"),
      latitude: Number(form.get("latitude")),
      longitude: Number(form.get("longitude")),
    };
    const saved = await mutate(() => api(id ? `/api/admin/barangays/${encodeURIComponent(id)}` : "/api/admin/barangays", {
      method: id ? "PATCH" : "POST", body: JSON.stringify(body),
    }), "barangays", true);
    if (!id && saved) formElement.reset();
    if (id && saved) setEditingBarangayId(null);
  }

  async function uploadHistoricalClimate(item: AdminBarangay, file: File) {
    setHistoricalClimateMessage("");
    if (!file.name.toLocaleLowerCase().endsWith(".json")) {
      setError("Choose a .json historical climate file.");
      return;
    }
    if (file.size > 13 * 1024 * 1024) {
      setError("Historical climate JSON files must be 13 MB or smaller.");
      return;
    }
    let dataset: unknown;
    try {
      dataset = JSON.parse(await file.text());
    } catch {
      setError("The selected historical climate file is not valid JSON.");
      return;
    }
    const saved = await mutate(() => api(
      `/api/admin/barangays/${encodeURIComponent(item.id)}/historical-climate`,
      { method: "POST", body: JSON.stringify({ filename: file.name, dataset }) },
    ), "barangays", true);
    if (saved) setHistoricalClimateMessage(`Historical climate data saved for ${item.name}.`);
  }

  async function removeHistoricalClimate(item: AdminBarangay) {
    if (!window.confirm(`Remove the historical climate dataset for ${item.name}?`)) return;
    setHistoricalClimateMessage("");
    const removed = await mutate(() => api(
      `/api/admin/barangays/${encodeURIComponent(item.id)}/historical-climate`,
      { method: "DELETE" },
    ), "barangays", true);
    if (removed) setHistoricalClimateMessage(`Historical climate data removed for ${item.name}.`);
  }

  async function importCropJson(file: File, id?: string) {
    setError("");
    setCropImportMessage("");
    if (!file.name.toLocaleLowerCase().endsWith(".json")) {
      setError("Choose a .json crop data file.");
      return;
    }
    if (file.size > 12 * 1024) {
      setError("Crop JSON files must be 12 KB or smaller.");
      return;
    }
    let cropData: unknown;
    try {
      cropData = JSON.parse(await file.text());
    } catch {
      setError("The selected file is not valid JSON.");
      return;
    }
    const saved = await mutate(() => api<{ id: string; fileName: string }>("/api/admin/crops/import", {
      method: "POST",
      body: JSON.stringify({ cropData, ...(id ? { id } : {}) }),
    }), "crops", true);
    if (saved) setCropImportMessage("Crop imported successfully. Its JSON file is saved in crop data, and the admin and farmer crop lists have been refreshed.");
  }

  async function importManualSeasonalForecast(file: File) {
    setError("");
    setManualForecastMessage("");
    if (!file.name.toLocaleLowerCase().endsWith(".json")) {
      setError("Choose a .json manual seasonal forecast file.");
      return;
    }
    if (file.size > 220 * 1024) {
      setError("Manual seasonal forecast JSON files must be 220 KB or smaller.");
      return;
    }
    let forecast: unknown;
    try {
      forecast = JSON.parse(await file.text());
    } catch {
      setError("The selected manual seasonal forecast file is not valid JSON.");
      return;
    }
    const saved = await mutate(() => api<{ id: string }>("/api/admin/manual-seasonal-forecasts", {
      method: "POST",
      body: JSON.stringify({ filename: file.name, forecast }),
    }), "manualSeasonalForecasts");
    if (saved) {
      setManualForecastMessage(`${file.name} was added. Edit it or choose it as the forecast shown to users.`);
    }
  }

  async function editManualSeasonalForecast(item: AdminManualSeasonalForecast) {
    setError("");
    setManualForecastMessage("");
    setActionBusy(true);
    try {
      const forecast = await api<{ filename: string; forecast: ManualSeasonalForecastJson }>(
        `/api/admin/manual-seasonal-forecasts/${encodeURIComponent(item.id)}`,
      );
      setEditingManualForecastId(item.id);
      setManualForecastFilename(forecast.filename);
      setManualForecastJson(JSON.stringify(forecast.forecast, null, 2));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load the manual seasonal forecast.");
    } finally {
      setActionBusy(false);
    }
  }

  async function saveManualSeasonalForecast(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingManualForecastId) return;
    setError("");
    setManualForecastMessage("");
    let forecast: unknown;
    try {
      forecast = JSON.parse(manualForecastJson);
    } catch {
      setError("The forecast editor contains invalid JSON.");
      return;
    }
    const saved = await mutate(() => api(`/api/admin/manual-seasonal-forecasts/${encodeURIComponent(editingManualForecastId)}`, {
      method: "PATCH",
      body: JSON.stringify({ filename: manualForecastFilename, forecast }),
    }), "manualSeasonalForecasts");
    if (saved) {
      setManualForecastMessage("Manual seasonal forecast updated.");
      setEditingManualForecastId(null);
    }
  }

  async function activateManualSeasonalForecast(item: AdminManualSeasonalForecast) {
    const saved = await mutate(() => api(`/api/admin/manual-seasonal-forecasts/${encodeURIComponent(item.id)}/activate`, {
      method: "POST",
    }), "manualSeasonalForecasts");
    if (saved) {
      setManualForecastMessage(`${item.filename} is now displayed to users.`);
    }
  }

  async function hideManualSeasonalForecast(item: AdminManualSeasonalForecast) {
    const hidden = await mutate(() => api(`/api/admin/manual-seasonal-forecasts/${encodeURIComponent(item.id)}/hide`, {
      method: "POST",
    }), "manualSeasonalForecasts");
    if (hidden) {
      setManualForecastMessage(`${item.filename} is hidden from users.`);
    }
  }

  async function deleteManualSeasonalForecast(item: AdminManualSeasonalForecast) {
    const deleted = await removeItem(
      `/api/admin/manual-seasonal-forecasts/${encodeURIComponent(item.id)}`,
      `manual seasonal forecast "${item.filename}"`,
      "manualSeasonalForecasts",
    );
    if (deleted) {
      setManualForecastMessage(item.active
        ? `${item.filename} was deleted. The next available forecast is now displayed to users.`
        : `${item.filename} was deleted.`);
      if (editingManualForecastId === item.id) setEditingManualForecastId(null);
    }
  }

  async function saveCropImage(id: string, file: File) {
    setError("");
    setCropImportMessage("");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Choose a JPEG, PNG, or WebP crop image.");
      return;
    }
    if (file.size > 450 * 1024) {
      setError("Crop images must be 450 KB or smaller.");
      return;
    }
    let image: string;
    try {
      image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string"
          ? resolve(reader.result)
          : reject(new Error("Could not read the selected crop image."));
        reader.onerror = () => reject(new Error("Could not read the selected crop image."));
        reader.readAsDataURL(file);
      });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not read the selected crop image.");
      return;
    }
    const saved = await mutate(() => api(`/api/admin/crops/${encodeURIComponent(id)}/image`, {
      method: "PUT",
      body: JSON.stringify({ image }),
    }), "crops", true);
    if (saved) setCropImportMessage("Crop image saved and refreshed on both dashboards.");
  }

  async function setVisibility(url: string, active: boolean, section: AdminDataKey, refreshConfig = false): Promise<boolean> {
    return mutate(() => api(url, { method: "PATCH", body: JSON.stringify({ active }) }), section, refreshConfig);
  }

  async function removeItem(url: string, label: string, section: AdminDataKey, refreshConfig = false): Promise<boolean> {
    if (!window.confirm(`Permanently delete ${label}?`)) return false;
    return mutate(() => api(url, { method: "DELETE" }), section, refreshConfig);
  }

  async function updateReportStatus(report: AdminReport, status: AdminReport["status"]) {
    await mutate(() => api(`/api/admin/reports/${encodeURIComponent(report.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        barangay: report.barangay, crop: report.crop, variety: report.variety,
        symptoms: report.symptoms, diagnosis: report.diagnosis, status,
      }),
    }), "reports");
  }

  async function updateBenefit(id: string, update: {
    status?: AdminBenefitRequest["status"]; progressStage?: number; message?: string;
  }) {
    await mutate(() => api(`/api/admin/benefits/${encodeURIComponent(id)}`, {
      method: "PATCH", body: JSON.stringify(update),
    }), "benefits");
  }

  async function updateBenefitOption(event: FormEvent<HTMLFormElement>, option: AdminBenefitOption) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBenefitAdminMessage("");
    const saved = await mutate(() => api(`/api/admin/benefit-options/${encodeURIComponent(option.category)}`, {
      method: "PATCH",
      body: JSON.stringify({ costCredits: Number(form.get("costCredits")) }),
    }), "benefits");
    if (saved) setBenefitAdminMessage(`${option.category} support cost saved.`);
  }

  async function adjustBenefitCredits(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBenefitAdminMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const userId = String(form.get("userId") || "all");
    const saved = await mutate(() => api("/api/admin/benefit-credits", {
      method: "POST",
      body: JSON.stringify({
        ...(userId === "all" ? {} : { userId }),
        operation: form.get("operation"),
        amount: Number(form.get("amount")),
      }),
    }), "benefits");
    if (saved) {
      formElement.reset();
      setCreditTarget("all");
      setBenefitAdminMessage("Farmer credit balances adjusted.");
    }
  }

  async function updateProfileEditRequest(id: string, status: "approved" | "rejected") {
    await mutate(() => api(`/api/admin/farmer-profile-edit-requests/${encodeURIComponent(id)}`, {
      method: "PATCH", body: JSON.stringify({ status }),
    }), "profileEdits");
  }

  async function updateMapLayer(id: MapLayer, active: boolean) {
    await mutate(() => api(`/api/admin/map-layers/${encodeURIComponent(id)}`, {
      method: "PATCH", body: JSON.stringify({ active }),
    }), "mapLayers", true);
  }

  async function moveMapLayer(id: MapLayer, offset: -1 | 1) {
    if (!data) return;
    const sameGroup = data.mapLayers.filter((layer) =>
      isExternalMapLayer(layer.id) === isExternalMapLayer(id));
    const currentIndex = sameGroup.findIndex((layer) => layer.id === id);
    const target = sameGroup[currentIndex + offset];
    if (!target) return;
    const order = data.mapLayers.map((layer) => layer.id);
    const from = order.indexOf(id);
    const to = order.indexOf(target.id);
    [order[from], order[to]] = [order[to], order[from]];
    await mutate(() => api("/api/admin/map-layers/order", {
      method: "PATCH", body: JSON.stringify({ order }),
    }), "mapLayers", true);
  }

  async function saveTerms(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = termsDraft.trim();
    if (content.length < 50 || content.length > 50000) {
      setError("Terms and Conditions must contain 50–50,000 characters.");
      return;
    }
    setActionBusy(true);
    setError("");
    setTermsSaveMessage("");
    try {
      const saved = await api<TermsDocument & { changed: boolean }>("/api/admin/terms", {
        method: "PUT",
        body: JSON.stringify({ content }),
      });
      setTermsDraft(saved.content);
      setTermsSaveMessage(saved.changed
        ? `Terms updated to version ${saved.version}. Users will need to accept this version to continue.`
        : `No changes detected. The current version remains ${saved.version}.`);
      if (!await refreshTerms()) setError("The terms were saved, but the latest version could not be reloaded.");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Terms and Conditions could not be saved.");
    } finally {
      setActionBusy(false);
    }
  }

  const dateLabel = (value: string) => new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`).toLocaleString();
  const layerInfo = (id: MapLayer) => mapLayers.find((layer) => layer.value === id)!;
  const sources = [
    { name: "Current, hourly, daily forecasts", provider: "Open-Meteo", url: "https://open-meteo.com/", data: "Model forecast values for the selected location; refreshed every 15 minutes." },
    { name: "Seasonal crop outlook", provider: "ECMWF SEAS5 via Open-Meteo", url: "https://open-meteo.com/en/docs/seasonal-forecast-api", data: "Monthly mean temperature and precipitation, up to six months; model grid is about 36 km." },
    { name: "Barangay map readings", provider: "Open-Meteo", url: "https://open-meteo.com/", data: "Model estimates at the coordinates configured for active barangays; not ground observations." },
    { name: "Precipitation radar tiles", provider: "RainViewer", url: "https://www.rainviewer.com/", data: "Recent radar frames when available; coverage and freshness depend on the provider." },
    { name: "Map base tiles", provider: "OpenStreetMap contributors", url: "https://www.openstreetmap.org/copyright", data: "Map tile layer and attribution." },
    { name: "Official Philippines radar", provider: "PAGASA / PANaHON", url: "https://www.pagasa.dost.gov.ph/radar", data: "External official radar and satellite map; follow PAGASA for official warnings." },
    { name: "Embedded/external map layers", provider: "Windy, meteoblue, Zoom Earth, MSN Weather, Weather.com", url: "https://www.windy.com/", data: "Provider-hosted maps; each provider controls the data, layers, and availability." },
    { name: "Barangay reference list", provider: "Philippine Standard Geographic Code", url: "https://psgc.gitlab.io/api/barangays/", data: "Initial barangay names and representative map coordinates; coordinates can be maintained here." },
  ];

  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">SYSTEM MANAGEMENT</div><h1>Admin dashboard</h1>
        <p>Manage barangays, crop guidance, community reports, requests, users, weather maps, and data sources.</p></div>
        <button className="outline-button" onClick={() => void refresh()}>↻ Refresh data</button></div>
      {error && <div className="form-error admin-error" role="alert">{error}</div>}
      {cropImportMessage && <div className="admin-success" role="status">{cropImportMessage}</div>}
      {busy && !data ? <div className="loading-panel"><div className="loading-orbit" /><strong>Loading administration data</strong></div> : data && (
        <>
          <div className="admin-dashboard-layout">
            <aside className="admin-tools-sidebar">
              <nav id="admin-section-tabs" className="admin-navigation" aria-label="Administration sections">
                <div className="admin-navigation-heading">
                  <div><div className="eyebrow">WORKSPACE</div><h2>Admin tools</h2></div>
                  <span>Select an area to manage</span>
                </div>
                <div className="admin-navigation-grid">
                  {[...visibleAdminSections, { key: "settings" as const, label: "Settings" }].map(({ key, label }) =>
                    <button key={key} className={section === key ? "active" : ""}
                      aria-current={section === key ? "page" : undefined}
                      onClick={() => setSection(key)}>
                      <span className="admin-navigation-icon" aria-hidden="true">{adminSectionIcons[key]}</span>
                      <span>{label}</span>
                    </button>)}
                </div>
              </nav>
            </aside>
            <div id="admin-dashboard-main" className="admin-dashboard-main">
              {section === "home" && <>
            <section className="admin-system-overview">
              <div className="panel-heading"><div><div className="eyebrow">SYSTEM OVERVIEW</div><h2>Managed service data</h2></div></div>
              <div className="admin-stat-grid admin-system-overview-grid">
                <StatCard label="Active barangays" value={data.barangays.filter((item) => item.active).length} detail="Currently enabled" icon="⌖"
                  onClick={() => navigateToAdminSection("barangays")} />
                <StatCard label="Visible crop guides" value={data.crops.filter((item) => item.active).length} detail="Available to farmers" icon="♧"
                  onClick={() => navigateToAdminSection("crops")} />
                <StatCard label="Published disease reports" value={data.reports.filter((item) => item.status === "published").length} detail="Community reports" icon="⚑"
                  onClick={() => navigateToAdminSection("reports")} />
                <StatCard label="Active weather map layers" value={data.mapLayers.filter((item) => item.active).length} detail="Currently enabled" icon="⌖"
                  onClick={() => navigateToAdminSection("sources")} />
              </div>
              <p className="table-note">Use the tools above to maintain public content and decide what visitors can see. Farmer requests and new disease reports await administrator review.</p>
            </section>
            <div className="admin-stat-grid">
              <StatCard label="Registered accounts" value={data.summary.users.total} detail={`${data.summary.users.admins} administrator${data.summary.users.admins === 1 ? "" : "s"}`} icon="♙"
                onClick={() => navigateToAdminSection("users")} />
              <StatCard label="Active notices" value={data.summary.notices.active || 0} detail={`${data.summary.notices.total} total published`} icon="⚑"
                onClick={() => navigateToAdminSection("overview")} />
              <StatCard label="Pending reports" value={data.reports.filter((report) => report.status === "pending").length} detail={`${data.reports.length} latest reviewed or waiting`} icon="⚑"
                onClick={() => navigateToAdminSection("reports")} />
              <StatCard label="Pending requests" value={data.benefitRequests.filter((request) => request.status === "pending").length} detail={`${data.benefitRequests.length} latest submissions`} icon="⌂"
                onClick={() => navigateToAdminSection("subscriptions")} />
              <StatCard label="Pending profile edits" value={data.profileEditRequests.filter((request) => request.status === "pending").length} detail={`${data.profileHistory.length} profile changes recorded`} icon="♙"
                onClick={() => navigateToAdminSection("profile-edits")} />
            </div>
          </>}
          {section === "overview" && <>
            <section className="panel admin-section notices-admin">
              <div className="panel-heading"><div><div className="eyebrow">ADMIN NEWS</div><h2>Publish notices</h2></div></div>
              <form className="notice-form" onSubmit={(event) => void addNotice(event)}>
                <label>Title<input name="title" minLength={3} maxLength={100} required placeholder="e.g. Service update" /></label>
                <label>Message<textarea name="body" minLength={3} maxLength={1000} rows={3} required placeholder="Write a concise message for visitors." /></label>
                <label>Notice level<select name="severity"><option value="info">Information</option><option value="watch">Watch</option><option value="warning">Warning</option></select></label>
                <label>Publish to<select name="broadcast">
                  <option value="broadcast">Broadcast and notifications</option>
                  <option value="notifications">Notifications only</option>
                </select></label>
                <p className="table-note">Only one notice can be broadcast. Publishing a new broadcast moves the previous one to notifications only.</p>
                {noticeMessage && <div className="inline-message" role="status">{noticeMessage}</div>}
                <button className="primary-button" disabled={noticeBusy}>{noticeBusy ? "Publishing…" : "Publish notice"}</button>
              </form>
              <div className="notice-admin-list"><h3>Recent notices</h3>
                {!data.notices.length && <p className="muted-copy">No notices have been published.</p>}
                {data.notices.map((notice) => (
                  <div className="notice-admin-row" key={notice.id}>
                    <div className="notice-admin-summary">
                      <div className={`notice-admin-dot notice-${notice.severity}`} />
                      <div className="notice-admin-content"><strong>{notice.title}</strong>
                        <span>{notice.active ? "Active" : "Hidden"} · {notice.broadcast ? "Broadcast" : "Notifications only"} · {new Date(`${notice.createdAt.replace(" ", "T")}Z`).toLocaleDateString()}</span></div>
                      <button type="button" className="outline-button" aria-expanded={editingNoticeId === notice.id}
                        aria-controls={`notice-edit-${notice.id}`}
                        onClick={() => setEditingNoticeId(editingNoticeId === notice.id ? null : notice.id)}>
                        {editingNoticeId === notice.id ? "Close" : "Edit"}
                      </button>
                    </div>
                    {editingNoticeId === notice.id && <form id={`notice-edit-${notice.id}`} className="notice-form notice-admin-edit-form"
                      onSubmit={(event) => void saveNotice(event, notice.id)}>
                      <label>Title<input name="title" defaultValue={notice.title} minLength={3} maxLength={100} required /></label>
                      <label className="notice-admin-edit-message">Message<textarea name="body" defaultValue={notice.body} minLength={3} maxLength={1000} rows={3} required /></label>
                      <label>Notice level<select name="severity" defaultValue={notice.severity}>
                        <option value="info">Information</option><option value="watch">Watch</option><option value="warning">Warning</option>
                      </select></label>
                      <label>Visibility<select name="active" defaultValue={notice.active ? "active" : "hidden"}>
                        <option value="active">Active</option><option value="hidden">Hidden</option>
                      </select></label>
                      <label>Publish to<select name="broadcast" defaultValue={notice.broadcast ? "broadcast" : "notifications"}>
                        <option value="broadcast">Broadcast and notifications</option><option value="notifications">Notifications only</option>
                      </select></label>
                      <div className="notice-admin-edit-actions">
                        <button className="primary-button" disabled={actionBusy}>{actionBusy ? "Saving…" : "Save changes"}</button>
                        <button type="button" className="text-button" disabled={actionBusy}
                          onClick={() => setEditingNoticeId(null)}>Cancel</button>
                        <button type="button" className="danger-text" disabled={actionBusy}
                          onClick={() => {
                            if (window.confirm(`Delete the notice “${notice.title}”?`)) void deleteNotice(notice.id);
                          }}>Delete notice</button>
                      </div>
                    </form>}
                  </div>
                ))}
              </div>
            </section>
          </>}
          {section === "barangays" && <section className="panel admin-section admin-management">
            <div className="panel-heading"><div><div className="eyebrow">SERVICE AREA</div><h2>Manage barangays</h2></div>
              <div className="admin-section-tools">
                <AdminSearchField label="barangays" value={searchTerms.barangays} onChange={(value) => updateSearch("barangays", value)} />
                <span className="count-pill">{filteredBarangays.length}{searchTerms.barangays.trim() ? ` / ${data.barangays.length}` : ""}</span>
              </div></div>
            <p className="table-note">Coordinates are representative points used for the weather map. Hiding a barangay removes it from location search, farmer forms, and map readings without deleting its records.</p>
            {historicalClimateMessage && <div className="admin-success" role="status">{historicalClimateMessage}</div>}
            <form className="admin-create-form admin-barangay-form" onSubmit={(event) => void saveBarangay(event)}>
              <label>Barangay name<input name="name" minLength={2} maxLength={80} required placeholder="Name" /></label>
              <label>Latitude<input name="latitude" type="number" step="any" min="-90" max="90" required placeholder="8.61" /></label>
              <label>Longitude<input name="longitude" type="number" step="any" min="-180" max="180" required placeholder="124.89" /></label>
              <button className="primary-button" disabled={actionBusy}>Add barangay</button>
            </form>
            <div className="admin-managed-list">{filteredBarangays.length ? filteredBarangays.map((item) => (
              <div className={`admin-managed-card ${!item.active ? "is-hidden" : ""}`} key={item.id}>
                <div className="admin-managed-summary">
                  <div><strong>{item.name}</strong><span>Latitude {item.latitude} · Longitude {item.longitude}</span></div>
                  <div className="admin-barangay-badges">
                    <span className={`visibility-pill ${item.active ? "visible" : ""}`}>{item.active ? "Visible" : "Hidden"}</span>
                    {item.historicalClimateAvailable && <span className="visibility-pill visible">Historical data</span>}
                  </div>
                  <button type="button" className="outline-button" onClick={() =>
                    setEditingBarangayId(editingBarangayId === item.id ? null : item.id)}>
                    {editingBarangayId === item.id ? "Close edit" : "Edit"}
                  </button>
                </div>
                {editingBarangayId === item.id && (
                  <>
                    <form className="admin-managed-row" onSubmit={(event) => void saveBarangay(event, item.id)}>
                      <label>Name<input name="name" defaultValue={item.name} required /></label>
                      <label>Latitude<input name="latitude" type="number" step="any" defaultValue={item.latitude} required /></label>
                      <label>Longitude<input name="longitude" type="number" step="any" defaultValue={item.longitude} required /></label>
                      <button className="primary-button" disabled={actionBusy}>Save changes</button>
                      <button type="button" className="text-button" disabled={actionBusy} onClick={async () => {
                        const saved = await setVisibility(`/api/admin/barangays/${encodeURIComponent(item.id)}`, !item.active, "barangays", true);
                        if (saved) setEditingBarangayId(null);
                      }}>{item.active ? "Hide barangay" : "Show barangay"}</button>
                      <button type="button" className="danger-text" disabled={actionBusy} onClick={async () => {
                        const deleted = await removeItem(`/api/admin/barangays/${encodeURIComponent(item.id)}`, item.name, "barangays", true);
                        if (deleted) setEditingBarangayId(null);
                      }}>Delete barangay</button>
                      <button type="button" className="text-button" disabled={actionBusy} onClick={() => setEditingBarangayId(null)}>Cancel</button>
                    </form>
                    <div className="admin-crop-import admin-barangay-climate">
                      <div className="admin-crop-import-heading">
                        <div><strong>Historical climate dataset</strong>
                          <span>{item.historicalClimateAvailable
                            ? `${item.historicalClimateFilename ?? "Dataset"} · ${item.historicalClimateCoverage ?? "Coverage unavailable"}`
                            : "No dataset uploaded for this barangay yet."}</span></div>
                        <button type="button" className="outline-button" disabled={actionBusy}
                          onClick={() => {
                            const slug = item.name.toLocaleLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
                            downloadJsonFile(`${slug || "barangay"}-historical-climate-template.json`,
                              historicalClimateJsonTemplate(item.name));
                          }}>Download JSON template</button>
                      </div>
                      {item.historicalClimateAvailable && item.historicalClimateTitle &&
                        <p className="table-note">{item.historicalClimateTitle}</p>}
                      <p className="table-note">Upload one complete calendar year or more with one daily record per date. Partial months are allowed only at the dataset boundaries and are excluded from monthly averages. Files can be up to 13 MB; the template contains a sample row that must be replaced with real data.</p>
                      <div className="admin-forecast-actions">
                        <label className="outline-button admin-forecast-upload">Choose JSON file
                          <input className="farmer-file-input" type="file" accept=".json,application/json" disabled={actionBusy}
                            aria-label={`Choose historical climate JSON for ${item.name}`}
                            onChange={(event) => {
                              const file = event.currentTarget.files?.[0];
                              event.currentTarget.value = "";
                              if (file) void uploadHistoricalClimate(item, file);
                            }} />
                        </label>
                        {item.historicalClimateAvailable && <button type="button" className="danger-text"
                          disabled={actionBusy} onClick={() => void removeHistoricalClimate(item)}>
                          Remove dataset
                        </button>}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )) : <p className="muted-copy">{data.barangays.length ? "No barangays match your search." : "No barangays have been added."}</p>}</div>
          </section>}
          {section === "crops" && <section className="panel admin-section admin-management">
            <div className="panel-heading"><div><div className="eyebrow">FARMER WORKSPACE</div><h2>Manage crop sustainability guides</h2></div>
              <div className="admin-section-tools">
                <AdminSearchField label="crops" value={searchTerms.crops} onChange={(value) => updateSearch("crops", value)} />
                <span className="count-pill">{filteredCrops.length}{searchTerms.crops.trim() ? ` / ${data.crops.length}` : ""}</span>
              </div></div>
            <p className="table-note">Drop a crop JSON file to add it. The imported profile is saved in the crop data folder and refreshed on both dashboards. Import a replacement in a crop's editor to update it; exported files can be edited and re-imported. Add, replace, or delete each crop's image in its editor. Crop score results use the imported temperature, rainfall, water, maturity, and dry-spell data where available. Estimates are weather comparisons, not yield estimates or agronomic advice.</p>
            <div className="admin-crop-import">
              <div className="admin-crop-import-heading">
                <div><strong>Add crop from JSON</strong><span>Drop a JSON file here or choose one from your device.</span></div>
                <button type="button" className="outline-button" disabled={actionBusy}
                  onClick={() => downloadJsonFile("crop-template.json", cropJsonTemplate)}>Download JSON template</button>
              </div>
              <CropJsonDropzone disabled={actionBusy} onImport={(file) => void importCropJson(file)} />
            </div>
            <div className="admin-managed-list admin-crop-list">{filteredCrops.length ? filteredCrops.map((crop) => (
              <details className={`admin-crop-row ${!crop.active ? "is-hidden" : ""}`} key={crop.id}>
                <summary><strong>{crop.name}</strong><span>{crop.group}</span><span className={`visibility-pill ${crop.active ? "visible" : ""}`}>{crop.active ? "Visible" : "Hidden"}</span></summary>
                <div className="admin-crop-editor">
                  <p className="table-note">Replace this crop's data by dropping an updated JSON file. The file's crop name, group, ranges, and profile will be saved together.</p>
                  {(() => {
                    const cropImage = getCropImage(crop.name, crop.imageUrl, crop.imageHidden);
                    return (
                      <div className="admin-crop-image-editor">
                        <div className="admin-crop-image-preview">
                          {cropImage ? <img src={cropImage} alt={`${crop.name} image preview`} /> : <span>No crop image</span>}
                        </div>
                        <div className="admin-crop-image-controls">
                          <label className="outline-button admin-crop-image-upload">{cropImage ? "Replace image" : "Add image"}
                            <input className="farmer-file-input" type="file" accept="image/jpeg,image/png,image/webp" disabled={actionBusy}
                              onChange={(event) => {
                                const file = event.currentTarget.files?.[0];
                                if (file) void saveCropImage(crop.id, file);
                                event.currentTarget.value = "";
                              }} />
                          </label>
                          {cropImage && <button type="button" className="danger-text" disabled={actionBusy}
                            onClick={() => void removeItem(`/api/admin/crops/${encodeURIComponent(crop.id)}/image`, `the ${crop.name} image`, "crops", true)}>Delete image</button>}
                          <small>JPEG, PNG, or WebP · max 450 KB</small>
                        </div>
                      </div>
                    );
                  })()}
                  <CropJsonDropzone disabled={actionBusy} onImport={(file) => void importCropJson(file, crop.id)} />
                  <div className="admin-row-actions">
                    <button type="button" className="outline-button" disabled={actionBusy}
                      onClick={() => downloadJsonFile(`${crop.name.toLocaleLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`, crop.algorithmData || {
                        name: crop.name,
                        group: crop.group,
                        temperatureMin: crop.temperatureMin,
                        temperatureMax: crop.temperatureMax,
                        rainfallMin: crop.rainfallMin,
                        rainfallMax: crop.rainfallMax,
                        summary: crop.summary,
                        note: crop.note,
                      })}>Download crop JSON</button>
                    <button type="button" className="text-button" disabled={actionBusy} onClick={() => void setVisibility(`/api/admin/crops/${encodeURIComponent(crop.id)}`, !crop.active, "crops", true)}>{crop.active ? "Hide from crop sustainability" : "Show on crop sustainability"}</button>
                    <button type="button" className="danger-text" disabled={actionBusy} onClick={() => void removeItem(`/api/admin/crops/${encodeURIComponent(crop.id)}`, crop.name, "crops", true)}>Delete crop</button>
                  </div>
                </div>
              </details>
            )) : <p className="muted-copy">{data.crops.length ? "No crops match your search." : "No crop guides have been added."}</p>}</div>
          </section>}
          {section === "crops" && <section className="panel admin-section admin-management">
            <div className="panel-heading"><div><div className="eyebrow">CROP MODEL</div><h2>Comparison inputs and scoring method</h2></div></div>
            <p className="table-note">This view contains the monthly inputs and calculation details used for crop-fit estimates. Farmer crop cards continue to show the resulting scores.</p>
            {renderCropModelDetails}
          </section>}
          {section === "seasonal-outlook" && <div className="admin-weather-view">{renderWeatherTool("seasonal")}</div>}
          {section === "weather-calculations" && renderWeatherCalculations}
          {section === "seasonal-forecasts" && <section className="panel admin-section admin-management">
            <div className="panel-heading"><div><div className="eyebrow">MANUAL PAGASA DATA</div><h2>Manage manual seasonal forecasts</h2></div>
              <span className="count-pill">{data.manualSeasonalForecasts.length} file{data.manualSeasonalForecasts.length === 1 ? "" : "s"}</span>
            </div>
            <p className="table-note">Upload a forecast JSON file, edit its JSON data, and choose which saved file is displayed in Seasonal Weather and Crop sustainability. Only the active file is public. Replacing the active forecast updates both views; the crop calendar continues to use Open-Meteo.</p>
            <div className="admin-forecast-import">
              <div><strong>Add a manual forecast JSON file</strong><span>Files must follow the PAGASA seasonal outlook format and be 220 KB or smaller.</span></div>
              <div className="admin-forecast-actions">
                <button type="button" className="outline-button"
                  onClick={() => downloadJsonFile("manual-seasonal-forecast-template.json", manualForecastJsonTemplate)}>
                  Download JSON template
                </button>
                <label className="outline-button admin-forecast-upload">Choose JSON file
                  <input className="farmer-file-input" type="file" accept=".json,application/json" disabled={actionBusy}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      if (file) void importManualSeasonalForecast(file);
                      event.currentTarget.value = "";
                    }} />
                </label>
              </div>
            </div>
            {manualForecastMessage && <div className="admin-success" role="status">{manualForecastMessage}</div>}
            {data.manualSeasonalForecasts.length > 0 && !data.manualSeasonalForecasts.some((item) => item.active) &&
              <p className="table-note">No manual seasonal forecast is currently displayed to users.</p>}
            <div className="admin-managed-list admin-manual-forecast-list">
              {data.manualSeasonalForecasts.length ? data.manualSeasonalForecasts.map((item) => (
                <article className={`admin-managed-card${item.active ? "" : " is-hidden"}`} key={item.id}>
                  <div className="admin-managed-summary admin-forecast-summary">
                    <div className="admin-forecast-title"><strong>{item.title}</strong><span>{item.filename} · Updated {new Date(`${item.updatedAt.replace(" ", "T")}Z`).toLocaleString()}</span></div>
                    <span className={`visibility-pill ${item.active ? "visible" : ""}`}>{item.active ? "Displayed to users" : "Not selected"}</span>
                    <button type="button" className="outline-button" disabled={actionBusy}
                      onClick={() => void editManualSeasonalForecast(item)}>Edit JSON</button>
                    {item.active
                      ? <button type="button" className="text-button" disabled={actionBusy}
                        onClick={() => void hideManualSeasonalForecast(item)}>Hide from users</button>
                      : <button type="button" className="text-button" disabled={actionBusy}
                        onClick={() => void activateManualSeasonalForecast(item)}>Display to users</button>}
                    <button type="button" className="danger-text" disabled={actionBusy}
                      onClick={() => void deleteManualSeasonalForecast(item)}>Delete</button>
                  </div>
                </article>
              )) : <p className="muted-copy">No manual seasonal forecasts have been saved.</p>}
            </div>
            {editingManualForecastId && <form className="admin-manual-forecast-editor" onSubmit={(event) => void saveManualSeasonalForecast(event)}>
              <div className="panel-heading"><div><div className="eyebrow">EDIT SAVED FILE</div><h3>Update forecast JSON</h3></div></div>
              <label>JSON filename<input value={manualForecastFilename} onChange={(event) => setManualForecastFilename(event.target.value)}
                maxLength={120} required /></label>
              <label>Forecast JSON<textarea value={manualForecastJson} onChange={(event) => setManualForecastJson(event.target.value)}
                rows={20} maxLength={230000} spellCheck={false} required /></label>
              <div className="admin-row-actions">
                <button className="primary-button" disabled={actionBusy}>{actionBusy ? "Saving…" : "Save forecast changes"}</button>
                <button type="button" className="text-button" disabled={actionBusy}
                  onClick={() => setEditingManualForecastId(null)}>Cancel</button>
              </div>
            </form>}
          </section>}
          {section === "reports" && <section className="panel admin-section admin-management">
            <div className="panel-heading"><div><div className="eyebrow">COMMUNITY MODERATION</div><h2>Disease reports</h2></div>
              <div className="admin-section-tools">
                <AdminSearchField label="disease reports" value={searchTerms.reports} onChange={(value) => updateSearch("reports", value)} />
                <span className="count-pill">{filteredReports.length}{searchTerms.reports.trim() ? ` / ${data.reports.length}` : ""}</span>
              </div></div>
            <p className="table-note">New farmer reports stay pending until published. Hidden reports are not shown in the public community feed.</p>
            {!data.reports.length ? <p className="muted-copy">No disease reports have been submitted.</p> : !filteredReports.length ?
              <p className="muted-copy">No disease reports match your search.</p> : filteredReports.map((report) => (
            <article className={`admin-report-row${report.hasPhoto ? " has-photo" : ""}`} key={report.id}>
              <div className="admin-report-info">
                <div className="admin-report-heading"><div><strong>{report.farmerName}</strong><span>{report.authorEmail} · {dateLabel(report.createdAt)}</span></div>
                  <select value={report.status} disabled={actionBusy} aria-label={`Status or actions for ${report.crop} report`}
                    onChange={(event) => {
                      const select = event.currentTarget;
                      const action = select.value;
                      if (action === "delete") {
                        void removeItem(`/api/admin/reports/${encodeURIComponent(report.id)}`, "this disease report", "reports")
                          .then((deleted) => { if (!deleted) select.value = report.status; });
                      } else if (action === "pending" || action === "published" || action === "hidden") {
                        void updateReportStatus(report, action);
                      }
                    }}>
                    <option value="pending">Pending review</option><option value="published">Publish</option><option value="hidden">Hide</option>
                    <option value="delete">Delete report…</option>
                  </select>
                </div>
                <dl className="admin-report-details">
                  <div><dt>Barangay</dt><dd>{report.barangay}</dd></div>
                  <div><dt>Crop type</dt><dd>{report.crop}</dd></div>
                  <div><dt>Variety</dt><dd>{report.variety || "Not provided"}</dd></div>
                  <div className="admin-report-symptoms"><dt>Observed symptoms</dt><dd>{report.symptoms}</dd></div>
                  {report.diagnosis && <div className="admin-report-symptoms"><dt>AI-determined disease (unverified)</dt><dd>{report.diagnosis}</dd></div>}
                  {report.recommendation && <div className="admin-report-symptoms"><dt>AI situation recommendation (unverified)</dt><dd>{report.recommendation}</dd></div>}
                </dl>
              </div>
                {report.hasPhoto && <img className="farmer-report-image admin-report-image"
                  src={`/api/admin/reports/${encodeURIComponent(report.id)}/photo`}
                  alt={`Photo submitted with ${report.crop} report from ${report.barangay}`} loading="lazy" />}
              </article>
            ))}
          </section>}
          {section === "subscriptions" && <div className="admin-benefit-dashboard">
            <section className="panel admin-section admin-management">
              <div className="panel-heading"><div><div className="eyebrow">MUNICIPAL SUPPORT</div><h2>Credits and support costs</h2></div></div>
              <p className="table-note">Farmer accounts start with 1,000 credits. A request spends its listed cost when submitted; declining it refunds those credits. New support-option costs default to 750 credits.</p>
              {benefitAdminMessage && <div className="inline-message" role="status">{benefitAdminMessage}</div>}
              <div className="admin-benefit-tools-grid">
                <div className="admin-benefit-cost-list">
                  <h3>Support option costs</h3>
                  {data.benefitOptions.map((option) => (
                    <form className="admin-benefit-cost-form" key={option.category}
                      onSubmit={(event) => void updateBenefitOption(event, option)}>
                      <label>{option.category}<input name="costCredits" type="number" min="0" max="1000000" step="1"
                        defaultValue={option.costCredits} required /></label>
                      <button className="outline-button" disabled={actionBusy}>Save cost</button>
                    </form>
                  ))}
                </div>
                <div className="admin-benefit-credit-adjust">
                  <h3>Adjust farmer credits</h3>
                  <form className="notice-form" onSubmit={(event) => void adjustBenefitCredits(event)}>
                    <label>Account<select name="userId" value={creditTarget}
                      onChange={(event) => setCreditTarget(event.target.value)}>
                      <option value="all">All farmer accounts</option>
                      {data.benefitAccounts.map((account) =>
                        <option key={account.id} value={account.id}>{account.email} · {account.credits.toLocaleString()} credits</option>)}
                    </select></label>
                    <label>Adjustment<select name="operation" defaultValue="add">
                      <option value="add">Add credits</option><option value="subtract">Subtract credits</option>
                    </select></label>
                    <label>Amount<input name="amount" type="number" min="1" max="1000000" step="1" required /></label>
                    <button className="primary-button" disabled={actionBusy || !data.benefitAccounts.length}>Apply adjustment</button>
                  </form>
                  <p className="table-note">Subtractions never reduce a balance below zero. Selecting all applies the adjustment to every farmer account.</p>
                </div>
              </div>
            </section>
            <section className="panel admin-section admin-management">
              <div className="panel-heading"><div><div className="eyebrow">MUNICIPAL SUPPORT</div><h2>Subscription requests</h2></div>
                <div className="admin-section-tools">
                  <AdminSearchField label="subscription requests" value={searchTerms.subscriptions} onChange={(value) => updateSearch("subscriptions", value)} />
                  <span className="count-pill">{filteredSubscriptions.length}{searchTerms.subscriptions.trim() ? ` / ${data.benefitRequests.length}` : ""}</span>
                </div></div>
              <p className="table-note">Accept or decline each request, advance package checkpoints, and send a message. Farmers can see the selected handoff method and current progress.</p>
            {!data.benefitRequests.length ? <p className="muted-copy">No subscription requests have been submitted.</p> : !filteredSubscriptions.length ?
              <p className="muted-copy">No subscription requests match your search.</p> : (
              <div className="admin-subscription-list">{filteredSubscriptions.map((item) => (
                <article className="admin-subscription-row" key={item.id}>
                  <div className="admin-report-heading"><div><strong>{item.category} · {item.barangay}</strong><span>{item.farmerEmail} · {dateLabel(item.createdAt)}</span></div>
                    <span className={`request-status status-${item.status}`}>
                      {item.status === "approved" ? "Accepted" : item.status === "fulfilled" ? "Completed" : item.status}</span></div>
                  <div className="admin-subscription-handoff">{item.deliveryMethod === "pickup" ? "Farmer pickup" : "Package delivery"} · {item.creditCost ? `${item.creditCost} credits` : "No credits charged"}{item.creditsRefunded ? " · Refunded" : ""}</div>
                  <p>{item.details}</p>
                  <div className="admin-subscription-actions">
                    <button className="primary-button" disabled={actionBusy || item.status === "approved" || item.status === "fulfilled"} onClick={() => void updateBenefit(item.id, { status: "approved" })}>Accept</button>
                    <button className="outline-button" disabled={actionBusy || item.status === "rejected"} onClick={() => void updateBenefit(item.id, { status: "rejected" })}>Decline</button>
                    <select value={item.status} disabled={actionBusy} aria-label={`Update subscription request from ${item.farmerEmail}`}
                      onChange={(event) => void updateBenefit(item.id, { status: event.target.value as AdminBenefitRequest["status"] })}>
                      <option value="pending">Pending</option><option value="approved">Accepted</option>
                      <option value="fulfilled">Fulfilled</option><option value="rejected">Declined</option>
                    </select>
                  </div>
                  <AdminPackageCheckpointBar item={item}
                    disabled={actionBusy || !["approved", "fulfilled"].includes(item.status)}
                    onSelect={(progressStage) => void updateBenefit(item.id, { progressStage })} />
                  <form className="admin-message-form" onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    void updateBenefit(item.id, { message: String(form.get("message") || "") });
                  }}>
                    <label>Message to user<textarea name="message" rows={2} minLength={1} maxLength={1000} defaultValue={item.adminMessage || ""} required
                      placeholder="Write an update or explain the decision." /></label>
                    <button className="outline-button" disabled={actionBusy}>Send message</button>
                  </form>
                </article>
              ))}</div>
            )}
            </section>
          </div>}
          {section === "profile-edits" && <div className="admin-profile-edits">
            <section className="panel admin-section admin-management">
              <div className="panel-heading"><div><div className="eyebrow">FARMER ACCOUNTS</div><h2>Profile edit requests</h2></div>
                <div className="admin-section-tools">
                  <AdminSearchField label="profile edit requests" value={searchTerms.profileEdits}
                    onChange={(value) => updateSearch("profileEdits", value)} />
                  <span className="count-pill">{filteredProfileEditRequests.length}</span>
                </div></div>
              <p className="table-note">Approving a request gives that farmer one opportunity to edit their name, barangay, and preferred crops. Email addresses are never editable. Completed changes appear in the history below.</p>
              {!filteredProfileEditRequests.length ? <p className="muted-copy">No profile edit requests match your search.</p> : (
                <div className="admin-profile-edit-list">{filteredProfileEditRequests.map((item) => (
                  <article className="admin-profile-edit-row" key={item.id}>
                    <div className="admin-report-heading">
                      <div><strong>{item.farmerEmail}</strong><span>Requested {dateLabel(item.requestedAt)}
                        {item.reviewedByEmail ? ` · reviewed by ${item.reviewedByEmail}` : ""}</span></div>
                      <span className={`request-status status-${item.status}`}>
                        {item.status === "approved" ? "Approved · awaiting farmer" :
                          item.status === "completed" ? "Completed" : item.status}</span>
                    </div>
                    <div className="admin-profile-edit-current">
                      <strong>Current profile</strong>
                      <AdminFarmerProfileSnapshot profile={item.currentProfile} />
                    </div>
                    {item.status === "pending" ? <div className="admin-profile-edit-actions">
                      <button type="button" className="primary-button" disabled={actionBusy}
                        onClick={() => void updateProfileEditRequest(item.id, "approved")}>Approve edit request</button>
                      <button type="button" className="outline-button" disabled={actionBusy}
                        onClick={() => void updateProfileEditRequest(item.id, "rejected")}>Reject</button>
                    </div> : item.status === "approved" ?
                      <p className="muted-copy">The farmer can now submit one profile update. The approval is consumed when they save.</p> :
                      item.status === "rejected" ?
                        <p className="muted-copy">This request was declined; the farmer must submit a new request to try again.</p> :
                        <p className="muted-copy">The approved profile update is recorded in the change history below.</p>}
                  </article>
                ))}</div>
              )}
            </section>
            <section className="panel admin-section admin-management">
              <div className="panel-heading"><div><div className="eyebrow">AUDIT TRAIL</div><h2>Profile change history</h2></div>
                <span className="count-pill">{filteredProfileHistory.length}</span></div>
              <p className="table-note">Each completed edit preserves the full profile before and after the farmer's approved update.</p>
              {!filteredProfileHistory.length ? <p className="muted-copy">No approved profile changes have been saved.</p> : (
                <div className="admin-profile-history-list">{filteredProfileHistory.map((entry) => (
                  <article className="admin-profile-history-row" key={entry.id}>
                    <div className="admin-report-heading">
                      <div><strong>{entry.farmerEmail}</strong><span>Updated {dateLabel(entry.updatedAt)} by {entry.editorEmail}
                        {entry.approvedByEmail ? ` · approved by ${entry.approvedByEmail}` : ""}</span></div>
                    </div>
                    <div className="admin-profile-history-comparison">
                      <div><strong>Previous inputs</strong><AdminFarmerProfileSnapshot profile={entry.previousProfile} /></div>
                      <div><strong>Updated inputs</strong><AdminFarmerProfileSnapshot profile={entry.updatedProfile} /></div>
                    </div>
                  </article>
                ))}</div>
              )}
            </section>
          </div>}
          {section === "users" && <section className="panel admin-section admin-management">
            <div className="panel-heading"><div><div className="eyebrow">ACCOUNT ACTIVITY</div><h2>Monitor users</h2></div>
              <div className="admin-section-tools">
                <AdminSearchField label="users" value={searchTerms.users} onChange={(value) => updateSearch("users", value)} />
                <span className="count-pill">{filteredUsers.length}{searchTerms.users.trim() ? ` / ${data.users.length}` : ""}</span>
              </div></div>
            <p className="table-note">Shows account status, role, recent authenticated activity, current sessions, public reports, and submitted support requests. No passwords or session tokens are exposed.</p>
            <div className="table-scroll"><table className="admin-users-table admin-monitor-table"><thead><tr>
              <th>Email</th><th>Joined</th><th>Last active</th><th>Sessions</th><th>Reports</th><th>Requests</th><th>Role</th><th>Change role</th><th>Status</th><th>Account</th>
            </tr></thead><tbody>{filteredUsers.length ? filteredUsers.map((account) => (
              <Fragment key={account.id}>
                <tr><td className="strong-cell">{account.email}</td><td>{dateLabel(account.createdAt)}</td>
                  <td>{account.lastSeenAt ? dateLabel(account.lastSeenAt) : "Not active yet"}</td><td>{account.activeSessions || 0}</td>
                  <td>{account.reportCount || 0}</td><td>{account.requestCount || 0}</td>
                  <td><span className={`role-chip role-${account.role}`}>{account.role}</span></td>
                  <td><select value={account.role} disabled={actionBusy || account.email === userEmail} onChange={(event) => void changeRole(account.id, event.target.value as "user" | "admin")}
                    aria-label={`Change role for ${account.email}`}><option value="user">User</option><option value="admin">Admin</option></select></td>
                  <td><span className={`role-chip account-status-${account.status || "active"}`}>{account.status || "active"}
                    {account.status === "banned" && account.bannedUntil ? ` until ${dateLabel(account.bannedUntil)}` : ""}</span></td>
                  <td><button type="button" className="text-button" disabled={actionBusy || account.email === userEmail}
                    onClick={() => setEditingUserId(editingUserId === account.id ? null : account.id)}>
                    {editingUserId === account.id ? "Close" : "Edit"}
                  </button></td>
                </tr>
                {editingUserId === account.id && <tr className="admin-user-edit-row">
                  <td colSpan={10}><div className="admin-user-edit">
                    <strong>Manage {account.email}</strong>
                    <div className="admin-row-actions">
                      <button type="button" className="outline-button" disabled={actionBusy || account.status === "active"}
                        onClick={() => void changeAccountStatus(account.id, "activate")}>Activate</button>
                      <button type="button" className="outline-button" disabled={actionBusy || account.status === "inactive"}
                        onClick={() => void changeAccountStatus(account.id, "deactivate")}>Deactivate</button>
                      <label className="ban-duration">Temporary ban
                        <select value={banDurationHours} disabled={actionBusy} onChange={(event) => setBanDurationHours(Number(event.target.value))}>
                          <option value={1}>1 hour</option><option value={24}>24 hours</option>
                          <option value={168}>7 days</option><option value={720}>30 days</option>
                          <option value={2160}>90 days</option><option value={4320}>180 days</option>
                          <option value={8760}>365 days</option>
                        </select>
                      </label>
                      <button type="button" className="outline-button" disabled={actionBusy}
                        onClick={() => void changeAccountStatus(account.id, "temporary-ban")}>Apply temporary ban</button>
                      <button type="button" className="danger-text" disabled={actionBusy}
                        onClick={() => void changeAccountStatus(account.id, "permanent-ban")}>Ban permanently</button>
                      <button type="button" className="danger-text" disabled={actionBusy}
                        onClick={() => void deleteAccount(account)}>Delete account</button>
                    </div>
                  </div></td>
                </tr>}
              </Fragment>
            )) : <tr><td colSpan={10} className="muted-copy">{data.users.length ? "No users match your search." : "No users to show."}</td></tr>}</tbody></table></div>
            <p className="table-note">Showing latest 200 accounts. Account actions immediately invalidate all of that user's sessions. Temporary bans expire automatically; deleted users' notices are retained under the acting administrator.</p>
          </section>}
          {section === "sources" && <div className="admin-source-layout">
            <section className="panel admin-section admin-management">
              <div className="panel-heading"><div><div className="eyebrow">DATA TRANSPARENCY</div><h2>Data sources</h2></div></div>
              <div className="admin-source-list">{sources.map((source) => <article className="admin-source-row" key={source.name}>
                <div><strong>{source.name}</strong><span>{source.provider}</span><p>{source.data}</p></div>
                <a href={source.url} target="_blank" rel="noopener noreferrer">Provider ↗</a>
              </article>)}</div>
              <p className="table-note">Weather and seasonal values are provider model outputs, not local ground observations. Forecast suitability and map point values carry provider uncertainty; follow official PAGASA advisories for warnings.</p>
            </section>
            <section className="panel admin-section admin-management">
              <div className="panel-heading"><div><div className="eyebrow">WEATHER MAP CONTROLS</div><h2>Activate or deactivate map layers</h2></div>
                <span className="count-pill">{data.mapLayers.filter((layer) => layer.active).length} active</span></div>
              <p className="table-note">Arrange the maps and enable or disable layers. Disabled layers are removed from visitor menus; at least one layer must remain active.</p>
              {([false, true] as const).map((external) => {
                const groupLayers = data.mapLayers.filter((layer) => isExternalMapLayer(layer.id) === external);
                return <div className="admin-map-layer-group" key={String(external)}>
                  <h3>{external ? "External maps · open outside the app" : "Internal maps · open within the app"}</h3>
                  <div className="admin-map-layer-list">{groupLayers.map((layer, index) => {
                    const info = layerInfo(layer.id);
                    return <div className="admin-map-layer-row" key={layer.id}>
                      <span><strong>{info.label}</strong><small>{info.description}</small><small className="admin-map-source">Source: {mapLegend(layer.id, "metric").source}</small></span>
                      <div className="admin-map-layer-actions">
                        <button type="button" className="admin-map-layer-move" disabled={actionBusy || index === 0}
                          aria-label={`Move ${info.label} up`} onClick={() => void moveMapLayer(layer.id, -1)}>↑</button>
                        <button type="button" className="admin-map-layer-move" disabled={actionBusy || index === groupLayers.length - 1}
                          aria-label={`Move ${info.label} down`} onClick={() => void moveMapLayer(layer.id, 1)}>↓</button>
                        <input type="checkbox" aria-label={`Enable ${info.label}`} checked={Boolean(layer.active)}
                          disabled={actionBusy || (Boolean(layer.active) && data.mapLayers.filter((item) => item.active).length === 1)}
                          onChange={(event) => void updateMapLayer(layer.id, event.target.checked)} />
                      </div>
                    </div>;
                  })}</div>
                </div>;
              })}
            </section>
          </div>}
          {section === "terms" && <section className="panel admin-section admin-management admin-terms-editor">
            <div className="panel-heading"><div><div className="eyebrow">PUBLIC ACCOUNT TERMS</div><h2>Edit Terms and Conditions</h2></div>
              <span className="count-pill">Version {terms.version}</span></div>
            <p className="table-note">This text is shown after sign-in and on the Information page. Updating it creates a new version, and every account must explicitly accept that version before returning to its workspace. Markdown headings, lists, and bold text are supported.</p>
            <p className="table-note">Last updated: {terms.updatedAt ? dateLabel(terms.updatedAt) : "Not yet edited"}</p>
            {termsSaveMessage && <div className="admin-success" role="status">{termsSaveMessage}</div>}
            <form className="admin-terms-form" onSubmit={(event) => void saveTerms(event)}>
              <label htmlFor="admin-terms-content">Terms and Conditions text</label>
              <textarea id="admin-terms-content" value={termsDraft} onChange={(event) => setTermsDraft(event.target.value)}
                maxLength={50000} rows={24} required />
              <div className="admin-terms-footer">
                <span>{termsDraft.length.toLocaleString()} / 50,000 characters</span>
                <button className="primary-button" type="submit" disabled={actionBusy || termsDraft.trim().length < 50}>
                  {actionBusy ? "Saving…" : "Save Terms and Conditions"}
                </button>
              </div>
            </form>
          </section>}
          {section === "settings" && <div className="settings-grid admin-settings-grid">
            <section className="panel settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon">☼</span>
                <div><h2>Dashboard appearance</h2><p>Choose the color theme for your administrator dashboard.</p></div>
              </div>
              <label className="settings-row">
                <span><strong>Color theme</strong><small>Currently using {theme} mode.</small></span>
                <select value={theme} onChange={(event) => setTheme(event.target.value as "light" | "dark")}>
                  <option value="light">Light</option><option value="dark">Dark</option>
                </select>
              </label>
            </section>
            <section className="panel settings-card settings-experiences-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon">☷</span>
                <div><h2>Manage experiences</h2><p>Drag dashboard sections into your preferred order. These preferences are saved on this browser.</p></div>
              </div>
              <div className="admin-experience-groups">
                <div className="admin-experience-group">
                  <h3>Dashboard options</h3>
                  <div className="admin-experience-list">
                    {visibleAdminSections.map((item, index) => (
                      <div className={`admin-experience-row${dropTargetAdminExperience === item.key ? " is-drop-target" : ""}`} key={item.key}
                        onDragOver={(event) => {
                          event.preventDefault();
                          if (draggedAdminExperience !== item.key) setDropTargetAdminExperience(item.key);
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          if (draggedAdminExperience) reorderAdminExperience(draggedAdminExperience, item.key);
                          setDraggedAdminExperience(null);
                          setDropTargetAdminExperience(null);
                        }}>
                        <button type="button" className="admin-experience-drag-handle" draggable
                          aria-label={`Drag ${item.label} to change its placement`}
                          onDragStart={(event) => {
                            event.dataTransfer.effectAllowed = "move";
                            event.dataTransfer.setData("text/plain", item.key);
                            setDraggedAdminExperience(item.key);
                          }}
                          onDragEnd={() => {
                            setDraggedAdminExperience(null);
                            setDropTargetAdminExperience(null);
                          }}>⠿</button>
                        <strong>{item.label}</strong>
                        <div className="admin-experience-actions">
                          <button type="button" className="admin-experience-move" disabled={index === 0}
                            aria-label={`Move ${item.label} up`} onClick={() => moveAdminExperience(item.key, -1)}>↑</button>
                          <button type="button" className="admin-experience-move" disabled={index === visibleAdminSections.length - 1}
                            aria-label={`Move ${item.label} down`} onClick={() => moveAdminExperience(item.key, 1)}>↓</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <p className="table-note">All dashboard options remain available, and Settings always stays at the end of the dashboard tabs.</p>
              <label className="settings-row admin-startup-row">
                <span><strong>Dashboard startup</strong><small>Choose which visible section opens when you sign in.</small></span>
                <select value={visibleAdminSections.some((item) => item.key === defaultSection) ? defaultSection : visibleAdminSections[0].key} onChange={(event) => {
                  const next = event.target.value as AdminSection;
                  if (visibleAdminSections.some((item) => item.key === next)) setDefaultSection(next);
                }}>
                  {visibleAdminSections.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
                </select>
              </label>
            </section>
            <section className="panel settings-card admin-account-settings">
              <div className="settings-card-heading">
                <span className="settings-card-icon">♙</span>
                <div><h2>Administrator account</h2><p>Signed in account details for this dashboard.</p></div>
              </div>
              <div className="settings-scope">
                <strong>{userEmail}</strong>
                <span>Administrator access · Sign out using the account control in the top bar.</span>
              </div>
            </section>
          </div>}
            </div>
          </div>
        </>
      )}
    </>
  );
}

function CropJsonDropzone({ disabled, onImport }: { disabled: boolean; onImport: (file: File) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [selectionError, setSelectionError] = useState("");

  function selectFiles(files: FileList | null) {
    setSelectionError("");
    if (!files?.length) return;
    if (files.length !== 1) {
      setSelectionError("Choose one crop JSON file at a time.");
      return;
    }
    onImport(files[0]);
  }

  return (
    <div className={`crop-json-dropzone${dragging ? " is-dragging" : ""}`} onDragOver={(event) => {
      event.preventDefault();
      if (!disabled) setDragging(true);
    }} onDragLeave={() => setDragging(false)} onDrop={(event) => {
      event.preventDefault();
      setDragging(false);
      if (!disabled) selectFiles(event.dataTransfer.files);
    }}>
      <input ref={inputRef} className="farmer-file-input" type="file" accept=".json,application/json" disabled={disabled}
        onChange={(event) => {
          selectFiles(event.currentTarget.files);
          event.currentTarget.value = "";
        }} />
      <span className="crop-json-drop-icon" aria-hidden="true">{"{}"}</span>
      <div><strong>Drop a .json file here</strong><span>Crop profile or exported crop JSON · max 12 KB</span></div>
      <button type="button" className="outline-button" disabled={disabled} onClick={() => inputRef.current?.click()}>
        Choose JSON file
      </button>
      {selectionError && <span className="crop-json-error" role="alert">{selectionError}</span>}
    </div>
  );
}

function StatCard({ label, value, detail, icon, onClick }: {
  label: string; value: string | number; detail: string; icon: string; onClick?: () => void;
}) {
  const contents = <><span className="admin-stat-icon" aria-hidden="true">{icon}</span>
    <div><span className="metric-label">{label}</span><strong>{value}</strong><small>{detail}</small></div></>;
  if (onClick) {
    return <button type="button" className="panel admin-stat-card admin-stat-card-clickable"
      aria-label={`Open ${label} management`} onClick={onClick}>{contents}</button>;
  }
  return <section className="panel admin-stat-card">{contents}</section>;
}

export default AdminDashboard;

