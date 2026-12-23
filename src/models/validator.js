import { MODULE_DEFINITIONS, MODULE_MAP, normalizeSelectedModules } from "./module-definitions.js";
import { normalizePackageKind, packageKindIssues } from "./package-kinds.js";
import { createDefaultDocument, createDefaultState, OBJECT_FIELD_TYPES } from "./state-factory.js";

export const RECORD_PASSTHROUGH_KEY = "_passthrough";
export const SELECT_OPTION_LABELS = {
  boolean: "Ja/Nein",
  condition: "Bedingung",
  exists: "muss vorhanden sein",
  exponential: "Exponentialverteilung",
  findings: "Befunde",
  history: "Anamnese",
  log_normal: "Log-Normalverteilung",
  missing: "muss fehlen",
  normal: "Normalverteilung",
  numeric: "Zahl",
  optional: "optional",
  patient_data: "Patientendaten",
  required: "erforderlich",
  selection: "Auswahl",
  text: "Text",
  uniform: "Gleichverteilung",
  unknown: "nicht festgelegt",
};

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clonePlainObject(value) {
  if (!isObject(value)) {
    return null;
  }
  return JSON.parse(JSON.stringify(value));
}

function normalizeOpaqueFiles(files) {
  if (!isObject(files)) return {};
  const isByte = (n) => Number.isInteger(n) && n >= 0 && n <= 255;
  return Object.fromEntries(Object.entries(files).flatMap(([path, value]) => {
    if (typeof value === "string") return [[path, value]];
    return Array.isArray(value) && value.every(isByte) ? [[path, [...value]]] : [];
  }));
}

function formatSelectOptions(options) {
  return options.map((option) => SELECT_OPTION_LABELS[option] || option).join(", ");
}

export function pruneEmpty(value) {
  if (Array.isArray(value)) {
    return value
      .map((item) => pruneEmpty(item))
      .filter((item) => item !== undefined && item !== null && !(Array.isArray(item) && item.length === 0));
  }

  if (value && typeof value === "object") {
    const result = {};
    Object.entries(value).forEach(([key, entry]) => {
      const cleaned = pruneEmpty(entry);
      if (cleaned == null || cleaned === "") return;
      if (Array.isArray(cleaned) && !cleaned.length) return;
      if (isObject(cleaned) && !Object.keys(cleaned).length) return;
      result[key] = cleaned;
    });
    return result;
  }

  return value;
}

export function splitList(value) {
  return String(value || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function parseNumber(value) {
  if (value === "" || value === null || value === undefined) {
    return "";
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : "";
}

function parseJson(value, accepts, fallback) {
  if (accepts(value)) return value;
  if (value == null || value === "") return fallback;
  try {
    const parsed = JSON.parse(String(value));
    return accepts(parsed) ? parsed : fallback;
  } catch (_error) {
    return fallback;
  }
}

export function parseJsonObject(value) {
  return parseJson(value, isObject, {});
}

export function parseJsonList(value) {
  return parseJson(value, Array.isArray, []);
}

export function bundleTextFields(source, defaults = {}) {
  const keys = ["name", "description", "version", "author", "medical_field"];
  return Object.fromEntries(keys.map((key) => [key, typeof source[key] === "string" ? source[key] : defaults[key] ?? ""]));
}

export function normalizeBundle(bundle = {}) {
  const fallback = createDefaultState().bundle;
  if (typeof bundle.medicalField === "string") fallback.medical_field = bundle.medicalField;
  return {
    ...bundleTextFields(bundle, fallback),
    // Never fall back to the default kind: drafts without a kind stay unclassified.
    package_kind: normalizePackageKind(bundle.package_kind),
    modules: normalizeSelectedModules(Array.isArray(bundle.modules) ? bundle.modules : fallback.modules),
  };
}

function normalizeField({ type, options }, value) {
  if (type === "tags" || type === "reference-tags") {
    return Array.isArray(value) ? value.filter(Boolean) : splitList(value);
  }
  if (type === "number") return parseNumber(value);
  if (type === "boolean") return value === true || value === "true";
  if (OBJECT_FIELD_TYPES.has(type)) return parseJsonObject(value);
  if (type === "json-list") return parseJsonList(value);
  if (type === "select") return options.includes(value) ? value : options[0];
  return typeof value === "string" ? value : "";
}

export function normalizeRecord(moduleDefinition, candidateRecord = {}) {
  const record = Object.fromEntries(moduleDefinition.fields.map((field) =>
    [field.key, normalizeField(field, candidateRecord[field.key])],
  ));

  const passthrough = {};
  for (const [key, value] of Object.entries(candidateRecord)) {
    if (Object.hasOwn(record, key) || key === "model" || key === "_documentId" || key === RECORD_PASSTHROUGH_KEY) continue;
    passthrough[key] = value;
  }
  const extra = candidateRecord[RECORD_PASSTHROUGH_KEY];
  if (extra && typeof extra === "object") Object.assign(passthrough, extra);
  if (Object.keys(passthrough).length) record[RECORD_PASSTHROUGH_KEY] = passthrough;
  return record;
}

export function normalizeDocumentName(value) {
  const baseName = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (!baseName) {
    return "";
  }

  return baseName.endsWith(".yaml") ? baseName : `${baseName}.yaml`;
}

export function normalizeDocument(moduleKey, candidateDocument = {}, fallbackIndex = 0) {
  const defaultDocument = createDefaultDocument(moduleKey);
  const normalizedName = normalizeDocumentName(candidateDocument.name || defaultDocument.name) || `document-${fallbackIndex + 1}.yaml`;
  return {
    id: typeof candidateDocument.id === "string" ? candidateDocument.id : defaultDocument.id,
    name: normalizedName,
  };
}

export function normalizeState(candidateState = {}) {
  const fallbackState = createDefaultState();
  const normalizedState = {
    bundle: normalizeBundle(candidateState.bundle),
    sourceRootConfig: clonePlainObject(candidateState.sourceRootConfig),
    sourceModuleConfigs: {},
    opaqueFiles: normalizeOpaqueFiles(candidateState.opaqueFiles),
    documents: {},
    records: {},
  };

  if (isObject(candidateState.sourceModuleConfigs)) {
    Object.entries(candidateState.sourceModuleConfigs).forEach(([moduleKey, config]) => {
      const clonedConfig = clonePlainObject(config);
      if (MODULE_MAP[moduleKey] && clonedConfig) {
        normalizedState.sourceModuleConfigs[moduleKey] = clonedConfig;
      }
    });
  }

  for (const module of MODULE_DEFINITIONS) {
    const key = module.key;
    const documents = candidateState.documents?.[key];
    const valid = Array.isArray(documents) && documents.length
      ? documents.map((document, index) => normalizeDocument(key, document, index))
      : fallbackState.documents[key];
    normalizedState.documents[key] = valid;

    const ids = new Set(valid.map(({ id }) => id));
    const records = candidateState.records?.[key];
    normalizedState.records[key] = Array.isArray(records)
      ? records.map((record) => ({
          ...normalizeRecord(module, record),
          _documentId: ids.has(record?._documentId) ? record._documentId : valid[0].id,
        }))
      : fallbackState.records[key];
  }

  return normalizedState;
}

export function validateRecord(moduleDefinition, record) {
  const errors = [];

  for (const { key, label, type, required, options } of moduleDefinition.fields) {
    const value = record[key];
    if (required) {
      const list = type === "tags" || type === "reference-tags";
      const missing = list ? !Array.isArray(value) || !value.length : !String(value || "").trim();
      if (missing) errors.push(`${label} ist erforderlich.`);
    }
    if (type === "select" && value && !options.includes(value)) {
      errors.push(`${label} muss einer der folgenden Werte sein: ${formatSelectOptions(options)}.`);
    }
    if (OBJECT_FIELD_TYPES.has(type) && value && !isObject(value)) {
      const objectLabel = type === "json" ? "JSON-Objekt" : "eine strukturierte Eingabe";
      errors.push(`${label} muss ${objectLabel} sein.`);
    }
    if (type === "json-list" && value && !Array.isArray(value)) {
      errors.push(`${label} muss eine JSON-Liste sein.`);
    }
  }

  return errors;
}

export function validateBundle(state) {
  const normalizedState = normalizeState(state);
  const bundleErrors = [];
  const bundleFieldErrors = {};
  const moduleErrors = {};
  let totalErrors = 0;

  for (const [field, label] of [["name", "Paketname"], ["version", "Version"], ["medical_field", "Fachbereich"]]) {
    if (!normalizedState.bundle[field].trim()) {
      const message = `${label} ist erforderlich.`;
      bundleErrors.push(message);
      bundleFieldErrors[field] = [message];
    }
  }

  const kindIssues = packageKindIssues(normalizedState.bundle);
  if (kindIssues.length) {
    bundleErrors.push(...kindIssues);
    bundleFieldErrors.package_kind = kindIssues;
  }

  normalizedState.bundle.modules.forEach((moduleKey) => {
    const moduleDefinition = MODULE_MAP[moduleKey];
    moduleErrors[moduleKey] = normalizedState.records[moduleKey].map((record) => validateRecord(moduleDefinition, record));
    totalErrors += moduleErrors[moduleKey].reduce((sum, recordErrors) => sum + recordErrors.length, 0);
  });

  totalErrors += bundleErrors.length;

  return {
    bundleErrors,
    bundleFieldErrors,
    moduleErrors,
    totalErrors,
  };
}

/**
 * Flatten a validateBundle() result into navigable issues in editor order:
 * package settings first, then records by selected module and record index.
 * Record issues carry moduleKey/recordIndex so the UI can jump to the record;
 * `editable` is false for generated (hidden) modules that have no record card.
 */
export function listValidationIssues(state, validation) {
  const issues = validation.bundleErrors.map((message) => ({
    scope: "bundle",
    moduleKey: null,
    recordIndex: null,
    editable: true,
    title: "Paket-Einstellungen",
    message,
  }));

  Object.entries(validation.moduleErrors).forEach(([moduleKey, recordErrorLists]) => {
    const moduleDefinition = MODULE_MAP[moduleKey];
    recordErrorLists.forEach((recordErrors, recordIndex) => {
      const record = state.records?.[moduleKey]?.[recordIndex] || {};
      const recordName = String(record.name || "").trim() || `Eintrag ${recordIndex + 1}`;
      recordErrors.forEach((message) => {
        issues.push({
          scope: "record",
          moduleKey,
          recordIndex,
          editable: !moduleDefinition?.hidden,
          title: `${moduleDefinition?.label || moduleKey} / ${recordName}`,
          message,
        });
      });
    });
  });

  return issues;
}
