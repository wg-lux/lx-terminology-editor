import { buildSerializedFileMap, buildSourceTree, buildStudyDraft, listValue, moduleDocuments, studyOptions } from "../models/config-loader.js";
import { MODULE_MAP } from "../models/module-definitions.js";
import {
  PACKAGE_KINDS,
  PACKAGE_MANIFEST_PATH,
  UNCLASSIFIED_PACKAGE_KIND_LABEL,
  allowedModuleKeys,
  assertPackageKindReady,
  isModuleAllowedForKind,
  isPackageKind,
  packageKindLabel,
} from "../models/package-kinds.js";
import { SELECT_OPTION_LABELS, isObject, listValidationIssues, validateBundle } from "../models/validator.js";
import { downloadTextFile } from "../utils/download.js";
import { applyMergePlan, createMergePlan, formatMergeValue } from "../utils/merge-bundle.js";
import { createPackageArchive, migrateLegacyPackageKind, validatePackage, requestPackage } from "../utils/package-api.js";
import { downloadBundleZip, importBundleZip } from "../utils/zip-bundle.js";
import { buildShareUrl } from "../utils/url-hash.js";

const MEDICAL_FIELDS = {
  gastroenterology: "Gastroenterologie",
  general_medicine: "Allgemeinmedizin",
  internal_medicine: "Innere Medizin",
  cardiology: "Kardiologie",
  pulmonology: "Pneumologie",
  neurology: "Neurologie",
  oncology: "Onkologie",
  radiology: "Radiologie",
  surgery: "Chirurgie",
  anesthesiology: "Anästhesiologie",
  intensive_care: "Intensivmedizin",
  emergency_medicine: "Notfallmedizin",
  pediatrics: "Pädiatrie",
  gynecology: "Gynäkologie",
  urology: "Urologie",
  dermatology: "Dermatologie",
  orthopedics: "Orthopädie",
  otolaryngology: "Hals-Nasen-Ohren-Heilkunde",
  psychiatry: "Psychiatrie",
  pathology: "Pathologie",
  laboratory_medicine: "Labormedizin",
  endocrinology: "Endokrinologie",
  nephrology: "Nephrologie",
  hematology: "Hämatologie",
  rheumatology: "Rheumatologie",
};

const VALIDATOR_COMPARATOR_LABELS = {
  eq: "gleich",
  ne: "nicht gleich",
  gt: "größer als",
  gte: "größer oder gleich",
  lt: "kleiner als",
  lte: "kleiner als oder gleich",
  in: "einer von",
  not_in: "keiner von",
};
const REQUIREMENT_KIND_LABELS = {
  classification: "Klassifikation",
  classification_choice: "Klassifikation-Auswahlwert",
  finding: "Befund",
  intervention: "Intervention",
  unit: "Einheit",
};
const REQUIREMENT_SOURCE_MODULES = {
  classification: "lx_classifications",
  classification_choice: "lx_classification_choices",
  finding: "lx_findings",
  intervention: "lx_interventions",
  unit: "lx_units",
};
const IMPORTANT_FIELD_KEYS = new Set(["name", "name_de", "name_en"]);
const CONCEPT_MODULE_TIER = {
  lx_examinations: "Examination",
  lx_findings: "Finding",
  lx_interventions: "Intervention",
  lx_classifications: "Classification",
  lx_classification_choices: "ClassificationChoice",
  lx_descriptors: "ClassificationDescriptor",
  lx_units: "Unit",
};

const CONCEPT_MODULE_ORDER = Object.keys(CONCEPT_MODULE_TIER);
const CONCEPT_CHILDREN = {
  lx_examinations: [["findings", "lx_findings"], ["interventions", "lx_interventions"]],
  lx_findings: [["interventions", "lx_interventions"], ["classifications", "lx_classifications"]],
  lx_interventions: [["classifications", "lx_classifications"]],
  lx_classifications: [["classification_choices", "lx_classification_choices"]],
  lx_classification_choices: [["classification_choice_descriptors", "lx_descriptors"]],
  lx_descriptors: [["unit", "lx_units"]],
};

function optionLabel(value) {
  return MEDICAL_FIELDS[value] || SELECT_OPTION_LABELS[value] || VALIDATOR_COMPARATOR_LABELS[value]
    || REQUIREMENT_KIND_LABELS[value] || value;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createButton(className, label = "", onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  if (onClick) button.addEventListener("click", onClick);
  return button;
}

function appendOptions(select, values, label = optionLabel) {
  for (const value of values) select.append(new Option(label(value), value));
}

function toggleKey(keys, key) {
  if (keys.has(key)) keys.delete(key);
  else keys.add(key);
}

function sectionHeader(className, title, description) {
  const header = element("div", className);
  header.append(element("p", "document-label", title), element("p", "document-hint", description));
  return header;
}

function moduleErrorCount(validation, moduleKey) {
  return (validation.moduleErrors[moduleKey] || []).reduce((sum, errors) => sum + errors.length, 0);
}

export function mountApp({ store }) {
  const bundleForm = document.querySelector("#bundle-form");
  const modulePickers = document.querySelector("#module-pickers");
  const moduleTabs = document.querySelector("#module-tabs");
  const moduleEditor = document.querySelector("#module-editor");
  const sectionToggleButtons = document.querySelectorAll("[data-section-toggle]");
  const fileTabs = document.querySelector("#file-tabs");
  const filePreview = document.querySelector("#file-preview");
  const conceptSearchInput = document.querySelector("#concept-search-input");
  const conceptSearchResults = document.querySelector("#concept-search-results");
  const findingSuggestions = document.querySelector("#finding-suggestions");
  const validationIssuesPanel = document.querySelector("#validation-issues");
  const shareButton = document.querySelector("#share-button");
  const downloadButton = document.querySelector("#download-button");
  const zipDownloadButtons = document.querySelectorAll('[data-action="zip-download"]');
  const zipOpenButton = document.querySelector("#zip-open-button");
  const zipMergeButton = document.querySelector("#zip-merge-button");
  const zipImportInput = document.querySelector("#zip-import-input");
  const mergePanel = document.querySelector("#merge-panel");
  const lintButtons = document.querySelectorAll('[data-action="lint"]');
  const resetButton = document.querySelector("#reset-button");
  const emptyResetButton = document.querySelector("#empty-reset-button");
  const cardTemplate = document.querySelector("#record-card-template");
  const lintStatus = document.querySelector("#lint-status");
  const lintOutput = document.querySelector("#lint-output");

  const fieldInputs = {
    tags: createTagsInput,
    reference: createReferenceInput,
    "reference-tags": createReferenceTagsInput,
    "validator-rule": createValidatorRuleInput,
    "numeric-distribution-params": createNumericDistributionParamsInput,
    "selection-default-options": createSelectionDefaultOptionsInput,
  };

  const fieldHints = {
    tags: "Werte durch Kommas trennen.",
    "reference-tags": "Einträge aus den im aktuellen Paket angelegten Dateien auswählen.",
    reference: "Eintrag aus den im aktuellen Paket angelegten Dateien auswählen.",
    json: "JSON-Objekt eingeben.",
    "json-list": "JSON-Liste eingeben.",
    "validator-rule": "Der Textbaustein wird aus der Regel erzeugt und als lx-data-models-Regel exportiert.",
    "numeric-distribution-params": "Die Eingaben werden als lx-data-models-Verteilungsparameter exportiert.",
    "selection-default-options": "Eine Zeile pro Option, z.B. adenoma = 1. Das Auswahlmenü nutzt die hier angelegten Auswahloptionen.",
    boolean: "Häkchen setzen, wenn ja.",
  };

  let activeModuleKey = store.getState().bundle.modules[0] || "lx_examinations";
  let activePreviewGroupKey = "root";
  let activeFilePath = "config.yaml";
  const activeDocumentIds = {};
  const fieldExpansion = new Map();
  const openInfoKeys = new Set();
  const expandedTreeNodes = new Set(["files", "hierarchy"]);
  const collapsedSectionKeys = new Set(["module-pickers"]);
  const collapsedRecordKeys = new Set();
  let conceptSearchQuery = "";
  let pendingFocusRecordKey = "";
  const idleLint = { status: "idle", summary: "Noch nicht geprüft.", output: "Noch keine Prüfausgabe." };
  let lintState = idleLint;
  let zipImportMode = "open";
  let kindNotice = "";
  let pendingMergePlan = null;
  let mergeChoices = {};

  function visibleModuleKeys(state) {
    return state.bundle.modules.filter((moduleKey) => !MODULE_MAP[moduleKey]?.hidden);
  }

  const studyForm = document.querySelector("#study-draft-form");
  const studyStatus = studyForm.querySelector('[role="status"]');
  const { examination, finding, name_de, study } = studyForm.elements;
  let suggestedStudy = "";
  name_de.addEventListener("input", () => {
    if (study.value && study.value !== suggestedStudy) return;
    suggestedStudy = normalizeSearchText(name_de.value).replaceAll("ß", "ss")
      .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^([0-9])/, "studie_$1").slice(0, 255);
    study.value = suggestedStudy;
  });
  const studyPanel = document.querySelector("#study-draft");
  studyPanel.addEventListener("toggle", () => refreshStudyDraft(store.getState()));
  function refreshStudyDraft(state) {
    if (!studyPanel.open) return;
    const { source, examinations, findings } = studyOptions(state, examination.value);
    function options(select, records, placeholder) {
      const current = select.value;
      select.replaceChildren(new Option(placeholder, ""),
        ...records.map((item) => new Option(recordDisplayName(item), item.name)));
      if (records.some((item) => item.name === current)) select.value = current;
      select.disabled = !records.length;
    }
    options(examination, examinations, "Untersuchung wählen");
    options(finding, findings, "Kein zusätzliches Kriterium");
    studyForm.querySelector("button").disabled = !examination.value;
    studyStatus.textContent = !examinations.length
      ? "Öffnen Sie ein Terminologie- oder Berichtsvorlagenpaket mit Untersuchungen."
      : `Abhängigkeit: ${source.name} · ${source.version}. ` +
        (examination.value && !findings.length ? "Keine verknüpften Befunde im Paket." : "");
  }
  examination.addEventListener("change", () => {
    finding.value = "";
    refreshStudyDraft(store.getState());
  });
  studyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const state = store.getState();
      if (validateBundle(state).totalErrors) throw new Error("Zuerst die Fehler im Quellpaket beheben.");
      const fields = Object.fromEntries(new FormData(studyForm));
      const archive = await createPackageArchive(buildStudyDraft(state, fields));
      downloadTextFile(`${fields.study}.zip`, archive, "application/zip");
      studyStatus.textContent = "Entwurf heruntergeladen. Die Prüfung mit lx-dtypes steht noch aus.";
    } catch (error) {
      studyStatus.textContent = error.message;
    }
  });

  shareButton.addEventListener("click", async () => {
    const shareUrl = buildShareUrl(store.getState());
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        showToast("Freigabelink in die Zwischenablage kopiert.");
        return;
      }
    } catch (error) {
      console.error(error);
    }
    window.prompt("Diesen Freigabelink kopieren:", shareUrl);
  });

  downloadButton.addEventListener("click", async () => {
    try {
      const archive = await createPackageArchive(buildSourceTree(store.getState()));
      downloadTextFile("lx-quellen.zip", archive, "application/zip");
      showToast("Quellordner heruntergeladen. Vor der Übernahme mit lx-dtypes prüfen.");
    } catch (error) {
      showToast(error.message);
    }
  });

  zipDownloadButtons.forEach((zipDownloadButton) => {
    zipDownloadButton.addEventListener("click", async () => {
      try {
        const state = store.getState();
        assertPackageKindReady(state.bundle);
        const bundleName = (state.bundle.name || "terminologiepaket").trim() || "terminologiepaket";
        await downloadBundleZip(buildSerializedFileMap(state), `${bundleName}.zip`);
        showToast("ZIP zur Veröffentlichung heruntergeladen. In LX-Annotate importieren, um sie zu registrieren und zu aktivieren.");
      } catch (error) {
        console.error(error);
        showToast(error.message || "ZIP-Download fehlgeschlagen.");
      }
    });
  });

  for (const [button, mode] of [[zipOpenButton, "open"], [zipMergeButton, "merge"]]) {
    button.addEventListener("click", () => {
      zipImportMode = mode;
      zipImportInput.value = "";
      zipImportInput.click();
    });
  }

  zipImportInput.addEventListener("change", async (event) => {
    const [file] = event.target.files || [];
    if (!file) {
      return;
    }

    try {
      await requestPackage("validate", file);
      const importedState = await importBundleZip(file);
      if (zipImportMode === "merge") {
        startMerge(importedState);
      } else {
        openImportedState(importedState, file);
      }
    } catch (error) {
      console.error(error);
      showToast(error.message || "ZIP-Import fehlgeschlagen.");
    }
  });

  lintButtons.forEach((lintButton) => {
    lintButton.addEventListener("click", async () => {
      lintState = {
        status: "running",
        summary: "Prüfung wird vorbereitet...",
        output: "Prüfe das Paket mit lx-dtypes auf dem Server.",
      };
      render(store.getState());

      try {
        const result = await validatePackage(buildSerializedFileMap(store.getState()));
        lintState = {
          status: result.ok ? "ok" : "error",
          summary: result.summary_text || "Prüfung abgeschlossen.",
          output: result.output || "Keine Ausgabe.",
        };
        showToast(result.ok ? "Prüfung erfolgreich." : "Prüfung mit Hinweisen beendet.");
      } catch (error) {
        lintState = {
          status: "error",
          summary: "Prüfung fehlgeschlagen.",
          output:
            error.message ||
            "Der Paketserver ist nicht erreichbar. Prüfe die Verbindung und lade die Seite neu.",
        };
        console.error(error);
        showToast("Prüfung fehlgeschlagen.");
      }

      render(store.getState());
    });
  });

  function resetDraft(reset, message) {
    resetTransientUiState();
    reset();
    focusFirstModule(message);
  }

  resetButton.addEventListener("click", () => resetDraft(() => store.reset(), "Beispielpaket wiederhergestellt."));
  emptyResetButton?.addEventListener("click", () => resetDraft(() => store.resetEmpty(), "Leeres Paket angelegt."));

  conceptSearchInput?.addEventListener("input", (event) => {
    conceptSearchQuery = event.target.value;
    renderConceptSearch(store.getState());
  });

  sectionToggleButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const sectionKey = button.dataset.sectionToggle;
      if (!sectionKey) {
        return;
      }
      toggleKey(collapsedSectionKeys, sectionKey);
      syncCollapsibleSections();
    });
  });

  store.subscribe(render);
  render(store.getState());
  // Drafts saved before package kinds existed are migrated through lx_dtypes.
  runLegacyKindMigration(buildSerializedFileMap(store.getState()));

  function runLegacyKindMigration(source) {
    if (isPackageKind(store.getState().bundle.package_kind)) {
      return;
    }
    migrateLegacyPackageKind(store, source).then((notice) => {
      if (notice !== null) {
        kindNotice = notice;
        render(store.getState());
      }
    });
  }

  function resetTransientUiState() {
    studyForm.reset();
    kindNotice = "";
    pendingMergePlan = null;
    mergeChoices = {};
    Object.keys(activeDocumentIds).forEach((moduleKey) => {
      delete activeDocumentIds[moduleKey];
    });
    fieldExpansion.clear();
    openInfoKeys.clear();
    expandedTreeNodes.clear();
    expandedTreeNodes.add("files");
    expandedTreeNodes.add("hierarchy");
    collapsedSectionKeys.clear();
    collapsedSectionKeys.add("module-pickers");
    collapsedRecordKeys.clear();
    conceptSearchQuery = "";
    if (conceptSearchInput) {
      conceptSearchInput.value = "";
    }
    lintState = idleLint;
  }

  function syncCollapsibleSections() {
    document.querySelectorAll("[data-collapsible-section]").forEach((section) => {
      const sectionKey = section.dataset.collapsibleSection;
      const collapsed = collapsedSectionKeys.has(sectionKey);
      section.classList.toggle("is-collapsed", collapsed);
      const body = section.querySelector("[data-section-body]");
      if (body) {
        body.hidden = collapsed;
      }
      const toggle = section.querySelector("[data-section-toggle]");
      if (toggle) {
        toggle.textContent = collapsed ? "+" : "-";
        toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
        toggle.title = collapsed ? "Ausklappen" : "Einklappen";
      }
    });
  }

  function openImportedState(importedState, file) {
    const confirmed = window.confirm("Dieses ZIP öffnet ein neues Paket und ersetzt den aktuellen Arbeitsstand.");
    if (!confirmed) {
      return;
    }
    kindNotice = "";
    replaceDraft(importedState, "ZIP-Paket geöffnet.");
    runLegacyKindMigration(file);
  }

  function replaceDraft(state, message) {
    pendingMergePlan = null;
    mergeChoices = {};
    store.replaceState(state);
    focusFirstModule(message);
  }

  function chooseAll(choice) {
    mergeChoices = Object.fromEntries(pendingMergePlan.conflicts.map(({ id }) => [id, choice]));
    renderMergePanel();
  }

  function startMerge(importedState) {
    const plan = createMergePlan(store.getState(), importedState);
    if (!plan.additions.length && !plan.conflicts.length && !plan.modulesAdded.length) {
      cancelPendingMerge("Keine Unterschiede gefunden.");
      return;
    }
    if (!plan.conflicts.length) {
      replaceDraft(applyMergePlan(plan), buildMergeSummary(plan, 0));
      return;
    }

    pendingMergePlan = plan;
    chooseAll("current");
    mergePanel?.scrollIntoView({ behavior: "smooth", block: "start" });
    showToast("Bitte Unterschiede prüfen.");
  }

  function applyPendingMerge() {
    if (!pendingMergePlan) return;
    const merged = applyMergePlan(pendingMergePlan, mergeChoices);
    const count = pendingMergePlan.conflicts.filter(({ id }) => mergeChoices[id] === "incoming").length;
    replaceDraft(merged, buildMergeSummary(pendingMergePlan, count));
  }

  function cancelPendingMerge(message) {
    pendingMergePlan = null;
    mergeChoices = {};
    renderMergePanel();
    showToast(message);
  }

  function focusFirstModule(message) {
    activeModuleKey = visibleModuleKeys(store.getState())[0] || "lx_examinations";
    activePreviewGroupKey = "root";
    activeFilePath = "config.yaml";
    render(store.getState());
    showToast(message);
  }

  function buildMergeSummary(plan, importedConflictCount) {
    const parts = [];
    if (plan.additions.length) parts.push(`${plan.additions.length} neue Einträge`);
    if (importedConflictCount) parts.push(`${importedConflictCount} importierte Versionen`);
    if (plan.modulesAdded.length) parts.push(`${plan.modulesAdded.length} neue Module`);
    return parts.length ? `${parts.join(", ")} übernommen.` : "Zusammenführung abgeschlossen.";
  }

  function refreshDerivedViews() {
    const state = store.getState();
    refreshStudyDraft(state);
    renderPreview(state);
    renderLintPanel();
    renderValidationIssues(state, validateBundle(state));
  }

  function render(state) {
    try {
      const validation = validateBundle(state);

      if (!state.bundle.modules.includes(activeModuleKey) || MODULE_MAP[activeModuleKey]?.hidden) {
        activeModuleKey = visibleModuleKeys(state)[0] || "lx_examinations";
      }

      if (activePreviewGroupKey !== "root" && !state.bundle.modules.includes(activePreviewGroupKey)) {
        activePreviewGroupKey = "root";
      }

      refreshStudyDraft(state);
      renderBundleForm(state, validation);
      renderModulePickers(state);
      renderModuleTabs(state, validation);
      renderValidationIssues(state, validation);
      renderConceptSearch(state);
      renderFindingSuggestions(state);
      renderModuleEditor(state, validation);
      renderPreview(state);
      renderLintPanel();
      renderMergePanel();
      syncCollapsibleSections();
      scrollPendingRecordIntoView();
    } catch (error) {
      console.error("UI konnte nicht gerendert werden", error);
      moduleEditor.innerHTML = "";
      fileTabs.innerHTML = "";
      filePreview.textContent = `UI-Fehler: ${error?.message || error}`;

      const errorBox = element("div", "field field-full");
      const title = element("label", null, "UI-Fehler");
      const message = element("p", "field-hint", `${error?.message || error}`);
      errorBox.append(title, message);
      moduleEditor.append(errorBox);
    }
  }

  function renderBundleForm(state, validation) {
    const fields = [
      { key: "name", label: "Paketname", type: "text", hint: "Wird in das Feld `name` der Basis-config.yaml geschrieben." },
      { key: "version", label: "Version", type: "text", hint: "Semantische Version empfohlen." },
      {
        key: "package_kind",
        label: "Paketart",
        type: "package-kind",
        hint:
          "Pflichtangabe für Export und Veröffentlichung. Bestimmt, welche Module angeboten werden, und wird als `package_kind` in config.yaml und lx-package.json geschrieben. Geöffnete ZIP-Dateien ohne Paketart bleiben nicht klassifiziert, bis hier eine Paketart gewählt wird.",
      },
      { key: "author", label: "Autor", type: "text", hint: "Name der verantwortlichen Person oder Arbeitsgruppe." },
      {
        key: "medical_field",
        label: "Fachbereich",
        type: "select",
        hint: "Wird als medizinischer Fachbereich in der Basis-config.yaml gespeichert.",
        options: Object.keys(MEDICAL_FIELDS),
      },
      { key: "description", label: "Beschreibung", type: "textarea", hint: "Optionale Paketbeschreibung.", full: true },
    ];

    bundleForm.innerHTML = "";

    fields.forEach((fieldDefinition) => {
      let input;
      if (fieldDefinition.type === "textarea") {
        input = document.createElement("textarea");
      } else if (fieldDefinition.type === "package-kind") {
        input = createPackageKindSelect(state.bundle.package_kind);
      } else if (fieldDefinition.type === "select") {
        input = document.createElement("select");
        const currentValue = state.bundle[fieldDefinition.key] || "";
        const optionValues = [...fieldDefinition.options];
        if (currentValue && !optionValues.includes(currentValue)) {
          optionValues.unshift(currentValue);
        }
        appendOptions(input, optionValues);
      } else {
        input = document.createElement("input");
        input.type = fieldDefinition.type;
      }
      input.value = state.bundle[fieldDefinition.key] || "";
      if (fieldDefinition.type === "package-kind") {
        input.addEventListener("change", (event) => {
          // Module availability depends on the kind, so re-render everything.
          kindNotice = "";
          store.setBundleField(fieldDefinition.key, event.target.value || null);
        });
      } else {
        input.addEventListener(fieldDefinition.type === "select" ? "change" : "input", (event) => {
          store.setBundleField(fieldDefinition.key, event.target.value, { emit: false });
          refreshDerivedViews();
        });
      }

      const errorText = validation.bundleFieldErrors?.[fieldDefinition.key]?.join(" ") || "";
      bundleForm.append(
        createFieldShell({
          fieldKey: `bundle:${fieldDefinition.key}`,
          labelText: fieldDefinition.label,
          input,
          hintText: fieldDefinition.hint,
          errorText,
          full: fieldDefinition.full,
          defaultExpanded:
            IMPORTANT_FIELD_KEYS.has(fieldDefinition.key) ||
            ["version", "package_kind", "medical_field"].includes(fieldDefinition.key) ||
            Boolean(errorText),
        }),
      );
      if (fieldDefinition.type === "package-kind" && kindNotice) {
        const noticeBox = element("div", "field field-full");
        const notice = element("p", "field-hint");
        notice.setAttribute("role", "status");
        notice.textContent = kindNotice;
        noticeBox.append(notice);
        bundleForm.append(noticeBox);
      }
    });
  }

  function createPackageKindSelect(currentKind) {
    const select = document.createElement("select");
    if (!isPackageKind(currentKind)) {
      const placeholder = new Option(`${UNCLASSIFIED_PACKAGE_KIND_LABEL} – bitte wählen`, "");
      placeholder.disabled = true;
      select.append(placeholder);
    }
    appendOptions(select, PACKAGE_KINDS, packageKindLabel);
    return select;
  }

  function createInfoButton(key, label, title, refresh) {
    const button = createButton(`info-button${openInfoKeys.has(key) ? " active" : ""}`, "i", () => {
      toggleKey(openInfoKeys, key);
      refresh(store.getState());
    });
    button.title = title;
    button.setAttribute("aria-label", `${label}: ${title}`);
    return button;
  }

  function createFieldShell({ fieldKey, labelText, input, hintText, errorText = "", full = false, defaultExpanded = false }) {
    const expanded = fieldExpansion.get(fieldKey) ?? defaultExpanded;
    const infoOpen = openInfoKeys.has(fieldKey);
    const wrapper = element("div", `field${full ? " field-full" : ""}${expanded ? "" : " is-collapsed"}${errorText ? " has-error" : ""}`);

    const header = element("div", "field-header");

    const toggle = createButton("field-toggle", expanded ? "-" : "+");
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    toggle.addEventListener("click", () => {
      fieldExpansion.set(fieldKey, !expanded);
      render(store.getState());
    });

    const label = element("span", "field-label", labelText);

    const infoButton = createInfoButton(fieldKey, labelText, "Helfertext anzeigen", render);
    header.append(toggle, label, infoButton);
    wrapper.append(header);

    const body = element("div", "field-body");
    if (expanded) body.append(input);

    if (errorText || infoOpen) {
      body.append(element("p", `field-hint${errorText ? " field-error" : ""}`, errorText || hintText));
    }
    wrapper.append(body);
    return wrapper;
  }

  function renderModulePickers(state) {
    modulePickers.innerHTML = "";
    const packageKind = state.bundle.package_kind;

    if (isPackageKind(packageKind) && !allowedModuleKeys(packageKind).length) {
      const notice = element("p", "muted");
      notice.textContent = packageKind === "application_data" ? "Neue Stammdaten oben unter „Referenzdaten in Teilen erstellen“ anlegen. Der Assistent speichert einen eigenen Entwurf." : `Der Editor bietet für die Paketart „${packageKindLabel(packageKind)}“ keine eigenen Modultypen an. Inhalte außerhalb der Editor-Module bleiben beim Export unverändert erhalten.`;
      modulePickers.append(notice);
    }

    Object.values(MODULE_MAP)
      .filter((moduleDefinition) => !moduleDefinition.hidden)
      .forEach((moduleDefinition) => {
        const infoKey = `module-picker:${moduleDefinition.key}`;
        const infoOpen = openInfoKeys.has(infoKey);
        const isSelected = state.bundle.modules.includes(moduleDefinition.key);
        const isAllowed = isModuleAllowedForKind(packageKind, moduleDefinition.key);
        const card = element("div", `picker-card${infoOpen ? " info-open" : ""}${isAllowed ? "" : " is-unavailable"}`);

        const header = element("div", "picker-card-header");
        const label = element("label", "picker-card-title");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = isSelected;
        // Disallowed modules stay deselectable so a changed kind can be resolved.
        checkbox.disabled = !isAllowed && !isSelected;
        checkbox.addEventListener("change", () => {
          store.toggleModule(moduleDefinition.key, checkbox.checked);
        });

        label.append(checkbox, document.createTextNode(moduleDefinition.label));
        const infoButton = createInfoButton(infoKey, moduleDefinition.label, "Modulinfo anzeigen", renderModulePickers);
        header.append(label, infoButton);
        card.append(header);

        const section = element("p", "picker-section", `Sektion: Datensätze / ${moduleDefinition.label}`);
        card.append(section);

        if (!isAllowed) {
          const kindNote = element("p", `picker-section${isSelected ? " field-error" : ""}`);
          kindNote.textContent = isSelected
            ? `Passt nicht zur Paketart „${packageKindLabel(packageKind)}“ – bitte abwählen.`
            : `Nicht Teil der Paketart „${packageKindLabel(packageKind)}“.`;
          card.append(kindNote);
        }

        if (infoOpen) {
          const description = element("p", "picker-info");
          description.textContent = `${moduleDefinition.description} In der Modulauswahl aktivierst du das Modul; im Datensatzbereich bearbeitest du Einträge; in der Vorschau findest du die erzeugten YAML-Dateien und Konzeptverweise.`;
          card.append(description);
        }
        modulePickers.append(card);
      });
  }

  function renderModuleTabs(state, validation) {
    moduleTabs.innerHTML = "";

    const visibleKeys = visibleModuleKeys(state);

    if (!visibleKeys.length) {
      moduleTabs.append(element("p", "muted", "Wähle mindestens ein Modul aus, um Datensätze zu bearbeiten."));
      return;
    }

    visibleKeys.forEach((moduleKey) => {
      const recordErrorCount = moduleErrorCount(validation, moduleKey);
      const label = `${MODULE_MAP[moduleKey].label} (${state.records[moduleKey].length})`;
      const title = recordErrorCount ? `${label} • ${recordErrorCount}` : label;
      const button = createButton(`tab-button${moduleKey === activeModuleKey ? " active" : ""}`, title, () => {
        activeModuleKey = moduleKey;
        activePreviewGroupKey = moduleKey;
        render(store.getState());
      });
      moduleTabs.append(button);
    });
  }

  function renderValidationIssues(state, validation) {
    if (!validationIssuesPanel) {
      return;
    }
    validationIssuesPanel.innerHTML = "";
    const issues = listValidationIssues(state, validation);
    if (!issues.length) {
      validationIssuesPanel.hidden = true;
      return;
    }

    validationIssuesPanel.hidden = false;
    const visibleLimit = 6;
    const limitHint = issues.length > visibleLimit ? `Die ersten ${visibleLimit} werden gezeigt. ` : "";
    const header = sectionHeader(
      "suggestion-header",
      issues.length === 1 ? "1 offener Fehler" : `${issues.length} offene Fehler`,
      `${limitHint}Klick springt zum Eintrag; behobene Fehler verschwinden sofort.`,
    );

    const list = element("div", "validation-issue-list");
    list.setAttribute("role", "list");
    issues.slice(0, visibleLimit).forEach((issue) => {
      const item = element(issue.editable ? "button" : "div", "validation-issue");
      item.setAttribute("role", "listitem");
      const message = issue.editable
        ? issue.message
        : `${issue.message} (automatisch erzeugt, über die Quelleinträge beheben)`;
      item.append(element("strong", null, issue.title), element("span", null, message));
      if (issue.editable) {
        item.type = "button";
        item.addEventListener("click", () => {
          if (issue.scope === "bundle") {
            bundleForm.scrollIntoView({ behavior: "smooth", block: "center" });
            bundleForm.querySelector(".field.has-error")?.querySelector("input, select, textarea")?.focus({ preventScroll: true });
            return;
          }
          focusRecord(issue.moduleKey, issue.recordIndex);
        });
      }
      list.append(item);
    });

    validationIssuesPanel.append(header, list);
  }

  function renderConceptSearch(state) {
    if (!conceptSearchResults) {
      return;
    }
    conceptSearchResults.innerHTML = "";
    const results = buildConceptSearchResults(state, conceptSearchQuery).slice(0, 12);

    if (!conceptSearchQuery.trim()) {
      conceptSearchResults.append(element("p", "reference-empty", "Suche nach Konzepten, Dateien, Modulen oder Referenzen im aktuellen Paket."));
      return;
    }

    if (!results.length) {
      conceptSearchResults.append(element("p", "reference-empty", "Keine passenden Konzepte gefunden."));
      return;
    }

    results.forEach((result) => {
      const button = createButton("concept-result");
      button.setAttribute("role", "listitem");
      button.append(element("strong", null, result.title), element("span", null, result.meta));
      button.addEventListener("click", () => {
        conceptSearchQuery = result.title;
        if (conceptSearchInput) {
          conceptSearchInput.value = result.title;
        }
        focusRecord(result.moduleKey, result.recordIndex);
      });
      conceptSearchResults.append(button);
    });
  }

  function buildConceptSearchResults(state, query) {
    const normalizedQuery = normalizeSearchText(query);
    if (!normalizedQuery) {
      return [];
    }

    const results = [];
    state.bundle.modules
      .filter((moduleKey) => !MODULE_MAP[moduleKey]?.hidden)
      .forEach((moduleKey) => {
        const moduleDefinition = MODULE_MAP[moduleKey];
        const documents = state.documents?.[moduleKey] || [];
        (state.records?.[moduleKey] || []).forEach((record, recordIndex) => {
          const documentName = documents.find((document) => document.id === record._documentId)?.name || "custom.yaml";
          const values = [
            moduleDefinition.label,
            moduleDefinition.key,
            documentName,
            record.name,
            record.name_de,
            record.name_en,
            record.description,
            ...moduleDefinition.fields.flatMap((fieldDefinition) => {
              const value = record[fieldDefinition.key];
              return Array.isArray(value) ? value : [];
            }),
          ];
          const haystack = normalizeSearchText(values.join(" "));
          if (!haystack.includes(normalizedQuery)) {
            return;
          }
          results.push({
            moduleKey,
            recordIndex,
            title: recordDisplayName(record) || record.name || "Unbenannter Eintrag",
            meta: `${moduleDefinition.label} / ${documentName}`,
          });
        });
      });
    return results;
  }

  function normalizeSearchText(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "");
  }

  function renderFindingSuggestions(state) {
    if (!findingSuggestions) {
      return;
    }
    findingSuggestions.innerHTML = "";
    const suggestions = buildMissingFindingSuggestions(state);
    if (!suggestions.length) {
      findingSuggestions.hidden = true;
      return;
    }

    findingSuggestions.hidden = false;
    const header = sectionHeader(
      "suggestion-header", "Vorschläge für neue Befunde", "Fehlende Befunde aus vorhandenen Referenzen übernehmen.",
    );

    const list = element("div", "suggestion-list");
    suggestions.slice(0, 8).forEach((suggestion) => {
      const button = createButton("suggestion-chip");
      button.append(element("strong", null, suggestion.name), element("span", null, suggestion.sources.join(", ")));
      button.addEventListener("click", () => {
        const findingDocumentId =
          activeModuleKey === "lx_findings"
            ? activeDocumentIds.lx_findings || state.documents.lx_findings?.[0]?.id
            : state.documents.lx_findings?.[0]?.id;
        store.addRecordWithValues("lx_findings", findingDocumentId, {
          name: suggestion.name,
          name_de: humanizeConceptName(suggestion.name),
          finding_types: ["observation"],
        });
        const nextState = store.getState();
        const newIndex = nextState.records.lx_findings.length - 1;
        focusRecord("lx_findings", newIndex);
        showToast("Befund angelegt.");
      });
      list.append(button);
    });

    findingSuggestions.append(header, list);
  }

  function buildMissingFindingSuggestions(state) {
    const existingFindings = new Set((state.records.lx_findings || []).map((record) => record.name).filter(Boolean));
    const references = new Map();
    const addReference = (name, source) => {
      const normalizedName = String(name || "").trim();
      if (!normalizedName || existingFindings.has(normalizedName)) {
        return;
      }
      if (!references.has(normalizedName)) {
        references.set(normalizedName, new Set());
      }
      references.get(normalizedName).add(source);
    };

    for (const [module, field, label] of [
      ["lx_examinations", "findings", "Untersuchung"],
      ["lx_report_templates", "report_findings", "Bericht"],
      ["lx_report_template_sections", "findings", "Berichtsabschnitt"],
    ]) {
      for (const record of state.records[module] || []) {
        if (!Array.isArray(record[field])) continue;
        for (const name of record[field]) addReference(name, record.name ? `${label} ${record.name}` : label);
      }
    }

    return [...references.entries()].map(([name, sources]) => ({ name, sources: [...sources] }));
  }

  function humanizeConceptName(value) {
    return String(value || "")
      .replace(/^lx_/, "")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function focusRecord(moduleKey, recordIndex) {
    const nextState = store.getState();
    const record = nextState.records?.[moduleKey]?.[recordIndex];
    if (!record) {
      return;
    }
    if (!MODULE_MAP[moduleKey]?.hidden) {
      activeModuleKey = moduleKey;
    }
    activePreviewGroupKey = moduleKey;
    const document = nextState.documents?.[moduleKey]?.find((entry) => entry.id === record._documentId);
    if (document) {
      activeDocumentIds[moduleKey] = document.id;
      activeFilePath = `${moduleKey}/data/${document.name}`;
    }
    expandedTreeNodes.add(moduleKey);
    collapsedSectionKeys.delete("records");
    pendingFocusRecordKey = getRecordDomKey(moduleKey, recordIndex);
    collapsedRecordKeys.delete(pendingFocusRecordKey);
    render(nextState);
  }

  function getRecordDomKey(moduleKey, recordIndex) {
    return `${moduleKey}-${recordIndex}`;
  }

  function scrollPendingRecordIntoView() {
    if (!pendingFocusRecordKey) {
      return;
    }
    const recordElement = moduleEditor.querySelector(`[data-record-key="${pendingFocusRecordKey}"]`);
    pendingFocusRecordKey = "";
    if (!recordElement) {
      return;
    }
    recordElement.classList.add("is-focused");
    recordElement.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => {
      recordElement.classList.remove("is-focused");
    }, 1400);
  }

  function selectDocument(entry) {
    if (entry) {
      activeDocumentIds[activeModuleKey] = entry.id;
      activePreviewGroupKey = activeModuleKey;
      activeFilePath = `${activeModuleKey}/data/${entry.name}`;
    }
    render(store.getState());
  }

  function renderModuleEditor(state, validation) {
    moduleEditor.innerHTML = "";

    if (!visibleModuleKeys(state).length) {
      moduleEditor.append(element("p", "muted", "Keine Module ausgewählt."));
      return;
    }

    const moduleDefinition = MODULE_MAP[activeModuleKey];
    const documents = moduleDocuments(state, activeModuleKey);
    if (!activeDocumentIds[activeModuleKey] || !documents.some((docEntry) => docEntry.id === activeDocumentIds[activeModuleKey])) {
      activeDocumentIds[activeModuleKey] = documents[0]?.id || null;
    }
    const activeDocumentId = activeDocumentIds[activeModuleKey];
    const stack = element("div", "module-editor-stack");

    const actions = element("div", "module-actions");

    const summary = element("p", "module-summary");
    const errorCount = moduleErrorCount(validation, activeModuleKey);
    summary.textContent = `${moduleDefinition.description}${errorCount ? ` • ${errorCount} Validierungsprobleme` : ""}`;

    const addButton = createButton("secondary-button", "Neuer Eintrag", () => {
      store.addRecord(activeModuleKey, activeDocumentId);
    });

    const addDocumentButton = createButton("icon-button", "+");
    addDocumentButton.title = "Neue Datei anlegen";
    addDocumentButton.setAttribute("aria-label", "Neue Datei anlegen");
    addDocumentButton.addEventListener("click", () => {
      const fileName = window.prompt("Neuer Dateiname, z.B. colonoscopy.yaml", `${activeModuleKey.replace(/^lx_/, "")}.yaml`);
      if (!fileName) {
        return;
      }
      store.addDocument(activeModuleKey, fileName);
      selectDocument(store.getState().documents[activeModuleKey].at(-1));
    });

    const removeDocumentButton = createButton("icon-button", "-");
    removeDocumentButton.title = "Aktive Datei entfernen";
    removeDocumentButton.setAttribute("aria-label", "Aktive Datei entfernen");
    removeDocumentButton.disabled = documents.length <= 1;
    removeDocumentButton.addEventListener("click", () => {
      const activeDocument = documents.find((docEntry) => docEntry.id === activeDocumentId);
      if (!activeDocument || documents.length <= 1) {
        return;
      }
      const confirmed = window.confirm(
        `Datei ${activeDocument.name} entfernen? Zugeordnete Einträge werden in eine verbleibende Datei verschoben.`,
      );
      if (!confirmed) {
        return;
      }
      store.removeDocument(activeModuleKey, activeDocument.id);
      selectDocument(store.getState().documents[activeModuleKey][0]);
    });

    const documentButtonGroup = element("div", "document-button-group");
    documentButtonGroup.append(addDocumentButton, removeDocumentButton);

    actions.append(summary, documentButtonGroup, addButton);
    stack.append(actions);

    const documentToolbar = element("div", "document-toolbar");

    const documentMeta = sectionHeader("document-meta", "Dokumente", "Wähle oder benenne die YAML-Datei für dieses Modul.");

    const documentTabs = element("div", "tab-strip document-tabs");
    documents.forEach((docEntry) => {
      const active = docEntry.id === activeDocumentId ? " active" : "";
      const subtle = docEntry.name === "custom.yaml" ? " subtle-tab" : "";
      documentTabs.append(createButton(`tab-button${active}${subtle}`, docEntry.name, () => selectDocument(docEntry)));
    });

    documentToolbar.append(documentMeta, documentTabs);
    stack.append(documentToolbar);

    const renameDocumentButton = createButton("ghost-button", "Datei umbenennen", () => {
      const activeDocument = documents.find((docEntry) => docEntry.id === activeDocumentId);
      if (!activeDocument) {
        return;
      }
      const fileName = window.prompt("Neuer Dateiname", activeDocument.name);
      if (!fileName) {
        return;
      }
      store.renameDocument(activeModuleKey, activeDocument.id, fileName);
      const nextState = store.getState();
      const renamedDocument = nextState.documents[activeModuleKey].find((docEntry) => docEntry.id === activeDocument.id);
      if (renamedDocument) {
        activeFilePath = `${activeModuleKey}/data/${renamedDocument.name}`;
      }
      render(store.getState());
    });
    stack.append(renameDocumentButton);

    const visibleRecords = state.records[activeModuleKey]
      .map((record, actualIndex) => ({ record, actualIndex }))
      .filter(({ record }) => record._documentId === activeDocumentId);

    if (!visibleRecords.length) {
      stack.append(element("p", "muted", `Noch keine ${moduleDefinition.label.toLowerCase()} in dieser Datei. Füge den ersten Eintrag hinzu.`));
    }

    visibleRecords.forEach(({ record, actualIndex }, recordIndex) => {
      const fragment = cardTemplate.content.cloneNode(true);
      const card = fragment.querySelector(".record-card");
      const title = fragment.querySelector("h3");
      const kicker = fragment.querySelector(".record-kicker");
      const fields = fragment.querySelector(".record-fields");
      const recordActions = fragment.querySelector(".record-actions");
      const recordErrors = validation.moduleErrors[activeModuleKey]?.[actualIndex] || [];
      const recordKey = getRecordDomKey(activeModuleKey, actualIndex);
      const isRecordCollapsed = collapsedRecordKeys.has(recordKey);

      card.dataset.recordKey = recordKey;
      card.classList.toggle("is-collapsed", isRecordCollapsed);
      kicker.textContent = `Eintrag ${recordIndex + 1}${recordErrors.length ? ` • ${recordErrors.length} Fehler` : ""}`;
      title.textContent = record.name || "Unbenannter Eintrag";

      const collapseRecordButton = element("button", "ghost-button record-collapse-button");
      collapseRecordButton.type = "button";
      collapseRecordButton.textContent = isRecordCollapsed ? "Öffnen" : "Einklappen";
      collapseRecordButton.setAttribute("aria-expanded", isRecordCollapsed ? "false" : "true");
      collapseRecordButton.addEventListener("click", () => {
        toggleKey(collapsedRecordKeys, recordKey);
        render(store.getState());
      });
      recordActions.prepend(collapseRecordButton);

      fragment.querySelector(".delete-record-button").addEventListener("click", () => {
        store.removeRecord(activeModuleKey, actualIndex);
      });

      fragment.querySelector(".duplicate-record-button").addEventListener("click", () => {
        store.duplicateRecord(activeModuleKey, actualIndex);
      });

      moduleDefinition.fields.forEach((fieldDefinition) => {
        fields.append(createField(fieldDefinition, record, recordErrors, actualIndex, title));
      });
      fields.hidden = isRecordCollapsed;

      stack.append(fragment);
    });

    moduleEditor.append(stack);
  }

  function createFieldInput(field, record, recordIndex, title) {
    const { type, key, options } = field;
    if (fieldInputs[type]) return fieldInputs[type](field, record, recordIndex, title);

    const value = record[key];
    if (type === "select") {
      const select = document.createElement("select");
      appendOptions(select, options);
      select.value = value || options[0];
      select.addEventListener("change", () => store.updateRecordField(activeModuleKey, recordIndex, key, select.value));
      return select;
    }
    if (type === "boolean") {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = value === true;
      checkbox.addEventListener("change", () => {
        store.updateRecordField(activeModuleKey, recordIndex, key, checkbox.checked);
        refreshDerivedViews();
      });
      return checkbox;
    }

    const multiline = ["textarea", "json", "json-list"].includes(type);
    const input = document.createElement(multiline ? "textarea" : "input");
    if (!multiline) input.type = type === "number" ? "number" : "text";
    input.placeholder = field.placeholder || "";
    if (type === "json" || type === "json-list") {
      const valid = type === "json-list" ? Array.isArray(value) : isObject(value);
      input.value = valid ? JSON.stringify(value, null, 2) : "";
    } else {
      input.value = type === "textarea" ? value || "" : value ?? "";
    }
    input.addEventListener("input", () => {
      store.updateRecordField(activeModuleKey, recordIndex, key, input.value, { emit: false });
      if (key === "name") title.textContent = input.value || "Unbenannter Eintrag";
      refreshDerivedViews();
    });
    return input;
  }

  function createField(fieldDefinition, record, recordErrors, recordIndex, title) {
    const input = createFieldInput(fieldDefinition, record, recordIndex, title);
    let defaultHint = fieldHints[fieldDefinition.type] || "Optional, sofern der nachgelagerte Validator das Feld nicht verlangt.";
    if (fieldDefinition.sourceModule && !fieldDefinition.computed) {
      const owner = MODULE_MAP[fieldDefinition.sourceModule].label;
      defaultHint = `Verweis auf „${owner}“. Dort einmal anlegen und hier auswählen. Gespeichert wird der Name, damit alle Verwendungen dieselbe Definition nutzen.`;
    } else if (fieldDefinition.key === "name") {
      defaultHint = "Diese Kennung hier einmal festlegen. Andere Einträge verwenden sie als Verweis. Für übersetzte Texte die Bezeichnungsfelder verwenden.";
    }
    const errorText = recordErrors.find((error) => error.startsWith(fieldDefinition.label)) || "";
    const isFullWidth = ["textarea", "tags", "reference-tags", "json", "json-list",
      "validator-rule", "numeric-distribution-params", "selection-default-options"].includes(fieldDefinition.type);

    return createFieldShell({
      fieldKey: `record:${activeModuleKey}:${record._documentId || "document"}:${recordIndex}:${fieldDefinition.key}`,
      labelText: fieldDefinition.label,
      input,
      hintText: defaultHint,
      errorText,
      full: isFullWidth,
      defaultExpanded: fieldDefinition.required || IMPORTANT_FIELD_KEYS.has(fieldDefinition.key) || Boolean(errorText),
    });
  }

  function renderTagChips(list, values, sourceModule, emptyText, remove) {
    list.replaceChildren();
    if (!values.length) list.append(element("p", "reference-empty", emptyText));
    for (const value of values) {
      const chip = createButton("tag-chip", `${displayNameFor(sourceModule, value) || value} x`, () => {
        remove(values.filter((candidate) => candidate !== value));
      });
      chip.title = `${value} entfernen`;
      list.append(chip);
    }
  }

  function createTagsInput(fieldDefinition, record, recordIndex) {
    const container = element("div", "tag-box");
    const values = Array.isArray(record[fieldDefinition.key]) ? record[fieldDefinition.key] : [];
    const sourceRecords = fieldDefinition.sourceModule ? getSourceRecords(fieldDefinition.sourceModule) : [];
    const optionValues = sourceRecords
      .map((sourceRecord) => sourceRecord.name)
      .filter((value) => value && !values.includes(value));
    const datalistId = `tag-options-${activeModuleKey}-${recordIndex}-${fieldDefinition.key}`;

    const chipList = element("div", "tag-chip-list");
    renderTagChips(chipList, values, fieldDefinition.sourceModule, "Noch keine Werte eingetragen.", (remaining) => {
      store.updateRecordField(activeModuleKey, recordIndex, fieldDefinition.key, remaining);
    });

    const inputRow = element("div", "tag-input-row");

    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = fieldDefinition.placeholder || "Wert eingeben";
    if (optionValues.length) {
      input.setAttribute("list", datalistId);
    }

    const addValues = (rawValue) => {
      const nextValues = mergeUniqueValues([...values, ...splitTagInput(rawValue)]);
      if (nextValues.length !== values.length) {
        store.updateRecordField(activeModuleKey, recordIndex, fieldDefinition.key, nextValues);
      }
      input.value = "";
    };

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        addValues(input.value);
      }
    });
    input.addEventListener("paste", (event) => {
      const text = event.clipboardData?.getData("text") || "";
      if (text.includes(",") || text.includes("\n")) {
        event.preventDefault();
        addValues(text);
      }
    });
    input.addEventListener("blur", () => {
      if (input.value.trim()) {
        addValues(input.value);
      }
    });

    const addButton = createButton("ghost-button tag-add-button", "Hinzufügen", () => addValues(input.value));

    inputRow.append(input, addButton);

    if (optionValues.length) {
      const datalist = document.createElement("datalist");
      datalist.id = datalistId;
      optionValues.forEach((value) => {
        const option = document.createElement("option");
        option.value = value;
        option.label = displayNameFor(fieldDefinition.sourceModule, value) || value;
        datalist.append(option);
      });
      inputRow.append(datalist);
    }

    container.append(chipList, inputRow);
    return container;
  }

  function splitTagInput(value) {
    return String(value || "")
      .split(/,|\r?\n/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  function getSourceRecords(moduleKey) {
    return (store.getState().records?.[moduleKey] || []).filter((sourceRecord) => String(sourceRecord?.name || "").trim());
  }

  function recordDisplayName(record) {
    if (!record) {
      return "";
    }
    return record.name_de && record.name_de !== record.name ? `${record.name_de} (${record.name})` : record.name;
  }

  function displayNameFor(moduleKey, value) {
    if (!value) {
      return "";
    }
    return recordDisplayName(getSourceRecords(moduleKey).find((sourceRecord) => sourceRecord.name === value)) || value;
  }

  function appendReferenceOptions(select, moduleKey, currentValue = "") {
    const records = getSourceRecords(moduleKey);
    for (const record of records) select.append(new Option(recordDisplayName(record), record.name));
    if (currentValue && !records.some((record) => record.name === currentValue)) {
      select.append(new Option(currentValue, currentValue));
    }
  }

  function createSelect(placeholder) {
    const select = document.createElement("select");
    select.append(new Option(placeholder, ""));
    return select;
  }

  function createReferenceInput(fieldDefinition, record, recordIndex, title) {
    const currentValue = record[fieldDefinition.key] || "";
    const select = createSelect(fieldDefinition.placeholder || "Eintrag auswählen");
    appendReferenceOptions(select, fieldDefinition.sourceModule, currentValue);

    select.value = currentValue;
    select.addEventListener("change", (event) => {
      store.updateRecordField(activeModuleKey, recordIndex, fieldDefinition.key, event.target.value);
      if (fieldDefinition.key === "name") {
        title.textContent = event.target.value || "Unbenannter Eintrag";
      }
    });
    return select;
  }

  function createValidatorRuleInput(fieldDefinition, record, recordIndex) {
    const container = element("div", "validator-rule-builder");
    const query = record[fieldDefinition.key] && typeof record[fieldDefinition.key] === "object" ? record[fieldDefinition.key] : {};
    const ruleText = element("p", "rule-text-block", buildValidatorRuleText(record, query));
    container.append(ruleText);

    if (record.operator !== "condition") {
      return container;
    }

    const clause = getFirstConditionClause(query);
    const requirement = getFirstRequirementReference(query);
    const controls = element("div", "rule-builder-grid");

    function referenceSelect(label, placeholder, key, value) {
      return createRuleSelect(label, placeholder, value, (select) => appendReferenceOptions(select, key, value));
    }
    const conditionClassification = referenceSelect(
      "Wenn Klassifikation", "Klassifikation auswählen", "lx_classifications", clause.classification || "",
    );
    const comparator = createRuleSelect("Vergleich", "Vergleich auswählen", clause.comparator || "eq",
      (select) => appendOptions(select, Object.keys(VALIDATOR_COMPARATOR_LABELS)));
    const valueInput = createRuleTextInput("Wert", getClauseValueText(clause));
    const requirementKind = createRuleSelect("Dann erforderlich", "Art auswählen", requirement.kind || "classification",
      (select) => appendOptions(select, Object.keys(REQUIREMENT_KIND_LABELS)));
    const kind = requirementKind.input.value;
    const source = REQUIREMENT_SOURCE_MODULES[kind] || "lx_classifications";
    const requirementName = kind === "classification_choice"
      ? createRuleMultiReferenceSelect("Eintrag", "Auswahlwert hinzufügen", getRequirementReferenceNames(requirement), source, writeQuery)
      : referenceSelect("Eintrag", "Eintrag auswählen", source, requirement.name || "");
    const requirementClassification = kind === "unit"
      ? referenceSelect("Für Klassifikation", "Klassifikation auswählen", "lx_classifications",
          requirement.classification || record.classification || "")
      : null;

    for (const control of [conditionClassification, comparator, valueInput, requirementKind, requirementName, requirementClassification]) {
      if (!control) continue;
      controls.append(control.wrapper);
      if (control !== requirementKind && !control.getValues) control.input.addEventListener("change", writeQuery);
    }
    requirementKind.input.addEventListener("change", () => {
      if (requirementName.clear) requirementName.clear();
      else requirementName.input.value = "";
      writeQuery();
    });

    function writeQuery() {
      const condition = buildConditionQuery({
        classification: conditionClassification.input.value,
        comparator: comparator.input.value,
        valueText: valueInput.input.value,
        requirementKind: requirementKind.input.value,
        requirementNames: requirementName.getValues?.() || [requirementName.input.value],
        requirementClassification: requirementClassification?.input.value || record.classification || "",
      });
      store.updateRecordField(activeModuleKey, recordIndex, fieldDefinition.key, condition);
    }

    container.append(controls);
    return container;
  }

  function createNumericDistributionParamsInput(fieldDefinition, record, recordIndex) {
    const container = element("div", "validator-rule-builder");
    const params = getObjectFieldValue(record[fieldDefinition.key]);

    const ruleText = element("p", "rule-text-block", buildNumericDistributionText(record, params));
    container.append(ruleText);

    const controls = element("div", "rule-builder-grid");
    const lowInput = createDescriptorNumberInput("Untergrenze", params.low ?? record.numeric_min ?? "", "0");
    const highInput = createDescriptorNumberInput("Obergrenze", params.high ?? record.numeric_max ?? "", "100");
    controls.append(lowInput.wrapper, highInput.wrapper);

    const writeParams = () => {
      const nextParams = { ...params };
      setOptionalNumber(nextParams, "low", lowInput.input.value);
      setOptionalNumber(nextParams, "high", highInput.input.value);
      store.updateRecordField(activeModuleKey, recordIndex, fieldDefinition.key, nextParams, { emit: false });
      ruleText.textContent = buildNumericDistributionText(record, nextParams);
      refreshDerivedViews();
    };

    lowInput.input.addEventListener("input", writeParams);
    highInput.input.addEventListener("input", writeParams);
    container.append(controls);
    return container;
  }

  function createSelectionDefaultOptionsInput(fieldDefinition, record, recordIndex) {
    const container = element("div", "validator-rule-builder");
    const params = getObjectFieldValue(record[fieldDefinition.key]);
    const createdOptionValues = Array.isArray(record.selection_options) ? record.selection_options : [];
    const optionValues = mergeUniqueValues([...createdOptionValues, ...Object.keys(params)]);

    const ruleText = element("p", "rule-text-block", buildSelectionDefaultsText(optionValues, params));
    container.append(ruleText);

    const controls = element("div", "rule-builder-grid");

    const optionSelect = createRuleSelect("Option aus diesem Paket", "Auswahloption einfügen", "", (select) => {
      appendOptions(select, mergeUniqueValues(createdOptionValues), (value) => value);
    });
    optionSelect.input.disabled = createdOptionValues.length === 0;

    const textControl = createRuleTextArea(
      "Standardgewichte",
      formatSelectionDefaultsText(optionValues, params),
      "adenoma = 1\nhyperplastic = 0.5",
    );
    controls.append(optionSelect.wrapper, textControl.wrapper);

    const writeDefaults = (textValue = textControl.input.value) => {
      const nextParams = parseSelectionDefaultsText(textValue);
      const nextOptionValues = mergeUniqueValues([...createdOptionValues, ...Object.keys(nextParams)]);
      store.updateRecordField(activeModuleKey, recordIndex, fieldDefinition.key, nextParams, { emit: false });
      ruleText.textContent = buildSelectionDefaultsText(nextOptionValues, nextParams);
      refreshDerivedViews();
    };

    optionSelect.input.addEventListener("change", () => {
      const selectedOption = optionSelect.input.value;
      if (!selectedOption) {
        return;
      }
      const currentLines = splitSelectionDefaultLines(textControl.input.value);
      const existingNames = new Set(currentLines.map((line) => parseSelectionDefaultLine(line)?.name).filter(Boolean));
      if (!existingNames.has(selectedOption)) {
        currentLines.push(`${selectedOption} = 1`);
        textControl.input.value = currentLines.join("\n");
        writeDefaults(textControl.input.value);
      }
      optionSelect.input.value = "";
    });
    textControl.input.addEventListener("input", () => writeDefaults());

    container.append(controls);
    return container;
  }

  function ruleControl(label, input) {
    const wrapper = element("label", "rule-control");
    wrapper.append(element("span", null, label), input);
    return { wrapper, input };
  }

  function createDescriptorNumberInput(label, value, placeholder) {
    const input = document.createElement("input");
    input.type = "number";
    input.step = "any";
    input.placeholder = placeholder;
    input.value = value ?? "";
    return ruleControl(label, input);
  }

  function createRuleTextArea(label, value, placeholder) {
    const input = document.createElement("textarea");
    input.value = value;
    input.placeholder = placeholder;
    input.rows = 4;
    return ruleControl(label, input);
  }

  function getObjectFieldValue(value) {
    return isObject(value) ? value : {};
  }

  function mergeUniqueValues(values) {
    return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];
  }

  function setOptionalNumber(target, key, value) {
    const trimmed = String(value ?? "").trim();
    if (!trimmed) {
      delete target[key];
      return;
    }
    const numericValue = parseDescriptorNumber(trimmed);
    if (numericValue !== null) {
      target[key] = numericValue;
    }
  }

  function parseDescriptorNumber(value) {
    const normalized = String(value ?? "").trim().replace(",", ".");
    const numericValue = Number(normalized);
    return Number.isFinite(numericValue) ? numericValue : null;
  }

  function buildNumericDistributionText(record, params) {
    const distribution = optionLabel(record.numeric_distribution || "uniform");
    const lowText = params.low === undefined || params.low === "" ? "ohne feste Untergrenze" : `${params.low}`;
    const highText = params.high === undefined || params.high === "" ? "ohne feste Obergrenze" : `${params.high}`;
    return `Numerische Werte werden mit der Verteilung ${distribution} von ${lowText} bis ${highText} erwartet.`;
  }

  function buildSelectionDefaultsText(optionValues, params) {
    if (!optionValues.length) {
      return "Bitte zuerst Auswahloptionen eintragen. Danach können hier Standardgewichte gesetzt werden.";
    }
    const configured = optionValues
      .filter((optionValue) => params[optionValue] !== undefined && params[optionValue] !== "")
      .map((optionValue) => `${optionValue}: ${params[optionValue]}`);
    return configured.length
      ? `Standardgewichte: ${configured.join(", ")}.`
      : "Keine Standardgewichte gesetzt. Ohne Eingabe bleibt die Auswahl gleichwertig.";
  }

  function formatSelectionDefaultsText(optionValues, params) {
    return optionValues
      .filter((optionValue) => params[optionValue] !== undefined && params[optionValue] !== "")
      .map((optionValue) => `${optionValue} = ${params[optionValue]}`)
      .join("\n");
  }

  function parseSelectionDefaultsText(value) {
    const result = {};
    splitSelectionDefaultLines(value).forEach((line) => {
      const parsed = parseSelectionDefaultLine(line);
      if (parsed) {
        result[parsed.name] = parsed.weight;
      }
    });
    return result;
  }

  function splitSelectionDefaultLines(value) {
    return String(value || "")
      .split(/\r?\n|;/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  function parseSelectionDefaultLine(line) {
    const match = line.match(/^(.+?)(?:\s*[=:]\s*|\s+)([-+]?\d+(?:[.,]\d+)?)$/);
    if (!match) {
      return null;
    }
    const name = match[1].trim();
    const weight = parseDescriptorNumber(match[2]);
    if (!name || weight === null) {
      return null;
    }
    return { name, weight };
  }

  function createRuleSelect(label, placeholder, currentValue, populate) {
    const input = createSelect(placeholder);
    populate(input);
    input.value = currentValue || "";
    return ruleControl(label, input);
  }

  function createRuleMultiReferenceSelect(labelText, placeholderText, currentValues, sourceModule, onChange) {
    const wrapper = element("div", "rule-control");
    const text = element("span", null, labelText);
    const chipList = element("div", "tag-chip-list");
    const input = createSelect(placeholderText);
    let values = mergeUniqueValues(currentValues);

    function renderChips() {
      renderTagChips(chipList, values, sourceModule, "Noch kein Auswahlwert eingetragen.", (remaining) => {
        values = remaining;
        renderChips();
        onChange();
      });
    }

    appendReferenceOptions(input, sourceModule);
    input.addEventListener("change", () => {
      const nextValue = input.value;
      if (nextValue && !values.includes(nextValue)) {
        values.push(nextValue);
        renderChips();
        onChange();
      }
      input.value = "";
    });

    renderChips();
    wrapper.append(text, chipList, input);
    return {
      wrapper,
      input,
      getValues: () => [...values],
      clear: () => values.splice(0, values.length),
    };
  }

  function createRuleTextInput(label, value) {
    const input = document.createElement("input");
    input.type = "text";
    input.value = value;
    input.placeholder = "z.B. 10 oder klein, mittel, groß";
    return ruleControl(label, input);
  }

  function getFirstConditionClause(query) {
    const condition = query?.condition && typeof query.condition === "object" ? query.condition : {};
    const clauses = Array.isArray(condition.any) && condition.any.length ? condition.any : condition.all || [];
    return clauses[0] && typeof clauses[0] === "object" ? clauses[0] : {};
  }

  function getFirstRequirementReference(query) {
    const condition = query?.condition && typeof query.condition === "object" ? query.condition : {};
    const requirements = Array.isArray(condition.then_requires) ? condition.then_requires : [];
    const requirement = requirements[0] && typeof requirements[0] === "object" ? requirements[0] : {};
    const legacyKind = Object.keys(REQUIREMENT_KIND_LABELS).find((kind) => requirement[kind]);
    return {
      kind: requirement.kind || legacyKind || "classification",
      name: requirement.name || (legacyKind ? requirement[legacyKind] : "") || "",
      names: Array.isArray(requirement.names) ? requirement.names : [],
      classification: requirement.classification || "",
    };
  }

  function getRequirementReferenceNames(requirement) {
    return mergeUniqueValues([...(Array.isArray(requirement.names) ? requirement.names : []), requirement.name].filter(Boolean));
  }

  function getClauseValueText(clause) {
    if (Array.isArray(clause.values)) {
      return clause.values.join(", ");
    }
    return clause.value === undefined || clause.value === null ? "" : String(clause.value);
  }

  function coerceRuleValue(value) {
    const trimmed = String(value || "").trim();
    if (trimmed === "") {
      return "";
    }
    const numericValue = Number(trimmed);
    return Number.isFinite(numericValue) && /^-?\d+(\.\d+)?$/.test(trimmed) ? numericValue : trimmed;
  }

  function buildConditionQuery({
    classification,
    comparator,
    valueText,
    requirementKind,
    requirementNames,
    requirementClassification,
  }) {
    const clause = {
      classification,
      comparator: comparator || "eq",
    };
    if (["in", "not_in"].includes(clause.comparator)) {
      clause.values = splitRuleValueList(valueText);
    } else {
      clause.value = coerceRuleValue(valueText);
    }

    const names = mergeUniqueValues((requirementNames || []).filter(Boolean));
    const requirement = {
      kind: requirementKind || "classification",
      name: names[0] || "",
      required: true,
    };
    if (requirement.kind === "classification_choice" && names.length > 1) {
      requirement.names = names;
    }
    if (requirement.kind === "unit" && requirementClassification) {
      requirement.classification = requirementClassification;
    }

    return {
      condition: {
        any: [clause],
        then_requires: [requirement],
      },
    };
  }

  function splitRuleValueList(valueText) {
    return String(valueText || "")
      .split(",")
      .map((value) => coerceRuleValue(value))
      .filter((value) => value !== "");
  }

  function buildValidatorRuleText(record, query) {
    if (record.operator !== "condition") {
      return buildSimpleValidatorText(record);
    }

    const clause = getFirstConditionClause(query);
    const requirement = getFirstRequirementReference(query);
    const classification = displayNameFor("lx_classifications", clause.classification) || "[Klassifikation]";
    const comparator = optionLabel(clause.comparator || "eq");
    const value = getClauseValueText(clause) || "[Wert]";
    const requirementSourceModule = REQUIREMENT_SOURCE_MODULES[requirement.kind] || "lx_classifications";
    const requirementNames = getRequirementReferenceNames(requirement);
    const requirementName =
      requirementNames.map((name) => displayNameFor(requirementSourceModule, name) || name).join(" oder ") || "[Eintrag]";
    const requirementKind = optionLabel(requirement.kind || "classification");
    if (requirement.kind === "classification_choice" && requirementNames.length > 1) {
      return `Wenn ${classification} ${comparator} ${value} ist, dann muss einer der ${requirementKind}e ${requirementName} angegeben werden.`;
    }
    return `Wenn ${classification} ${comparator} ${value} ist, dann muss ${requirementKind} ${requirementName} angegeben werden.`;
  }

  function buildSimpleValidatorText(record) {
    const finding = displayNameFor("lx_findings", record.finding) || "[Befund]";
    const moduleModel = MODULE_MAP[activeModuleKey]?.model;
    const presencePhrase = (label) =>
      record.operator === "missing" ? `darf ${label} nicht angegeben sein` : `muss ${label} angegeben sein`;

    if (moduleModel === "classification_validator") {
      const classification = displayNameFor("lx_classifications", record.classification) || "[Klassifikation]";
      return `Beim Befund ${finding} ${presencePhrase(`die Klassifikation ${classification}`)}.`;
    }
    if (moduleModel === "intervention_validator") {
      const intervention = displayNameFor("lx_interventions", record.intervention) || "[Intervention]";
      return `Beim Befund ${finding} ${presencePhrase(`die Intervention ${intervention}`)}.`;
    }
    if (moduleModel === "unit_validator") {
      const classification = displayNameFor("lx_classifications", record.classification) || "[Klassifikation]";
      const unit = displayNameFor("lx_units", record.unit) || "[Einheit]";
      return `Beim Befund ${finding} ${presencePhrase(`die Einheit ${unit} für ${classification}`)}.`;
    }
    return `Der Befund ${finding} ${record.operator === "missing" ? "muss fehlen" : "muss vorhanden sein"}.`;
  }

  function createReferenceTagsInput(fieldDefinition, record, recordIndex) {
    const container = element("div", "reference-picker");
    const storedValues = Array.isArray(record[fieldDefinition.key]) ? record[fieldDefinition.key] : [];
    const sourceRecords = getSourceRecords(fieldDefinition.sourceModule).filter(
      (source) => !fieldDefinition.matchField || source[fieldDefinition.matchField] === record.name,
    );
    const selectedValues = fieldDefinition.computed ? sourceRecords.map((source) => source.name) : storedValues;

    let select = null;
    if (!fieldDefinition.computed) {
      select = createSelect(fieldDefinition.placeholder || "Eintrag auswählen");
      for (const source of sourceRecords) {
        if (!selectedValues.includes(source.name)) select.append(new Option(recordDisplayName(source), source.name));
      }
      select.disabled = sourceRecords.length === 0 || sourceRecords.length === selectedValues.length;
      select.addEventListener("change", (event) => {
        const nextValue = event.target.value;
        if (!nextValue || selectedValues.includes(nextValue)) {
          return;
        }
        store.updateRecordField(activeModuleKey, recordIndex, fieldDefinition.key, [...selectedValues, nextValue]);
      });
    }

    const chipList = element("div", "reference-chip-list");
    if (!selectedValues.length) {
      const empty = element("p", "reference-empty");
      empty.textContent = fieldDefinition.computed
        ? "Keine passenden Validatoren vorhanden."
        : sourceRecords.length
          ? "Noch keine Einträge ausgewählt."
          : "Bitte zuerst passende Einträge anlegen.";
      chipList.append(empty);
    }

    selectedValues.forEach((value) => {
      const sourceRecord = sourceRecords.find((candidate) => candidate.name === value);
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `reference-chip${fieldDefinition.computed ? " readonly" : ""}`;
      chip.textContent =
        sourceRecord?.name_de && sourceRecord.name_de !== value
          ? `${sourceRecord.name_de}${fieldDefinition.computed ? ` (${value})` : " x"}`
          : `${value}${fieldDefinition.computed ? "" : " x"}`;
      if (!fieldDefinition.computed) {
        chip.title = `${value} entfernen`;
        chip.addEventListener("click", () => {
          store.updateRecordField(
            activeModuleKey,
            recordIndex,
            fieldDefinition.key,
            selectedValues.filter((selectedValue) => selectedValue !== value),
          );
        });
      }
      chipList.append(chip);
    });

    if (select) {
      container.append(select);
    }
    container.append(chipList);
    return container;
  }

  function renderPreview(state) {
    const fileEntries = buildSerializedFileMap(state);
    const filePaths = Object.keys(fileEntries);
    if (!filePaths.includes(activeFilePath)) {
      activeFilePath = "config.yaml";
    }

    fileTabs.innerHTML = "";

    fileTabs.append(
      createTreeGroup("files", "Dateien", "config.yaml, Modulkonfigurationen und data/*.yaml", buildFileTreeNodes(state), true),
      createTreeGroup(
        "hierarchy",
        "Konzept-Hierarchie",
        "Examination -> Finding / Intervention -> Classification -> ClassificationChoice -> ClassificationDescriptor -> Unit",
        buildConceptHierarchyNodes(state),
        true,
      ),
    );

    filePreview.textContent = activeFilePath ? fileEntries[activeFilePath] : "Keine Datei ausgewählt.";
  }

  function buildFileTreeNodes(state) {
    function fileButton(label, meta, path, key, id) {
      return createTreeButton(label, meta, () => selectPreviewFile(path, key, id), { active: activeFilePath === path });
    }
    const nodes = [fileButton("config.yaml", "Basis", "config.yaml")];
    if (isPackageKind(state.bundle.package_kind)) {
      nodes.push(fileButton(PACKAGE_MANIFEST_PATH, "Paketmanifest", PACKAGE_MANIFEST_PATH));
    }

    for (const key of getPreviewModuleKeys(state)) {
      const files = [fileButton("config.yaml", "Modul", `${key}/config.yaml`, key)];
      for (const { id, name } of moduleDocuments(state, key)) {
        const path = `${key}/data/${name}`;
        const children = [fileButton(name, path, path, key, id)];
        (state.records?.[key] || []).forEach((record, index) => {
          if (record._documentId !== id) return;
          const title = recordDisplayName(record) || record.name || "Unbenannter Eintrag";
          children.push(createTreeButton(title, "Konzept", () => focusRecord(key, index), { compact: true }));
        });
        files.push(createTreeGroup(`${key}:${id}`, name, "data/*.yaml", children, activeFilePath === path));
      }
      nodes.push(createTreeGroup(key, MODULE_MAP[key].label, CONCEPT_MODULE_TIER[key] || key, files, activePreviewGroupKey === key));
    }
    return nodes;
  }

  function getPreviewModuleKeys(state) {
    const selected = new Set(state.bundle.modules);
    return [
      ...CONCEPT_MODULE_ORDER.filter((moduleKey) => selected.has(moduleKey)),
      ...state.bundle.modules.filter((moduleKey) => !CONCEPT_MODULE_ORDER.includes(moduleKey)),
    ];
  }

  function createTreeGroup(nodeKey, label, meta, children, defaultOpen = false) {
    const details = element("details", "tree-group");
    details.open = expandedTreeNodes.has(nodeKey) || defaultOpen;
    details.addEventListener("toggle", () => {
      if (details.open) {
        expandedTreeNodes.add(nodeKey);
      } else {
        expandedTreeNodes.delete(nodeKey);
      }
    });

    const summary = element("summary", "tree-summary");
    summary.append(element("span", null, label), element("small", null, meta));
    details.append(summary, ...children);
    return details;
  }

  function createTreeButton(label, meta, onClick, options = {}) {
    const button = createButton(
      `tree-button${options.active ? " active" : ""}${options.compact ? " compact" : ""}${options.missing ? " missing" : ""}`,
      "", onClick,
    );
    button.disabled = options.disabled === true;
    button.append(element("span", null, label), element("small", null, meta));
    return button;
  }

  function selectPreviewFile(path, moduleKey = "root", documentId = null) {
    activeFilePath = path;
    activePreviewGroupKey = moduleKey || "root";
    if (moduleKey && moduleKey !== "root") {
      expandedTreeNodes.add(moduleKey);
      if (!MODULE_MAP[moduleKey]?.hidden) {
        activeModuleKey = moduleKey;
      }
      if (documentId) {
        activeDocumentIds[moduleKey] = documentId;
      }
    }
    render(store.getState());
  }

  function buildConceptHierarchyNodes(state) {
    const roots = state.records.lx_examinations?.length ? ["lx_examinations"] : ["lx_findings", "lx_interventions"];
    const nodes = roots.flatMap((key) =>
      (state.records[key] || []).map((record, index) => createConceptBranch(state, key, record, index)),
    );
    return nodes.length ? nodes : [
      createTreeButton("Keine Konzepte", "Noch keine Untersuchungen oder Befunde vorhanden.", null, { disabled: true, missing: true }),
    ];
  }

  function createConceptBranch(state, moduleKey, record, recordIndex) {
    const wrapper = element("div", "concept-branch");
    wrapper.append(createTreeButton(
      recordDisplayName(record) || record.name || "Unbenannter Eintrag",
      CONCEPT_MODULE_TIER[moduleKey],
      () => focusRecord(moduleKey, recordIndex),
    ));
    const children = (CONCEPT_CHILDREN[moduleKey] || []).flatMap(([field, target]) =>
      listValue(record[field]).map((name) => {
        const records = state.records[target] || [];
        const index = records.findIndex((entry) => entry.name === name);
        if (index !== -1) return createConceptBranch(state, target, records[index], index);
        return createTreeButton(name, `${CONCEPT_MODULE_TIER[target]} fehlt`, null, {
          disabled: true, missing: true, compact: true,
        });
      }),
    );
    if (children.length) {
      const childList = element("div", "tree-children");
      childList.append(...children);
      wrapper.append(childList);
    }
    return wrapper;
  }

  function renderLintPanel() {
    if (!lintStatus || !lintOutput) {
      return;
    }
    lintStatus.textContent = lintState.summary;
    lintStatus.classList.toggle("is-ok", lintState.status === "ok");
    lintStatus.classList.toggle("is-error", lintState.status === "error");
    lintOutput.textContent = lintState.output;
    lintButtons.forEach((lintButton) => {
      lintButton.disabled = lintState.status === "running";
    });
  }

  function renderMergePanel() {
    if (!mergePanel) {
      return;
    }

    if (!pendingMergePlan) {
      mergePanel.hidden = true;
      mergePanel.innerHTML = "";
      return;
    }

    mergePanel.hidden = false;
    mergePanel.innerHTML = "";

    const header = element("div", "merge-header");
    const headerCopy = document.createElement("div");
    const kicker = element("p", "section-kicker", "Zusammenführen");
    const title = element("h2", null, "Unterschiede prüfen");
    const summary = element("p", "muted");
    summary.textContent = `${pendingMergePlan.additions.length} neue Einträge werden automatisch übernommen. ${pendingMergePlan.conflicts.length} Einträge brauchen eine Entscheidung.`;
    headerCopy.append(kicker, title, summary);

    const actions = element("div", "merge-actions");
    actions.append(
      createButton("ghost-button", "Alle aktuellen behalten", () => chooseAll("current")),
      createButton("secondary-button", "Alle importierten übernehmen", () => chooseAll("incoming")),
      createButton("primary-button", "Zusammenführen", applyPendingMerge),
      createButton("ghost-button", "Abbrechen", () => cancelPendingMerge("Zusammenführung abgebrochen.")),
    );
    header.append(headerCopy, actions);
    mergePanel.append(header);

    if (pendingMergePlan.additions.length) {
      const additions = element("p", "merge-additions");
      additions.textContent = `Neue Einträge: ${pendingMergePlan.additions
        .slice(0, 8)
        .map((addition) => `${MODULE_MAP[addition.moduleKey].label}: ${addition.recordName}`)
        .join(", ")}${pendingMergePlan.additions.length > 8 ? " ..." : ""}`;
      mergePanel.append(additions);
    }

    const list = element("div", "merge-conflict-list");
    pendingMergePlan.conflicts.forEach((conflict) => {
      list.append(renderMergeConflict(conflict));
    });
    mergePanel.append(list);
  }

  function renderMergeConflict(conflict) {
    const card = element("article", "merge-conflict-card");

    const header = element("div", "merge-conflict-header");
    const titleBlock = document.createElement("div");
    const kicker = element("p", "record-kicker", MODULE_MAP[conflict.moduleKey].label);
    const title = element("h3", null, conflict.recordName);
    titleBlock.append(kicker, title);

    const choiceGroup = element("div", "merge-choice-group");
    choiceGroup.append(
      createMergeChoiceButton(conflict, "current", "Aktuelle Version behalten"),
      createMergeChoiceButton(conflict, "incoming", "Importierte Version übernehmen"),
    );

    header.append(titleBlock, choiceGroup);
    card.append(header);

    const fields = element("div", "merge-field-list");
    conflict.differences.forEach((difference) => {
      const row = element("div", "merge-field-row");

      const label = element("p", "merge-field-label", difference.label);

      row.append(label);
      for (const [title, value] of [["Aktuell", difference.currentValue], ["Importiert", difference.incomingValue]]) {
        const cell = element("div", "merge-field-value");
        cell.append(element("strong", null, title), element("span", null, formatMergeValue(value)));
        row.append(cell);
      }
      fields.append(row);
    });

    card.append(fields);
    return card;
  }

  function createMergeChoiceButton(conflict, choice, label) {
    return createButton(`tab-button${mergeChoices[conflict.id] === choice ? " active" : ""}`, label, () => {
      mergeChoices[conflict.id] = choice;
      renderMergePanel();
    });
  }
}

function showToast(message) {
  document.querySelector(".toast")?.remove();
  const toast = element("div", "toast", message);
  document.body.append(toast);

  window.setTimeout(() => {
    toast.remove();
  }, 2200);
}
