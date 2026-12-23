const VALIDATOR_OPERATOR_OPTIONS = ["exists", "missing", "condition"];
const VALIDATOR_PRECEDENCE_OPTIONS = ["required", "optional"];
const NUMERIC_DISTRIBUTION_OPTIONS = ["unknown", "uniform", "normal", "log_normal", "exponential"];

const VALIDATOR_LABELS = {
  examination_validators: "Untersuchungs-Validator",
  findings_validators: "Befund-Validator",
  classification_validators: "Klassifikations-Validator",
  intervention_validators: "Interventions-Validator",
  unit_validators: "Einheiten-Validator",
};
export const REPORT_TEMPLATE_VALIDATOR_FIELDS = Object.keys(VALIDATOR_LABELS);

function nameField(placeholder) {
  return { key: "name", label: "Name", type: "text", placeholder, required: true };
}

function localizedFields(german, english, description) {
  return [
    { key: "name_de", label: "Deutsche Bezeichnung", type: "text", placeholder: german },
    { key: "name_en", label: "Englische Bezeichnung", type: "text", placeholder: english },
    { key: "description", label: "Beschreibung", type: "textarea", placeholder: description },
  ];
}

function tags(key, label, placeholder, sourceModule) {
  return sourceModule
    ? { key, label, type: "tags", sourceModule, placeholder }
    : { key, label, type: "tags", placeholder };
}

function reference(key, label, required = true) {
  const field = { key, label, type: "reference", sourceModule: `lx_${key}s`, placeholder: `${label} auswählen` };
  if (required) field.required = true;
  return field;
}

function validatorFields(example, ...references) {
  const fields = [
    nameField(example),
    reference("finding", "Befund"),
    ...references,
    { key: "operator", label: "Prüfart", type: "select", options: VALIDATOR_OPERATOR_OPTIONS },
  ];
  if (references.length) {
    fields.push({ key: "precedence", label: "Priorität", type: "select", options: VALIDATOR_PRECEDENCE_OPTIONS });
  }
  fields.push({ key: "query", label: "Regel", type: "validator-rule" });
  return fields;
}

function matchingValidators(matchField, ...keys) {
  return keys.map((key) => ({
    key: `matching_${key}`,
    label: `Passende ${VALIDATOR_LABELS[key]}en`,
    type: "reference-tags",
    sourceModule: `lx_${key}`,
    matchField,
    computed: true,
    editorOnly: true,
  }));
}

function reportValidators(key) {
  return {
    key,
    label: `${VALIDATOR_LABELS[key]}en`,
    type: "reference-tags",
    sourceModule: `lx_${key}`,
    placeholder: `${VALIDATOR_LABELS[key]} auswählen`,
    editorOnly: true,
  };
}

export const MODULE_DEFINITIONS = [
  {
    key: "lx_examinations",
    label: "Untersuchungen",
    model: "examination",
    description: "Untersuchungstypen, die Befunde, Indikationen und Prozeduren verbinden.",
    dependsOn: ["lx_findings", "lx_interventions", "lx_indications"],
    fields: [
      nameField("colonoscopy"),
      ...localizedFields("Koloskopie", "Colonoscopy", "Koloskopie-Untersuchung."),
      tags("examination_types", "Untersuchungstypen", "endoscopic_procedure"),
      tags("findings", "Befunde", "colon_polyp", "lx_findings"),
      tags("indications", "Indikationen", "colonoscopy_screening", "lx_indications"),
    ],
  },
  {
    key: "lx_findings",
    label: "Befunde",
    model: "finding",
    description: "Terminologie-Befunde, die innerhalb einer Untersuchung auftreten können.",
    dependsOn: ["lx_classifications", "lx_interventions"],
    fields: [
      nameField("gastroscopy_polyp"),
      ...localizedFields("Polyp", "Polyp", "Polyp"),
      tags("finding_types", "Befundtypen", "observation"),
      tags("classifications", "Klassifikationen", "size_mm", "lx_classifications"),
      tags("interventions", "Interventionen", "endoscopy_hemoclip_generic", "lx_interventions"),
      tags("caused_by_interventions", "Verursachende Interventionen", "prior_polypectomy", "lx_interventions"),
      ...matchingValidators(
        "finding",
        "findings_validators",
        "classification_validators",
        "intervention_validators",
        "unit_validators",
      ),
    ],
  },
  {
    key: "lx_indications",
    label: "Indikationen",
    model: "indication",
    description: "Terminologie-Indikationen für Untersuchungen, Verlaufskontrollen und klinische Kontexte.",
    dependsOn: ["lx_classifications", "lx_interventions"],
    fields: [
      nameField("colonoscopy_screening"),
      ...localizedFields("Vorsorgekoloskopie", "Screening colonoscopy", "Optionale Beschreibung der Indikation."),
      tags("indication_types", "Indikationstypen", "screening"),
      tags("classifications", "Klassifikationen", "size_mm", "lx_classifications"),
      tags("interventions", "Interventionen", "endoscopy_hemoclip_generic", "lx_interventions"),
    ],
  },
  {
    key: "lx_interventions",
    label: "Interventionen",
    model: "intervention",
    description: "Verfügbare Maßnahmen oder Prozeduren, die mit Befunden verknüpft werden können.",
    dependsOn: [],
    fields: [
      nameField("egd_stepwise_biopsy"),
      ...localizedFields("Schrittweise Biopsie", "Stepwise biopsy", "Optionale Beschreibung der Intervention."),
      tags("intervention_types", "Interventionstypen", "therapeutic"),
      ...matchingValidators("intervention", "intervention_validators"),
    ],
  },
  {
    key: "lx_classifications",
    label: "Klassifikationen",
    model: "classification",
    description: "Strukturierte Dimensionen wie Morphologie oder Lokalisation mit erlaubten Auswahlwerten.",
    dependsOn: ["lx_classification_choices"],
    fields: [
      nameField("colon_lesion_paris"),
      ...localizedFields(
        "Formklassifikation Kolonläsion",
        "Colon Lesion Shape Classification",
        "Optionale Beschreibung der Klassifikation.",
      ),
      tags("classification_types", "Klassifikationstypen", "morphology"),
      tags(
        "classification_choices",
        "Klassifikations-Auswahlwerte",
        "colon_lesion_paris_Is",
        "lx_classification_choices",
      ),
      ...matchingValidators("classification", "classification_validators", "unit_validators"),
    ],
  },
  {
    key: "lx_classification_choices",
    label: "Klassifikation-Auswahlwerte",
    model: "classification_choice",
    description: "Atomare Werte, aus denen Klassifikationen aufgebaut werden.",
    dependsOn: ["lx_descriptors"],
    fields: [
      nameField("terminal_ileum"),
      ...localizedFields("Terminales Ileum", "Terminal ileum", "Optionale Hinweise zum Auswahlwert."),
      tags("classification_choice_descriptors", "Deskriptoren", "length_mm_descriptor", "lx_descriptors"),
    ],
  },
  {
    key: "lx_units",
    label: "Einheiten",
    model: "unit",
    description: "Wiederverwendbare Einheiten für numerische Angaben wie Laborwerte, Größen oder Zeitdauern.",
    dependsOn: [],
    fields: [
      nameField("millimeter"),
      { key: "abbreviation", label: "Abkürzung", type: "text", placeholder: "mm" },
      ...localizedFields("Millimeter", "Millimeter", "Einheit für Größen- oder Laborangaben."),
      tags("unit_types", "Einheitstypen", "length"),
      ...matchingValidators("unit", "unit_validators"),
    ],
  },
  {
    key: "lx_descriptors",
    label: "Deskriptoren",
    model: "classification_choice_descriptor",
    description: "Zusätzliche Deskriptordefinitionen wie numerische Einheiten oder Textwerte.",
    dependsOn: ["lx_units"],
    fields: [
      nameField("minutes_numeric_value"),
      ...localizedFields("Numerischer Minutenwert", "Numeric minute value", "Numerischer Wert in Minuten."),
      reference("unit", "Einheit", false),
      {
        key: "classification_choice_descriptor_type",
        label: "Deskriptortyp",
        type: "select",
        options: ["numeric", "text", "selection", "boolean"],
      },
      { key: "numeric_min", label: "Minimum", type: "number", placeholder: "0" },
      { key: "numeric_max", label: "Maximum", type: "number", placeholder: "100" },
      {
        key: "numeric_distribution",
        label: "Numerische Verteilung",
        type: "select",
        options: NUMERIC_DISTRIBUTION_OPTIONS,
      },
      { key: "numeric_distribution_params", label: "Verteilungsparameter", type: "numeric-distribution-params" },
      { key: "text_max_length", label: "Textlänge Maximum", type: "number", placeholder: "255" },
      { key: "default_value_str", label: "Standardwert Text", type: "text", placeholder: "normal" },
      { key: "default_value_num", label: "Standardwert Zahl", type: "number", placeholder: "0" },
      { key: "default_value_bool", label: "Standardwert Ja/Nein", type: "boolean" },
      tags("selection_options", "Auswahloptionen", "adenoma"),
      { key: "selection_multiple", label: "Mehrfachauswahl", type: "boolean" },
      { key: "selection_multiple_n_min", label: "Mehrfachauswahl Minimum", type: "number", placeholder: "1" },
      { key: "selection_multiple_n_max", label: "Mehrfachauswahl Maximum", type: "number", placeholder: "3" },
      { key: "selection_default_options", label: "Standardoptionen", type: "selection-default-options" },
    ],
  },
  {
    key: "lx_report_template_sections",
    label: "Berichtsabschnitte",
    model: "report_template_section",
    description: "Automatisch erzeugte Abschnitte für die in Berichten ausgewählten Befunde.",
    dependsOn: ["lx_findings"],
    hidden: true,
    fields: [
      nameField("colonoscopy_findings_section"),
      ...localizedFields("Befunde", "Findings", "Optionale Beschreibung des Berichtsabschnitts."),
      { key: "position", label: "Position", type: "number", placeholder: "10" },
      tags("types", "Abschnittstypen", "colonoscopy"),
      {
        key: "section_kind",
        label: "Art des Abschnitts",
        type: "select",
        options: ["findings", "patient_data", "history"],
      },
      tags("findings", "Berichtsbefunde", "colon_polyp_report", "lx_findings"),
      {
        key: "fields",
        label: "Felder für Patientendaten/Anamnese (JSON-Liste)",
        type: "json-list",
        placeholder: '[{"key":"age","label":"Alter","required":true,"source":"patient"}]',
      },
    ],
  },
  {
    key: "lx_findings_validators",
    label: "Befund-Validatoren",
    model: "findings_validator",
    description: "Regeln, die prüfen, ob ein Befund vorhanden ist oder weitere Angaben auslöst.",
    dependsOn: ["lx_findings", "lx_classifications"],
    fields: validatorFields("polyp_has_lst_if_large"),
  },
  {
    key: "lx_classification_validators",
    label: "Klassifikations-Validatoren",
    model: "classification_validator",
    description: "Regeln, die Klassifikationen für einen Befund verlangen oder bedingt prüfen.",
    dependsOn: ["lx_findings", "lx_classifications"],
    fields: validatorFields("polyp_requires_size", reference("classification", "Klassifikation")),
  },
  {
    key: "lx_intervention_validators",
    label: "Interventions-Validatoren",
    model: "intervention_validator",
    description: "Regeln, die Interventionen für einen Befund verlangen oder bedingt prüfen.",
    dependsOn: ["lx_findings", "lx_interventions"],
    fields: validatorFields("polyp_requires_resection", reference("intervention", "Intervention")),
  },
  {
    key: "lx_unit_validators",
    label: "Einheiten-Validatoren",
    model: "unit_validator",
    description: "Regeln, die Einheiten für numerische Klassifikationen verlangen oder prüfen.",
    dependsOn: ["lx_findings", "lx_classifications", "lx_units"],
    fields: validatorFields(
      "polyp_size_uses_mm",
      reference("classification", "Klassifikation"),
      reference("unit", "Einheit"),
    ),
  },
  {
    key: "lx_examination_validators",
    label: "Untersuchungs-Validatoren",
    model: "examination_validator",
    description: "Gruppiert Befund- und Untersuchungsregeln zu einer gemeinsam prüfbaren Regel.",
    dependsOn: ["lx_findings_validators"],
    fields: [
      nameField("colonoscopy_validator"),
      tags("finding_validators", "Befund-Validatoren", "polyp_has_lst_if_large", "lx_findings_validators"),
      tags(
        "examination_validators",
        "Weitere Untersuchungs-Validatoren",
        "base_colonoscopy_validator",
        "lx_examination_validators",
      ),
    ],
  },
  {
    key: "lx_report_templates",
    label: "Berichte",
    model: "report_template",
    description: "Berichte verbinden Untersuchung, Befunde und Validatoren.",
    dependsOn: [
      "lx_examinations",
      "lx_report_template_sections",
      ...REPORT_TEMPLATE_VALIDATOR_FIELDS.map((key) => `lx_${key}`),
    ],
    fields: [
      nameField("colonoscopy_template"),
      ...localizedFields("Koloskopie-Bericht", "Colonoscopy report", "Optionale Beschreibung der Berichtsvorlage."),
      reference("examination", "Untersuchung"),
      {
        key: "report_findings",
        label: "Befunde im Bericht",
        type: "reference-tags",
        sourceModule: "lx_findings",
        placeholder: "Befund auswählen",
        editorOnly: true,
      },
      tags("report_sections", "Weitere Berichtsabschnitte", "history_section", "lx_report_template_sections"),
      ...REPORT_TEMPLATE_VALIDATOR_FIELDS.map(reportValidators),
    ],
  },
];

export const MODULE_MAP = Object.fromEntries(MODULE_DEFINITIONS.map((moduleDefinition) => [moduleDefinition.key, moduleDefinition]));

export function getModuleDefinition(moduleKey) {
  return MODULE_MAP[moduleKey];
}

export function getModuleKeys() {
  return MODULE_DEFINITIONS.map((moduleDefinition) => moduleDefinition.key);
}

function collectRelated(moduleKey, seen, neighbors) {
  if (seen.has(moduleKey) || !MODULE_MAP[moduleKey]) return [];
  seen.add(moduleKey);
  return [moduleKey, ...neighbors(moduleKey).flatMap((key) => collectRelated(key, seen, neighbors))];
}

export function collectDependencies(moduleKey, seen = new Set()) {
  return collectRelated(moduleKey, seen, (key) => MODULE_MAP[key].dependsOn);
}

export function collectDependents(moduleKey, seen = new Set()) {
  return collectRelated(moduleKey, seen, (key) =>
    MODULE_DEFINITIONS.filter((module) => module.dependsOn.includes(key)).map((module) => module.key),
  );
}

export function normalizeSelectedModules(selectedModuleKeys = []) {
  const selected = new Set();
  for (const key of selectedModuleKeys) {
    if (!MODULE_MAP[key]?.hidden) collectDependencies(key, selected);
  }
  return getModuleKeys().filter((key) => selected.has(key));
}
