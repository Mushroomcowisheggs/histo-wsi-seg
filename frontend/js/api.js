/**
 * API client and shared UI helpers for histo-wsi-seg WebUI.
 */

import * as I18nModule from "./i18n.js";

const JSON_HEADERS = { "Content-Type": "application/json" };

async function requestJSON(url, options = {}) {
  const response = await fetch(url, options);
  let data = null;
  const contentType = response.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  } else {
    const text = await response.text();
    try {
      data = JSON.parse(text);
    } catch {
      data = { detail: text };
    }
  }

  if (!response.ok) {
    const msg =
      (data && (data.detail || data.error || data.message)) ||
      `HTTP ${response.status} ${response.statusText}`;
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return data;
}

export const api = {
  getBootstrap(locale = "") {
    const qs = locale ? `?locale=${encodeURIComponent(locale)}` : "";
    return requestJSON(`/api/bootstrap${qs}`);
  },

  getI18n(locale) {
    return requestJSON(`/api/i18n/${encodeURIComponent(locale)}`);
  },

  getModels() {
    return requestJSON("/api/models");
  },

  previewCommand(payload) {
    return requestJSON("/api/preview-command", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    });
  },

  startRun(payload) {
    return requestJSON("/api/runs", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    });
  },

  startChain(payload) {
    return requestJSON("/api/chains/run", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    });
  },

  listRuns() {
    return requestJSON("/api/runs");
  },

  getRun(runId) {
    return requestJSON(`/api/runs/${encodeURIComponent(runId)}`);
  },

  stopRun(runId) {
    return requestJSON(`/api/runs/${encodeURIComponent(runId)}/stop`, {
      method: "POST",
    });
  },

  /**
   * Opens an SSE stream for a run.
   * @returns {EventSource}
   */
  streamRun(runId, { onLog, onStatus, onDone, onError } = {}) {
    const es = new EventSource(`/api/runs/${encodeURIComponent(runId)}/stream`);
    let finished = false;

    es.onmessage = (event) => {
      if (!event.data) return;
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        if (onLog) onLog(event.data);
        return;
      }

      if (payload.type === "log") {
        if (onLog) onLog(payload.line ?? "");
      } else if (payload.type === "status") {
        if (onStatus) onStatus(payload.status, payload);
      } else if (payload.type === "done") {
        finished = true;
        if (onDone) onDone(payload);
        es.close();
      }
    };

    es.onerror = (err) => {
      if (finished) {
        es.close();
        return;
      }
      if (onError) onError(err);
      es.close();
    };

    return es;
  },

  listRecipes() {
    return requestJSON("/api/recipes");
  },

  getRecipe(name) {
    return requestJSON(`/api/recipes/${encodeURIComponent(name)}`);
  },

  saveRecipe(name, content) {
    return requestJSON("/api/recipes", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ name, content }),
    });
  },

  deleteRecipe(name) {
    return requestJSON(`/api/recipes/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
  },

  listFs(path = "") {
    const qs = path ? `?path=${encodeURIComponent(path)}` : "";
    return requestJSON(`/api/fs/list${qs}`);
  },

  fileUrl(path) {
    return `/api/fs/file?path=${encodeURIComponent(path)}`;
  },

  async fetchFileText(path) {
    const resp = await fetch(this.fileUrl(path));
    if (!resp.ok) {
      throw new Error(I18nModule.t("common.read_file_failed", { status: resp.status }));
    }
    return resp.text();
  },
};

export function showToast(message, variant = "info", durationMs = 2600) {
  const container = document.getElementById("toast-container");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = `toast ${variant === "success" ? "toast-success" : variant === "error" ? "toast-error" : ""}`;
  toast.textContent = message;
  container.appendChild(toast);

  window.setTimeout(() => {
    toast.remove();
  }, durationMs);
}

export async function copyToClipboard(text, successMsg = null) {
  const resolvedMsg = successMsg === null ? I18nModule.t("common.copied") : successMsg;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    if (resolvedMsg) showToast(resolvedMsg, "success");
    return true;
  } catch (err) {
    showToast(I18nModule.t("common.copy_failed", { msg: err.message }), "error");
    return false;
  }
}

export function formatBytes(bytes) {
  if (bytes == null || Number.isNaN(Number(bytes))) return "";
  const num = Number(bytes);
  if (num < 1024) return `${num} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let val = num / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function debounce(fn, waitMs = 320) {
  let timer = null;
  return (...args) => {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      fn(...args);
    }, waitMs);
  };
}

/**
 * Parse environment variable input supporting either JSON object or KEY=VALUE lines.
 */
export function parseEnvInput(rawText) {
  const text = (rawText || "").trim();
  if (!text) return {};

  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const out = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (k) out[String(k)] = v == null ? "" : String(v);
        }
        return out;
      }
    } catch {
      // Fall through to KEY=VALUE parsing
    }
  }

  const env = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (key) env[key] = val;
  }
  return env;
}

/**
 * Simple serializer to produce readable YAML for recipe snapshots without external dependencies.
 */
export function toSimpleYaml(value, indent = 0) {
  const pad = " ".repeat(indent);
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (typeof value === "string") {
    if (value === "" || /[:#\[\]{}&*!|>'"%@`\n\r]|^\s|\s$/.test(value)) {
      return JSON.stringify(value);
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return value
      .map((item) => {
        if (item !== null && typeof item === "object") {
          const rendered = toSimpleYaml(item, indent + 2);
          return `${pad}- ${rendered.trimStart()}`;
        }
        return `${pad}- ${toSimpleYaml(item, indent + 2)}`;
      })
      .join("\n");
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return "{}";
  return entries
    .map(([k, v]) => {
      if (v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0) {
        return `${pad}${k}:\n${toSimpleYaml(v, indent + 2)}`;
      }
      if (Array.isArray(v) && v.length > 0) {
        return `${pad}${k}:\n${toSimpleYaml(v, indent + 2)}`;
      }
      return `${pad}${k}: ${toSimpleYaml(v, indent + 2)}`;
    })
    .join("\n");
}
