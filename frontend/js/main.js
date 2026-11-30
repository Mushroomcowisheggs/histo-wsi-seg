/**
 * Main application entry point for histo-wsi-seg WebUI.
 */

import * as ApiModule from "./api.js";
import * as I18nModule from "./i18n.js";
import * as PipelineUiModule from "./pipeline_ui.js";
import * as PreviewModule from "./preview.js";
import * as SchemaFormModule from "./schema_form.js";

const state = {
  bootstrap: null,
  catalogRegistry: new Map(),
  pipelineUI: null,
  stage3Inspection: null,
  recipes: [],
  activeRuns: [],
};

function getContext() {
  const expName = document.getElementById("ctx-exp-name")?.value.trim() || "exp_default";
  const pythonExe = document.getElementById("ctx-python-exe")?.value.trim() || "python";
  const wandbMode = document.getElementById("ctx-wandb-mode")?.value || "offline";
  return {
    exp_name: expName,
    python_executable: pythonExe,
    wandb_mode: wandbMode,
  };
}

function applyContext(ctx = {}) {
  if (!ctx || typeof ctx !== "object") return;
  if (ctx.exp_name != null) {
    const el = document.getElementById("ctx-exp-name");
    if (el) el.value = String(ctx.exp_name);
  }
  if (ctx.python_executable != null) {
    const el = document.getElementById("ctx-python-exe");
    if (el) el.value = String(ctx.python_executable);
  }
  if (ctx.wandb_mode != null) {
    const el = document.getElementById("ctx-wandb-mode");
    if (el) el.value = String(ctx.wandb_mode);
  }
}

function updateRunningPill(activeRuns = []) {
  state.activeRuns = Array.isArray(activeRuns) ? activeRuns : [];
  const pill = document.getElementById("running-task-pill");
  const label = document.getElementById("running-task-label");
  if (!pill || !label) return;

  const count = state.activeRuns.length;
  if (count > 0) {
    pill.classList.remove("status-idle");
    pill.classList.add("status-running");
    const firstLabel = state.activeRuns[0]?.label || I18nModule.t("header.task_fallback");
    label.textContent =
      count === 1
        ? I18nModule.t("header.running_single", { label: firstLabel })
        : I18nModule.t("header.running_multi", { count });
  } else {
    pill.classList.remove("status-running");
    pill.classList.add("status-idle");
    label.textContent = I18nModule.t("header.running_idle");
  }
}

/* ==========================================================================
   Task Profiles
   ========================================================================== */
function setupTaskProfiles(taskProfiles) {
  const wrap = document.getElementById("task-profile-wrap");
  const select = document.getElementById("ctx-task-profile");
  if (!wrap || !select) return;

  const profiles = Array.isArray(taskProfiles)
    ? taskProfiles
    : taskProfiles && typeof taskProfiles === "object"
      ? Object.entries(taskProfiles).map(([id, cfg]) => ({ id, ...cfg }))
      : [];

  if (profiles.length === 0) {
    wrap.hidden = true;
    return;
  }

  const prevValue = select.value;
  wrap.hidden = false;
  select.innerHTML = `<option value="">${I18nModule.t("header.task_profile_placeholder")}</option>`;
  for (const p of profiles) {
    const opt = document.createElement("option");
    opt.value = p.id || p.name;
    opt.textContent =
      I18nModule.resolveLocalized(p, "title") ||
      I18nModule.resolveLocalized(p, "label") ||
      I18nModule.resolveLocalized(p, "name") ||
      p.id;
    select.appendChild(opt);
  }
  if (prevValue) select.value = prevValue;

  select.onchange = () => {
    const chosen = profiles.find((p) => (p.id || p.name) === select.value);
    if (!chosen) return;
    if (chosen.context) applyContext(chosen.context);
    if (chosen.steps && state.pipelineUI) {
      state.pipelineUI.applyStepsSnapshot(chosen.steps);
    }
    if (chosen.default_stage && state.pipelineUI) {
      state.pipelineUI.activateStage(chosen.default_stage);
    }
    const displayName =
      I18nModule.resolveLocalized(chosen, "title") ||
      I18nModule.resolveLocalized(chosen, "name") ||
      chosen.id;
    ApiModule.showToast(I18nModule.t("profile.toast_applied", { name: displayName }), "success");
  };
}

/* ==========================================================================
   Recipe Management & YAML Snapshot Modal
   ========================================================================== */
function buildCurrentRecipeObject() {
  return {
    version: 1,
    project: state.bootstrap?.project?.short_name || "histo-wsi-seg",
    context: getContext(),
    steps: state.pipelineUI ? state.pipelineUI.exportStepsSnapshot() : {},
  };
}

function buildCurrentRecipeYaml() {
  return ApiModule.toSimpleYaml(buildCurrentRecipeObject()) + "\n";
}

function renderRecipeLists() {
  const select = document.getElementById("recipe-select");
  const modalList = document.getElementById("saved-recipes-list");

  if (select) {
    const prev = select.value;
    select.innerHTML = `<option value="">${I18nModule.t("header.recipe_placeholder")}</option>`;
    for (const name of state.recipes) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      select.appendChild(opt);
    }
    if (prev && state.recipes.includes(prev)) select.value = prev;
  }

  if (modalList) {
    if (state.recipes.length === 0) {
      modalList.innerHTML = `<div class="empty-state" style="padding:10px;">${I18nModule.t("recipe.empty_list")}</div>`;
    } else {
      modalList.innerHTML = "";
      for (const name of state.recipes) {
        const row = document.createElement("div");
        row.className = "saved-recipe-row";
        row.innerHTML = `
          <span class="mono" style="font-size:12.5px;">${name}</span>
          <div class="inline-actions">
            <button type="button" class="btn btn-xs btn-secondary btn-load-item">${I18nModule.t("common.load")}</button>
            <button type="button" class="btn btn-xs btn-danger-outline btn-del-item">${I18nModule.t("common.delete")}</button>
          </div>
        `;
        row.querySelector(".btn-load-item").addEventListener("click", () => loadRecipeByName(name));
        row.querySelector(".btn-del-item").addEventListener("click", async () => {
          try {
            await ApiModule.api.deleteRecipe(name);
            ApiModule.showToast(I18nModule.t("recipe.toast_deleted", { name }), "success");
            refreshRecipeList();
          } catch (err) {
            ApiModule.showToast(I18nModule.t("recipe.toast_delete_failed", { msg: err.message }), "error");
          }
        });
        modalList.appendChild(row);
      }
    }
  }
}

async function refreshRecipeList() {
  try {
    const data = await ApiModule.api.listRecipes();
    const raw = Array.isArray(data) ? data : Array.isArray(data.recipes) ? data.recipes : [];
    state.recipes = raw.map((item) => (typeof item === "string" ? item : item.name || item.id));
    renderRecipeLists();
  } catch (err) {
    console.warn("Failed to list recipes:", err);
  }
}

async function loadRecipeByName(name) {
  if (!name) {
    ApiModule.showToast(I18nModule.t("recipe.toast_select_first"), "info");
    return;
  }
  try {
    const data = await ApiModule.api.getRecipe(name);
    const parsed = data.parsed || data.data || (typeof data.content === "object" ? data.content : null);

    if (parsed && typeof parsed === "object") {
      if (parsed.context) applyContext(parsed.context);
      if (parsed.steps && state.pipelineUI) {
        state.pipelineUI.applyStepsSnapshot(parsed.steps);
      }
      ApiModule.showToast(I18nModule.t("recipe.toast_loaded", { name }), "success");
    } else if (typeof data.content === "string") {
      try {
        const obj = JSON.parse(data.content);
        if (obj.context) applyContext(obj.context);
        if (obj.steps && state.pipelineUI) state.pipelineUI.applyStepsSnapshot(obj.steps);
        ApiModule.showToast(I18nModule.t("recipe.toast_loaded", { name }), "success");
      } catch {
        const editor = document.getElementById("recipe-yaml-editor");
        const nameInput = document.getElementById("recipe-name-input");
        if (editor) editor.value = data.content;
        if (nameInput) nameInput.value = name;
        document.getElementById("recipe-modal").hidden = false;
        ApiModule.showToast(I18nModule.t("recipe.toast_opened_snapshot", { name }), "info");
      }
    }
  } catch (err) {
    ApiModule.showToast(I18nModule.t("recipe.toast_load_failed", { msg: err.message }), "error");
  }
}

function bindRecipeModal() {
  const modal = document.getElementById("recipe-modal");
  const openBtn = document.getElementById("btn-recipe-modal");
  const loadBtn = document.getElementById("btn-recipe-load");
  const selectEl = document.getElementById("recipe-select");
  const closeBtn = document.getElementById("recipe-modal-close");
  const doneBtn = document.getElementById("recipe-modal-done");
  const nameInput = document.getElementById("recipe-name-input");
  const editor = document.getElementById("recipe-yaml-editor");
  const saveBtn = document.getElementById("btn-recipe-save");
  const refreshSnapBtn = document.getElementById("btn-recipe-refresh-snapshot");
  const copyYamlBtn = document.getElementById("btn-recipe-copy-yaml");
  const downloadYamlBtn = document.getElementById("btn-recipe-download-yaml");
  const statusEl = document.getElementById("recipe-modal-status");

  const close = () => {
    modal.hidden = true;
    statusEl.textContent = "";
  };

  closeBtn?.addEventListener("click", close);
  doneBtn?.addEventListener("click", close);
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });

  openBtn?.addEventListener("click", () => {
    const exp = getContext().exp_name || "recipe";
    if (!nameInput.value.trim()) {
      nameInput.value = `${exp}.yaml`;
    }
    editor.value = buildCurrentRecipeYaml();
    statusEl.textContent = "";
    modal.hidden = false;
    refreshRecipeList();
  });

  loadBtn?.addEventListener("click", () => {
    loadRecipeByName(selectEl?.value);
  });

  refreshSnapBtn?.addEventListener("click", () => {
    editor.value = buildCurrentRecipeYaml();
    statusEl.textContent = I18nModule.t("recipe.status_regenerated");
  });

  copyYamlBtn?.addEventListener("click", () => {
    ApiModule.copyToClipboard(editor.value, I18nModule.t("recipe.toast_copied_yaml"));
  });

  downloadYamlBtn?.addEventListener("click", () => {
    const filename = (nameInput.value.trim() || "recipe.yaml").replace(/[\\/:*?"<>|]+/g, "_");
    const blob = new Blob([editor.value], { type: "text/yaml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename.endsWith(".yaml") || filename.endsWith(".yml") ? filename : `${filename}.yaml`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  saveBtn?.addEventListener("click", async () => {
    const name = nameInput.value.trim();
    if (!name) {
      statusEl.textContent = I18nModule.t("recipe.status_enter_name");
      return;
    }
    saveBtn.disabled = true;
    try {
      await ApiModule.api.saveRecipe(name, editor.value);
      statusEl.textContent = I18nModule.t("recipe.status_saved", { name });
      ApiModule.showToast(I18nModule.t("recipe.toast_saved", { name }), "success");
      await refreshRecipeList();
    } catch (err) {
      statusEl.textContent = I18nModule.t("recipe.status_save_failed", { msg: err.message });
      ApiModule.showToast(I18nModule.t("recipe.toast_save_failed", { msg: err.message }), "error");
    } finally {
      saveBtn.disabled = false;
    }
  });
}

/* ==========================================================================
   Dynamic UI Mounting & Locale Re-rendering
   ========================================================================== */
function mountDynamicPipelineUI() {
  const bootstrap = state.bootstrap;
  if (!bootstrap) return;

  const prevStageId = state.pipelineUI?.activeStageId || null;
  const prevSnapshot = state.pipelineUI ? state.pipelineUI.exportStepsSnapshot() : null;

  const defaultOutputsDir = bootstrap.config?.workspace?.outputs_dir || "";
  state.stage3Inspection = PreviewModule.createStage3InspectionCards({
    defaultOutputsDir,
    onModelsRefreshed: (models) => {
      state.catalogRegistry = SchemaFormModule.buildCatalogDatalists(bootstrap.catalog || {}, models);
    },
  });

  state.pipelineUI = new PipelineUiModule.PipelineUI({
    stages: Array.isArray(bootstrap.stages) ? bootstrap.stages : [],
    chains: Array.isArray(bootstrap.chains) ? bootstrap.chains : [],
    catalogRegistry: state.catalogRegistry,
    getContext,
    onBrowsePath: (opts) => PreviewModule.openFsPicker(opts),
    onRunningCountChange: (activeRuns) => updateRunningPill(activeRuns),
    stage3Inspection: state.stage3Inspection,
  });
  if (prevStageId) {
    state.pipelineUI.activeStageId = prevStageId;
  }
  state.pipelineUI.render();
  if (prevSnapshot) {
    state.pipelineUI.applyStepsSnapshot(prevSnapshot);
  }
}

function populateLocaleSelect() {
  const localeSelect = document.getElementById("ctx-locale");
  if (!localeSelect) return;

  const locales = I18nModule.getSupportedLocales();
  localeSelect.innerHTML = "";
  for (const item of locales) {
    const opt = document.createElement("option");
    opt.value = item.code;
    opt.textContent = item.label || item.code;
    localeSelect.appendChild(opt);
  }
  localeSelect.value = I18nModule.getLocale();
}

function syncLocaleUI() {
  I18nModule.applyStaticI18n(document);
  populateLocaleSelect();
  updateRunningPill(state.activeRuns);
  if (state.bootstrap) {
    setupTaskProfiles(state.bootstrap.task_profiles);
    renderRecipeLists();
    mountDynamicPipelineUI();
  }
}

/* ==========================================================================
   Bootstrap & Initialization
   ========================================================================== */
async function initApp() {
  const loadingEl = document.getElementById("bootstrap-loading");
  const errorEl = document.getElementById("bootstrap-error");
  const errorMsgEl = document.getElementById("bootstrap-error-msg");

  loadingEl.hidden = false;
  errorEl.hidden = true;

  try {
    const bootstrap = await ApiModule.api.getBootstrap(I18nModule.getLocale());
    state.bootstrap = bootstrap;

    if (bootstrap.i18n) {
      I18nModule.hydrateI18n(bootstrap.i18n);
      populateLocaleSelect();
      I18nModule.applyStaticI18n(document);
      updateRunningPill(state.activeRuns);
    }

    if (bootstrap.project) {
      const shortName = bootstrap.project.short_name || "histo-wsi-seg";
      const fullName = bootstrap.project.name || "Histological Whole-Slide Image Segmentation Pipeline";
      const titleEl = document.getElementById("project-title");
      if (titleEl) titleEl.textContent = `${shortName} — ${fullName}`;
    }

    const defaultPy = bootstrap.config?.engines?.python_executable;
    if (defaultPy) {
      const pyInput = document.getElementById("ctx-python-exe");
      if (pyInput) pyInput.value = defaultPy;
    }

    state.catalogRegistry = SchemaFormModule.buildCatalogDatalists(bootstrap.catalog || {});
    setupTaskProfiles(bootstrap.task_profiles);
    mountDynamicPipelineUI();

    await refreshRecipeList();

    loadingEl.hidden = true;
  } catch (err) {
    loadingEl.hidden = true;
    errorEl.hidden = false;
    errorMsgEl.textContent = err.message || String(err);
  }
}

function bindGlobalControls() {
  const localeSelect = document.getElementById("ctx-locale");
  if (localeSelect) {
    localeSelect.addEventListener("change", async () => {
      try {
        await I18nModule.setLocale(localeSelect.value);
      } catch (err) {
        ApiModule.showToast(err.message || String(err), "error");
        localeSelect.value = I18nModule.getLocale();
      }
    });
  }
  I18nModule.onLocaleChange(() => {
    syncLocaleUI();
  });

  document.getElementById("btn-retry-bootstrap")?.addEventListener("click", initApp);

  document.getElementById("btn-browse-python")?.addEventListener("click", () => {
    const pyInput = document.getElementById("ctx-python-exe");
    PreviewModule.openFsPicker({
      title: I18nModule.t("python.picker_title"),
      initialPath: pyInput?.value.trim() || "",
      mode: "file",
      onSelect: (path) => {
        if (pyInput) pyInput.value = path;
      },
    });
  });

  document.getElementById("running-task-pill")?.addEventListener("click", () => {
    if (state.pipelineUI?.focusFirstActiveRun()) return;
    if (state.pipelineUI && state.stage3Inspection) {
      state.pipelineUI.activateStage("stage_3_eval");
      state.stage3Inspection.openHistory();
    }
  });

  bindRecipeModal();
}

document.addEventListener("DOMContentLoaded", () => {
  I18nModule.applyStaticI18n(document);
  bindGlobalControls();
  initApp();
});
