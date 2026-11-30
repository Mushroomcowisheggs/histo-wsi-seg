/**
 * Dynamic Schema Form renderer and catalog datalist manager.
 * Supports code-parity combo boxes (<input list="...">), path pickers,
 * core vs advanced field partitioning, and recipe value serialization.
 */

import * as I18nModule from "./i18n.js";

const PATH_KEY_RE =
  /(?:_dir|_path|_file|_root|_folder|_ckpt|_checkpoint|_weights|dir$|path$|file$|ckpt$|checkpoint$|weights$|model_path|wsi_path|mask_dir|image_dir|output_dir|input_dir|data_dir)/i;

const MODEL_KEY_RE = /(?:ckpt|checkpoint|weights|model_path|pth_path|model_file)/i;

function normalizeDatalistId(key) {
  return `datalist-${String(key).replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
}

function createDatalist(id, items) {
  const dl = document.createElement("datalist");
  dl.id = id;
  const seen = new Set();

  for (const raw of items || []) {
    let value = "";
    let label = "";

    if (typeof raw === "string" || typeof raw === "number") {
      value = String(raw);
    } else if (raw && typeof raw === "object") {
      value = String(raw.value ?? raw.path ?? raw.id ?? raw.name ?? "");
      label = raw.label
        ? String(raw.label)
        : raw.arch || raw.encoder || raw.engine
          ? [raw.engine, raw.arch, raw.encoder, raw.name].filter(Boolean).join(" · ")
          : "";
    }

    if (!value || seen.has(value)) continue;
    seen.add(value);

    const opt = document.createElement("option");
    opt.value = value;
    if (label && label !== value) {
      opt.label = label;
      opt.textContent = label;
    }
    dl.appendChild(opt);
  }
  return dl;
}

/**
 * Populate global <datalist> elements from /api/bootstrap catalog.
 * Returns a lookup map: normalized catalog key -> datalist DOM id.
 */
export function buildCatalogDatalists(catalog = {}, extraModels = []) {
  const container = document.getElementById("global-datalists");
  const registry = new Map();
  if (!container) return registry;

  container.innerHTML = "";

  const registerList = (key, arr) => {
    if (!Array.isArray(arr)) return;
    const id = normalizeDatalistId(key);
    const existing = document.getElementById(id);
    if (existing) existing.remove();
    container.appendChild(createDatalist(id, arr));
    registry.set(key, id);
    registry.set(`catalog.${key}`, id);
  };

  const walk = (obj, prefix = "") => {
    if (!obj || typeof obj !== "object") return;
    for (const [k, v] of Object.entries(obj)) {
      const fullKey = prefix ? `${prefix}.${k}` : k;
      if (Array.isArray(v)) {
        registerList(fullKey, v);
      } else if (v && typeof v === "object") {
        walk(v, fullKey);
      }
    }
  };

  walk(catalog);

  // Merge models from catalog.models and /api/models if provided
  const combinedModels = [
    ...(Array.isArray(catalog?.models) ? catalog.models : []),
    ...(Array.isArray(extraModels) ? extraModels : []),
  ];
  if (combinedModels.length > 0 || !registry.has("models")) {
    registerList("models", combinedModels);
  }

  return registry;
}

/**
 * Partition a step's field definitions into { coreFields, advancedFields }.
 */
export function partitionStepFields(step) {
  if (Array.isArray(step.core_fields) || Array.isArray(step.advanced_fields)) {
    return {
      coreFields: Array.isArray(step.core_fields) ? step.core_fields : [],
      advancedFields: Array.isArray(step.advanced_fields) ? step.advanced_fields : [],
    };
  }

  const all = Array.isArray(step.fields)
    ? step.fields
    : Array.isArray(step.params)
      ? step.params
      : [];

  const coreFields = [];
  const advancedFields = [];

  for (const f of all) {
    const isAdv =
      f.advanced === true ||
      f.group === "advanced" ||
      f.tier === "advanced" ||
      f.level === "advanced" ||
      f.section === "advanced";
    if (isAdv) {
      advancedFields.push(f);
    } else {
      coreFields.push(f);
    }
  }
  return { coreFields, advancedFields };
}

function getFieldKey(field) {
  return String(field.name ?? field.key ?? field.id ?? "");
}

function getFieldType(field) {
  return String(field.type ?? field.widget ?? "text").toLowerCase();
}

function isPathField(field) {
  const t = getFieldType(field);
  if (["path", "dir", "directory", "file", "model", "checkpoint"].includes(t)) return true;
  if (field.is_path === true || field.browse === true) return true;
  const key = getFieldKey(field);
  return PATH_KEY_RE.test(key);
}

function resolveDatalistId(field, stepId, catalogRegistry) {
  const sourceKey =
    field.catalog_key ||
    field.options_source ||
    field.datalist ||
    field.source ||
    field.catalog ||
    "";

  if (sourceKey && catalogRegistry.has(sourceKey)) {
    return catalogRegistry.get(sourceKey);
  }

  // Static options/choices on the field itself -> create a local datalist for combo-box freedom
  const options = field.options || field.choices || field.enum;
  if (Array.isArray(options) && options.length > 0) {
    const localId = normalizeDatalistId(`field-${stepId}-${getFieldKey(field)}`);
    const container = document.getElementById("global-datalists");
    if (container) {
      const prev = document.getElementById(localId);
      if (prev) prev.remove();
      container.appendChild(createDatalist(localId, options));
    }
    return localId;
  }

  // Auto-bind model datalist for checkpoint/model fields
  const t = getFieldType(field);
  const key = getFieldKey(field);
  if ((t === "model" || t === "checkpoint" || MODEL_KEY_RE.test(key)) && catalogRegistry.has("models")) {
    return catalogRegistry.get("models");
  }

  return null;
}

/**
 * Render an array of field schemas into a grid container.
 */
export function renderFieldsGrid(fields, { stepId, catalogRegistry, onBrowsePath, onChange } = {}) {
  const grid = document.createElement("div");
  grid.className = "form-grid";

  for (const field of fields || []) {
    const key = getFieldKey(field);
    if (!key) continue;

    const type = getFieldType(field);
    const labelText = field.label || field.title || key;
    const defaultVal = field.default ?? field.value ?? "";
    const placeholder = field.placeholder ?? (defaultVal !== "" && defaultVal !== null ? String(defaultVal) : "");
    const helpText = field.help || field.description || "";
    const required = Boolean(field.required);
    const spanFull =
      field.span === 2 ||
      field.full_width === true ||
      type === "textarea" ||
      type === "json" ||
      type === "list";

    const fieldEl = document.createElement("div");
    fieldEl.className = `form-field${spanFull ? " field-span-2" : ""}`;
    fieldEl.dataset.fieldKey = key;
    fieldEl.dataset.fieldType = type;

    // Label row (for non-boolean fields)
    if (type !== "bool" && type !== "boolean" && type !== "checkbox") {
      const labelRow = document.createElement("div");
      labelRow.className = "field-label-row";

      const labelEl = document.createElement("label");
      labelEl.className = "field-label";
      labelEl.textContent = labelText;
      if (required) {
        const req = document.createElement("span");
        req.className = "field-required-mark";
        req.textContent = "*";
        labelEl.appendChild(req);
      }

      const keyHint = document.createElement("span");
      keyHint.className = "field-key-hint";
      keyHint.textContent = key;

      labelRow.append(labelEl, keyHint);
      fieldEl.appendChild(labelRow);
    }

    let inputEl;

    if (type === "bool" || type === "boolean" || type === "checkbox") {
      const wrap = document.createElement("label");
      wrap.className = "field-checkbox-wrap";

      inputEl = document.createElement("input");
      inputEl.type = "checkbox";
      inputEl.checked = Boolean(defaultVal);
      inputEl.dataset.paramKey = key;
      inputEl.dataset.paramType = "bool";

      const textSpan = document.createElement("span");
      textSpan.className = "field-label";
      textSpan.textContent = labelText;

      const keyHint = document.createElement("span");
      keyHint.className = "field-key-hint";
      keyHint.style.marginLeft = "auto";
      keyHint.textContent = key;

      wrap.append(inputEl, textSpan, keyHint);
      fieldEl.appendChild(wrap);
    } else if (type === "textarea" || type === "json") {
      inputEl = document.createElement("textarea");
      inputEl.className = "code-textarea";
      inputEl.rows = field.rows || 3;
      inputEl.placeholder = placeholder;
      inputEl.value =
        typeof defaultVal === "object" && defaultVal !== null
          ? JSON.stringify(defaultVal, null, 2)
          : String(defaultVal ?? "");
      inputEl.dataset.paramKey = key;
      inputEl.dataset.paramType = type;
      fieldEl.appendChild(inputEl);
    } else if (type === "select" && field.strict_select === true) {
      inputEl = document.createElement("select");
      inputEl.dataset.paramKey = key;
      inputEl.dataset.paramType = "text";

      const opts = field.options || field.choices || [];
      for (const item of opts) {
        const opt = document.createElement("option");
        if (typeof item === "object" && item !== null) {
          opt.value = String(item.value ?? item.id ?? "");
          opt.textContent = String(item.label ?? item.name ?? opt.value);
        } else {
          opt.value = String(item);
          opt.textContent = String(item);
        }
        if (String(defaultVal) === opt.value) opt.selected = true;
        inputEl.appendChild(opt);
      }
      fieldEl.appendChild(inputEl);
    } else {
      const isNum = ["int", "integer", "float", "number"].includes(type);
      const datalistId = resolveDatalistId(field, stepId, catalogRegistry || new Map());
      const pathLike = isPathField(field);

      inputEl = document.createElement("input");
      inputEl.type = isNum && !datalistId ? "number" : "text";
      if (isNum && !datalistId) {
        inputEl.step = type === "int" || type === "integer" ? "1" : field.step ?? "any";
        if (field.min !== undefined) inputEl.min = String(field.min);
        if (field.max !== undefined) inputEl.max = String(field.max);
      }
      if (datalistId) {
        inputEl.setAttribute("list", datalistId);
        inputEl.autocomplete = "off";
      }
      if (pathLike) {
        inputEl.classList.add("mono");
      }

      inputEl.placeholder = placeholder;
      inputEl.value =
        Array.isArray(defaultVal) ? defaultVal.join(", ") : defaultVal == null ? "" : String(defaultVal);
      inputEl.dataset.paramKey = key;
      inputEl.dataset.paramType = type;

      if (pathLike && typeof onBrowsePath === "function") {
        const wrap = document.createElement("div");
        wrap.className = "input-with-btn";

        const browseBtn = document.createElement("button");
        browseBtn.type = "button";
        browseBtn.className = "btn btn-xs btn-secondary";
        browseBtn.textContent = I18nModule.t("header.browse_ellipsis");
        browseBtn.title = I18nModule.t("schema.browse_title");

        const mode =
          type === "dir" || type === "directory"
            ? "dir"
            : type === "file" || type === "model" || type === "checkpoint"
              ? "file"
              : "any";

        browseBtn.addEventListener("click", () => {
          onBrowsePath({
            title: I18nModule.t("schema.select_field", { label: labelText }),
            initialPath: inputEl.value.trim(),
            mode,
            onSelect: (selectedPath) => {
              inputEl.value = selectedPath;
              inputEl.dispatchEvent(new Event("input", { bubbles: true }));
              inputEl.dispatchEvent(new Event("change", { bubbles: true }));
            },
          });
        });

        wrap.append(inputEl, browseBtn);
        fieldEl.appendChild(wrap);
      } else {
        fieldEl.appendChild(inputEl);
      }
    }

    if (inputEl && typeof onChange === "function") {
      inputEl.addEventListener("input", onChange);
      inputEl.addEventListener("change", onChange);
    }

    if (helpText) {
      const helpEl = document.createElement("div");
      helpEl.className = "field-help";
      helpEl.textContent = helpText;
      fieldEl.appendChild(helpEl);
    }

    grid.appendChild(fieldEl);
  }

  return grid;
}

/**
 * Collect typed parameter values from all inputs inside a step card element.
 */
export function collectStepParams(stepCardEl) {
  const params = {};
  const inputs = stepCardEl.querySelectorAll("[data-param-key]");

  for (const el of inputs) {
    const key = el.dataset.paramKey;
    const type = (el.dataset.paramType || "text").toLowerCase();

    if (type === "bool" || type === "boolean" || type === "checkbox") {
      params[key] = Boolean(el.checked);
      continue;
    }

    const raw = el.value;
    if (type === "int" || type === "integer") {
      if (raw.trim() === "") {
        params[key] = null;
      } else {
        const parsed = Number.parseInt(raw, 10);
        params[key] = Number.isNaN(parsed) ? raw : parsed;
      }
    } else if (type === "float" || type === "number") {
      if (raw.trim() === "") {
        params[key] = null;
      } else {
        const parsed = Number.parseFloat(raw);
        params[key] = Number.isNaN(parsed) ? raw : parsed;
      }
    } else if (type === "json") {
      const trimmed = raw.trim();
      if (!trimmed) {
        params[key] = null;
      } else {
        try {
          params[key] = JSON.parse(trimmed);
        } catch {
          params[key] = trimmed;
        }
      }
    } else {
      params[key] = raw;
    }
  }
  return params;
}

/**
 * Apply a dictionary of parameter values back into a step card's inputs.
 */
export function applyStepParams(stepCardEl, values = {}) {
  if (!stepCardEl || !values || typeof values !== "object") return;
  const inputs = stepCardEl.querySelectorAll("[data-param-key]");

  for (const el of inputs) {
    const key = el.dataset.paramKey;
    if (!(key in values)) continue;
    const val = values[key];
    const type = (el.dataset.paramType || "text").toLowerCase();

    if (type === "bool" || type === "boolean" || type === "checkbox") {
      el.checked = Boolean(val);
    } else if (val === null || val === undefined) {
      el.value = "";
    } else if (typeof val === "object") {
      el.value = JSON.stringify(val, null, 2);
    } else {
      el.value = String(val);
    }
  }
}
