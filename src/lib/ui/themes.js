import { getRuntimeLimits } from '../../../electron/customization.mjs';
import {
  validateSettingDefinitions,
  validateSettingValue,
} from '../../../electron/extensionSettings.mjs';
import dark from '../../themes/dark.json' with { type: 'json' };
import light from '../../themes/light.json' with { type: 'json' };

/**
 * The built-in dark and light theme definitions.
 * @type {object[]}
 */
export const BUILTIN_THEMES = [dark, light];
/**
 * CSS color tokens that custom themes may override.
 * @type {string[]}
 */
export const COLOR_TOKENS = Object.freeze(Object.keys(dark.colors));

/**
 * Canonical WCAG 2.2 AA foreground/background and UI boundary contrast pairings
 * evaluated automatically for every theme in `checkThemeContrast`.
 * @type {ReadonlyArray<{id: string, fg: string, bg: string, minRatio: number}>}
 */
export const CANONICAL_PAIRINGS = Object.freeze(
  [
    { id: 'body', fg: 'text', bg: 'bg', minRatio: 4.5 },
    { id: 'muted', fg: 'text-muted', bg: 'bg', minRatio: 4.5 },
    { id: 'muted-hover', fg: 'text-muted', bg: 'bg-hover', minRatio: 4.5 },
    { id: 'faint-secondary', fg: 'text-faint', bg: 'bg-secondary', minRatio: 4.5 },
    { id: 'accent-control', fg: 'accent-text', bg: 'accent', minRatio: 4.5 },
    { id: 'accent-dim', fg: 'accent', bg: 'accent-dim', minRatio: 4.5 },
    { id: 'primary-button', fg: 'button-primary-text', bg: 'button-primary-bg', minRatio: 4.5 },
    { id: 'highlight', fg: 'highlight-text', bg: 'highlight-bg', minRatio: 4.5 },
    { id: 'input-placeholder', fg: 'input-placeholder', bg: 'input-bg', minRatio: 4.5 },
    { id: 'link', fg: 'link', bg: 'bg', minRatio: 4.5 },
    { id: 'focus-ring', fg: 'focus-ring', bg: 'bg', minRatio: 3 },
    { id: 'border', fg: 'border', bg: 'bg', minRatio: 3 },
    { id: 'input-border', fg: 'input-border', bg: 'input-bg', minRatio: 3 },
    { id: 'button-border', fg: 'button-border', bg: 'button-bg', minRatio: 3 },
  ].map((pairing) => Object.freeze(pairing))
);

/**
 * Validate and copy custom CSS variables against runtime size and value limits.
 * @param {object} [value] - The object containing CSS custom properties to validate.
 * @param {object} [limits] - The runtime limits to enforce on the CSS variables.
 * @returns {object} - A validated copy of the CSS custom properties.
 */
function validateVariables(value = {}, limits = getRuntimeLimits()) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length > limits.themeVariables
  ) {
    throw new Error(
      `Theme variables must be an object with at most ${limits.themeVariables} CSS custom properties.`
    );
  }
  for (const [key, text] of Object.entries(value)) {
    if (
      !/^[a-z][a-z0-9-]{0,99}$/.test(key) ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > limits.themeValueLength ||
      /[;{}\0\\]|url\s*\(|@import/i.test(text) ||
      text.includes('/*') ||
      text.includes('*/')
    ) {
      throw new Error(
        `Invalid theme variable: ${key}. Use a property name without -- and a CSS value without URLs or declarations.`
      );
    }
  }
  return { ...value };
}

/**
 * Validate optional theme attribution and accessibility metadata.
 * @param {object} [metadata] - The metadata object containing theme attribution and accessibility information.
 * @returns {object} - A validated copy of the theme metadata.
 */
function validateMetadata(metadata = {}) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('Theme metadata must be an object.');
  }
  const { author, description, license, tags = [], accessibility = {} } = metadata;
  if (
    Object.keys(metadata).some(
      (key) => !['author', 'description', 'license', 'tags', 'accessibility'].includes(key)
    ) ||
    [author, description, license].some(
      (value) => value !== undefined && (typeof value !== 'string' || value.length > 500)
    ) ||
    !Array.isArray(tags) ||
    tags.length > 20 ||
    tags.some((tag) => typeof tag !== 'string' || !tag.trim() || tag.length > 40)
  ) {
    throw new Error('Invalid theme metadata fields.');
  }
  if (
    !accessibility ||
    typeof accessibility !== 'object' ||
    Array.isArray(accessibility) ||
    Object.keys(accessibility).some(
      (key) => !['contrast', 'colorVision', 'reducedMotion', 'notes'].includes(key)
    ) ||
    (accessibility.contrast !== undefined &&
      !['standard', 'high'].includes(accessibility.contrast)) ||
    (accessibility.reducedMotion !== undefined &&
      typeof accessibility.reducedMotion !== 'boolean') ||
    (accessibility.notes !== undefined &&
      (typeof accessibility.notes !== 'string' || accessibility.notes.length > 1000)) ||
    (accessibility.colorVision !== undefined &&
      (!Array.isArray(accessibility.colorVision) ||
        accessibility.colorVision.length > 4 ||
        accessibility.colorVision.some(
          (value) => !['protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia'].includes(value)
        )))
  ) {
    throw new Error('Invalid theme accessibility metadata.');
  }
  return { ...metadata, tags: [...tags], accessibility: { ...accessibility } };
}

/**
 * Validate setting definitions and ensure each targets a declared theme variable.
 * @param {object[]} [definitions] - The array of setting definitions to validate.
 * @param {object} theme - The theme object containing declared CSS custom properties.
 * @param {object} limits - The runtime limits to enforce on the setting definitions.
 * @returns {object[]} - A validated copy of the setting definitions.
 */
function validateThemeSettings(definitions = [], theme, limits) {
  if (!Array.isArray(definitions) || definitions.length > limits.extensionSettings) {
    throw new Error(`Theme settings must be a list of at most ${limits.extensionSettings}.`);
  }
  const targets = new Set();
  const ids = new Set();
  return definitions.map((definition) => {
    if (!definition || typeof definition !== 'object') {
      throw new Error('Invalid theme setting.');
    }
    const { variable, unit, ...setting } = definition;
    if (
      typeof variable !== 'string' ||
      targets.has(variable) ||
      ids.has(setting.id) ||
      !(COLOR_TOKENS.includes(variable) || Object.hasOwn(theme.variables, variable)) ||
      (unit !== undefined &&
        (setting.type !== 'number' || !['px', 'em', 'rem', '%', ''].includes(unit)))
    ) {
      throw new Error('Theme settings need unique declared CSS variables and valid numeric units.');
    }
    targets.add(variable);
    ids.add(setting.id);
    const color = COLOR_TOKENS.includes(variable);
    if (
      color &&
      (setting.type !== 'string' || !/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(setting.default))
    ) {
      throw new Error('Theme color settings require a string with a hex color default.');
    }
    if (!color && !['string', 'number'].includes(setting.type)) {
      throw new Error('Theme variables require string or number settings.');
    }
    const [validated] = validateSettingDefinitions([setting], limits);
    return { ...validated, variable, ...(unit !== undefined ? { unit } : {}) };
  });
}

/**
 * Validate optional contrast pairings against declared color tokens and runtime limits.
 * @param {*} [value] - The array of { id, fg, bg, minRatio? } pairing definitions to validate.
 * @param {object} [limits] - The runtime limits to enforce on the pairing count.
 * @returns {object[]} - A validated copy of the pairing definitions.
 */
function validateThemePairings(value = [], limits = getRuntimeLimits()) {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.length > limits.themePairings) {
    throw new Error(
      `Theme pairings must be a list of at most ${limits.themePairings} { id, fg, bg } objects.`
    );
  }
  const ids = new Set();
  return value.map((pairing) => {
    if (
      !pairing ||
      typeof pairing !== 'object' ||
      Array.isArray(pairing) ||
      typeof pairing.id !== 'string' ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(pairing.id) ||
      ids.has(pairing.id) ||
      !COLOR_TOKENS.includes(pairing.fg) ||
      !COLOR_TOKENS.includes(pairing.bg) ||
      (pairing.minRatio !== undefined &&
        (typeof pairing.minRatio !== 'number' ||
          !Number.isFinite(pairing.minRatio) ||
          pairing.minRatio < 1 ||
          pairing.minRatio > 21)) ||
      Object.keys(pairing).some((key) => !['id', 'fg', 'bg', 'minRatio'].includes(key))
    ) {
      throw new Error('Theme pairings need unique ids and declared color tokens.');
    }
    ids.add(pairing.id);
    return {
      id: pairing.id,
      fg: pairing.fg,
      bg: pairing.bg,
      ...(pairing.minRatio !== undefined ? { minRatio: pairing.minRatio } : {}),
    };
  });
}

/** Compose translucent hex colors over an opaque backdrop before measuring contrast.
 * @param {string} value - #RRGGBB or #RRGGBBAA color.
 * @param {{r:number,g:number,b:number}} backdrop - Opaque RGB channels to composite over.
 * @returns {{r:number,g:number,b:number}} Opaque composited RGB channels.
 */
function compositeColor(value, backdrop) {
  const channels = value.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:([0-9a-f]{2}))?$/i);
  const channel = (index) => parseInt(channels[index], 16);
  const alpha = channels[4] === undefined ? 255 : channel(4);
  const mix = (index, back) => (alpha / 255) * channel(index) + (1 - alpha / 255) * back;
  return {
    r: mix(1, backdrop.r),
    g: mix(2, backdrop.g),
    b: mix(3, backdrop.b),
  };
}

/** WCAG relative luminance of opaque sRGB channels.
 * @param {{r:number,g:number,b:number}} color
 * @returns {number}
 */
function relativeLuminance(color) {
  const channel = (value) => {
    const scaled = value / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

/**
 * Measure WCAG contrast for each declared and canonical pairing of a validated theme.
 * Translucent colors composite over the theme's bg token, matching how they render.
 * Canonical WCAG 2.2 AA pairings are always included, and their minimum ratios act as a floor.
 * @param {object} theme - A validated or resolved theme containing colors and optional pairings.
 * @returns {object[]} - One { id, fg, bg, minRatio, ratio, pass } result per pairing.
 */
export function checkThemeContrast(theme) {
  if (!theme || typeof theme !== 'object' || !theme.colors) {
    throw new Error('Contrast checking requires a theme with colors.');
  }
  if (typeof theme.colors.bg !== 'string') {
    throw new Error('Contrast checking requires a theme with a bg color.');
  }
  const canonicalById = new Map(CANONICAL_PAIRINGS.map((pairing) => [pairing.id, pairing]));
  const canonicalByTokens = new Map(
    CANONICAL_PAIRINGS.map((pairing) => [`${pairing.fg}\0${pairing.bg}`, pairing])
  );
  const declared = theme.pairings || [];
  const seenIds = new Set();
  const pairings = [];
  for (const pairing of declared) {
    const canonical =
      canonicalById.get(pairing.id) || canonicalByTokens.get(`${pairing.fg}\0${pairing.bg}`);
    const minRatio = canonical
      ? Math.max(pairing.minRatio ?? canonical.minRatio, canonical.minRatio)
      : (pairing.minRatio ?? 4.5);
    seenIds.add(pairing.id);
    pairings.push({ ...pairing, minRatio });
  }
  for (const canonical of CANONICAL_PAIRINGS) {
    if (!seenIds.has(canonical.id)) {
      pairings.push(canonical);
    }
  }
  const backdrop = compositeColor(theme.colors.bg, { r: 0, g: 0, b: 0 });
  return pairings.map((pairing) => {
    if (!COLOR_TOKENS.includes(pairing.fg) || !COLOR_TOKENS.includes(pairing.bg)) {
      throw new Error(`Unknown color token in pairing: ${pairing.id}`);
    }
    const fgValue = theme.colors[pairing.fg];
    const bgValue = theme.colors[pairing.bg];
    if (typeof fgValue !== 'string' || typeof bgValue !== 'string') {
      throw new Error(`Pairing ${pairing.id} references colors the theme does not define.`);
    }
    const fg = compositeColor(fgValue, backdrop);
    const bg = compositeColor(bgValue, backdrop);
    const fgL = relativeLuminance(fg);
    const bgL = relativeLuminance(bg);
    const ratio = (Math.max(fgL, bgL) + 0.05) / (Math.min(fgL, bgL) + 0.05);
    const minRatio = pairing.minRatio ?? 4.5;
    return {
      id: pairing.id,
      fg: pairing.fg,
      bg: pairing.bg,
      minRatio,
      ratio: Math.round(ratio * 100) / 100,
      pass: ratio >= minRatio,
    };
  });
}

/**
 * Validate and normalize a version-1 custom theme.
 * @param {object} value - The custom theme object to validate and normalize.
 * @param {object} [limits] - The runtime limits to enforce on the theme.
 * @returns {object} - A validated and normalized version-1 custom theme object.
 */
export function validateTheme(value, limits = getRuntimeLimits()) {
  if (
    !value ||
    value.version !== 1 ||
    typeof value.name !== 'string' ||
    !value.name.trim() ||
    value.name.length > 80 ||
    !['dark', 'light'].includes(value.mode) ||
    !value.colors ||
    typeof value.colors !== 'object' ||
    Array.isArray(value.colors)
  ) {
    throw new Error('Invalid theme. Expected version 1, name, mode, and colors.');
  }
  for (const [key, color] of Object.entries(value.colors)) {
    if (!COLOR_TOKENS.includes(key)) {
      throw new Error(`Unknown theme color: ${key}`);
    }
    if (typeof color !== 'string' || !/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) {
      throw new Error(`Invalid color for ${key}. Use #RRGGBB or #RRGGBBAA.`);
    }
  }
  const base = value.mode === 'light' ? light : dark;
  const theme = {
    version: 1,
    id: 'custom',
    name: value.name.trim(),
    mode: value.mode,
    colors: { ...base.colors, ...value.colors },
    variables: validateVariables(value.variables, limits),
    metadata: validateMetadata(value.metadata),
    pairings: validateThemePairings(value.pairings, limits),
  };
  theme.settings = validateThemeSettings(value.settings, theme, limits);
  resolveThemeSettings(theme, {}, limits);
  return theme;
}

/**
 * Apply saved theme-setting values to a copied theme definition.
 * @param {object} theme - The theme object to which the settings will be applied.
 * @param {object} [values] - The object containing saved theme-setting values keyed by setting ID.
 * @param {object} [limits] - The runtime limits to enforce on the theme settings.
 * @returns {object} - A new theme object with the applied settings.
 */
export function resolveThemeSettings(theme, values = {}, limits = getRuntimeLimits()) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new Error('Theme setting values must be an object.');
  }
  const definitions = theme.settings || [];
  if (Object.keys(values).some((id) => !definitions.some((setting) => setting.id === id))) {
    throw new Error('Unknown theme setting.');
  }
  const result = { ...theme, colors: { ...theme.colors }, variables: { ...theme.variables } };
  for (const setting of definitions) {
    const value = validateSettingValue(
      setting,
      Object.hasOwn(values, setting.id) ? values[setting.id] : setting.default
    );
    if (COLOR_TOKENS.includes(setting.variable)) {
      if (typeof value !== 'string' || !/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value)) {
        throw new Error('Theme settings require hex colors.');
      }
      result.colors[setting.variable] = value;
      if (Object.hasOwn(result.variables, setting.variable)) {
        result.variables[setting.variable] = value;
      }
    } else {
      const text = `${value}${setting.unit || ''}`;
      validateVariables({ [setting.variable]: text }, limits);
      result.variables[setting.variable] = text;
    }
  }
  return result;
}

/**
 * Resolve a built-in, extension, or custom theme and its saved settings.
 * @param {string} id - The identifier of the theme to resolve.
 * @param {object} customTheme - The custom theme object to use if the ID is 'custom'.
 * @param {object} [themeSettings] - The object containing saved theme-setting values keyed by theme ID.
 * @returns {object} - The resolved theme object with applied settings.
 */
export function getTheme(id, customTheme, themeSettings = {}) {
  if (id === 'custom') {
    return resolveThemeSettings(validateTheme(customTheme), themeSettings[id]);
  }
  if (id?.startsWith('ext:') && id.endsWith(':auto')) {
    const base = id.slice(0, -5);
    const mode = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    const half = extensionThemeList.find((t) => t.id === `${base}:${mode}`);
    return half
      ? resolveThemeSettings(half, themeSettings[half.id])
      : mode === 'dark'
        ? dark
        : light;
  }
  const theme =
    BUILTIN_THEMES.find((t) => t.id === id) || extensionThemeList.find((t) => t.id === id);
  // Extension themes load asynchronously (or may be disabled); keep the saved choice and show dark meanwhile.
  if (!theme && id?.startsWith('ext:')) {
    return dark;
  }
  if (!theme) {
    throw new Error(`Unknown theme: ${id}`);
  }
  return resolveThemeSettings(theme, themeSettings[id]);
}

let extensionThemeList = [];
/**
 * Return the currently registered extension themes.
 * @returns {object[]} - An array of extension theme objects currently registered.
 */
export const extensionThemes = () => extensionThemeList;
/**
 * Replace the currently registered extension themes with a new set and notify theme consumers of the change.
 * @param {object[]} themes - An array of extension theme objects to register.
 * @returns {void}
 */
export function registerExtensionThemes(themes) {
  extensionThemeList = themes;
  window.dispatchEvent(new Event('extensionthemes'));
}

let appliedVariables = [];
let appliedTheme = '';
let activeTheme;
let transitionTimer;

/**
 * Apply theme colors and variables to the document root.
 * @param {object} theme - The theme object containing colors and variables to apply.
 * @param {boolean} [animate=true] - Whether to animate the transition between themes.
 * @returns {void}
 */
export function applyTheme(theme, animate = true) {
  const root = document.documentElement;
  const signature = JSON.stringify(theme);
  const changed = signature !== appliedTheme;
  clearTimeout(transitionTimer);
  root.classList.toggle(
    'theme-transition',
    !!(
      animate &&
      appliedTheme &&
      changed &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
  );
  if (root.classList.contains('theme-transition')) {
    // Commit the old colors before applying the new theme variables.
    root.getBoundingClientRect();
    transitionTimer = setTimeout(() => root.classList.remove('theme-transition'), 220);
  }
  for (const key of appliedVariables) {
    root.style.removeProperty(`--${key}`);
  }
  for (const key of COLOR_TOKENS) {
    root.style.setProperty(`--${key}`, theme.colors[key]);
  }
  appliedVariables = Object.keys(theme.variables || {});
  for (const key of appliedVariables) {
    root.style.setProperty(`--${key}`, theme.variables[key]);
  }
  root.dataset.theme = theme.id;
  root.style.colorScheme = theme.mode;
  appliedTheme = signature;
  activeTheme = theme;
  window.dispatchEvent(new Event('themechange'));
}

/**
 * Read the active theme and computed CSS variables for UI consumers.
 * @returns {object} - An object containing the active theme ID, mode, computed CSS variables, metadata, and reduced motion preference.
 */
export function themeSnapshot() {
  const root = document.documentElement;
  const computed = getComputedStyle(root);
  const variables = Object.fromEntries(
    [...computed]
      .filter((key) => key.startsWith('--'))
      .map((key) => [key, computed.getPropertyValue(key).trim()])
  );
  return {
    id: root.dataset.theme,
    mode: root.style.colorScheme,
    variables,
    metadata: activeTheme?.metadata || {},
    reducedMotion:
      root.classList.contains('reduce-motion') ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
}
