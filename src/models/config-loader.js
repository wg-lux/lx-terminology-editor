import { stringify } from "../vendor/yaml/index.js";
import { MODULE_MAP, REPORT_TEMPLATE_VALIDATOR_FIELDS } from "./module-definitions.js";
import { PACKAGE_MANIFEST_PATH, assertPackageKindReady, isModuleAllowedForKind, buildPackageManifest, isPackageKind, serializePackageManifest } from "./package-kinds.js";
import { RECORD_PASSTHROUGH_KEY, isObject, pruneEmpty } from "./validator.js";
import { stringifyYaml } from "../utils/yaml-helper.js";

const REPORT_TEMPLATE_MODULE_KEY = "lx_report_templates";
const REPORT_SECTION_MODULE_KEY = "lx_report_template_sections";

function normalizeBundleIdentity(value, fallback) {
  return (
    String(value || "")
      .trim()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9._-]+/gi, "_")
      .replace(/^[_-]+|[_-]+$/g, "") || fallback
  );
}

function mergeUnique(values = []) {
  return [...new Set(values.filter(Boolean))];
}

export function listValue(value) {
  return (Array.isArray(value) ? value : [value]).filter(Boolean);
}

export function getGeneratedReportSectionName(record) {
  return `${normalizeBundleIdentity(record?.name, "bericht")}_befunde`;
}

function buildGeneratedReportSections(state) {
  return (state.records?.[REPORT_TEMPLATE_MODULE_KEY] || [])
    .filter((record) => Array.isArray(record.report_findings) && record.report_findings.length && record.name)
    .map((record, index) => ({
      model: "report_template_section",
      name: getGeneratedReportSectionName(record),
      name_de: `${record.name_de || record.name} Befunde`,
      name_en: `${record.name_en || record.name} Findings`,
      description: "Automatisch aus den im Bericht ausgewählten Befunden erzeugt.",
      position: (index + 1) * 10,
      types: [],
      section_kind: "findings",
      findings: listValue(record.report_findings),
      fields: [],
    }));
}

function exportRecord(module, record) {
  const extra = record[RECORD_PASSTHROUGH_KEY];
  const passthrough = typeof extra === "object" ? { ...extra } : {};
  const data = { ...record };
  for (const field of module.fields) {
    if (field.editorOnly) delete data[field.key];
  }
  if (module.key === REPORT_TEMPLATE_MODULE_KEY) {
    if (Array.isArray(record.report_findings) && record.report_findings.length) {
      data.report_sections = mergeUnique([getGeneratedReportSectionName(record), ...listValue(data.report_sections)]);
    }
    const validators = extra?.validators;
    const fallback = isObject(validators) ? validators : {};
    delete passthrough.validators;
    data.validators = {};
    for (const key of REPORT_TEMPLATE_VALIDATOR_FIELDS) {
      data.validators[key] = mergeUnique([...listValue(fallback[key]), ...listValue(record[key])]);
    }
  }
  const result = { model: module.model, ...data, ...passthrough };
  delete result._documentId;
  delete result[RECORD_PASSTHROUGH_KEY];
  return pruneEmpty(result);
}

function mergeSelectedModules(originalModules, selectedModules) {
  const selected = new Set(selectedModules);
  const merged = listValue(originalModules).filter((key) => !MODULE_MAP[key] || selected.has(key));
  for (const key of selectedModules) {
    if (!merged.includes(key)) merged.push(key);
  }
  return merged;
}

export function buildRootConfig(bundle, sourceConfig = null) {
  if (isObject(sourceConfig)) {
    const result = JSON.parse(JSON.stringify(sourceConfig));
    result.name = String(bundle.name || "").trim();
    result.version = String(bundle.version || "").trim();
    if (isPackageKind(bundle.package_kind)) {
      result.package_kind = bundle.package_kind;
    } else {
      delete result.package_kind;
    }
    if (bundle.description || Object.hasOwn(sourceConfig, "description")) {
      result.description = bundle.description;
    }
    if (bundle.medical_field || Object.hasOwn(sourceConfig, "medical_field")) {
      result.medical_field = String(bundle.medical_field || "").trim();
    }
    const mergedModules = mergeSelectedModules(sourceConfig.modules, bundle.modules);
    if (mergedModules.length || Object.hasOwn(sourceConfig, "modules")) {
      result.modules = mergedModules;
    }
    if (bundle.author || Object.hasOwn(sourceConfig, "author")) {
      result.author = bundle.author;
    }
    return result;
  }

  return pruneEmpty({
    name: normalizeBundleIdentity(bundle.name, "terminologiepaket"),
    description: bundle.description,
    version: normalizeBundleIdentity(bundle.version, "0.1.0"),
    package_kind: isPackageKind(bundle.package_kind) ? bundle.package_kind : undefined,
    medical_field: normalizeBundleIdentity(bundle.medical_field, "gastroenterology"),
    author: bundle.author,
    modules: bundle.modules,
  });
}

export function buildModuleConfig(moduleDefinition, sourceConfig = null) {
  if (isObject(sourceConfig)) {
    return JSON.parse(JSON.stringify(sourceConfig));
  }
  return pruneEmpty({
    name: moduleDefinition.key,
    description: "",
    version: "0.1.0",
    modules: [],
    depends_on: moduleDefinition.dependsOn,
    data: {
      dirs: ["./data"],
    },
  });
}

export function moduleDocuments(state, moduleKey) {
  const documents = state.documents?.[moduleKey];
  return documents?.length ? documents : [{ id: `${moduleKey}-fallback`, name: "custom.yaml" }];
}

export function buildFileObjects(state) {
  const fileObjects = {
    "config.yaml": buildRootConfig(state.bundle, state.sourceRootConfig),
  };
  const generatedReportSections = buildGeneratedReportSections(state);
  const generatedReportSectionNames = new Set(generatedReportSections.map((section) => section.name));

  state.bundle.modules.forEach((moduleKey) => {
    const moduleDefinition = MODULE_MAP[moduleKey];
    fileObjects[`${moduleKey}/config.yaml`] = buildModuleConfig(
      moduleDefinition,
      state.sourceModuleConfigs?.[moduleKey],
    );
    const documents = moduleDocuments(state, moduleKey);
    documents.forEach((document) => {
      fileObjects[`${moduleKey}/data/${document.name}`] = state.records[moduleKey]
        .filter((record) => record._documentId === document.id)
        .filter((record) => moduleKey !== REPORT_SECTION_MODULE_KEY || !generatedReportSectionNames.has(record.name))
        .map((record) => exportRecord(moduleDefinition, record));
    });
  });

  if (state.bundle.modules.includes(REPORT_SECTION_MODULE_KEY) && generatedReportSections.length) {
    fileObjects[`${REPORT_SECTION_MODULE_KEY}/data/generated.yaml`] = generatedReportSections;
  }

  return fileObjects;
}

// A study references the source package. Never copy its clinical records into the draft.
export function studyOptions(state, examination) {
  const { bundle, records } = state;
  const source = buildRootConfig(bundle, state.sourceRootConfig);
  const supported = ["terminology", "report_templates"].includes(source.package_kind);
  const selected = (key) => supported && bundle.modules.includes(key)
    ? records[key].filter((record) => record.name?.trim()) : [];
  const examinations = selected("lx_examinations");
  const linked = new Set(listValue(examinations.find((item) => item.name === examination)?.findings));
  const findings = selected("lx_findings").filter((item) => linked.has(item.name));
  return { source, examinations, findings };
}

export function buildStudyDraft(state, { study, name_de, version, examination, finding, sourceTree }) {
  const { source, examinations, findings } = studyOptions(state, examination);
  if (!name_de?.trim()) throw new Error("Deutschen Studientitel angeben.");
  if (!/^[a-z][a-z0-9_]{0,254}$/.test(study) || study === source.name || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("Eigene Studienkennung und Version im Format 1.0.0 angeben.");
  }
  if (!examinations.some((item) => item.name === examination) ||
      (finding && !findings.some((item) => item.name === finding))) {
    throw new Error("Untersuchung und Befund aus dem aktuellen Paket wählen.");
  }
  const config = {
    name: study, version, package_kind: "study",
    depends_on: [source.name], data: { files: ["data/preset.yml"] },
  };
  const criterion = (kind, name) => ({ name: kind, concepts: [{ kind, name }] });
  const study_metadata = {
    terminology_requirements: [{ module: source.name, version: source.version }],
    inclusion_criteria: [criterion("examination", examination)],
  };
  if (finding) study_metadata.inclusion_criteria.push(criterion("finding", finding));
  return draftFiles(config, {
    "data/preset.yml": [{ model: "study_preset", name: study, name_de: name_de.trim(), study_metadata }],
  }, sourceTree);
}

export function draftFiles(config, documents, sourceTree) {
  // Quote identifiers, including YAML 1.1 scalars such as "yes" and "on".
  const entries = Object.fromEntries(Object.entries({ "config.yaml": config, ...documents }).map(
    ([path, value]) => [path, stringify(value, { defaultStringType: "QUOTE_DOUBLE", defaultKeyType: "PLAIN" })],
  ));
  entries[PACKAGE_MANIFEST_PATH] = serializePackageManifest(buildPackageManifest(config));
  return sourceTree ? placeSources(config, entries) : entries;
}

export function buildSerializedFileMap(state, fileObjects = buildFileObjects(state)) {
  const opaqueEntries = Object.entries(state.opaqueFiles || {}).map(([path, content]) => [
    path,
    Array.isArray(content) ? Uint8Array.from(content) : content,
  ]);
  const serialized = Object.fromEntries(opaqueEntries);
  // The package manifest is always derived from the generated root config; a
  // copy carried over from an opened ZIP is never re-emitted.
  delete serialized[PACKAGE_MANIFEST_PATH];
  Object.entries(fileObjects).forEach(([path, value]) => {
    serialized[path] = stringifyYaml(value);
  });
  const manifest = buildPackageManifest(fileObjects["config.yaml"]);
  if (manifest) {
    serialized[PACKAGE_MANIFEST_PATH] = serializePackageManifest(manifest);
  }
  return serialized;
}

// A source tree can contain multiple sibling packages. Transport ZIPs still
// need a single config.yaml at the root and their dependencies inside it.
const SOURCE_FOLDERS = {
  terminology: "terminology", report_templates: "report_templates",
  application_data: "reference_data", study: "studies",
};

function placeSources(root, entries, owners = new Map()) {
  const tree = {};
  for (const [path, content] of Object.entries(entries)) {
    const parts = path.split("/");
    if (parts.some((part) => !part || part === "." || part === ".." || /[\\:\0]/.test(part))) {
      throw new Error(`Ungültiger Dateipfad: ${path}`);
    }
    const base = owners.get(parts[0]) || `${SOURCE_FOLDERS[root.package_kind]}/${root.name}`;
    tree[`${base}/${path}`] = content;
  }
  return tree;
}

export function buildSourceTree(state) {
  assertPackageKindReady(state.bundle);
  const files = buildFileObjects(state);
  const root = files["config.yaml"];
  const modules = state.bundle.modules;
  if (!/^[a-z0-9_][a-z0-9_.-]*$/i.test(root.name) || modules.includes(root.name)) {
    throw new Error("Eindeutigen Paketnamen ohne Pfad angeben.");
  }
  const owners = new Map();
  for (const key of modules) {
    const kind = isModuleAllowedForKind("terminology", key) ? "terminology" : "report_templates";
    const declared = files[`${key}/config.yaml`].package_kind;
    if (declared && declared !== kind) throw new Error(`Widersprüchliche Paketart für ${key}.`);
    owners.set(key, SOURCE_FOLDERS[kind]);
  }
  if (root.package_kind === "report_templates") {
    const concepts = modules.filter((key) => owners.get(key) === "terminology");
    root.modules = (root.modules || []).filter((key) => !concepts.includes(key));
    root.depends_on = mergeUnique([...listValue(root.depends_on), ...concepts]);
  }
  return placeSources(root, buildSerializedFileMap(state, files), owners);
}

export function buildPreviewGroups(state) {
  function configFile(prefix, kind) {
    return { path: `${prefix}config.yaml`, label: "config.yaml", kind };
  }
  return [
    {
      key: "root",
      label: "Basis",
      description: "Zentrale Paketkonfiguration",
      files: [configFile("", "root-config")],
    },
    ...state.bundle.modules.map((key) => ({
      key,
      label: MODULE_MAP[key].label,
      description: key,
      files: [
        configFile(`${key}/`, "module-config"),
        ...moduleDocuments(state, key).map(({ name, id }) => ({
          path: `${key}/data/${name}`,
          label: name,
          kind: "module-data",
          emphasis: name === "custom.yaml" ? "low" : "high",
          documentId: id,
        })),
      ],
    })),
  ];
}

export function parseConfigYaml(sourceText) {
  const root = {};
  const stack = [{ indent: -1, value: root }];

  for (const line of sourceText.split("\n")) {
    const raw = line.replace(/\t/g, "  ");
    const text = raw.trim();
    if (!text || text.startsWith("#")) continue;
    const indent = raw.match(/^ */)[0].length;
    while (stack.length > 1 && indent <= stack.at(-1).indent) stack.pop();
    const parent = stack.at(-1).value;

    if (text.startsWith("- ")) {
      if (Array.isArray(parent)) parent.push(parseScalar(text.slice(2)));
      continue;
    }
    const separator = text.indexOf(":");
    if (separator === -1) continue;
    const key = text.slice(0, separator).trim();
    const value = text.slice(separator + 1).trim();
    if (value) {
      parent[key] = parseScalar(value);
    } else {
      const child = ["modules", "depends_on", "dirs"].includes(key) ? [] : {};
      parent[key] = child;
      stack.push({ indent, value: child });
    }
  }

  return root;
}

export function loadBundleFromConfig(configInput) {
  const configObject = typeof configInput === "string" ? parseConfigYaml(configInput) : configInput;
  return pruneEmpty({
    name: configObject?.name || "",
    description: configObject?.description || "",
    version: configObject?.version || "",
    modules: Array.isArray(configObject?.modules) ? configObject.modules : [],
  });
}

function parseScalar(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  if (value === "true" || value === "false") return value === "true";
  const number = Number(value);
  return value !== "" && !Number.isNaN(number) ? number : value;
}
