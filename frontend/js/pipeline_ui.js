/**
 * Stage tabs, vertical Accordion Step Cards, Advanced Drawer + Command Preview,
 * Inline SSE Log Terminal, and Stage 2 One-Click Chain Runner.
 */

import * as ApiModule from "./api.js";
import * as I18nModule from "./i18n.js";
import * as SchemaFormModule from "./schema_form.js";

function getEngineBadgeClass() {
  return "badge-engine-wsi";
}

function appendTerminalLine(preEl, line) {
  if (!preEl) return;
  const nearBottom = preEl.scrollHeight - preEl.scrollTop - preEl.clientHeight < 48;
  preEl.textContent += (preEl.textContent ? "\n" : "") + line;
  if (nearBottom) {
    preEl.scrollTop = preEl.scrollHeight;
  }
}

export class PipelineUI {
  constructor({
    stages = [],
    chains = [],
    catalogRegistry = new Map(),
    getContext,
    onBrowsePath,
    onRunningCountChange,
    stage3Inspection = null,
  }) {
    this.stages = stages;
    this.chains = chains;
    this.catalogRegistry = catalogRegistry;
    this.getContext = getContext;
    this.onBrowsePath = onBrowsePath;
    this.onRunningCountChange = onRunningCountChange;
    this.stage3Inspection = stage3Inspection;

    this.activeStageId = stages[0]?.id || "stage_0_data";
    this.stepControllers = new Map(); // step_id -> controller
    this.activeRuns = new Map(); // run_id -> { targetId, label, stageId, stop }
    this.stagePanels = new Map(); // stage_id -> HTMLElement
    this.stageTabs = new Map(); // stage_id -> HTMLButtonElement
  }

  render() {
    const tabsBar = document.getElementById("stage-tabs");
    const panelsContainer = document.getElementById("stage-panels-container");
    if (!tabsBar || !panelsContainer) return;

    tabsBar.innerHTML = "";
    panelsContainer.innerHTML = "";
    this.stepControllers.clear();
    this.stagePanels.clear();
    this.stageTabs.clear();

    for (const stage of this.stages) {
      const stageId = stage.id;
      const stageTitle =
        I18nModule.resolveLocalized(stage, "title") ||
        I18nModule.resolveLocalized(stage, "label") ||
        I18nModule.t(`stages.${stageId}.title`, {}, stageId);
      const stageDesc =
        I18nModule.resolveLocalized(stage, "description") ||
        I18nModule.t("stage.intro_fallback", { count: Array.isArray(stage.steps) ? stage.steps.length : 0 });
      const steps = Array.isArray(stage.steps) ? stage.steps : [];

      // Tab button
      const tabBtn = document.createElement("button");
      tabBtn.type = "button";
      tabBtn.className = "stage-tab";
      tabBtn.role = "tab";
      tabBtn.dataset.stageId = stageId;
      tabBtn.innerHTML = `
        <span>${stageTitle}</span>
        <span class="stage-tab-count">${steps.length}</span>
      `;
      tabBtn.addEventListener("click", () => this.activateStage(stageId));
      tabsBar.appendChild(tabBtn);
      this.stageTabs.set(stageId, tabBtn);

      // Stage panel
      const panel = document.createElement("section");
      panel.className = "stage-panel";
      panel.id = `panel-${stageId}`;
      panel.dataset.stageId = stageId;
      panel.hidden = stageId !== this.activeStageId;

      // Stage intro row with expand/collapse all
      const intro = document.createElement("div");
      intro.className = "stage-intro";
      intro.innerHTML = `
        <div class="stage-intro-text">${stageDesc}</div>
        <div class="stage-intro-actions">
          <button type="button" class="btn btn-xs btn-ghost btn-expand-all">${I18nModule.t("stage.expand_all")}</button>
          <button type="button" class="btn btn-xs btn-ghost btn-collapse-all">${I18nModule.t("stage.collapse_all")}</button>
        </div>
      `;
      intro.querySelector(".btn-expand-all").addEventListener("click", () => {
        for (const card of panel.querySelectorAll(".step-card")) {
          this._setCardOpen(card, true);
        }
      });
      intro.querySelector(".btn-collapse-all").addEventListener("click", () => {
        for (const card of panel.querySelectorAll(".step-card")) {
          this._setCardOpen(card, false);
        }
      });
      panel.appendChild(intro);

      // Stage 2: One-Click Chain Execution card at top
      if (stageId === "stage_2_infer" && this.chains.length > 0) {
        panel.appendChild(this._createChainCard(stageId));
      }

      // Vertical Accordion Step Cards (ONLY real runnable steps)
      if (steps.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = I18nModule.t("stage.empty_steps");
        panel.appendChild(empty);
      } else {
        steps.forEach((step, idx) => {
          const cardEl = this._createStepCard(step, stageId, idx === 0);
          panel.appendChild(cardEl);
        });
      }

      // Stage 3: Unified Model Registry, Output Browser, Run History cards at bottom
      if (stageId === "stage_3_eval" && this.stage3Inspection?.elements) {
        for (const el of this.stage3Inspection.elements) {
          panel.appendChild(el);
        }
      }

      panelsContainer.appendChild(panel);
      this.stagePanels.set(stageId, panel);
    }

    this.activateStage(this.activeStageId);
  }

  activateStage(stageId) {
    if (!this.stagePanels.has(stageId)) {
      const first = this.stages[0]?.id;
      if (!first) return;
      stageId = first;
    }
    this.activeStageId = stageId;

    for (const [id, tab] of this.stageTabs.entries()) {
      const isActive = id === stageId;
      tab.classList.toggle("active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
    }
    for (const [id, panel] of this.stagePanels.entries()) {
      panel.hidden = id !== stageId;
    }
  }

  _setCardOpen(cardEl, open) {
    cardEl.classList.toggle("is-open", open);
    const body = cardEl.querySelector(".step-card-body");
    if (body) body.hidden = !open;
  }

  _notifyRunningChange() {
    if (typeof this.onRunningCountChange === "function") {
      this.onRunningCountChange(Array.from(this.activeRuns.values()));
    }
  }

  _createStepCard(step, stageId, openByDefault = false) {
    const stepId = step.id || step.step_id;
    const codeBadge = step.code || step.short_id || stepId;
    const engineLabel = step.engine || step.project || "Shared";
    const stepTitle =
      I18nModule.resolveLocalized(step, "title") ||
      I18nModule.resolveLocalized(step, "name") ||
      stepId;
    const stepDesc = I18nModule.resolveLocalized(step, "description");
    const { coreFields, advancedFields } = SchemaFormModule.partitionStepFields(step);

    const card = document.createElement("article");
    card.className = `step-card${openByDefault ? " is-open" : ""}`;
    card.id = `step-card-${stepId}`;
    card.dataset.stepId = stepId;

    // Header
    const headerBtn = document.createElement("button");
    headerBtn.type = "button";
    headerBtn.className = "step-card-header";
    headerBtn.innerHTML = `
      <div class="step-header-left">
        <span class="step-code-badge">${codeBadge}</span>
        <div class="step-title-wrap">
          <div class="step-title-row">
            <span class="step-title">${stepTitle}</span>
            <span class="badge ${getEngineBadgeClass(engineLabel)}">${engineLabel}</span>
          </div>
          ${stepDesc ? `<div class="step-desc">${stepDesc}</div>` : ""}
        </div>
      </div>
      <div class="step-header-right">
        <span class="badge badge-status-idle step-status-badge">${I18nModule.t("status.idle")}</span>
        <span class="step-chevron">▼</span>
      </div>
    `;
    headerBtn.addEventListener("click", () => {
      this._setCardOpen(card, !card.classList.contains("is-open"));
    });

    // Body
    const body = document.createElement("div");
    body.className = "step-card-body";
    body.hidden = !openByDefault;

    let refreshPreviewDebounced = () => {};

    // Core Fields Grid
    if (coreFields.length > 0) {
      const coreGrid = SchemaFormModule.renderFieldsGrid(coreFields, {
        stepId,
        catalogRegistry: this.catalogRegistry,
        onBrowsePath: this.onBrowsePath,
        onChange: () => refreshPreviewDebounced(),
      });
      body.appendChild(coreGrid);
    }

    // Collapsed-by-default Advanced & Code Pass-through Drawer
    const advDrawer = document.createElement("details");
    advDrawer.className = "drawer";
    advDrawer.open = false;

    const advMetaPrefix =
      advancedFields.length > 0
        ? I18nModule.t("step.advanced_meta_count", { count: advancedFields.length })
        : "";
    const advSummary = document.createElement("summary");
    advSummary.innerHTML = `
      <span class="drawer-summary-left">⚙ ${I18nModule.t("step.advanced_title")}</span>
      <span class="drawer-summary-right">${advMetaPrefix}${I18nModule.t("step.advanced_meta_suffix")}</span>
    `;
    advDrawer.appendChild(advSummary);

    const advBody = document.createElement("div");
    advBody.className = "drawer-body";

    if (advancedFields.length > 0) {
      const advGrid = SchemaFormModule.renderFieldsGrid(advancedFields, {
        stepId,
        catalogRegistry: this.catalogRegistry,
        onBrowsePath: this.onBrowsePath,
        onChange: () => refreshPreviewDebounced(),
      });
      advBody.appendChild(advGrid);
    }

    // Extra CLI / Hydra args & Environment Variables
    const passthrough = document.createElement("div");
    passthrough.className = "passthrough-grid";
    passthrough.innerHTML = `
      <div class="form-field">
        <div class="field-label-row">
          <label class="field-label">${I18nModule.t("step.extra_args_label")}</label>
          <span class="field-key-hint">extra_args</span>
        </div>
        <input type="text" class="mono step-extra-args" placeholder="${I18nModule.t("step.extra_args_placeholder")}" />
        <div class="field-help">${I18nModule.t("step.extra_args_help")}</div>
      </div>
      <div class="form-field">
        <div class="field-label-row">
          <label class="field-label">${I18nModule.t("step.env_label")}</label>
          <span class="field-key-hint">env</span>
        </div>
        <textarea class="code-textarea step-env-input" rows="2"></textarea>
        <div class="field-help">${I18nModule.t("step.env_help")}</div>
      </div>
    `;
    const extraArgsInput = passthrough.querySelector(".step-extra-args");
    const envInput = passthrough.querySelector(".step-env-input");
    envInput.placeholder = I18nModule.t("step.env_placeholder");
    extraArgsInput.addEventListener("input", () => refreshPreviewDebounced());
    envInput.addEventListener("input", () => refreshPreviewDebounced());
    advBody.appendChild(passthrough);

    // Live Equivalent Command & YAML Snapshot Preview
    const previewBox = document.createElement("div");
    previewBox.className = "preview-box";
    previewBox.innerHTML = `
      <div class="preview-box-header">
        <span>${I18nModule.t("step.preview_title")}</span>
        <div class="preview-box-actions">
          <button type="button" class="btn btn-xs btn-secondary btn-refresh-preview">${I18nModule.t("common.refresh")}</button>
          <button type="button" class="btn btn-xs btn-secondary btn-copy-cmd">${I18nModule.t("step.preview_copy_cmd")}</button>
          <button type="button" class="btn btn-xs btn-secondary btn-copy-yaml">${I18nModule.t("step.preview_copy_yaml")}</button>
        </div>
      </div>
      <pre class="preview-code preview-cmd-out">${I18nModule.t("step.preview_initial")}</pre>
      <div class="preview-cwd mono"></div>
      <pre class="preview-code preview-yaml-out" style="border-top:1px solid var(--border-light);" hidden></pre>
    `;

    const cmdOut = previewBox.querySelector(".preview-cmd-out");
    const cwdOut = previewBox.querySelector(".preview-cwd");
    const yamlOut = previewBox.querySelector(".preview-yaml-out");

    let lastPreview = { command_str: "", yaml: "" };

    const getPayload = () => ({
      step_id: stepId,
      params: SchemaFormModule.collectStepParams(card),
      extra_args: extraArgsInput.value.trim(),
      env: ApiModule.parseEnvInput(envInput.value),
      context: this.getContext(),
    });

    const fetchPreview = async () => {
      if (!advDrawer.open) return;
      cmdOut.textContent = I18nModule.t("step.preview_loading");
      try {
        const res = await ApiModule.api.previewCommand(getPayload());
        lastPreview = {
          command_str: res.command_str || (Array.isArray(res.command) ? res.command.join(" ") : ""),
          yaml: res.yaml || "",
        };
        cmdOut.textContent = lastPreview.command_str || I18nModule.t("step.preview_empty");
        cwdOut.textContent = res.cwd ? `CWD: ${res.cwd}` : "";
        if (lastPreview.yaml) {
          yamlOut.hidden = false;
          yamlOut.textContent = lastPreview.yaml;
        } else {
          yamlOut.hidden = true;
        }
      } catch (err) {
        cmdOut.textContent = I18nModule.t("step.preview_failed", { msg: err.message });
        cwdOut.textContent = "";
        yamlOut.hidden = true;
      }
    };

    refreshPreviewDebounced = ApiModule.debounce(fetchPreview, 320);

    advDrawer.addEventListener("toggle", () => {
      if (advDrawer.open) fetchPreview();
    });

    previewBox.querySelector(".btn-refresh-preview").addEventListener("click", fetchPreview);
    previewBox.querySelector(".btn-copy-cmd").addEventListener("click", () => {
      if (lastPreview.command_str) ApiModule.copyToClipboard(lastPreview.command_str, I18nModule.t("step.copied_cmd"));
    });
    previewBox.querySelector(".btn-copy-yaml").addEventListener("click", () => {
      if (lastPreview.yaml) {
        ApiModule.copyToClipboard(lastPreview.yaml, I18nModule.t("step.copied_yaml"));
      } else {
        ApiModule.showToast(I18nModule.t("step.no_yaml"), "info");
      }
    });

    advBody.appendChild(previewBox);
    advDrawer.appendChild(advBody);
    body.appendChild(advDrawer);

    // Action Bar: Run / Stop + Run Meta
    const actionBar = document.createElement("div");
    actionBar.className = "step-action-bar";
    actionBar.innerHTML = `
      <div class="step-action-buttons">
        <button type="button" class="btn btn-sm btn-primary btn-run-step">${I18nModule.t("step.run")}</button>
        <button type="button" class="btn btn-sm btn-danger-outline btn-stop-step" disabled>${I18nModule.t("step.stop")}</button>
      </div>
      <span class="step-run-meta"></span>
    `;
    const runBtn = actionBar.querySelector(".btn-run-step");
    const stopBtn = actionBar.querySelector(".btn-stop-step");
    const runMeta = actionBar.querySelector(".step-run-meta");
    body.appendChild(actionBar);

    // Inline Collapsible Real-Time Log Terminal
    const termDrawer = document.createElement("details");
    termDrawer.className = "drawer terminal-drawer";
    termDrawer.open = false;
    termDrawer.innerHTML = `
      <summary>
        <span class="drawer-summary-left">${I18nModule.t("step.terminal_title")}</span>
        <span class="drawer-summary-right term-status-hint">${I18nModule.t("step.terminal_not_run")}</span>
      </summary>
      <div class="terminal-toolbar">
        <span class="mono term-run-id">${I18nModule.t("step.terminal_waiting")}</span>
        <div class="inline-actions">
          <button type="button" class="btn btn-xs btn-ghost btn-clear-log" style="color:#cbd5e1;border-color:#334155;">${I18nModule.t("common.clear")}</button>
          <button type="button" class="btn btn-xs btn-ghost btn-copy-log" style="color:#cbd5e1;border-color:#334155;">${I18nModule.t("step.terminal_copy")}</button>
        </div>
      </div>
      <pre class="terminal-output"></pre>
    `;
    const termOutput = termDrawer.querySelector(".terminal-output");
    const termStatusHint = termDrawer.querySelector(".term-status-hint");
    const termRunIdEl = termDrawer.querySelector(".term-run-id");

    termDrawer.querySelector(".btn-clear-log").addEventListener("click", () => {
      termOutput.textContent = "";
    });
    termDrawer.querySelector(".btn-copy-log").addEventListener("click", () => {
      ApiModule.copyToClipboard(termOutput.textContent || "", I18nModule.t("step.terminal_copied"));
    });

    body.appendChild(termDrawer);
    card.append(headerBtn, body);

    // Run lifecycle state for this step card
    let currentRunId = null;
    let activeStream = null;
    const statusBadge = headerBtn.querySelector(".step-status-badge");

    const setStatus = (rawStatus) => {
      const { key, text } = I18nModule.translateStatus(rawStatus);
      statusBadge.className = `badge badge-status-${key} step-status-badge`;
      statusBadge.textContent = text;
      termStatusHint.textContent = text;

      const isRunning = key === "running" || key === "queued";
      card.classList.toggle("is-running", isRunning);
      runBtn.disabled = isRunning;
      stopBtn.disabled = !isRunning;
    };

    const stopCurrent = async () => {
      if (!currentRunId) return;
      stopBtn.disabled = true;
      try {
        await ApiModule.api.stopRun(currentRunId);
        appendTerminalLine(termOutput, I18nModule.t("step.log_stopping"));
      } catch (err) {
        ApiModule.showToast(I18nModule.t("step.toast_stop_failed", { msg: err.message }), "error");
        stopBtn.disabled = false;
      }
    };

    runBtn.addEventListener("click", async () => {
      if (activeStream) {
        activeStream.close();
        activeStream = null;
      }

      setStatus("running");
      termDrawer.open = true;
      termOutput.textContent = I18nModule.t("step.log_submitting");
      runMeta.textContent = "";

      try {
        const res = await ApiModule.api.startRun(getPayload());
        currentRunId = res.run_id;
        termRunIdEl.textContent = `run_id: ${currentRunId}`;
        runMeta.textContent = `run_id=${currentRunId}`;
        if (res.command_str) {
          appendTerminalLine(termOutput, `$ ${res.command_str}`);
        }

        this.activeRuns.set(currentRunId, {
          runId: currentRunId,
          targetId: stepId,
          label: `${codeBadge} ${stepTitle}`,
          stageId,
          cardEl: card,
          stop: stopCurrent,
        });
        this._notifyRunningChange();

        activeStream = ApiModule.api.streamRun(currentRunId, {
          onLog: (line) => appendTerminalLine(termOutput, line),
          onStatus: (st) => setStatus(st),
          onDone: (payload) => {
            const finalStatus =
              payload.status || (payload.returncode === 0 ? "succeeded" : "failed");
            setStatus(finalStatus);
            const rc = payload.returncode != null ? ` (exit=${payload.returncode})` : "";
            runMeta.textContent = `run_id=${currentRunId}${rc}`;
            appendTerminalLine(termOutput, I18nModule.t("step.log_finished", { status: finalStatus, rc }));
            this.activeRuns.delete(currentRunId);
            this._notifyRunningChange();
            activeStream = null;
          },
          onError: () => {
            appendTerminalLine(termOutput, I18nModule.t("step.log_sse_disconnected"));
            this.activeRuns.delete(currentRunId);
            this._notifyRunningChange();
            setStatus("idle");
            activeStream = null;
          },
        });
      } catch (err) {
        setStatus("failed");
        appendTerminalLine(termOutput, I18nModule.t("step.log_start_failed", { msg: err.message }));
        ApiModule.showToast(I18nModule.t("step.toast_start_failed", { msg: err.message }), "error");
      }
    });

    stopBtn.addEventListener("click", stopCurrent);

    // Register controller for recipes, profiles, and chains
    this.stepControllers.set(stepId, {
      step,
      stageId,
      cardEl: card,
      getParams: () => SchemaFormModule.collectStepParams(card),
      getExtraArgs: () => extraArgsInput.value.trim(),
      getEnvRaw: () => envInput.value,
      getEnvObj: () => ApiModule.parseEnvInput(envInput.value),
      applyConfig: (cfg = {}) => {
        if (cfg.params) SchemaFormModule.applyStepParams(card, cfg.params);
        else SchemaFormModule.applyStepParams(card, cfg);
        if (typeof cfg.extra_args === "string") extraArgsInput.value = cfg.extra_args;
        if (cfg.env && typeof cfg.env === "object") {
          envInput.value = JSON.stringify(cfg.env, null, 2);
        } else if (typeof cfg.env === "string") {
          envInput.value = cfg.env;
        }
        if (advDrawer.open) fetchPreview();
      },
    });

    return card;
  }

  /**
   * Stage 2 top collapsible card: One-Click Pipeline Chain Runner.
   */
  _createChainCard(stageId) {
    const details = document.createElement("details");
    details.className = "feature-card chain-card";
    details.id = "card-chain-runner";
    details.open = false;

    const firstChain = this.chains[0];

    details.innerHTML = `
      <summary>
        <div class="step-header-left">
          <span class="step-code-badge">${I18nModule.t("chain.badge")}</span>
          <div class="step-title-wrap">
            <div class="step-title-row">
              <span class="step-title">${I18nModule.t("chain.title")}</span>
              <span class="badge badge-engine-wsi">${I18nModule.t("chain.preset_count", { count: this.chains.length })}</span>
              <span class="badge badge-status-idle chain-status-badge">${I18nModule.t("status.idle")}</span>
            </div>
            <div class="step-desc">${I18nModule.t("chain.desc")}</div>
          </div>
        </div>
        <span class="step-chevron">▼</span>
      </summary>
      <div class="feature-card-body">
        <div class="toolbar-row">
          <div class="toolbar-left">
            <label class="field-label" for="chain-selector">${I18nModule.t("chain.select_label")}</label>
            <select id="chain-selector" class="input-sm" style="max-width:360px;"></select>
          </div>
        </div>
        <div class="field-help" id="chain-desc"></div>
        <div class="chain-step-list" id="chain-step-list"></div>
        <div class="step-action-bar">
          <div class="step-action-buttons">
            <button type="button" class="btn btn-sm btn-primary" id="btn-run-chain">${I18nModule.t("chain.run")}</button>
            <button type="button" class="btn btn-sm btn-danger-outline" id="btn-stop-chain" disabled>${I18nModule.t("chain.stop")}</button>
          </div>
          <span class="step-run-meta" id="chain-run-meta"></span>
        </div>
        <details class="drawer terminal-drawer" id="chain-term-drawer">
          <summary>
            <span class="drawer-summary-left">${I18nModule.t("chain.terminal_title")}</span>
            <span class="drawer-summary-right" id="chain-term-hint">${I18nModule.t("step.terminal_not_run")}</span>
          </summary>
          <div class="terminal-toolbar">
            <span class="mono" id="chain-term-run-id">${I18nModule.t("step.terminal_waiting")}</span>
            <div class="inline-actions">
              <button type="button" class="btn btn-xs btn-ghost" id="btn-clear-chain-log" style="color:#cbd5e1;border-color:#334155;">${I18nModule.t("common.clear")}</button>
              <button type="button" class="btn btn-xs btn-ghost" id="btn-copy-chain-log" style="color:#cbd5e1;border-color:#334155;">${I18nModule.t("step.terminal_copy")}</button>
            </div>
          </div>
          <pre class="terminal-output" id="chain-term-output"></pre>
        </details>
      </div>
    `;

    const selector = details.querySelector("#chain-selector");
    const descEl = details.querySelector("#chain-desc");
    const listEl = details.querySelector("#chain-step-list");
    const runBtn = details.querySelector("#btn-run-chain");
    const stopBtn = details.querySelector("#btn-stop-chain");
    const statusBadge = details.querySelector(".chain-status-badge");
    const metaEl = details.querySelector("#chain-run-meta");
    const termDrawer = details.querySelector("#chain-term-drawer");
    const termHint = details.querySelector("#chain-term-hint");
    const termRunId = details.querySelector("#chain-term-run-id");
    const termOut = details.querySelector("#chain-term-output");

    for (const ch of this.chains) {
      const opt = document.createElement("option");
      opt.value = ch.id;
      opt.textContent =
        I18nModule.resolveLocalized(ch, "title") ||
        I18nModule.resolveLocalized(ch, "name") ||
        ch.id;
      selector.appendChild(opt);
    }

    const renderChainSteps = (chainId) => {
      const chain = this.chains.find((c) => c.id === chainId) || firstChain;
      descEl.textContent = I18nModule.resolveLocalized(chain, "description") || "";
      listEl.innerHTML = "";

      const stepRefs = Array.isArray(chain?.steps) ? chain.steps : [];
      stepRefs.forEach((ref, idx) => {
        const sId = typeof ref === "string" ? ref : ref.step_id || ref.id;
        const ctrlStep = this.stepControllers.get(sId)?.step;
        const label =
          typeof ref === "object" && (ref.title || ref.title_key || ref.label || ref.label_key)
            ? I18nModule.resolveLocalized(ref, "title") || I18nModule.resolveLocalized(ref, "label")
            : I18nModule.resolveLocalized(ctrlStep, "title") || sId;
        const checked = typeof ref === "object" && ref.enabled === false ? false : true;

        const item = document.createElement("div");
        item.className = "chain-step-item";
        item.innerHTML = `
          <label>
            <input type="checkbox" class="chain-step-check" data-step-id="${sId}" ${checked ? "checked" : ""} />
            <span class="step-code-badge">${idx + 1}</span>
            <span class="field-label">${label}</span>
            <span class="field-key-hint">${sId}</span>
          </label>
          <button type="button" class="btn btn-xs btn-ghost btn-jump-step">${I18nModule.t("chain.jump_step")}</button>
        `;
        item.querySelector(".btn-jump-step").addEventListener("click", () => {
          const ctrl = this.stepControllers.get(sId);
          if (ctrl) {
            this._setCardOpen(ctrl.cardEl, true);
            ctrl.cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        });
        listEl.appendChild(item);
      });
    };

    selector.addEventListener("change", () => renderChainSteps(selector.value));
    queueMicrotask(() => renderChainSteps(selector.value));

    let currentChainRunId = null;
    let chainStream = null;

    const setChainStatus = (raw) => {
      const { key, text } = I18nModule.translateStatus(raw);
      statusBadge.className = `badge badge-status-${key} chain-status-badge`;
      statusBadge.textContent = text;
      termHint.textContent = text;
      const running = key === "running" || key === "queued";
      runBtn.disabled = running;
      stopBtn.disabled = !running;
    };

    const stopChain = async () => {
      if (!currentChainRunId) return;
      stopBtn.disabled = true;
      try {
        await ApiModule.api.stopRun(currentChainRunId);
        appendTerminalLine(termOut, I18nModule.t("chain.log_stopping"));
      } catch (err) {
        ApiModule.showToast(I18nModule.t("chain.toast_stop_failed", { msg: err.message }), "error");
        stopBtn.disabled = false;
      }
    };

    runBtn.addEventListener("click", async () => {
      const selectedSteps = [];
      for (const cb of listEl.querySelectorAll(".chain-step-check:checked")) {
        const sId = cb.dataset.stepId;
        const ctrl = this.stepControllers.get(sId);
        selectedSteps.push({
          step_id: sId,
          params: ctrl ? ctrl.getParams() : {},
          extra_args: ctrl ? ctrl.getExtraArgs() : "",
        });
      }

      if (selectedSteps.length === 0) {
        ApiModule.showToast(I18nModule.t("chain.toast_select_one"), "error");
        return;
      }

      if (chainStream) {
        chainStream.close();
        chainStream = null;
      }

      setChainStatus("running");
      termDrawer.open = true;
      termOut.textContent = I18nModule.t("chain.log_starting", { count: selectedSteps.length });
      metaEl.textContent = "";

      try {
        const res = await ApiModule.api.startChain({
          chain_id: selector.value,
          steps: selectedSteps,
          context: this.getContext(),
        });
        currentChainRunId = res.run_id;
        termRunId.textContent = `run_id: ${currentChainRunId}`;
        metaEl.textContent = `run_id=${currentChainRunId}`;

        const selectedText = selector.options[selector.selectedIndex]?.text || selector.value;
        this.activeRuns.set(currentChainRunId, {
          runId: currentChainRunId,
          targetId: selector.value,
          label: I18nModule.t("chain.pill_prefix", { label: selectedText }),
          stageId,
          cardEl: details,
          stop: stopChain,
        });
        this._notifyRunningChange();

        chainStream = ApiModule.api.streamRun(currentChainRunId, {
          onLog: (line) => appendTerminalLine(termOut, line),
          onStatus: (st) => setChainStatus(st),
          onDone: (payload) => {
            const finalStatus =
              payload.status || (payload.returncode === 0 ? "succeeded" : "failed");
            setChainStatus(finalStatus);
            const rc = payload.returncode != null ? ` (exit=${payload.returncode})` : "";
            metaEl.textContent = `run_id=${currentChainRunId}${rc}`;
            appendTerminalLine(termOut, I18nModule.t("chain.log_finished", { status: finalStatus, rc }));
            this.activeRuns.delete(currentChainRunId);
            this._notifyRunningChange();
            chainStream = null;
          },
          onError: () => {
            appendTerminalLine(termOut, I18nModule.t("chain.log_sse_disconnected"));
            this.activeRuns.delete(currentChainRunId);
            this._notifyRunningChange();
            setChainStatus("idle");
            chainStream = null;
          },
        });
      } catch (err) {
        setChainStatus("failed");
        appendTerminalLine(termOut, I18nModule.t("step.log_start_failed", { msg: err.message }));
        ApiModule.showToast(I18nModule.t("chain.toast_start_failed", { msg: err.message }), "error");
      }
    });

    stopBtn.addEventListener("click", stopChain);
    details.querySelector("#btn-clear-chain-log").addEventListener("click", () => {
      termOut.textContent = "";
    });
    details.querySelector("#btn-copy-chain-log").addEventListener("click", () => {
      ApiModule.copyToClipboard(termOut.textContent || "", I18nModule.t("chain.copied_log"));
    });

    return details;
  }

  /**
   * Export current form state of all steps for recipe saving/YAML snapshot.
   */
  exportStepsSnapshot() {
    const steps = {};
    for (const [stepId, ctrl] of this.stepControllers.entries()) {
      const entry = { params: ctrl.getParams() };
      const extra = ctrl.getExtraArgs();
      const env = ctrl.getEnvObj();
      if (extra) entry.extra_args = extra;
      if (Object.keys(env).length > 0) entry.env = env;
      steps[stepId] = entry;
    }
    return steps;
  }

  /**
   * Apply a recipe or profile's step parameter map into mounted step cards.
   */
  applyStepsSnapshot(stepsMap = {}) {
    if (!stepsMap || typeof stepsMap !== "object") return;
    for (const [stepId, cfg] of Object.entries(stepsMap)) {
      const ctrl = this.stepControllers.get(stepId);
      if (ctrl) ctrl.applyConfig(cfg);
    }
  }

  /**
   * Scroll to the first currently running task's card.
   */
  focusFirstActiveRun() {
    const first = this.activeRuns.values().next().value;
    if (!first) return false;
    this.activateStage(first.stageId);
    if (first.cardEl) {
      if (first.cardEl.classList.contains("step-card")) {
        this._setCardOpen(first.cardEl, true);
      } else if (first.cardEl.tagName === "DETAILS") {
        first.cardEl.open = true;
      }
      first.cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    return true;
  }
}
