// Declarative registry for every user-facing setting. This is the single
// source the settings UI renders from: adding a key to defaultSettings.json
// automatically exposes it in the advanced "All settings" list (inferred
// control), and giving it an entry here upgrades it to a curated row with
// label, description, constraints and help notes.

export const SETTING_GROUPS = [
  {
    section: 'performance',
    title: 'Performance and search',
    collapsibleWhenAll: true,
    items: [
      {
        key: 'lowResourceMode',
        type: 'lowResourceMode',
        label: 'Low-resource mode',
        description:
          'Disable model autoload and lower cache and search limits. Previous preferences return when disabled.',
        activeNote: 'Low-resource caps are active; saved values may exceed them.',
      },
      {
        key: 'visualCacheEntries',
        type: 'number',
        label: 'Maximum visual cache entries (0 disables)',
        description: 'Rendered documents kept in memory for faster reopening.',
        min: 0,
        max: 256,
      },
      {
        key: 'visualCacheCharacters',
        type: 'number',
        label: 'Maximum visual cache characters',
        min: 0,
        max: 100_000_000,
      },
      {
        key: 'searchMaxResults',
        type: 'number',
        label: 'Maximum search results',
        min: 1,
        max: 1000,
      },
      {
        key: 'verboseLogging',
        type: 'checkbox',
        label: 'Verbose logging',
        description: 'Log detailed console output (development only).',
        devOnly: true,
      },
    ],
  },
  {
    section: 'fonts',
    title: 'Custom fonts',
    actions: 'fonts',
    items: [
      {
        key: 'fontFamily',
        type: 'fontFamily',
        label: 'Installed font family',
        placeholder: 'Georgia',
      },
    ],
    notes: ['Fonts apply to note text. Import only licensed fonts you trust.'],
  },
  {
    section: 'files',
    title: 'File names',
    items: [
      {
        key: 'hideFlowExtension',
        type: 'checkbox',
        label: 'Hide .flow file extension',
        description: 'Hide the suffix only; files keep their names.',
      },
    ],
  },
  {
    section: 'files',
    title: 'Links',
    items: [
      {
        key: 'autoRelink',
        type: 'checkbox',
        label: 'Update wiki links on rename',
        description: 'Update links when a file or folder is renamed.',
      },
    ],
  },
  {
    section: 'workspace',
    title: 'Workspace tabs',
    items: [
      {
        key: 'closeMissingTabs',
        type: 'checkbox',
        label: 'Close tabs when files disappear externally',
        notes: [
          'Files deleted in Tagline always close their tabs. Kept tabs show a notice until the file returns.',
        ],
      },
      {
        key: 'persistWorkspaceTabs',
        type: 'checkbox',
        label: 'Save workspace tabs',
        notes: ['Open tabs are not saved while disabled. Saved workspaces return when re-enabled.'],
      },
      {
        key: 'boostPinnedInSwitcher',
        type: 'checkbox',
        label: 'Boost pinned items in quick switcher',
        notes: ['Pinned notes and folders rank higher in quick switcher results.'],
      },
    ],
  },
  {
    section: 'history',
    title: 'Revision history',
    collapsibleWhenAll: true,
    items: [
      {
        key: 'historyRetention',
        type: 'number',
        label: 'Maximum saved revisions per document',
        description: 'Revisions older than this are pruned.',
        min: 1,
        max: 5000,
      },
      {
        key: 'canvasHistoryMode',
        type: 'select',
        label: 'Canvas history mode',
        options: [
          { value: 'complete', label: 'Complete (JSON and layout)' },
          { value: 'data', label: 'Data (shared latest layout)' },
        ],
        notes: [
          'Data history saves content only. Restoring uses the latest positions and sizes; moving nodes creates no revisions.',
          'Older revisions are removed after the next change. History is stored in .tagline/history in each vault.',
        ],
      },
    ],
  },
];

// Curated metadata for keys that are not rendered as standalone rows above.
const EXTRA_META = [
  { key: 'importedFont', type: 'checkbox', label: 'Imported custom font is active' },
  { key: 'safeMode', type: 'checkbox', label: 'Safe mode' },
  { key: 'disabledExtensions', type: 'checkbox', label: 'Disable extensions' },
  {
    key: 'updateCheckDelayMs',
    type: 'number',
    label: 'Update check delay (ms)',
    min: 0,
    max: 600000,
  },
  {
    key: 'updateCheckTimeoutMs',
    type: 'number',
    label: 'Update check timeout (ms)',
    min: 0,
    max: 600000,
  },
];

export const SETTING_META = Object.freeze(
  Object.fromEntries(
    [...SETTING_GROUPS.flatMap((group) => group.items), ...EXTRA_META].map((item) => [
      item.key,
      item,
    ])
  )
);

export const INTERNAL_FLAG_LABELS = Object.freeze({
  visualNoticeDismissed: 'Visual editor notice dismissed',
  hasSeenOnboarding: 'Has seen onboarding',
});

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
