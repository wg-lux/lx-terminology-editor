import { collectDependencies, collectDependents, getModuleDefinition, getModuleKeys } from "./models/module-definitions.js";
import { createDefaultDocument, createDefaultState, createEmptyRecord, createEmptyState } from "./models/state-factory.js";
import { normalizeDocumentName, normalizeState } from "./models/validator.js";

function cloneState(value) {
  return JSON.parse(JSON.stringify(value));
}

function buildDefaultConditionQuery(draft, record) {
  const classification = record.classification || draft.records.lx_classifications?.[0]?.name || "classification";
  return {
    condition: {
      any: [{ classification, comparator: "eq", value: true }],
      then_requires: [{ kind: "classification", name: classification, required: true }],
    },
  };
}

export function createStore(initialState = createDefaultState()) {
  let state = normalizeState(initialState);
  const listeners = new Set();

  function emit() {
    listeners.forEach((listener) => listener(state));
  }

  function mutate(mutator, options = {}) {
    const draft = cloneState(state);
    mutator(draft);
    state = normalizeState(draft);
    if (options.emit !== false) {
      emit();
    }
  }

  function insertRecord(moduleKey, documentId, initialValues = {}) {
    mutate((draft) => {
      draft.records[moduleKey].push({
        ...createEmptyRecord(getModuleDefinition(moduleKey)),
        ...cloneState(initialValues),
        _documentId: documentId || draft.documents?.[moduleKey]?.[0]?.id || null,
      });
    });
  }

  return {
    getState() {
      return state;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    emit,

    replaceState(nextState) {
      state = normalizeState(nextState);
      emit();
    },

    reset() {
      state = createDefaultState();
      emit();
    },

    resetEmpty() {
      state = createEmptyState();
      emit();
    },

    setBundleField(fieldKey, value, options = {}) {
      mutate((draft) => {
        draft.bundle[fieldKey] = value;
      }, options);
    },

    toggleModule(moduleKey, isEnabled) {
      mutate((draft) => {
        const moduleKeys = new Set(draft.bundle.modules);
        if (isEnabled) {
          collectDependencies(moduleKey).forEach((dependencyKey) => moduleKeys.add(dependencyKey));
        } else {
          collectDependents(moduleKey).forEach((dependentKey) => moduleKeys.delete(dependentKey));
        }
        draft.bundle.modules = getModuleKeys().filter((key) => moduleKeys.has(key));
      });
    },

    addDocument(moduleKey, fileName) {
      mutate((draft) => {
        const normalizedName = normalizeDocumentName(fileName);
        if (!normalizedName) {
          return;
        }
        if (!Array.isArray(draft.documents[moduleKey])) {
          draft.documents[moduleKey] = [];
        }
        draft.documents[moduleKey].push(createDefaultDocument(moduleKey, normalizedName));
      });
    },

    renameDocument(moduleKey, documentId, fileName) {
      mutate((draft) => {
        const normalizedName = normalizeDocumentName(fileName);
        if (!normalizedName) {
          return;
        }
        const document = draft.documents[moduleKey]?.find((entry) => entry.id === documentId);
        if (document) {
          document.name = normalizedName;
        }
      });
    },

    removeDocument(moduleKey, documentId) {
      mutate((draft) => {
        const documents = draft.documents[moduleKey];
        if (!Array.isArray(documents) || documents.length <= 1) {
          return;
        }

        const removeIndex = documents.findIndex((entry) => entry.id === documentId);
        if (removeIndex === -1) {
          return;
        }

        const fallbackDocument = documents.find((entry) => entry.id !== documentId);
        if (!fallbackDocument) {
          return;
        }

        draft.records[moduleKey].forEach((record) => {
          if (record._documentId === documentId) {
            record._documentId = fallbackDocument.id;
          }
        });

        documents.splice(removeIndex, 1);
      });
    },

    addRecord(moduleKey, documentId) {
      insertRecord(moduleKey, documentId);
    },

    addRecordWithValues: insertRecord,

    duplicateRecord(moduleKey, recordIndex) {
      mutate((draft) => {
        const record = draft.records[moduleKey][recordIndex];
        if (!record) {
          return;
        }
        draft.records[moduleKey].splice(recordIndex + 1, 0, cloneState(record));
      });
    },

    removeRecord(moduleKey, recordIndex) {
      mutate((draft) => {
        draft.records[moduleKey].splice(recordIndex, 1);
      });
    },

    updateRecordField(moduleKey, recordIndex, fieldKey, value, options = {}) {
      mutate((draft) => {
        const record = draft.records[moduleKey][recordIndex];
        if (!record || !getModuleDefinition(moduleKey).fields.some((field) => field.key === fieldKey)) return;

        // mutate() normalizes all field types together before notifying listeners.
        record[fieldKey] = value;
        if (fieldKey === "operator") {
          if (value !== "condition" && record.query) {
            record.query = {};
          } else if (value === "condition" && !record.query?.condition) {
            record.query = buildDefaultConditionQuery(draft, record);
          }
        }
      }, options);
    },
  };
}
