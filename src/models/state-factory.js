import { MODULE_DEFINITIONS, normalizeSelectedModules } from "./module-definitions.js";
import { allowedModuleKeys } from "./package-kinds.js";

// New drafts created through the editor's own flows are terminology packages;
// the kind stays visible and changeable in the package settings.
const NEW_PACKAGE_KIND = "terminology";

export const OBJECT_FIELD_TYPES = new Set(["json", "validator-rule", "numeric-distribution-params", "selection-default-options"]);

export function createDefaultDocument(moduleKey, name = "custom.yaml") {
  return {
    id: `${moduleKey}-${Math.random().toString(36).slice(2, 10)}`,
    name,
  };
}

function emptyField({ type, options }) {
  if (["tags", "reference-tags", "json-list"].includes(type)) return [];
  if (OBJECT_FIELD_TYPES.has(type)) return {};
  if (type === "boolean") return false;
  return type === "select" ? options[0] : "";
}

export function createEmptyRecord(moduleDefinition) {
  return Object.fromEntries(moduleDefinition.fields.map((field) => [field.key, emptyField(field)]));
}

function createStateShell(name, description) {
  const bundle = {
    name,
    description,
    version: "0.1.0",
    medical_field: "gastroenterology",
    author: "",
    package_kind: NEW_PACKAGE_KIND,
    modules: normalizeSelectedModules(allowedModuleKeys(NEW_PACKAGE_KIND)),
  };
  const state = {
    bundle,
    sourceRootConfig: null,
    sourceModuleConfigs: {},
    opaqueFiles: {},
    documents: {},
    records: {},
  };

  MODULE_DEFINITIONS.forEach((moduleDefinition) => {
    state.documents[moduleDefinition.key] = [createDefaultDocument(moduleDefinition.key)];
    state.records[moduleDefinition.key] = [];
  });

  return state;
}

export function createEmptyState() {
  return createStateShell("terminologiepaket", "");
}

export function createDefaultState() {
  const state = createStateShell("beispiel_terminologie", "Gemeinsames Terminologiepaket für LX-kompatible YAML-Exporte.");

  function example(moduleKey, name, name_de, name_en, fields) {
    const _documentId = state.documents[moduleKey][0].id;
    state.records[moduleKey].push({ _documentId, name, name_de, name_en, ...fields });
  }

  example("lx_examinations", "colonoscopy", "Koloskopie", "Colonoscopy", {
    description: "Koloskopie-Untersuchung.",
    examination_types: [],
    findings: ["colon_polyp"],
    indications: ["colonoscopy_screening"],
  });
  example("lx_findings", "colon_polyp", "Kolonpolyp", "Colon polyp", {
    description: "Polyp",
    finding_types: [],
    classifications: ["colon_lesion_paris"],
    interventions: ["egd_stepwise_biopsy"],
    caused_by_interventions: [],
  });
  example("lx_indications", "colonoscopy_screening", "Vorsorgekoloskopie", "Screening colonoscopy", {
    description: "Indikation für eine Vorsorgeuntersuchung.",
    indication_types: [],
    classifications: [],
    interventions: [],
  });
  example("lx_interventions", "egd_stepwise_biopsy", "Schrittweise Biopsie", "Stepwise biopsy", {
    description: "",
    intervention_types: [],
  });
  example("lx_classifications", "colon_lesion_paris", "Formklassifikation Kolonläsion", "Colon Lesion Shape Classification", {
    classification_types: [],
    classification_choices: ["colon_lesion_paris_Is", "colon_lesion_paris_IIa"],
  });
  example("lx_classification_choices", "colon_lesion_paris_Is", "Sessil (Paris Is)", "Sessile (Paris Is)", {
    description: "",
    classification_choice_descriptors: [],
  });
  example("lx_classification_choices", "colon_lesion_paris_IIa", "Flach erhaben (Paris IIa)", "Slightly elevated (Paris IIa)", {
    classification_choice_descriptors: [],
  });

  function unit(name, abbreviation, name_de, name_en, description) {
    return { _documentId: state.documents.lx_units[0].id, name, abbreviation, name_de, name_en, description, unit_types: [] };
  }
  state.records.lx_units = [
    unit("minutes", "min", "Minuten", "Minutes", "Zeiteinheit für Dauerangaben und numerische Zeitwerte."),
    unit("millimeter", "mm", "Millimeter", "Millimeter", "Längeneinheit für Größenangaben wie Läsionsdurchmesser."),
  ];

  example("lx_descriptors", "minutes_numeric_value", "Minutenwert", "Minute value", {
    description: "Numerischer Wert in Minuten.",
    unit: "minutes",
    classification_choice_descriptor_type: "numeric",
    numeric_min: 0,
    numeric_max: 240,
    numeric_distribution: "uniform",
    numeric_distribution_params: { low: 0, high: 240 },
    text_max_length: "",
    default_value_str: "",
    default_value_num: 0,
    default_value_bool: false,
    selection_options: [],
    selection_multiple: false,
    selection_multiple_n_min: "",
    selection_multiple_n_max: "",
    selection_default_options: {},
  });

  return state;
}
