/**
 * File-system picker modal, lightbox/log viewer modal, and Stage 3 inspection cards:
 * - Unified Model Asset Registry (/api/models)
 * - Output Directory & Image/CSV Preview (/api/fs/list, /api/fs/file)
 * - Run History (/api/runs, /api/runs/{run_id})
 */

import * as ApiModule from "./api.js";
import * as I18nModule from "./i18n.js";

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|tiff?)$/i;
const CSV_EXT_RE = /\.(csv|tsv)$/i;
const TEXT_EXT_RE = /\.(txt|log|json|ya?ml|md|py|cfg|ini)$/i;

/* ==========================================================================
   Modal: Directory / File Picker
   ========================================================================== */
let pickerState = {
  currentPath: "",
  parentPath: "",
  selectedPath: "",
  mode: "any",
  onSelect: null,
  initialized: false,
};

function ensureFsPickerBound() {
  if (pickerState.initialized) return;
  pickerState.initialized = true;

  const modal = document.getElementById("fs-picker-modal");
  const closeBtn = document.getElementById("fs-picker-close");
  const cancelBtn = document.getElementById("fs-picker-cancel");
  const upBtn = document.getElementById("fs-picker-up");
  const goBtn = document.getElementById("fs-picker-go");
  const pathInput = document.getElementById("fs-picker-path-input");
  const useCurrentBtn = document.getElementById("fs-picker-use-current");
  const confirmBtn = document.getElementById("fs-picker-confirm");

  const closeModal = () => {
    modal.hidden = true;
    pickerState.onSelect = null;
  };

  closeBtn?.addEventListener("click", closeModal);
  cancelBtn?.addEventListener("click", closeModal);
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  upBtn?.addEventListener("click", () => {
    if (pickerState.parentPath) {
      loadFsPickerDir(pickerState.parentPath);
    }
  });

  const goToInput = () => {
    loadFsPickerDir(pathInput.value.trim());
  };
  goBtn?.addEventListener("click", goToInput);
  pathInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      goToInput();
    }
  });

  useCurrentBtn?.addEventListener("click", () => {
    if (pickerState.currentPath && typeof pickerState.onSelect === "function") {
      pickerState.onSelect(pickerState.currentPath);
    }
    closeModal();
  });

  confirmBtn?.addEventListener("click", () => {
    const chosen = pickerState.selectedPath || pickerState.currentPath;
    if (chosen && typeof pickerState.onSelect === "function") {
      pickerState.onSelect(chosen);
    }
    closeModal();
  });
}

async function loadFsPickerDir(targetPath) {
  const listEl = document.getElementById("fs-picker-list");
  const pathInput = document.getElementById("fs-picker-path-input");
  const selectedEl = document.getElementById("fs-picker-selected");
  const upBtn = document.getElementById("fs-picker-up");

  listEl.innerHTML = `<div class="empty-state">${I18nModule.t("fs.loading")}</div>`;

  try {
    const data = await ApiModule.api.listFs(targetPath || "");
    pickerState.currentPath = data.path || "";
    pickerState.parentPath = data.parent || "";
    pickerState.selectedPath = "";

    pathInput.value = pickerState.currentPath;
    selectedEl.textContent = pickerState.currentPath || I18nModule.t("common.not_selected");
    if (upBtn) upBtn.disabled = !pickerState.parentPath;

    const entries = Array.isArray(data.entries) ? data.entries : [];
    if (entries.length === 0) {
      listEl.innerHTML = `<div class="empty-state">${I18nModule.t("fs.empty")}</div>`;
      return;
    }

    listEl.innerHTML = "";
    for (const entry of entries) {
      const row = document.createElement("div");
      row.className = "fs-entry";
      row.dataset.path = entry.path;

      const left = document.createElement("div");
      left.className = "fs-entry-left";

      const icon = document.createElement("span");
      icon.textContent = entry.is_dir ? "📁" : "📄";

      const name = document.createElement("span");
      name.className = "fs-entry-name";
      name.textContent = entry.name;

      left.append(icon, name);

      const size = document.createElement("span");
      size.className = "fs-entry-size";
      const byteSize = entry.size_bytes ?? entry.size;
      size.textContent = entry.is_dir ? I18nModule.t("common.dir") : ApiModule.formatBytes(byteSize);

      row.append(left, size);

      row.addEventListener("click", () => {
        for (const prev of listEl.querySelectorAll(".fs-entry.selected")) {
          prev.classList.remove("selected");
        }
        row.classList.add("selected");
        pickerState.selectedPath = entry.path;
        selectedEl.textContent = entry.path;
      });

      row.addEventListener("dblclick", () => {
        if (entry.is_dir) {
          loadFsPickerDir(entry.path);
        } else if (typeof pickerState.onSelect === "function") {
          pickerState.onSelect(entry.path);
          document.getElementById("fs-picker-modal").hidden = true;
          pickerState.onSelect = null;
        }
      });

      listEl.appendChild(row);
    }
  } catch (err) {
    listEl.innerHTML = `<div class="empty-state" style="color:var(--danger);">${I18nModule.t("fs.read_failed", { msg: err.message })}</div>`;
  }
}

export function openFsPicker({ title = null, initialPath = "", mode = "any", onSelect } = {}) {
  ensureFsPickerBound();
  const modal = document.getElementById("fs-picker-modal");
  const titleEl = document.getElementById("fs-picker-title");
  const hintEl = document.getElementById("fs-picker-hint");

  pickerState.mode = mode;
  pickerState.onSelect = onSelect;
  titleEl.textContent = title || I18nModule.t("fs.title");
  hintEl.textContent =
    mode === "dir"
      ? I18nModule.t("fs.hint_dir")
      : mode === "file"
        ? I18nModule.t("fs.hint_file")
        : I18nModule.t("fs.hint_any");

  modal.hidden = false;
  loadFsPickerDir(initialPath);
}

/* ==========================================================================
   Modal: Lightbox / CSV / Run Log Viewer
   ========================================================================== */
let viewerBound = false;
let currentViewerCopyText = "";

function ensureViewerBound() {
  if (viewerBound) return;
  viewerBound = true;

  const modal = document.getElementById("viewer-modal");
  const closeBtn = document.getElementById("viewer-modal-close");
  const doneBtn = document.getElementById("viewer-modal-done");
  const copyBtn = document.getElementById("viewer-modal-copy");

  const close = () => {
    modal.hidden = true;
    currentViewerCopyText = "";
  };

  closeBtn?.addEventListener("click", close);
  doneBtn?.addEventListener("click", close);
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });

  copyBtn?.addEventListener("click", () => {
    if (currentViewerCopyText) {
      ApiModule.copyToClipboard(currentViewerCopyText, I18nModule.t("common.copied"));
    }
  });
}

export function openImageLightbox(filePath, fileName) {
  ensureViewerBound();
  const modal = document.getElementById("viewer-modal");
  const titleEl = document.getElementById("viewer-modal-title");
  const bodyEl = document.getElementById("viewer-modal-body");
  const metaEl = document.getElementById("viewer-modal-meta");
  const copyBtn = document.getElementById("viewer-modal-copy");
  const dlLink = document.getElementById("viewer-modal-download");

  const url = ApiModule.api.fileUrl(filePath);
  titleEl.textContent = fileName || filePath;
  metaEl.textContent = filePath;
  copyBtn.hidden = true;
  dlLink.hidden = false;
  dlLink.href = url;
  dlLink.download = fileName || "image";

  bodyEl.innerHTML = "";
  const img = document.createElement("img");
  img.className = "lightbox-img";
  img.src = url;
  img.alt = fileName || filePath;
  bodyEl.appendChild(img);

  modal.hidden = false;
}

export function openRunLogModal(run) {
  ensureViewerBound();
  const modal = document.getElementById("viewer-modal");
  const titleEl = document.getElementById("viewer-modal-title");
  const bodyEl = document.getElementById("viewer-modal-body");
  const metaEl = document.getElementById("viewer-modal-meta");
  const copyBtn = document.getElementById("viewer-modal-copy");
  const dlLink = document.getElementById("viewer-modal-download");

  const logText = run.log || run.output || I18nModule.t("viewer.no_log");
  currentViewerCopyText = logText;

  const target = run.step_id || run.chain_id || run.run_id;
  titleEl.textContent = I18nModule.t("viewer.run_log_title", { target });
  const rc = run.return_code ?? run.returncode;
  metaEl.textContent = `run_id=${run.run_id} | status=${run.status}${rc != null ? ` | rc=${rc}` : ""}`;
  copyBtn.hidden = false;
  dlLink.hidden = true;

  bodyEl.innerHTML = "";
  if (run.command_str) {
    const cmdPre = document.createElement("pre");
    cmdPre.className = "preview-code";
    cmdPre.style.border = "1px solid var(--border-light)";
    cmdPre.style.borderRadius = "var(--radius-sm)";
    cmdPre.style.background = "var(--bg-subtle)";
    cmdPre.textContent = `$ ${run.command_str}`;
    bodyEl.appendChild(cmdPre);
  }

  const logPre = document.createElement("pre");
  logPre.className = "terminal-output";
  logPre.style.maxHeight = "60vh";
  logPre.style.borderRadius = "var(--radius-sm)";
  logPre.textContent = logText;
  bodyEl.appendChild(logPre);

  modal.hidden = false;
}

/* ==========================================================================
   CSV Parser Helper (handles quoted fields cleanly)
   ========================================================================== */
function parseCsvRows(text, maxRows = 200) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  const sep = text.includes("\t") && !text.includes(",") ? "\t" : ",";

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && next === "\n") i += 1;
      row.push(cell);
      if (row.some((c) => c.trim() !== "")) {
        rows.push(row);
        if (rows.length >= maxRows + 1) break;
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell !== "" || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim() !== "") && rows.length < maxRows + 1) {
      rows.push(row);
    }
  }
  return rows;
}

function buildCsvTableElement(csvText, maxRows = 150) {
  const rows = parseCsvRows(csvText, maxRows);
  if (rows.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = I18nModule.t("viewer.csv_empty");
    return empty;
  }

  const wrap = document.createElement("div");
  wrap.className = "table-wrap";
  wrap.style.maxHeight = "340px";
  wrap.style.overflow = "auto";

  const table = document.createElement("table");
  table.className = "data-table";

  const thead = document.createElement("thead");
  const headTr = document.createElement("tr");
  for (const h of rows[0]) {
    const th = document.createElement("th");
    th.textContent = h;
    headTr.appendChild(th);
  }
  thead.appendChild(headTr);

  const tbody = document.createElement("tbody");
  for (let i = 1; i < rows.length; i += 1) {
    const tr = document.createElement("tr");
    for (const c of rows[i]) {
      const td = document.createElement("td");
      td.textContent = c;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }

  table.append(thead, tbody);
  wrap.appendChild(table);
  return wrap;
}

/* ==========================================================================
   Stage 3 Inspection Cards
   ========================================================================== */
function createModelRegistryCard({ onModelsRefreshed } = {}) {
  const details = document.createElement("details");
  details.className = "feature-card";
  details.id = "card-model-registry";

  details.innerHTML = `
    <summary>
      <div class="step-header-left">
        <span class="step-code-badge">${I18nModule.t("models.badge")}</span>
        <div class="step-title-wrap">
          <div class="step-title-row">
            <span class="step-title">${I18nModule.t("models.title")}</span>
            <span class="badge" id="model-registry-count">${I18nModule.t("models.click_to_load")}</span>
          </div>
          <div class="step-desc">${I18nModule.t("models.desc")}</div>
        </div>
      </div>
      <span class="step-chevron">▼</span>
    </summary>
    <div class="feature-card-body">
      <div class="toolbar-row">
        <div class="toolbar-left">
          <input type="text" id="model-filter-input" class="input-sm" style="max-width:280px;" placeholder="${I18nModule.t("models.filter_placeholder")}" />
        </div>
        <button type="button" class="btn btn-sm btn-secondary" id="btn-refresh-models">${I18nModule.t("models.refresh")}</button>
      </div>
      <div class="table-wrap" id="model-registry-table-wrap">
        <div class="empty-state">${I18nModule.t("models.initial_hint")}</div>
      </div>
    </div>
  `;

  let cachedModels = [];

  const renderTable = (filterText = "") => {
    const wrap = details.querySelector("#model-registry-table-wrap");
    const countBadge = details.querySelector("#model-registry-count");
    const q = filterText.trim().toLowerCase();

    const filtered = cachedModels.filter((m) => {
      if (!q) return true;
      const hay = [m.name, m.engine, m.project, m.arch, m.encoder, m.config, m.path]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    countBadge.textContent = I18nModule.t("models.count", { count: cachedModels.length });

    if (filtered.length === 0) {
      wrap.innerHTML = `<div class="empty-state">${cachedModels.length === 0 ? I18nModule.t("models.empty_none") : I18nModule.t("models.empty_filtered")}</div>`;
      return;
    }

    const table = document.createElement("table");
    table.className = "data-table";
    table.innerHTML = `
      <thead>
        <tr>
          <th>${I18nModule.t("models.col_engine")}</th>
          <th>${I18nModule.t("models.col_name")}</th>
          <th>${I18nModule.t("models.col_meta")}</th>
          <th>${I18nModule.t("models.col_size")}</th>
          <th>${I18nModule.t("models.col_path")}</th>
          <th>${I18nModule.t("models.col_actions")}</th>
        </tr>
      </thead>
      <tbody></tbody>
    `;

    const tbody = table.querySelector("tbody");
    for (const m of filtered) {
      const tr = document.createElement("tr");
      const engineRaw = String(m.engine || m.source || "WSI");
      const engineClass = "badge-engine-wsi";
      const byteSize = m.size_bytes ?? m.size;

      const metaBadges = [
        m.arch ? `<span class="badge">${m.arch}</span>` : "",
        m.encoder ? `<span class="badge">${m.encoder}</span>` : "",
        m.config && typeof m.config === "string" ? `<span class="badge">${m.config}</span>` : "",
      ]
        .filter(Boolean)
        .join(" ");

      tr.innerHTML = `
        <td><span class="badge ${engineClass}">${engineRaw}</span></td>
        <td class="mono">${m.name || (m.path ? m.path.split(/[\\/]/).pop() : "-")}</td>
        <td>${metaBadges || '<span style="color:var(--text-muted);">-</span>'}</td>
        <td class="mono">${byteSize != null ? ApiModule.formatBytes(byteSize) : "-"}</td>
        <td class="mono path-cell" title="${m.path || ""}">${m.path || "-"}</td>
        <td><button type="button" class="btn btn-xs btn-secondary btn-copy-model">${I18nModule.t("models.copy_path")}</button></td>
      `;

      tr.querySelector(".btn-copy-model").addEventListener("click", () => {
        if (m.path) ApiModule.copyToClipboard(m.path, I18nModule.t("models.copied_path"));
      });
      tbody.appendChild(tr);
    }

    wrap.innerHTML = "";
    wrap.appendChild(table);
  };

  const refresh = async () => {
    const wrap = details.querySelector("#model-registry-table-wrap");
    wrap.innerHTML = `<div class="empty-state">${I18nModule.t("models.scanning")}</div>`;
    try {
      const data = await ApiModule.api.getModels();
      cachedModels = Array.isArray(data.models) ? data.models : [];
      if (typeof onModelsRefreshed === "function") {
        onModelsRefreshed(cachedModels);
      }
      renderTable(details.querySelector("#model-filter-input").value);
    } catch (err) {
      wrap.innerHTML = `<div class="empty-state" style="color:var(--danger);">${I18nModule.t("models.load_failed", { msg: err.message })}</div>`;
    }
  };

  details.addEventListener("toggle", () => {
    if (details.open && cachedModels.length === 0) {
      refresh();
    }
  });

  details.querySelector("#btn-refresh-models").addEventListener("click", refresh);
  details.querySelector("#model-filter-input").addEventListener("input", (e) => {
    renderTable(e.target.value);
  });

  return { element: details, refresh };
}

function createOutputBrowserCard({ defaultOutputsDir = "" } = {}) {
  const details = document.createElement("details");
  details.className = "feature-card";
  details.id = "card-output-browser";

  details.innerHTML = `
    <summary>
      <div class="step-header-left">
        <span class="step-code-badge">${I18nModule.t("outputs.badge")}</span>
        <div class="step-title-wrap">
          <div class="step-title-row">
            <span class="step-title">${I18nModule.t("outputs.title")}</span>
          </div>
          <div class="step-desc">${I18nModule.t("outputs.desc")}</div>
        </div>
      </div>
      <span class="step-chevron">▼</span>
    </summary>
    <div class="feature-card-body">
      <div class="fs-nav-bar">
        <button type="button" class="btn btn-xs btn-secondary" id="out-fs-up">${I18nModule.t("fs.up")}</button>
        <input type="text" id="out-fs-path" class="input-sm mono fs-path-input" placeholder="${I18nModule.t("outputs.path_placeholder")}" />
        <button type="button" class="btn btn-xs btn-secondary" id="out-fs-go">${I18nModule.t("outputs.go")}</button>
      </div>
      <div class="fs-list-container" id="out-fs-list">
        <div class="empty-state">${I18nModule.t("outputs.initial_hint")}</div>
      </div>
      <div id="out-thumb-section" hidden>
        <div class="field-label" style="margin-bottom:8px;">${I18nModule.t("outputs.thumbs_label")}</div>
        <div class="thumb-grid" id="out-thumb-grid"></div>
      </div>
      <div id="out-preview-pane" class="preview-pane" hidden>
        <div class="label-between" style="margin-bottom:8px;">
          <span class="field-label mono" id="out-preview-title"></span>
          <div class="inline-actions">
            <a class="btn btn-xs btn-secondary" id="out-preview-download" href="#" download>${I18nModule.t("common.download")}</a>
            <button type="button" class="btn btn-xs btn-ghost" id="out-preview-close">${I18nModule.t("outputs.close_preview")}</button>
          </div>
        </div>
        <div id="out-preview-content"></div>
      </div>
    </div>
  `;

  let currentDir = defaultOutputsDir || "";
  let parentDir = "";
  let loadedOnce = false;

  const pathInput = details.querySelector("#out-fs-path");
  const upBtn = details.querySelector("#out-fs-up");
  const goBtn = details.querySelector("#out-fs-go");
  const listEl = details.querySelector("#out-fs-list");
  const thumbSection = details.querySelector("#out-thumb-section");
  const thumbGrid = details.querySelector("#out-thumb-grid");
  const previewPane = details.querySelector("#out-preview-pane");
  const previewTitle = details.querySelector("#out-preview-title");
  const previewContent = details.querySelector("#out-preview-content");
  const previewDownload = details.querySelector("#out-preview-download");

  details.querySelector("#out-preview-close").addEventListener("click", () => {
    previewPane.hidden = true;
  });

  const previewFile = async (entry) => {
    if (IMAGE_EXT_RE.test(entry.name)) {
      openImageLightbox(entry.path, entry.name);
      return;
    }

    previewPane.hidden = false;
    previewTitle.textContent = entry.name;
    previewDownload.href = ApiModule.api.fileUrl(entry.path);
    previewDownload.download = entry.name;
    previewContent.innerHTML = `<div class="empty-state">${I18nModule.t("outputs.loading_file")}</div>`;

    try {
      const text = await ApiModule.api.fetchFileText(entry.path);
      previewContent.innerHTML = "";
      if (CSV_EXT_RE.test(entry.name)) {
        previewContent.appendChild(buildCsvTableElement(text, 200));
      } else {
        const pre = document.createElement("pre");
        pre.className = "preview-code";
        pre.style.maxHeight = "340px";
        pre.textContent =
          text.length > 60000 ? `${text.slice(0, 60000)}\n${I18nModule.t("outputs.truncated")}` : text;
        previewContent.appendChild(pre);
      }
    } catch (err) {
      previewContent.innerHTML = `<div class="empty-state" style="color:var(--danger);">${err.message}</div>`;
    }
  };

  const loadDir = async (targetPath) => {
    listEl.innerHTML = `<div class="empty-state">${I18nModule.t("fs.loading")}</div>`;
    thumbSection.hidden = true;
    thumbGrid.innerHTML = "";

    try {
      const data = await ApiModule.api.listFs(targetPath || "");
      loadedOnce = true;
      currentDir = data.path || "";
      parentDir = data.parent || "";
      pathInput.value = currentDir;
      upBtn.disabled = !parentDir;

      const entries = Array.isArray(data.entries) ? data.entries : [];
      if (entries.length === 0) {
        listEl.innerHTML = `<div class="empty-state">${I18nModule.t("fs.empty")}</div>`;
        return;
      }

      listEl.innerHTML = "";
      const imageEntries = [];

      for (const entry of entries) {
        if (!entry.is_dir && IMAGE_EXT_RE.test(entry.name)) {
          imageEntries.push(entry);
        }

        const row = document.createElement("div");
        row.className = "fs-entry";

        const icon = entry.is_dir
          ? "📁"
          : IMAGE_EXT_RE.test(entry.name)
            ? "🖼️"
            : CSV_EXT_RE.test(entry.name)
              ? "📊"
              : "📄";
        const byteSize = entry.size_bytes ?? entry.size;

        row.innerHTML = `
          <div class="fs-entry-left">
            <span>${icon}</span>
            <span class="fs-entry-name">${entry.name}</span>
          </div>
          <span class="fs-entry-size">${entry.is_dir ? I18nModule.t("common.dir") : ApiModule.formatBytes(byteSize)}</span>
        `;

        row.addEventListener("click", () => {
          if (entry.is_dir) {
            loadDir(entry.path);
          } else if (IMAGE_EXT_RE.test(entry.name) || CSV_EXT_RE.test(entry.name) || TEXT_EXT_RE.test(entry.name)) {
            previewFile(entry);
          } else {
            ApiModule.copyToClipboard(entry.path, I18nModule.t("outputs.copied_path"));
          }
        });

        listEl.appendChild(row);
      }

      if (imageEntries.length > 0) {
        thumbSection.hidden = false;
        for (const imgEntry of imageEntries.slice(0, 48)) {
          const card = document.createElement("div");
          card.className = "thumb-card";
          card.title = imgEntry.name;
          card.innerHTML = `
            <div class="thumb-img-wrap">
              <img src="${ApiModule.api.fileUrl(imgEntry.path)}" alt="${imgEntry.name}" loading="lazy" />
            </div>
            <div class="thumb-caption">${imgEntry.name}</div>
          `;
          card.addEventListener("click", () => openImageLightbox(imgEntry.path, imgEntry.name));
          thumbGrid.appendChild(card);
        }
      }
    } catch (err) {
      listEl.innerHTML = `<div class="empty-state" style="color:var(--danger);">${I18nModule.t("fs.read_failed", { msg: err.message })}</div>`;
    }
  };

  details.addEventListener("toggle", () => {
    if (details.open && !loadedOnce) {
      loadDir(currentDir);
    }
  });

  upBtn.addEventListener("click", () => {
    if (parentDir) loadDir(parentDir);
  });
  goBtn.addEventListener("click", () => loadDir(pathInput.value.trim()));
  pathInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      loadDir(pathInput.value.trim());
    }
  });

  return { element: details, refresh: () => loadDir(currentDir) };
}

function createRunHistoryCard({ onRunsUpdated } = {}) {
  const details = document.createElement("details");
  details.className = "feature-card";
  details.id = "card-run-history";

  details.innerHTML = `
    <summary>
      <div class="step-header-left">
        <span class="step-code-badge">${I18nModule.t("history.badge")}</span>
        <div class="step-title-wrap">
          <div class="step-title-row">
            <span class="step-title">${I18nModule.t("history.title")}</span>
            <span class="badge" id="run-history-count">${I18nModule.t("history.click_to_load")}</span>
          </div>
          <div class="step-desc">${I18nModule.t("history.desc")}</div>
        </div>
      </div>
      <span class="step-chevron">▼</span>
    </summary>
    <div class="feature-card-body">
      <div class="toolbar-row">
        <span class="field-help">${I18nModule.t("history.hint")}</span>
        <button type="button" class="btn btn-sm btn-secondary" id="btn-refresh-runs">${I18nModule.t("history.refresh")}</button>
      </div>
      <div class="table-wrap" id="run-history-table-wrap">
        <div class="empty-state">${I18nModule.t("history.initial_hint")}</div>
      </div>
    </div>
  `;

  let loadedOnce = false;

  const refresh = async () => {
    const wrap = details.querySelector("#run-history-table-wrap");
    const countBadge = details.querySelector("#run-history-count");
    wrap.innerHTML = `<div class="empty-state">${I18nModule.t("history.loading")}</div>`;

    try {
      const data = await ApiModule.api.listRuns();
      loadedOnce = true;
      const runs = Array.isArray(data.runs) ? data.runs : [];
      countBadge.textContent = I18nModule.t("history.count", { count: runs.length });

      if (typeof onRunsUpdated === "function") {
        onRunsUpdated(runs);
      }

      if (runs.length === 0) {
        wrap.innerHTML = `<div class="empty-state">${I18nModule.t("history.empty")}</div>`;
        return;
      }

      const table = document.createElement("table");
      table.className = "data-table";
      table.innerHTML = `
        <thead>
          <tr>
            <th>${I18nModule.t("history.col_id")}</th>
            <th>${I18nModule.t("history.col_step")}</th>
            <th>${I18nModule.t("history.col_status")}</th>
            <th>${I18nModule.t("history.col_started")}</th>
            <th>${I18nModule.t("history.col_rc")}</th>
            <th>${I18nModule.t("history.col_actions")}</th>
          </tr>
        </thead>
        <tbody></tbody>
      `;

      const tbody = table.querySelector("tbody");
      for (const r of runs) {
        const { key: stKey, text: stText } = I18nModule.translateStatus(r.status || "unknown");
        const rc = r.return_code ?? r.returncode;
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td class="mono">${r.run_id || "-"}</td>
          <td>${r.title || r.label || r.step_id || r.chain_id || "-"}</td>
          <td><span class="badge badge-status-${stKey}">${stText}</span></td>
          <td class="mono">${r.started_at || r.created_at || "-"}</td>
          <td class="mono">${rc != null ? rc : "-"}</td>
          <td class="inline-actions">
            <button type="button" class="btn btn-xs btn-secondary btn-view-run">${I18nModule.t("history.view_log")}</button>
            ${stKey === "running" ? `<button type="button" class="btn btn-xs btn-danger-outline btn-stop-run">${I18nModule.t("history.stop")}</button>` : ""}
          </td>
        `;

        tr.querySelector(".btn-view-run").addEventListener("click", async () => {
          try {
            const full = await ApiModule.api.getRun(r.run_id);
            openRunLogModal(full);
          } catch (err) {
            ApiModule.showToast(I18nModule.t("history.read_log_failed", { msg: err.message }), "error");
          }
        });

        const stopBtn = tr.querySelector(".btn-stop-run");
        if (stopBtn) {
          stopBtn.addEventListener("click", async () => {
            try {
              await ApiModule.api.stopRun(r.run_id);
              ApiModule.showToast(I18nModule.t("history.stop_sent", { id: r.run_id }), "success");
              refresh();
            } catch (err) {
              ApiModule.showToast(I18nModule.t("history.stop_failed", { msg: err.message }), "error");
            }
          });
        }

        tbody.appendChild(tr);
      }

      wrap.innerHTML = "";
      wrap.appendChild(table);
    } catch (err) {
      wrap.innerHTML = `<div class="empty-state" style="color:var(--danger);">${I18nModule.t("history.load_failed", { msg: err.message })}</div>`;
    }
  };

  details.addEventListener("toggle", () => {
    if (details.open && !loadedOnce) {
      refresh();
    }
  });

  details.querySelector("#btn-refresh-runs").addEventListener("click", refresh);

  return { element: details, refresh };
}

export function createStage3InspectionCards({ defaultOutputsDir = "", onModelsRefreshed, onRunsUpdated } = {}) {
  const modelCard = createModelRegistryCard({ onModelsRefreshed });
  const outputCard = createOutputBrowserCard({ defaultOutputsDir });
  const historyCard = createRunHistoryCard({ onRunsUpdated });

  return {
    elements: [modelCard.element, outputCard.element, historyCard.element],
    refreshModels: modelCard.refresh,
    refreshOutputs: outputCard.refresh,
    refreshRuns: historyCard.refresh,
    openHistory: () => {
      historyCard.element.open = true;
      historyCard.refresh();
      historyCard.element.scrollIntoView({ behavior: "smooth", block: "start" });
    },
  };
}
