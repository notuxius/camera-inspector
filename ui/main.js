
import { cameraPhotoFormat, companions, discoveredWifiAddress, hasLensShutter, live, lowerBound, modelSelection, parseManualCount, parseUsageDuration, rating, reportedCount, usage, validAddress } from "./camera.js";
import { cameraModels } from "./catalog.js";

const invoke = window.__TAURI__.core.invoke;
const el = id => document.getElementById(id);
const text = (id, value) => { el(id).textContent = value; };
const visible = (id, show) => { el(id).hidden = !show; };
const number = value => new Intl.NumberFormat(locale).format(value);
const percent = (value, digits = 0) => new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
const swatches = { Low: "success", Elevated: "warning", High: "error" };
const success = new Set(["CameraConnected", "PhotoOpened"]);
const failure = new Set(["CameraDisconnected", "OpenFailed", "ScanFailed", "PhotoOpenFailed"]);
const connectionStatuses = ["NoCameraDetected", "ManualSelection", "Scanning", "ReadingCamera", "OpeningPhoto", ...success, ...failure];
const languages = {
  ar: ["العربية", "ar-SA"], bn: ["বাংলা", "bn-BD"], zh: ["简体中文", "zh-CN"], arz: ["العربية المصرية", "ar-EG"],
  en: ["English", "en-US"], fr: ["Français", "fr-FR"], de: ["Deutsch", "de-DE"], hi: ["हिन्दी", "hi-IN"],
  id: ["Bahasa Indonesia", "id-ID"], ja: ["日本語", "ja-JP"], pcm: ["Naijíriá Píjin", "en-NG"], pt: ["Português (Brasil)", "pt-BR"],
  ru: ["Русский", "ru-RU"], es: ["Español", "es-ES"], uk: ["Українська", "uk-UA"], ur: ["اردو", "ur-PK"],
};
const localeCache = new Map();
const busySelects = new WeakSet();
let preferences;
let catalog;
let fallback;
let locale = "en-US";
let report = null;
let manual = null;
let serviceReadings = {};
let devices = [];
let activeDevice = "";
let status = "NoCameraDetected";
let lastFeedbackFailure = null;
let readingFeedbackFailure = null;
let wifiFeedbackFailure = null;
let helpOverride = null;
let busy = false;
let wifiBusy = false;

function t(key, ...args) {
  return (catalog[key] ?? fallback[key] ?? key).replace(/\{(\d+)(?::(N0|d))?\}/g, (_, i, format) => {
    if (format === "N0") return number(args[i]);
    if (format === "d") return new Date(args[i]).toLocaleDateString(locale);
    return String(args[i] ?? "");
  });
}

function updateSelectAvailability(select) {
  select.disabled = select.options.length === 0 || busySelects.has(select);
}

function setSelectBusy(select, active) {
  if (active) busySelects.add(select);
  else busySelects.delete(select);
  updateSelectAvailability(select);
}

function setupSelect(select, options) {
  select.replaceChildren(...options.map(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    return option;
  }));
  updateSelectAvailability(select);
}

function systemLanguage() {
  for (const tag of navigator.languages) {
    const language = tag.toLowerCase().split("-")[0];
    if (languages[language]) return language;
  }
  return "en";
}

async function setLanguage() {
  const code = preferences.language === "system" ? systemLanguage() : preferences.language;
  locale = languages[code][1];
  if (!localeCache.has(code)) localeCache.set(code, JSON.parse(await invoke("catalog", { language: code })));
  catalog = localeCache.get(code);
  document.documentElement.lang = code;
  document.documentElement.dir = ["ar", "arz", "ur"].includes(code) ? "rtl" : "ltr";
  for (const item of document.querySelectorAll("[data-tr]")) item.textContent = t(item.dataset.tr);
  setupSelect(el("language"), [["system", t("SystemOption")], ...Object.entries(languages).map(([key, [label]]) => [key, label])]);
  el("language").value = preferences.language;
  showThemeChoice();
  el("scale").setAttribute("aria-label", t("UsageScale"));
  text("version", t("Version", preferences.version));
  if (!el("manual-error").hidden) text("manual-error", t("InvalidCount"));
  render();
  renderPicker();
  await fitConnectionBar();
}

async function fitConnectionBar() {
  const dashboard = document.querySelector(".dashboard");
  const measure = dashboard.querySelector(".connection").cloneNode(true);
  measure.classList.add("connection-measure");
  measure.inert = true;
  measure.querySelector(".device-picker").remove();
  for (const item of measure.querySelectorAll("[id]")) item.removeAttribute("id");
  dashboard.append(measure);
  const label = measure.querySelector(".status-message");
  let widest = 0;
  for (const key of connectionStatuses) {
    label.textContent = t(key);
    widest = Math.max(widest, measure.getBoundingClientRect().width);
  }
  measure.remove();

  const padding = parseFloat(getComputedStyle(dashboard).getPropertyValue("--wide-padding"));
  const required = Math.max(820, Math.ceil(widest + 2 * padding + 20));
  const available = Math.floor(screen.availWidth - 24);
  const minWidth = available > 0 ? Math.min(required, available) : required;
  await invoke("fit_window", { minWidth });
}

function showStatus() {
  text("connection", t(status));
  visible("report-reading-problem", failure.has(status) ||
    (status === "NoCameraDetected" && readingFeedbackFailure?.error_code === "no_camera_detected"));
  const body = document.documentElement.style;
  const state = success.has(status) ? "success" : failure.has(status) ? "error" : "muted";
  const activeError = report?.reading.deviceErrorCode > 0;
  body.setProperty("--state-color", "var(--" + state + ")");
  if (status !== "Scanning" && status !== "ReadingCamera") {
    const camera = state === "success" ? (activeError ? "medium" : "low") : state === "error" ? "high" : "muted";
    body.setProperty("--camera-color", "var(--" + camera + ")");
  }
}

function setStatus(key) {
  status = key;
  showStatus();
}

function countText(value, bound) {
  return (bound && value > 0 ? "≤ " : "") + number(value);
}

function showReadingValue(id, value, missing, direction = "ltr") {
  const field = el(id);
  const notRead = value == null && missing != null;
  field.textContent = value ?? missing ?? "—";
  field.toggleAttribute("data-not-read", notRead);
  field.dir = notRead ? "" : direction;
}

const usageInputs = {
  power: parseManualCount,
  clips: parseManualCount,
  "powered-time": parseUsageDuration,
  "recording-time": parseUsageDuration,
};

function formatDuration(totalMinutes) {
  const unitText = (value, unit) => new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short" }).format(value);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return [hours ? unitText(hours, "hour") : "", minutes || !hours ? unitText(minutes, "minute") : ""].filter(Boolean).join(" ");
}

function renderCameraUsage(reading) {
  visible("camera-use", Boolean(reading));
  if (!reading) return;
  for (const [key, parse] of Object.entries(usageInputs)) {
    const value = serviceReadings[key]?.value;
    const label = value == null ? null : (parse === parseUsageDuration ? formatDuration(value) : number(value));
    showReadingValue("usage-" + key, label == null ? null : t("EnteredUsageValue", label), t("ReadingNotRead"), "");
  }
  for (const [row, field, value, bound] of [
    ["power-wake-row", "usage-power-wake", reading.powerWakeCount, false],
    ["shutter-total-row", "usage-shutter-total", reading.totalShutterBound, true],
    ["mirror-count-row", "usage-mirror", reading.mirrorActuations, false],
  ]) {
    visible(row, value != null);
    showReadingValue(field, value == null ? null : countText(value, bound), null);
  }
}

function render() {
  const reading = report?.reading;
  const isLive = live(reading);
  const isManualModel = reading?.source === "Manual";
  const missing = isLive ? t("ReadingNotRead") : null;
  const durability = rating(reading);
  const max = durability?.[0];
  const count = manual === null ? reading?.count : { value: manual, kind: "Mechanical", isUpperBound: false };
  const score = usage(count, max);
  const reported = reportedCount(reading);
  const showReported = Boolean(reported && count?.kind === "Mechanical" && (!count.isUpperBound || count.value === 0));
  const zone = score?.zone;
  const ratio = count?.isUpperBound ? Math.ceil((score?.ratio ?? 0) * 1000) / 1000 : Math.floor((score?.ratio ?? 0) * 1000) / 1000;
  const displayedPercent = score ? (count.isUpperBound && count.value > 0 ? "≤ " : "") + percent(ratio, 1) : "";
  const batteryLow = reading?.batteryLow === true;
  const battery = batteryLow ? t("Low") : reading?.battery == null ? null : percent(reading.battery / 100);
  text("model", !reading ? "" : reading.model === "Unknown camera" ? t("UnknownCamera") : reading.model);
  visible("model", Boolean(reading));
  el("model").dir = reading && reading.model !== "Unknown camera" ? "ltr" : "";
  for (const key of ["maker", "serial", "firmware"]) {
    const value = reading?.[key]?.trim();
    showReadingValue(key, value && value !== "—" ? value : null, missing, key === "maker" ? "" : "ltr");
  }
  showReadingValue("battery", battery, missing, batteryLow ? "" : "ltr");
  text("source", !reading ? "—" : manual !== null ? t("ManualCount")
    : isManualModel ? t("ManualSelection") : reading.source === "Wifi" ? "Wi-Fi" : reading.source.toUpperCase());
  visible("usb-storage-read-only", reading?.source === "Usb" && Boolean(reading.storageIssues & 2));
  visible("rating-row", Boolean(durability));
  if (durability) {
    const reference = new URL(durability[1]);
    el("rating-link").href = reference.href;
    el("rating-link").textContent = reference.hostname.replace(/^www\./, "");
    el("rating-link").setAttribute("aria-label", t("RatingSource") + " — " + reading.maker);
  } else el("rating-link").removeAttribute("href");
  showReadingValue("count", count ? countText(count.value, count.isUpperBound) : null, missing);
  text("count-label", t(count?.kind === "Mechanical" ? "MechanicalCount" : count?.kind === "Image" ? "ImageCount" : "ReportedCount"));
  text("rating", max ? t("Rating", max) : t("NoRating"));
  text("percent", displayedPercent);
  text("zone", t(zone ? zone + "Usage" : reading ? "NoUsage" : "AwaitingCamera"));
  el("zone").parentElement.style.setProperty("--zone-color", "var(--" + (swatches[zone] ?? "muted") + ")");
  el("marker").style.setProperty("--ratio", Math.min(100, (score?.ratio ?? 0) * 100) + "%");
  visible("marker", Boolean(score));
  visible("scale", !showReported);
  visible("usage-legend", !showReported);
  visible("reported-usage-row", showReported);
  el("reported-usage-link").removeAttribute("href");
  let note = t(score ? "UsageBenchmark" : !count && hasLensShutter(reading) ? "UsageLensShutter"
    : !reading || (isManualModel && !count) ? "UsageComparison"
    : count?.kind === "Unspecified" ? "UsageUnspecified" : count?.kind === "Image" ? "UsageImageCount"
    : !count ? isLive ? "NoUsbCount" : "PhotoCountUnavailable" : "UsageNeedsRating");
  if (showReported) {
    const [cycles, source, sampleSize] = reported;
    text("zone", t(sampleSize ? "ReportedMedianUsage" : "ReportedUsage", percent(count.value / cycles)));
    note = sampleSize ? t("ReportedMedianUsageNote", cycles, sampleSize) : t("ReportedUsageNote", cycles);
    el("reported-usage-link").href = source;
  } else if (count?.isUpperBound && count.value > 0) {
    note = t("CountRange", lowerBound(count), count.value);
    if (!max) note += " " + t("UsageNeedsRating");
    else if (!score) note += " " + t("RangeSpansZones");
  }
  text("usage-note", note);

  renderCameraUsage(reading);
  renderHistory(reading);
  renderIssues(reading, zone, displayedPercent, battery);
  const { mobile, desktop } = companions(reading);
  renderCompanionApps(mobile, desktop);
  const useFujifilmXApp = mobile.some(app => app.mechanical);
  const fuji = reading?.maker.toLowerCase().startsWith("fujifilm");
  const exact = reading?.count?.kind === "Mechanical" && (!reading.count.isUpperBound || reading.count.value === 0);
  const allowManual = Boolean((max || reported || fuji) && !exact);
  const photoFormat = reading?.source === "Usb" && !reading.count ? cameraPhotoFormat(reading) : null;
  visible("manual-form", allowManual);
  visible("reset-count", manual !== null);
  const helpTitle = !reading ? "ConnectTitle" : allowManual && (!photoFormat || useFujifilmXApp) ? "ManualTitle"
    : isManualModel ? "CameraModelLabel" : null;
  text("help-title", helpTitle ? t(helpTitle) : "");
  visible("help-title", Boolean(helpTitle));
  let help;
  if (helpOverride) help = t(...helpOverride);
  else if (!reading) help = t("ConnectHelp", t("Scan"), t("OpenPhoto")) + " " + t("PhotoFormatsHelp");
  else if (allowManual && useFujifilmXApp) help = t("FujifilmManualHelp");
  else if (isManualModel) help = t("ManualModelHelp") + (allowManual ? " " + t("ManualHelp") : "");
  else if (photoFormat) help = t("UsbPhotoHelp", photoFormat, t("Scan"), t("OpenPhoto")) + (allowManual ? " " + t("ManualHelp") : "");
  else help = allowManual ? t("ManualHelp") : "";
  text("help", help);
  visible("help", Boolean(help));
  visible("guidance", Boolean(help || allowManual));
  showStatus();
}

function renderHistory(reading) {
  const count = reading?.count;
  visible("history", count?.property != null);
  if (count?.property == null) return;
  const comparison = report.comparison;
  const previous = comparison?.previousCount;
  const bounded = count.isUpperBound;
  const kind = bounded ? "Bound" : "Count";
  const format = value => bounded && value > 0 ? t("HistoryBoundValue", value) : number(value);
  const current = format(count.value);
  let message;
  if (!comparison) message = t(reading.serial?.trim() ? "NoHistory" : "HistoryNeedsSerial");
  else if (previous == null) message = t("First" + kind, current);
  else if (previous === count.value) message = t(kind + "Unchanged", current);
  else message = t(kind + (count.value < previous ? "Decreased" : "Increased"), format(previous), current);
  const decrease = comparison?.lastDecrease;
  if (previous != null && count.value >= previous && decrease) {
    message += "\n" + t("LastDecrease", format(decrease.From), format(decrease.To), decrease.ObservedAt);
  }
  el("history").style.color = decrease ? "var(--warning)" : "";
  text("history", message);
}

function paragraph(value, css) {
  const p = document.createElement("p");
  p.textContent = value;
  if (css) p.className = css;
  return p;
}

function renderIssues(reading, zone, displayedPercent, battery) {
  const show = Boolean(reading && reading.source !== "Manual");
  visible("issues", show);
  if (!show) return;
  const list = el("issue-list");
  list.replaceChildren();
  function add(message, remedy = "", warning = false) {
    const row = document.createElement("div");
    row.append(paragraph(message, warning ? "problem" : "muted"));
    if (remedy) row.append(paragraph(remedy, "muted"));
    list.append(row);
  }
  const { deviceErrorCode: code, storageIssues, errorSource } = reading;
  if (code == null) add(t(storageIssues === 0 ? "CameraErrorStorageChecked" : "CameraErrorUnavailable"));
  else if (errorSource === "NikonDisplay" && code <= 1) add(t(code ? "CameraDisplayError" : "CameraDisplayErrorClear"), code ? t("FixUnknownCameraError") : "", Boolean(code));
  else if (errorSource === "SonyTemperature" && code <= 2) add(t(code ? "CameraTemperatureWarning" : "CameraTemperatureClear"), code ? t("FixCoolCamera") : "", Boolean(code));
  else if (code === 0) add(t("CameraErrorClear"));
  else {
    const num = String(code).padStart(2, "0");
    const hex = "0x" + code.toString(16).toUpperCase().padStart(8, "0");
    const label = "CanonError" + num;
    if (errorSource === "CanonEos" && Object.hasOwn(fallback, label)) {
      const fixes = { 1: "FixLensContacts", 2: "FixReseatStorage", 3: "FixStorageFolders", 4: "FixStorageFull", 5: "FixBuiltInFlash", 8: "FixTransmitterBattery", 40: "FixCameraPower", 60: "FixLensMovement" };
      add(t("CameraErrorMatch", num, t(label), hex), t("FixConfirmCanonCode", t(fixes[code] ?? "FixRestartCanon")), true);
    } else add(t("CameraErrorUnknown", hex), t("FixUnknownCameraError"), true);
  }
  const issues = [
    [1, "StorageFull", "FixStorageFull"],
    [4, "StorageUnavailable", "FixReseatStorage"], [8, "StorageBusy", "FixStorageBusy"],
    [16, "StorageUnformatted", "FixStorageUnformatted"], [32, "StorageAccessError", "FixReseatStorage"],
  ];
  for (const [bit, message, fix] of issues) {
    if (storageIssues & bit) add(t(message), t(fix), true);
  }
  if (live(reading) && storageIssues == null) add(t("StorageNotRead"));
  if (reading.battery != null && reading.battery <= 20) add(t("IssueLowBattery", battery), t("FixChargeBattery"), true);
  if (zone === "High") add(t("IssueHighShutterUsage", displayedPercent), t("FixHighShutterUsage"), true);
  if (live(reading) && report.comparison?.lastDecrease) add(t("IssueShutterCountDecreased"), t("FixShutterCountDecreased"), true);
}

function appendLink(row, label, url, destination, platforms) {
  if (!url) return;
  const link = document.createElement("a");
  link.href = url;
  link.dir = "auto";
  link.textContent = label;
  if (destination) {
    link.title = destination;
    link.setAttribute("aria-label", `${label} — ${destination}`);
  }
  if (!platforms) {
    row.append(link);
    return;
  }
  const item = document.createElement("span");
  item.className = "muted";
  item.append(link, ` (${platforms})`);
  row.append(item);
}

function renderCompanionApps(mobile, desktop) {
  visible("companions", Boolean(mobile.length || desktop.length));
  const list = el("app-list");
  list.replaceChildren();
  const webpageLink = t("WebpageLink");
  function addRow(app) {
    const row = document.createElement("div");
    row.className = "app-row";
    if (app.name) row.append(paragraph(app.name, "app-name"));
    const links = document.createElement("div");
    links.className = "app-links";
    row.append(links);
    if (app.purpose) row.append(paragraph(t(app.purpose), "app-purpose muted"));
    list.append(row);
    return links;
  }
  for (const app of mobile) {
    const links = addRow(app);
    appendLink(links, "App Store", app.apple, app.name);
    appendLink(links, "Google Play", app.google, app.name);
    appendLink(links, t("CheckAppCompatibility"), app.compatibility, app.name);
  }
  const isMac = preferences.platform === "macOS";
  for (const app of desktop) {
    const links = addRow(app);
    const sharedPage = app.windows === app.macOS;
    const bothPlatforms = app.windows && app.macOS;
    if (!isMac && !sharedPage) appendLink(links, webpageLink, app.windows, `${app.name} (Windows)`, bothPlatforms ? "Windows" : "");
    appendLink(links, webpageLink, app.macOS, sharedPage ? app.name : `${app.name} (macOS)`,
      bothPlatforms ? (sharedPage ? "Windows / macOS" : "macOS") : "");
    if (!bothPlatforms) links.append(paragraph(t("CompanionPlatformOnly", app.macOS ? "macOS" : "Windows"), "muted"));
  }
}

function resetManual() {
  manual = null;
  helpOverride = null;
  el("manual-count").value = "";
  visible("manual-error", false);
}

function applyReport(next, key) {
  report = next;
  lastFeedbackFailure = null;
  readingFeedbackFailure = null;
  wifiFeedbackFailure = null;
  serviceReadings = {};
  if (usageDialog.open) usageDialog.close();
  status = key;
  resetManual();
  render();
}

function setBusy(value) {
  busy = value;
  for (const id of ["scan", "wifi", "photo", "choose-model", "edit-usage"]) el(id).disabled = value;
  setSelectBusy(el("picker"), value);
}

function renderPicker() {
  const display = devices.length > 1 || (devices.length > 0 && !activeDevice);
  visible("picker-row", display);
  const options = devices.map(device => [device.id, device.name ?? t("UnknownCamera")]);
  if (!activeDevice && options.length) options.unshift(["", t("ConnectedCameras")]);
  setupSelect(el("picker"), options);
  el("picker").value = activeDevice;
}

const modelDialog = el("model-dialog");
const makerPicker = el("choose-maker");
const modelPicker = el("model-picker");
let currentModel = null;

function showModelChoices(model = "") {
  const maker = makerPicker.value;
  let names = Object.hasOwn(cameraModels, maker) ? cameraModels[maker] : [];
  if (currentModel?.maker === maker && !names.includes(currentModel.model)) names = [...names, currentModel.model];
  setupSelect(modelPicker, names.length ? [["", "—"], ...names.map(name => [name, name])] : []);
  modelPicker.value = model;
  el("use-model").disabled = !modelPicker.value;
}

el("choose-model").addEventListener("click", () => {
  if (busy) return;
  currentModel = modelSelection(report?.reading);
  const makers = Object.keys(cameraModels);
  if (currentModel && !makers.includes(currentModel.maker)) makers.push(currentModel.maker);
  setupSelect(makerPicker, [["", "—"], ...makers.map(maker => [maker, maker])]);
  makerPicker.value = currentModel?.maker ?? "";
  showModelChoices(currentModel?.model);
  visible("clear-model", report?.reading.source === "Manual");
  modelDialog.showModal();
});

makerPicker.addEventListener("change", () => showModelChoices());
modelPicker.addEventListener("change", () => { el("use-model").disabled = !modelPicker.value; });
el("close-model").addEventListener("click", () => modelDialog.close());
el("clear-model").addEventListener("click", () => {
  modelDialog.close();
  applyReport(null, "NoCameraDetected");
});

el("model-form").addEventListener("submit", event => {
  event.preventDefault();
  const maker = makerPicker.value;
  const name = modelPicker.value;
  if (!name) return;
  modelDialog.close();
  if (maker === currentModel?.maker && name === currentModel.model) return;
  activeDevice = "";
  renderPicker();
  applyReport({ reading: { maker, model: maker + " " + name, source: "Manual" } }, "ManualSelection");
});

function finishUsbWithoutReading(key, stage, code, help = null) {
  if (report?.reading.source !== "Manual") {
    report = null;
    serviceReadings = {};
    resetManual();
  }
  status = key;
  lastFeedbackFailure = readingFeedbackFailure = feedbackFailure("USB", stage, code);
  helpOverride = help;
  render();
}

async function readDevice(id) {
  activeDevice = id;
  renderPicker();
  setStatus("ReadingCamera");
  try {
    applyReport(await invoke("read_usb", { id }), "CameraConnected");
  } catch (error) {
    if (error?.disconnected) {
      devices = devices.filter(device => device.id !== id);
      activeDevice = "";
      renderPicker();
      finishUsbWithoutReading("CameraDisconnected", "usb_read", error.code);
    } else {
      finishUsbWithoutReading("OpenFailed", "usb_read", error?.code, ["OpenFailedHelp"]);
    }
  }
}

el("scan").addEventListener("click", async () => {
  if (busy) return;
  const previous = activeDevice;
  busy = true;
  setSelectBusy(el("picker"), true);
  const progress = setTimeout(() => {
    setBusy(true);
    if (status !== "ReadingCamera") setStatus("Scanning");
  }, 500);
  try {
    devices = await invoke("scan_usb");
    if (devices.length) {
      await readDevice((devices.find(device => device.id === previous) ?? devices[0]).id);
    } else {
      activeDevice = "";
      renderPicker();
      finishUsbWithoutReading("NoCameraDetected", "usb_discovery", "no_camera_detected");
    }
  } catch (error) {
    devices = [];
    activeDevice = "";
    renderPicker();
    finishUsbWithoutReading("ScanFailed", "usb_discovery", error?.code,
      [preferences.platform === "Windows" ? "ScanFailedHelp" : "OpenFailedHelp"]);
  } finally {
    clearTimeout(progress);
    setBusy(false);
  }
});

el("picker").addEventListener("change", async event => {
  if (busy || !event.target.value) return;
  setBusy(true);
  try { await readDevice(event.target.value); } finally { setBusy(false); }
});

el("photo").addEventListener("click", async () => {
  if (busy) return;
  setBusy(true);
  const oldStatus = status;
  setStatus("OpeningPhoto");
  document.documentElement.setAttribute("data-photo-picker-open", "");
  try {
    const next = await invoke("open_photo");
    if (next) {
      activeDevice = "";
      renderPicker();
      applyReport(next, "PhotoOpened");
    }
    else setStatus(oldStatus);
  } catch (error) {
    lastFeedbackFailure = readingFeedbackFailure = feedbackFailure("Original photo", "photo_import", error?.code);
    setStatus("PhotoOpenFailed");
    helpOverride = ["PhotoFormatsHelp"];
    render();
  } finally {
    document.documentElement.removeAttribute("data-photo-picker-open");
    setBusy(false);
  }
});

const wifiDialog = el("wifi-dialog");
const wifiOctets = Array.from(el("wifi-address").querySelectorAll("input"));
let wifiScan = null;
let wifiCancellation;
let wifiRefreshTimer;
let wifiDiscoveryFeedback = false;
let wifiAddressChosen = false;

function setWifiStatus(key, discovery = false, code) {
  wifiDiscoveryFeedback = discovery;
  if (key === "WifiFailed") {
    lastFeedbackFailure = wifiFeedbackFailure = feedbackFailure("Wi-Fi", discovery ? "wifi_discovery" : "wifi_read", code);
  }
  visible("report-wifi-problem", key === "WifiFailed");
  const message = key ? t(key) : "";
  if (el("wifi-status").textContent !== message) text("wifi-status", message);
}

function getWifiAddress() {
  const parts = wifiOctets.map(input => input.value);
  return parts.some(Boolean) ? parts.join(".") : "";
}

function setWifiAddress(address, chosen = false) {
  const parts = address.split(".");
  wifiOctets.forEach((input, index) => { input.value = parts[index] ?? ""; });
  wifiAddressChosen = chosen;
}

wifiOctets.forEach((input, index) => {
  const focusNext = () => {
    const next = wifiOctets[index + 1];
    next?.focus();
    next?.select();
  };

  input.addEventListener("input", event => {
    wifiAddressChosen = true;
    const digits = input.value.replace(/\D/g, "").slice(0, input.maxLength);
    if (input.value !== digits) input.value = digits;
    else if (event.inputType === "insertText" && !event.isComposing &&
             digits.length === input.maxLength && input.selectionEnd === digits.length) focusNext();
  });
  input.addEventListener("keydown", event => {
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event;
    const { value, selectionStart, selectionEnd } = input;
    const hasSelection = selectionStart !== selectionEnd;
    if (key === ".") {
      event.preventDefault();
      if (value && !hasSelection) focusNext();
      return;
    }

    const plainArrow = !hasSelection && !(altKey || ctrlKey || metaKey || shiftKey);
    const moveLeft = (key === "Backspace" && !value) || (plainArrow && key === "ArrowLeft" && selectionStart === 0);
    const moveRight = plainArrow && key === "ArrowRight" && selectionEnd === value.length;
    if (!moveLeft && !moveRight) return;

    const neighbor = wifiOctets[index + (moveLeft ? -1 : 1)];
    if (!neighbor) return;
    const caret = moveLeft ? neighbor.value.length : 0;
    event.preventDefault();
    neighbor.focus();
    neighbor.setSelectionRange(caret, caret);
  });
  input.addEventListener("paste", event => {
    const address = event.clipboardData.getData("text").trim();
    if (!address.includes(".")) return;
    event.preventDefault();
    if (validAddress(address)) setWifiAddress(address, true);
    else setWifiStatus("WifiInvalidAddress");
  });
});

function setWifiBusy(value) {
  wifiBusy = value;
  for (const id of ["wifi-address", "discover", "connect-wifi"]) el(id).disabled = value;
  setSelectBusy(el("addresses"), value);
}

el("wifi").addEventListener("click", () => {
  if (busy || wifiBusy || wifiDialog.open) return;
  if (!getWifiAddress()) wifiAddressChosen = false;
  setupSelect(el("addresses"), []);
  wifiDialog.showModal();
  clearInterval(wifiRefreshTimer);
  wifiRefreshTimer = setInterval(discoverWifi, 3000);
  void discoverWifi(true);
});

el("close-wifi").addEventListener("click", () => wifiDialog.close());
wifiDialog.addEventListener("close", async () => {
  if (wifiDialog.open) return;
  clearInterval(wifiRefreshTimer);
  if (wifiBusy || wifiScan) {
    setBusy(true);
    wifiCancellation = invoke("cancel_wifi").catch(console.error);
    await wifiCancellation;
    wifiCancellation = undefined;
  }
});

async function discoverWifi(showProgress = false) {
  if (!wifiDialog.open || wifiBusy) return;
  if (showProgress) setWifiStatus("WifiSearching", true);
  if (wifiScan) return;

  try {
    wifiScan = invoke("scan_wifi");
    const cameras = await wifiScan;
    if (!wifiDialog.open || wifiBusy) return;

    const picker = el("addresses");
    const options = cameras.map(({ address, name }) => [address, name ? name + " (" + address + ")" : address]);
    if (options.length !== picker.options.length || options.some(([value, label], index) =>
      value !== picker.options[index].value || label !== picker.options[index].textContent)) {
      setupSelect(picker, options);
    }
    const currentAddress = getWifiAddress();
    const address = discoveredWifiAddress(cameras, currentAddress, wifiAddressChosen);
    if (address !== currentAddress) setWifiAddress(address);
    if (picker.value !== address) picker.value = address;
    if (wifiDiscoveryFeedback) setWifiStatus(cameras.length ? "" : "WifiNone", true);
  } catch (error) {
    if (wifiDialog.open && !wifiBusy && wifiDiscoveryFeedback && !error?.cancelled) setWifiStatus("WifiFailed", true, error?.code);
  } finally {
    if (wifiCancellation) await wifiCancellation;
    wifiScan = null;
    if (!wifiBusy) setBusy(false);
  }
}

el("discover").addEventListener("click", () => discoverWifi(true));

el("addresses").addEventListener("change", () => {
  setWifiAddress(el("addresses").value, true);
});

el("wifi-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!wifiDialog.open || wifiBusy) return;
  const address = getWifiAddress();
  if (!validAddress(address)) {
    setWifiStatus("WifiInvalidAddress");
    return;
  }
  setWifiBusy(true);
  setBusy(true);
  setWifiStatus("WifiPairing");
  try {
    // Discovery and pairing share the backend's camera operation lock.
    if (wifiScan) await wifiScan.catch(() => {});
    if (!wifiDialog.open) return;
    const response = await invoke("read_wifi", { address });
    if (wifiDialog.open) {
      wifiAddressChosen = true;
      devices = [];
      activeDevice = "";
      renderPicker();
      applyReport(response, "CameraConnected");
      setWifiBusy(false);
      wifiDialog.close();
    }
  } catch (error) {
    if (wifiDialog.open && !error?.cancelled) setWifiStatus("WifiFailed", false, error?.code);
  } finally {
    if (wifiCancellation) await wifiCancellation;
    setBusy(false);
    setWifiBusy(false);
  }
});

const usageDialog = el("usage-dialog");
el("edit-usage").addEventListener("click", () => {
  if (busy) return;
  for (const key of Object.keys(usageInputs)) el("enter-" + key).value = serviceReadings[key]?.input ?? "";
  visible("usage-form-error", false);
  usageDialog.showModal();
});
el("close-usage").addEventListener("click", () => usageDialog.close());
el("usage-form").addEventListener("submit", event => {
  event.preventDefault();
  const next = {};
  for (const [key, parse] of Object.entries(usageInputs)) {
    const field = el("enter-" + key);
    const input = field.value.trim();
    if (input === "") continue;
    const value = parse(input);
    if (value === null) {
      visible("usage-form-error", true);
      field.focus();
      return;
    }
    next[key] = { value, input };
  }
  serviceReadings = next;
  usageDialog.close();
  render();
});

const manualCount = el("manual-count");
manualCount.addEventListener("beforeinput", event => {
  if (event.data === null) return;
  const selectedLength = manualCount.selectionEnd - manualCount.selectionStart;
  if (manualCount.value.length - selectedLength + event.data.length > manualCount.maxLength) {
    event.preventDefault();
  }
});

el("manual-form").addEventListener("submit", event => {
  event.preventDefault();
  const input = manualCount.value;
  const value = input.length <= manualCount.maxLength ? parseManualCount(input) : null;
  visible("manual-error", value === null);
  if (value === null) {
    text("manual-error", t("InvalidCount"));
    return;
  }
  manual = value;
  helpOverride = null;
  render();
});

el("reset-count").addEventListener("click", () => {
  resetManual();
  render();
});

el("settings").addEventListener("click", () => {
  visible("settings-error", false);
  el("settings-dialog").showModal();
});

const feedbackDialog = el("feedback-dialog");
const feedbackForm = el("feedback-form");
const feedbackCategory = el("feedback-category");
const feedbackStageLabels = {
  usb_discovery: "Scan", usb_read: "FeedbackReadCamera", wifi_discovery: "WifiFind",
  wifi_read: "WifiConnect", photo_import: "OpenPhoto",
};
let feedbackDetails;
let feedbackSending = false;

function showFeedbackError(key) {
  text("feedback-error", key ? t(key) : "");
  visible("feedback-error", Boolean(key));
}

function feedbackFailure(method, stage, code) {
  return { method, failure_stage: stage, error_code: code ?? "other" };
}

function selectedFeedbackDetails() {
  if (feedbackCategory.value === "Problem") return feedbackDetails;
  const { failure_stage, error_code, ...details } = feedbackDetails;
  return details;
}

function renderFeedbackDetails() {
  text("feedback-message-label", t(feedbackCategory.value === "Problem" ? "FeedbackProblemPrompt" : "FeedbackMessage"));
  const { method, model, firmware, failure_stage, error_code } = selectedFeedbackDetails();
  const methodLabel = { "Manual selection": "ManualSelection", "Original photo": "FeedbackOriginalPhoto" }[method];
  el("feedback-details").replaceChildren(...[
    ["FeedbackAppVersion", preferences.version], ["FeedbackOs", preferences.platform],
    ["ReadingSource", methodLabel ? t(methodLabel) : method],
    ["CameraModelLabel", model === "Unknown camera" ? t("UnknownCamera") : model],
    ["Firmware", firmware],
    ["FeedbackFailureStage", failure_stage && t(feedbackStageLabels[failure_stage])],
    ["FeedbackErrorCode", error_code],
  ].filter(([, value]) => value).map(([label, value]) => {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = t(label);
    description.textContent = value;
    row.append(term, description);
    return row;
  }));
}

function openFeedback(failedAttempt = null) {
  const reading = failedAttempt ? null : report?.reading;
  const methods = { Usb: "USB", Wifi: "Wi-Fi", Manual: "Manual selection" };
  const safeDetail = raw => {
    const value = raw?.trim();
    return value && value.length <= 160 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value) ? value : null;
  };
  feedbackDetails = {
    method: reading ? methods[reading.source] ?? "Original photo" : null,
    model: safeDetail(reading?.model),
    firmware: safeDetail(reading?.firmware),
    ...failedAttempt,
  };
  feedbackForm.reset();
  renderFeedbackDetails();
  el("feedback-preview").open = false;
  visible("feedback-fields", true);
  visible("send-feedback", true);
  showFeedbackError(null);
  text("feedback-status", "");
  feedbackDialog.showModal();
}

el("open-feedback").addEventListener("click", () => openFeedback(lastFeedbackFailure));
el("report-reading-problem").addEventListener("click", () => openFeedback(readingFeedbackFailure));
el("report-wifi-problem").addEventListener("click", () => openFeedback(wifiFeedbackFailure));
feedbackCategory.addEventListener("change", renderFeedbackDetails);
el("close-feedback").addEventListener("click", () => feedbackDialog.close());
el("feedback-diagnostics").addEventListener("change", event => {
  if (event.target.checked) el("feedback-preview").open = true;
});
feedbackDialog.addEventListener("cancel", event => {
  if (feedbackSending) event.preventDefault();
});

feedbackForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (feedbackSending || el("send-feedback").hidden) return;

  const message = el("feedback-message").value.trim();
  const email = el("feedback-email");
  if (!message || !email.validity.valid) {
    showFeedbackError("FeedbackInvalid");
    (!message ? el("feedback-message") : email).focus();
    return;
  }
  const report = {
    category: feedbackCategory.value,
    message,
    email: email.value.trim() || null,
    diagnostics: el("feedback-diagnostics").checked ? selectedFeedbackDetails() : null,
  };
  feedbackSending = true;
  for (const id of ["feedback-fields", "send-feedback", "close-feedback"]) el(id).disabled = true;
  showFeedbackError(null);
  text("feedback-status", t("FeedbackSending"));
  try {
    await invoke("send_feedback", { report });
    feedbackForm.reset();
    visible("feedback-fields", false);
    visible("send-feedback", false);
    text("feedback-status", t("FeedbackSent"));
  } catch (error) {
    const messages = {
      Invalid: "FeedbackInvalid", RateLimited: "FeedbackRateLimited",
    };
    text("feedback-status", "");
    showFeedbackError(Object.hasOwn(messages, error) ? messages[error] : "FeedbackUnconfirmed");
  } finally {
    feedbackSending = false;
    for (const id of ["feedback-fields", "send-feedback", "close-feedback"]) el(id).disabled = false;
    el(el("send-feedback").hidden ? "close-feedback" : "send-feedback").focus();
  }
});

function settingsError(error) {
  visible("settings-error", true);
  text("settings-error", String(error));
}

el("language").addEventListener("change", async event => {
  const choice = event.target;
  const language = choice.value;
  setSelectBusy(choice, true);
  try {
    await invoke("save_language", { language });
    preferences.language = language;
    await setLanguage();
  } catch (error) {
    choice.value = preferences.language;
    settingsError(error);
  } finally {
    setSelectBusy(choice, false);
  }
});

const themePicker = el("theme");

function showThemeChoice() {
  for (const option of themePicker.querySelectorAll("input")) {
    option.checked = option.value === preferences.theme;
  }
  themePicker.disabled = false;
}

themePicker.addEventListener("change", async event => {
  const choice = event.target;
  const theme = choice.value;
  const restoreFocus = document.activeElement === choice;
  themePicker.disabled = true;
  try {
    await invoke("save_theme", { theme });
    preferences.theme = theme;
    document.documentElement.dataset.theme = theme;
  } catch (error) {
    settingsError(error);
  } finally {
    showThemeChoice();
    if (restoreFocus && document.activeElement === document.body) {
      themePicker.querySelector("input:checked").focus();
    }
  }
});

document.addEventListener("click", async event => {
  const link = event.target.closest("a[href]");
  if (!link) return;
  event.preventDefault();
  try { await invoke("open_link", { url: link.href }); }
  catch (error) {
    if (el("settings-dialog").open) settingsError(error);
    else {
      helpOverride = ["BrowserFailed", link.href];
      render();
    }
  }
});

function checkInstalledDashboard() {
  const reading = { maker: "Nikon Corporation", model: "Nikon D7100", source: "Usb" };
  applyReport({ reading }, "CameraConnected");
  el("choose-model").click();
  if (!modelDialog.open || makerPicker.value !== "Nikon" || modelPicker.value !== "D7100") {
    return "The installed model picker did not preselect Nikon D7100.";
  }
  el("use-model").click();
  if (modelDialog.open || report?.reading !== reading) {
    return "Confirming the installed model picker did not preserve the USB reading.";
  }
  el("settings").click();
  const dashboardOverflow = () => getComputedStyle(document.documentElement).overflowY;
  if (dashboardOverflow() !== "hidden") {
    return "Opening Settings did not lock dashboard scrolling.";
  }
  el("open-feedback").click();
  if (!feedbackDialog.open || el("send-feedback").disabled || el("feedback-diagnostics").checked || el("feedback-email").value) {
    return "The installed app did not open a ready-to-send feedback form with optional fields off.";
  }
  feedbackDialog.close();
  if (dashboardOverflow() !== "hidden") {
    return "Closing Feedback unlocked dashboard scrolling while Settings was still open.";
  }
  el("settings-dialog").close();
  if (dashboardOverflow() === "hidden") {
    return "Closing Settings did not restore dashboard scrolling.";
  }

  const form = el("manual-form");
  const companionCard = el("companions");
  const appList = el("app-list");
  applyReport({ reading: {
    maker: "Fujifilm", model: "Fujifilm X-E5", source: "Raf",
    count: { value: 199, kind: "Image", isUpperBound: false },
  } }, "PhotoOpened");
  if (form.hidden || !(form.compareDocumentPosition(companionCard) & Node.DOCUMENT_POSITION_FOLLOWING)
      || manualCount.getBoundingClientRect().height < 40 || !form.querySelector("button[type=submit]").classList.contains("primary")) {
    return "The installed manual count controls did not appear above companion apps.";
  }
  const rows = [...appList.children];
  const inlineEnd = element => {
    const bounds = element.getBoundingClientRect();
    return document.documentElement.dir === "rtl" ? bounds.left : bounds.right;
  };
  const listEnd = inlineEnd(appList);
  if (companionCard.hidden || rows.length !== 3 || rows[0].querySelectorAll("a[href]").length !== 2
      || !rows.every(row => getComputedStyle(row).borderBottomWidth === "1px"
        && [...row.querySelector(".app-links").children].some(link => Math.abs(inlineEnd(link) - listEnd) < 1))) {
    return "The installed companion app rows did not show aligned links and dividers.";
  }
  manualCount.value = "129";
  form.requestSubmit();
  if (el("count").textContent !== number(129) || el("source").textContent !== t("ManualCount") || el("reset-count").hidden) {
    return "The installed dashboard did not apply the manual count.";
  }
  el("reset-count").click();
  if (el("count").textContent !== number(199) || el("source").textContent !== "RAF") {
    return "The installed dashboard did not restore the original photo count.";
  }
  applyReport({ reading: { maker: "Canon", model: "Canon EOS 5D Mark III", source: "Usb" } }, "CameraConnected");
  if (companionCard.hidden || appList.children.length !== 3 || appList.querySelector(".app-name")?.textContent !== "EOS Utility") {
    return "The installed dashboard did not show the desktop-only companion rows.";
  }
  applyReport({ reading: { maker: "Fujifilm", model: "X-E50", source: "Usb" } }, "CameraConnected");
  if (!companionCard.hidden || appList.childElementCount) {
    return "The installed dashboard did not clear companion apps for an unlisted camera.";
  }
  return null;
}

try {
  [preferences, fallback] = await Promise.all([invoke("settings"), invoke("catalog", { language: "en" }).then(JSON.parse)]);
  localeCache.set("en", fallback);
  document.documentElement.dataset.theme = preferences.theme;
  await setLanguage();
  const dashboard = document.querySelector(".dashboard");
  let lastHeight = dashboard.offsetHeight;
  await invoke("fit_height", { contentHeight: lastHeight });
  await invoke("ui_ready", { smokeError: preferences.smoke ? checkInstalledDashboard() : null });
  if (!preferences.smoke) {
    new ResizeObserver(() => {
      const contentHeight = dashboard.offsetHeight;
      if (contentHeight === lastHeight) return;
      lastHeight = contentHeight;
      invoke("fit_height", { contentHeight }).catch(console.error);
    }).observe(dashboard);
    el("scan").click();
  }
} catch (error) {
  document.body.textContent = String(error);
  console.error(error);
}
