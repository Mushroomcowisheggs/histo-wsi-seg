/**
 * Lightweight zero-dependency i18n runtime for histo-wsi-seg WebUI.
 * Loads localized message bundles from backend define/<locale>/*.txt packs.
 */

const STORAGE_KEY = "histo_wsi_seg_locale";

let currentLocale = detectInitialLocale();
let supportedLocales = [{ code: "en", label: "English" }];
let activeMessages = {};
const localeCache = new Map();
const listeners = new Set();

function detectInitialLocale() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // Ignore storage access errors
  }
  if (typeof navigator !== "undefined" && navigator.language) {
    return navigator.language.trim();
  }
  return "en";
}

function persistLocale(locale) {
  try {
    window.localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // Ignore storage access errors
  }
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = locale;
  }
}

function notifyListeners(locale) {
  for (const fn of listeners) {
    try {
      fn(locale);
    } catch {
      // Ignore listener errors
    }
  }
}

function applyPayload(payload, { notify = false } = {}) {
  if (!payload || typeof payload !== "object") return currentLocale;

  const resolved = String(payload.locale || currentLocale || "en");
  if (Array.isArray(payload.locales) && payload.locales.length > 0) {
    supportedLocales = payload.locales.map((item) => ({
      code: String(item.code || ""),
      label: String(item.label || item.code || ""),
    }));
  }

  const messages = payload.messages && typeof payload.messages === "object" ? payload.messages : {};
  localeCache.set(resolved, messages);
  activeMessages = messages;
  currentLocale = resolved;
  persistLocale(resolved);

  if (notify) {
    notifyListeners(resolved);
  }
  return currentLocale;
}

export function getLocale() {
  return currentLocale;
}

export function getSupportedLocales() {
  return supportedLocales.map((item) => ({ ...item }));
}

export function hydrateI18n(payload) {
  return applyPayload(payload, { notify: false });
}

export async function setLocale(locale) {
  const requested = String(locale || "").trim();
  if (!requested) return currentLocale;

  if (localeCache.has(requested)) {
    activeMessages = localeCache.get(requested);
    currentLocale = requested;
    persistLocale(requested);
    notifyListeners(requested);
    return currentLocale;
  }

  const resp = await fetch(`/api/i18n/${encodeURIComponent(requested)}`);
  if (!resp.ok) {
    throw new Error(`Failed to load locale "${requested}" (HTTP ${resp.status})`);
  }
  const payload = await resp.json();
  return applyPayload(payload, { notify: true });
}

export function onLocaleChange(fn) {
  if (typeof fn === "function") listeners.add(fn);
  return () => listeners.delete(fn);
}

export function hasMessage(key) {
  return Object.prototype.hasOwnProperty.call(activeMessages, key);
}

export function t(key, vars = {}, fallback = null) {
  const template = hasMessage(key) ? activeMessages[key] : fallback !== null ? fallback : key;
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) =>
    vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ""
  );
}

export function resolveLocalized(obj, baseKey, fallback = "") {
  if (!obj || typeof obj !== "object") return fallback;
  const keyProp = `${baseKey}_key`;
  const msgKey = obj[keyProp];
  if (msgKey && hasMessage(msgKey)) {
    return t(msgKey);
  }
  return obj[baseKey] || fallback;
}

export function translateStatus(status) {
  const key = String(status || "idle").toLowerCase();
  const msgKey = `status.${key}`;
  const text = hasMessage(msgKey) ? t(msgKey) : String(status || key);
  return { key, text };
}

export function applyStaticI18n(root = document) {
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = currentLocale;
  }
  if (!root || typeof root.querySelectorAll !== "function") return;

  for (const el of root.querySelectorAll("[data-i18n]")) {
    const key = el.getAttribute("data-i18n");
    if (key && hasMessage(key)) el.textContent = t(key);
  }
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) {
    const key = el.getAttribute("data-i18n-placeholder");
    if (key && hasMessage(key)) el.setAttribute("placeholder", t(key));
  }
  for (const el of root.querySelectorAll("[data-i18n-title]")) {
    const key = el.getAttribute("data-i18n-title");
    if (key && hasMessage(key)) el.setAttribute("title", t(key));
  }
  for (const el of root.querySelectorAll("[data-i18n-aria-label]")) {
    const key = el.getAttribute("data-i18n-aria-label");
    if (key && hasMessage(key)) el.setAttribute("aria-label", t(key));
  }
}
