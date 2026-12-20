const path = require('node:path');
const semver = require('semver');
const { validateSettingDefinitions } = require('../extensionSettings.mjs');
const { DEFAULT_LIMITS } = require('../customization.mjs');
const { validateNetworkHosts } = require('../extensionNetwork.cjs');

// Extensions live in <userData>/extensions/<folder>/manifest.json. The main process only reads and
// validates files; extension code runs in a supervised sandbox worker (see src/lib/extensions/extensions.js).
const PERMISSIONS = [
  'editor',
  'vault:read',
  'vault:write',
  'settings',
  'editor:active-note',
  'events',
  'ui',
  'network',
  'secrets',
  'api',
  'files',
];
const ID = /^[a-z0-9][a-z0-9-]{1,63}$/;
const TRANSLATION_LOCALE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;
const FONT_EXTENSIONS = ['.woff2', '.woff', '.ttf', '.otf'];
const REVIEW_PERMISSIONS = [
  'settings',
  'editor:active-note',
  'events',
  'ui',
  'network',
  'secrets',
  'api',
  'files',
];

function relativeFile(root, value, ext) {
  if (
    typeof value !== 'string' ||
    !value ||
    path.posix.isAbsolute(value) ||
    path.win32.isAbsolute(value) ||
    /^[a-z]:/i.test(value) ||
    !value.toLowerCase().endsWith(ext)
  ) {
    throw new Error(`Expected a relative ${ext} file path.`);
  }
  const full = path.resolve(root, value);
  const rel = path.relative(root, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`File escapes the extension folder: ${value}`);
  }
  return full;
}

function validateManifest(value, root, limits = DEFAULT_LIMITS, options = {}) {
  const fail = (message) => {
    const error = new Error(`Invalid manifest: ${message}`);
    error.manifestValidation = true;
    throw error;
  };
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('expected a JSON object.');
  }
  if (value.manifestVersion !== 1) {
    fail('manifestVersion must be 1.');
  }
  let enginesTagline = '';
  let engineIncompatible = null;
  if (value.engines !== undefined) {
    if (!value.engines || typeof value.engines !== 'object' || Array.isArray(value.engines)) {
      fail('engines must be an object.');
    }
    if (value.engines.tagline !== undefined) {
      if (
        typeof value.engines.tagline !== 'string' ||
        !value.engines.tagline.trim() ||
        value.engines.tagline.length > 120 ||
        !semver.validRange(value.engines.tagline)
      ) {
        fail('engines.tagline must be a valid semver range.');
      }
      enginesTagline = value.engines.tagline.trim();
      const appVersion = options.appVersion || options.taglineVersion;
      if (appVersion) {
        const coerced = semver.coerce(appVersion) || semver.valid(appVersion);
        const version = coerced ? String(coerced.version || coerced) : null;
        if (!version || !semver.satisfies(version, enginesTagline, { includePrerelease: true })) {
          engineIncompatible = {
            required: enginesTagline,
            appVersion: String(appVersion),
          };
          if (!options.ignoreEngineCompatibility) {
            fail(`requires Tagline ${enginesTagline}, but this app is ${String(appVersion)}.`);
          }
        }
      }
    }
  }
  if (typeof value.id !== 'string' || !ID.test(value.id)) {
    fail('id must be 2-64 lowercase letters, digits or dashes.');
  }
  for (const key of ['name', 'version']) {
    if (typeof value[key] !== 'string' || !value[key].trim() || value[key].length > 80) {
      fail(`${key} is required.`);
    }
  }
  for (const key of ['description']) {
    if (value[key] !== undefined && (typeof value[key] !== 'string' || value[key].length > 500)) {
      fail(`${key} must be text.`);
    }
  }
  let sourceUrl = '';
  if (value.sourceUrl !== undefined) {
    if (
      typeof value.sourceUrl !== 'string' ||
      !value.sourceUrl.trim() ||
      value.sourceUrl !== value.sourceUrl.trim() ||
      value.sourceUrl.length > 2048
    ) {
      fail('sourceUrl must be a valid HTTPS URL of at most 2,048 characters.');
    }
    let parsedSourceUrl;
    try {
      parsedSourceUrl = new URL(value.sourceUrl);
    } catch {
      fail('sourceUrl must be a valid HTTPS URL of at most 2,048 characters.');
    }
    if (
      parsedSourceUrl.protocol !== 'https:' ||
      !parsedSourceUrl.hostname ||
      parsedSourceUrl.username ||
      parsedSourceUrl.password
    ) {
      fail('sourceUrl must use HTTPS and cannot contain embedded credentials.');
    }
    sourceUrl = parsedSourceUrl.href;
  }
  let authors;
  if (value.authors === undefined) {
    authors = [];
  } else {
    if (
      !Array.isArray(value.authors) ||
      value.authors.length < 1 ||
      value.authors.length > 20 ||
      value.authors.some(
        (author) =>
          typeof author !== 'string' ||
          !author.trim() ||
          author !== author.trim() ||
          /[\r\n]/.test(author) ||
          author.length > 200
      )
    ) {
      fail('authors must be a list of 1 to 20 nonblank names, each at most 200 characters.');
    }
    authors = value.authors.map((author) => author.trim());
    if (new Set(authors).size !== authors.length) {
      fail('authors must not contain duplicate names.');
    }
  }
  const permissions = value.permissions ?? [];
  if (!Array.isArray(permissions) || permissions.some((p) => !PERMISSIONS.includes(p))) {
    fail(`permissions may only contain ${PERMISSIONS.join(', ')}.`);
  }
  let networkHosts;
  try {
    networkHosts = validateNetworkHosts(value.networkHosts === undefined ? [] : value.networkHosts);
  } catch (error) {
    fail(error.message);
  }
  if (permissions.includes('network') !== networkHosts.length > 0) {
    fail('network requires at least one networkHosts entry, and networkHosts requires network.');
  }
  const contributes = value.contributes ?? {};
  if (typeof contributes !== 'object' || Array.isArray(contributes)) {
    fail('contributes must be an object.');
  }
  const commands = contributes.commands ?? [];
  const themes = contributes.themes ?? [];
  const rawTranslations = contributes.translations ?? {};
  if (
    !rawTranslations ||
    typeof rawTranslations !== 'object' ||
    Array.isArray(rawTranslations) ||
    Object.keys(rawTranslations).some((locale) => !TRANSLATION_LOCALE.test(locale))
  ) {
    fail('contributes.translations keys must be lowercase BCP 47-style locale IDs.');
  }
  let translations = Object.fromEntries(
    Object.entries(rawTranslations).map(([locale, file]) => {
      relativeFile(root, file, '.json');
      return [locale, file];
    })
  );
  const rawLanguages = contributes.languages ?? [];
  if (!Array.isArray(rawLanguages) || rawLanguages.length > 32) {
    fail('contributes.languages must be a list of at most 32 languages.');
  }
  const languageIds = new Set();
  const languages = rawLanguages.map((language) => {
    if (
      !language ||
      typeof language.id !== 'string' ||
      !TRANSLATION_LOCALE.test(language.id) ||
      languageIds.has(language.id) ||
      typeof language.name !== 'string' ||
      !language.name.trim() ||
      language.name.trim().length > 80 ||
      typeof language.file !== 'string'
    ) {
      fail('each language needs a unique new locale id, display name, and JSON file.');
    }
    languageIds.add(language.id);
    relativeFile(root, language.file, '.json');
    if (translations[language.id] !== undefined) {
      fail(`language ${language.id} cannot define both translations and languages.file.`);
    }
    translations = { ...translations, [language.id]: language.file };
    return {
      id: language.id,
      name: language.name.trim(),
      file: language.file,
    };
  });
  const rawFonts = contributes.fonts ?? [];
  if (!Array.isArray(rawFonts) || rawFonts.length > 20) {
    fail('contributes.fonts must be a list of at most 20.');
  }
  const fontKeys = new Set();
  const fonts = rawFonts.map((font) => {
    if (
      !font ||
      typeof font.family !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/.test(font.family) ||
      typeof font.file !== 'string' ||
      !FONT_EXTENSIONS.includes(path.extname(font.file).toLowerCase()) ||
      typeof font.license !== 'string' ||
      !font.license.trim() ||
      font.license.length > 200
    ) {
      fail('each font needs a safe family, supported file, and license.');
    }
    const weight = font.weight ?? '400';
    const normalizedWeight = String(weight);
    const validWeight =
      /^(100|200|300|400|500|600|700|800|900)( (100|200|300|400|500|600|700|800|900))?$/;
    const style = font.style ?? 'normal';
    if (!validWeight.test(normalizedWeight) || !['normal', 'italic', 'oblique'].includes(style)) {
      fail(`font ${font.family} has an invalid weight or style.`);
    }
    const key = `${font.family.toLowerCase()}|${normalizedWeight}|${style}`;
    if (fontKeys.has(key)) {
      fail(`font ${font.family} duplicates a family, weight, and style.`);
    }
    fontKeys.add(key);
    let source = '';
    if (font.source !== undefined) {
      if (typeof font.source !== 'string' || font.source.length > 2048) {
        fail(`font ${font.family} source must be an HTTPS URL.`);
      }
      let parsedSource;
      try {
        parsedSource = new URL(font.source);
      } catch {
        fail(`font ${font.family} source must be an HTTPS URL.`);
      }
      if (
        parsedSource.protocol !== 'https:' ||
        !parsedSource.hostname ||
        parsedSource.username ||
        parsedSource.password
      ) {
        fail(`font ${font.family} source must be an HTTPS URL without embedded credentials.`);
      }
      source = parsedSource.href;
    }
    relativeFile(root, font.file, path.extname(font.file));
    return {
      family: font.family.trim(),
      file: font.file,
      weight: normalizedWeight,
      style,
      license: font.license.trim(),
      source,
    };
  });
  const rawTemplates = contributes.templates ?? [];
  if (!Array.isArray(rawTemplates) || rawTemplates.length > 50) {
    fail('contributes.templates must be a list of at most 50.');
  }
  const templateIds = new Set();
  const templates = rawTemplates.map((template) => {
    if (
      !template ||
      typeof template.id !== 'string' ||
      !ID.test(template.id) ||
      templateIds.has(template.id) ||
      typeof template.title !== 'string' ||
      !template.title.trim() ||
      template.title.length > 80
    ) {
      fail('each template needs a unique id and a title of up to 80 characters.');
    }
    templateIds.add(template.id);
    const extension =
      typeof template.file === 'string' ? path.extname(template.file).toLowerCase() : '';
    if (extension !== '.tagdoc') {
      fail('template files must be Tagline documents.');
    }
    relativeFile(root, template.file, extension);
    return { id: template.id, title: template.title.trim(), file: template.file };
  });
  const rawTimerPresets = contributes.timerPresets ?? [];
  if (!Array.isArray(rawTimerPresets) || rawTimerPresets.length > 20) {
    fail('contributes.timerPresets must be a list of at most 20.');
  }
  const timerPresetIds = new Set();
  const timerPresets = rawTimerPresets.map((preset) => {
    if (
      !preset ||
      typeof preset.id !== 'string' ||
      !ID.test(preset.id) ||
      timerPresetIds.has(preset.id) ||
      typeof preset.label !== 'string' ||
      !preset.label.trim() ||
      preset.label.length > 80 ||
      !Number.isFinite(preset.prep) ||
      preset.prep < 0 ||
      preset.prep > 999 ||
      !Array.isArray(preset.speeches) ||
      preset.speeches.length < 1 ||
      preset.speeches.length > 32
    ) {
      fail('each timer preset needs a unique id, label, prep time and 1-32 speeches.');
    }
    timerPresetIds.add(preset.id);
    const speeches = preset.speeches.map((speech) => {
      if (
        !speech ||
        typeof speech.label !== 'string' ||
        !speech.label.trim() ||
        speech.label.length > 80 ||
        !Number.isFinite(speech.minutes) ||
        speech.minutes <= 0 ||
        speech.minutes > 999
      ) {
        fail(`timer preset ${preset.id} contains an invalid speech.`);
      }
      return { label: speech.label.trim(), minutes: speech.minutes };
    });
    return {
      id: preset.id,
      label: preset.label.trim(),
      prep: preset.prep,
      speeches,
    };
  });
  const settings = validateSettingDefinitions(contributes.settings, limits);
  const commandIds = new Set(Array.isArray(commands) ? commands.map((command) => command?.id) : []);
  const surfaces = {};
  for (const kind of ['panels', 'webviews', 'dialogs']) {
    const declarations = contributes[kind] ?? [];
    if (!Array.isArray(declarations) || declarations.length > 10) {
      fail(`contributes.${kind} must be a list of at most 10.`);
    }
    const ids = new Set();
    surfaces[kind] = declarations.map((item) => {
      if (
        !item ||
        typeof item.id !== 'string' ||
        !ID.test(item.id) ||
        ids.has(item.id) ||
        typeof item.title !== 'string' ||
        !item.title.trim() ||
        item.title.length > 80
      ) {
        fail(`each ${kind} contribution needs a unique id and a title of up to 80 characters.`);
      }
      ids.add(item.id);
      if (kind === 'dialogs') {
        const { size = 'medium', dismissOnBackdrop = true } = item;
        if (
          !['small', 'medium', 'large'].includes(size) ||
          typeof dismissOnBackdrop !== 'boolean'
        ) {
          fail(`dialog ${item.id} has invalid size or dismissal options.`);
        }
        return { id: item.id, title: item.title.trim(), size, dismissOnBackdrop };
      }
      if (kind === 'webviews') {
        if (item.placement !== undefined && item.placement !== 'search') {
          fail(`webview ${item.id} has an invalid placement.`);
        }
        return {
          id: item.id,
          title: item.title.trim(),
          ...(item.placement ? { placement: item.placement } : {}),
        };
      }
      const placement = item.placement ?? 'right-panel';
      const persistVisibility = item.persistVisibility ?? false;
      const when = item.when;
      if (
        item.icon !== undefined &&
        (typeof item.icon !== 'string' || !/^[a-z-]{1,40}$/.test(item.icon))
      ) {
        fail(`panel ${item.id} has an invalid icon.`);
      }
      if (!['right-panel', 'sidebar-bottom', 'editor-side'].includes(placement)) {
        fail(`panel ${item.id} has an invalid placement.`);
      }
      if (typeof persistVisibility !== 'boolean') {
        fail(`panel ${item.id} persistVisibility must be boolean.`);
      }
      let normalizedWhen = null;
      if (when !== undefined) {
        if (!when || typeof when !== 'object' || Array.isArray(when)) {
          fail(`panel ${item.id} when must be an object.`);
        }
        if (Object.keys(when).some((key) => !['extensions', 'mode'].includes(key))) {
          fail(`panel ${item.id} when has an unsupported condition.`);
        }
        const extensions = when.extensions ?? [];
        const mode = when.mode;
        if (
          !Array.isArray(extensions) ||
          extensions.length > 8 ||
          extensions.some(
            (ext) => typeof ext !== 'string' || !/^\.(md|tagdoc|flow|canvas|json)$/.test(ext)
          ) ||
          new Set(extensions).size !== extensions.length ||
          (mode !== undefined && !['read', 'edit', 'visual'].includes(mode)) ||
          (!extensions.length && mode === undefined)
        ) {
          fail(`panel ${item.id} has an invalid when condition.`);
        }
        normalizedWhen = {
          ...(extensions.length ? { extensions } : {}),
          ...(mode ? { mode } : {}),
        };
      }
      return {
        id: item.id,
        title: item.title.trim(),
        placement,
        persistVisibility,
        when: normalizedWhen,
        ...(item.icon ? { icon: item.icon } : {}),
      };
    });
    if (declarations.length && (!permissions.includes('ui') || !value.main)) {
      fail(`${kind} require ui permission and a main script.`);
    }
  }
  if (settings.length && !permissions.includes('settings')) {
    fail('contributes.settings requires the settings permission.');
  }
  if (settings.some(({ type }) => type === 'secret') && !permissions.includes('secrets')) {
    fail('secret settings require the secrets permission.');
  }
  if (settings.some(({ type }) => type === 'path') && !permissions.includes('vault:read')) {
    fail('path settings require the vault:read permission.');
  }
  if (!Array.isArray(commands) || commands.length > limits.extensionCommands) {
    fail(`contributes.commands must be a list of at most ${limits.extensionCommands}.`);
  }
  if (!Array.isArray(themes) || themes.length > limits.extensionThemes) {
    fail(`contributes.themes must be a list of at most ${limits.extensionThemes}.`);
  }
  const seen = new Set();
  for (const command of commands) {
    if (
      !command ||
      typeof command.id !== 'string' ||
      !ID.test(command.id) ||
      seen.has(command.id)
    ) {
      fail('each command needs a unique lowercase id.');
    }
    seen.add(command.id);
    if (typeof command.title !== 'string' || !command.title.trim() || command.title.length > 80) {
      fail(`command ${command.id} needs a title.`);
    }
    if (command.key !== undefined && typeof command.key !== 'string') {
      fail(`command ${command.id} key must be text.`);
    }
  }
  if (commands.length && !value.main) {
    fail('commands require a main script.');
  }
  const ribbonItems = contributes.ribbonItems ?? [];
  if (!Array.isArray(ribbonItems) || ribbonItems.length > 10) {
    fail('contributes.ribbonItems must be a list of at most 10.');
  }
  const ribbonIds = new Set();
  for (const item of ribbonItems) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !ID.test(item.id) ||
      ribbonIds.has(item.id) ||
      typeof item.title !== 'string' ||
      !item.title.trim() ||
      item.title.length > 80 ||
      typeof item.icon !== 'string' ||
      !/^[a-z-]{1,40}$/.test(item.icon) ||
      !commands.some((command) => command.id === item.command)
    ) {
      fail('each ribbon item needs a unique id, title, icon name and declared command.');
    }
    ribbonIds.add(item.id);
  }
  if (ribbonItems.length && !permissions.includes('ui')) {
    fail('ribbon items require ui permission.');
  }
  const statusBarItems = contributes.statusBarItems ?? [];
  if (!Array.isArray(statusBarItems) || statusBarItems.length > 20) {
    fail('contributes.statusBarItems must be a list of at most 20.');
  }
  const statusIds = new Set();
  for (const item of statusBarItems) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !ID.test(item.id) ||
      statusIds.has(item.id) ||
      typeof item.title !== 'string' ||
      !item.title.trim() ||
      item.title.length > 80 ||
      typeof item.icon !== 'string' ||
      !/^[a-z-]{1,40}$/.test(item.icon) ||
      !commandIds.has(item.command)
    ) {
      fail('each statusBarItems contribution needs a unique id, title, icon and declared command.');
    }
    statusIds.add(item.id);
  }
  const contextMenus = contributes.contextMenus ?? [];
  const menuContexts = ['editor', 'file-explorer', 'tab', 'canvas', 'flow'];
  if (!Array.isArray(contextMenus) || contextMenus.length > 50) {
    fail('contributes.contextMenus must be a list of at most 50.');
  }
  const menuIds = new Set();
  for (const item of contextMenus) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !ID.test(item.id) ||
      menuIds.has(item.id) ||
      typeof item.title !== 'string' ||
      !item.title.trim() ||
      item.title.length > 80 ||
      !menuContexts.includes(item.context) ||
      !commandIds.has(item.command)
    ) {
      fail(
        'each context menu contribution needs a unique id, title, context and declared command.'
      );
    }
    menuIds.add(item.id);
  }
  const fileHandlers = contributes.fileHandlers ?? [];
  if (!Array.isArray(fileHandlers) || fileHandlers.length > 20) {
    fail('contributes.fileHandlers must be a list of at most 20.');
  }
  const handlerIds = new Set();
  const supportedHandlerExtensions = ['.md', '.tagdoc', '.flow', '.canvas'];
  for (const item of fileHandlers) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !ID.test(item.id) ||
      handlerIds.has(item.id) ||
      typeof item.title !== 'string' ||
      !item.title.trim() ||
      item.title.length > 80 ||
      !Array.isArray(item.extensions) ||
      !item.extensions.length ||
      item.extensions.length > 4 ||
      item.extensions.some((ext) => !supportedHandlerExtensions.includes(ext)) ||
      new Set(item.extensions).size !== item.extensions.length ||
      !commandIds.has(item.command) ||
      (item.priority !== undefined &&
        (!Number.isInteger(item.priority) || item.priority < 0 || item.priority > 100))
    ) {
      fail(
        'each file handler needs a unique id, title, supported extensions and declared command.'
      );
    }
    handlerIds.add(item.id);
  }
  if (
    (statusBarItems.length || contextMenus.length || fileHandlers.length) &&
    !permissions.includes('ui')
  ) {
    fail('status bar items, context menus and file handlers require ui permission.');
  }
  if (value.main !== undefined) {
    relativeFile(root, value.main, '.js');
  }
  themes.forEach((theme) => relativeFile(root, theme, '.json'));
  const rawGroups = contributes.themeGroups ?? [];
  if (!Array.isArray(rawGroups) || rawGroups.length > limits.extensionThemeGroups) {
    fail(`contributes.themeGroups must be a list of at most ${limits.extensionThemeGroups}.`);
  }
  const groupIds = new Set();
  const themeGroups = rawGroups.map((group) => {
    if (
      !group ||
      typeof group.id !== 'string' ||
      !ID.test(group.id) ||
      groupIds.has(group.id) ||
      typeof group.title !== 'string' ||
      !group.title.trim() ||
      group.title.length > 80
    ) {
      fail('each theme group needs a unique id and a title of up to 80 characters.');
    }
    groupIds.add(group.id);
    relativeFile(root, group.light, '.json');
    relativeFile(root, group.dark, '.json');
    return { id: group.id, title: group.title.trim(), light: group.light, dark: group.dark };
  });
  return {
    manifestVersion: 1,
    id: value.id,
    name: value.name.trim(),
    version: value.version.trim(),
    description: value.description || '',
    authors,
    sourceUrl,
    engines: enginesTagline ? { tagline: enginesTagline } : undefined,
    engineIncompatible,
    main: value.main || null,
    permissions: [...new Set(permissions)],
    networkHosts,
    contributes: {
      commands: commands.map(({ id, title, key }) => ({ id, title: title.trim(), key: key || '' })),
      themes,
      themeGroups,
      translations,
      languages,
      fonts,
      templates,
      timerPresets,
      settings,
      ribbonItems: ribbonItems.map(({ id, title, icon, command }) => ({
        id,
        title: title.trim(),
        icon,
        command,
      })),
      statusBarItems: statusBarItems.map(({ id, title, icon, command }) => ({
        id,
        title: title.trim(),
        icon,
        command,
      })),
      contextMenus: contextMenus.map(({ id, title, context, command }) => ({
        id,
        title: title.trim(),
        context,
        command,
      })),
      fileHandlers: fileHandlers.map(({ id, title, extensions, command, priority = 0 }) => ({
        id,
        title: title.trim(),
        extensions,
        command,
        priority,
      })),
      ...surfaces,
    },
  };
}

function reviewSignature(manifest) {
  return JSON.stringify({
    permissions: [...manifest.permissions].sort(),
    settings: manifest.contributes.settings,
    ...(manifest.contributes.ribbonItems.length
      ? { ribbonItems: manifest.contributes.ribbonItems }
      : {}),
    ...(manifest.contributes.statusBarItems.length
      ? { statusBarItems: manifest.contributes.statusBarItems }
      : {}),
    ...(manifest.contributes.contextMenus.length
      ? { contextMenus: manifest.contributes.contextMenus }
      : {}),
    ...(manifest.contributes.fileHandlers.length
      ? { fileHandlers: manifest.contributes.fileHandlers }
      : {}),
    ...(Object.keys(manifest.contributes.translations).length
      ? { translations: manifest.contributes.translations }
      : {}),
    ...(manifest.contributes.languages.length ? { languages: manifest.contributes.languages } : {}),
    ...(manifest.contributes.fonts.length ? { fonts: manifest.contributes.fonts } : {}),
    ...(manifest.contributes.templates.length ? { templates: manifest.contributes.templates } : {}),
    ...(manifest.contributes.panels.length || manifest.contributes.webviews.length
      ? { panels: manifest.contributes.panels, webviews: manifest.contributes.webviews }
      : {}),
    ...(manifest.contributes.dialogs?.length ? { dialogs: manifest.contributes.dialogs } : {}),
    ...(manifest.networkHosts?.length ? { networkHosts: [...manifest.networkHosts].sort() } : {}),
    version: manifest.version,
  });
}

function needsReview(manifest, config) {
  const approved = config.extensionReviews?.[manifest.id];
  return approved === undefined || approved !== reviewSignature(manifest);
}

module.exports = {
  validateManifest,
  relativeFile,
  reviewSignature,
  needsReview,
  PERMISSIONS,
  ID,
  REVIEW_PERMISSIONS,
};
