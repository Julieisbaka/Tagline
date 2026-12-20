// Declarative registry for every user-facing setting. This is the single
// source the settings UI renders from: adding a key to defaultSettings.json
// automatically exposes it in the advanced "All settings" list (inferred
// control), and giving it an entry in settingsSchema.json upgrades it to a
// curated row with label, description, constraints and help notes.
import schema from './settingsSchema.json' with { type: 'json' };

export const SETTING_GROUPS = schema.settingGroups;
const EXTRA_META = schema.extraMeta;

export const SETTING_META = Object.freeze(
  Object.fromEntries(
    [...SETTING_GROUPS.flatMap((group) => group.items), ...EXTRA_META].map((item) => [
      item.key,
      item,
    ])
  )
);

export const INTERNAL_FLAG_LABELS = Object.freeze(schema.internalFlagLabels);

/**
 * Infer a control type from a default value's type.
 * @param {*} value - The default value from defaultSettings.json.
 * @returns {'checkbox'|'number'|'text'|'json'} The inferred control type.
 */
export function inferSettingType(value) {
  if (typeof value === 'boolean') {
    return 'checkbox';
  }
  if (typeof value === 'number') {
    return 'number';
  }
  if (typeof value === 'string') {
    return 'text';
  }
  return 'json';
}

/**
 * Resolve the definition to render for a settings key: curated metadata when
 * present, otherwise an inferred definition from the key's default value.
 * @param {string} key - The settings key.
 * @param {*} defaultValue - The key's default value.
 * @returns {object} The definition to render.
 */
export function settingDefinition(key, defaultValue) {
  return (
    SETTING_META[key] ?? { key, type: inferSettingType(defaultValue), label: key, defaultValue }
  );
}
