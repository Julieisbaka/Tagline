import { useSyncExternalStore } from 'react';
import { LANGUAGES, registerLanguages, systemLanguage } from './localization.js';

export { LANGUAGES };
const catalogs = { en: {} };
let platformCatalogs = { en: {} };
let language = systemLanguage(globalThis.window?.api?.systemLanguages);
const listeners = new Set();
const languageListeners = new Set();
const extensionCatalogs = new Map();
let revision = 0;
const notify = () => {
  revision += 1;
  listeners.forEach((fn) => fn());
};
const notifyLanguages = () => {
  languageListeners.forEach((fn) => fn());
};

export function registerPlatformTranslations(translations) {
  const entries = Object.entries(translations || {});
  const isLocaleMap = entries.every(
    ([, catalog]) => catalog && typeof catalog === 'object' && !Array.isArray(catalog)
  );
  platformCatalogs =
    isLocaleMap && entries.length ? Object.fromEntries(entries) : { en: translations || {} };
  notify();
}

function platformText(key) {
  for (const locale of [language, 'en']) {
    const catalog = platformCatalogs[locale];
    if (catalog && Object.hasOwn(catalog, key)) {
      return catalog[key];
    }
  }
  return undefined;
}

function interpolate(text, values) {
  return text.replace(/\{(\w+)\}/g, (match, key) =>
    values[key] === undefined ? match : String(values[key])
  );
}

function extensionText(extensionId, key) {
  const catalogs = extensionCatalogs.get(extensionId);
  for (const locale of [language, 'en']) {
    const catalog = catalogs?.[locale];
    if (catalog && Object.hasOwn(catalog, key)) {
      return catalog[key];
    }
  }
  return undefined;
}

/** Replace all active extension translation catalogs. Keys stay namespaced by extension ID. */
export function registerExtensionTranslations(extensions = []) {
  extensionCatalogs.clear();
  for (const { id, translations } of extensions) {
    if (
      !/^[a-z0-9][a-z0-9-]{1,63}$/.test(id) ||
      !translations ||
      typeof translations !== 'object'
    ) {
      continue;
    }
    extensionCatalogs.set(id, translations);
  }
  notify();
}

/** Register display names for locales contributed by extensions and remove stale names. */
export function registerExtensionLanguages(languages = [], localeCatalogs = {}) {
  registerLanguages(languages);
  for (const id of Object.keys(catalogs)) {
    if (id !== 'en') {
      delete catalogs[id];
    }
  }
  for (const language of languages) {
    if (
      language &&
      typeof language.id === 'string' &&
      Object.hasOwn(localeCatalogs, language.id) &&
      localeCatalogs[language.id] &&
      typeof localeCatalogs[language.id] === 'object'
    ) {
      catalogs[language.id] = localeCatalogs[language.id];
    }
  }
  notify();
  notifyLanguages();
}

/** Translate one extension-owned key, falling back to English and then the key itself. */
export function translateExtension(extensionId, key, values = {}) {
  return interpolate(extensionText(extensionId, key) ?? key, values);
}
/**
 * Subscribe to locale changes and return an unsubscribe callback.
 * @param {function} fn
 * @returns {function}
 */
const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
/**
 * Subscribe to changes in the languages contributed by extensions.
 * @param {function} fn
 * @returns {function}
 */
export function subscribeLanguages(fn) {
  languageListeners.add(fn);
  return () => languageListeners.delete(fn);
}
/**
 * Change the active language and notify subscribers.
 * @param {string} next
 * @returns {void}
 */
export function setLanguage(next) {
  if (
    !Object.hasOwn(catalogs, next) &&
    !Object.hasOwn(LANGUAGES, next) &&
    !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(next)
  ) {
    throw new Error(`Unsupported language: ${next}`);
  }
  document.documentElement.lang = next;
  if (language === next) {
    return;
  }
  language = next;
  notify();
}
/**
 * Translate a message key and interpolate named values.
 * @param {string} message
 * @param {object} [values]
 * @returns {string}
 */
export function translate(message, values = {}) {
  const extensionKey = /^ext\.([a-z0-9][a-z0-9-]{1,63})\.(.+)$/.exec(message);
  const platform = globalThis.window?.api?.platform || 'win32';
  const platformKey = message.startsWith('platform.') ? message.slice(9) : '';
  const text = extensionKey
    ? (extensionText(extensionKey[1], extensionKey[2]) ?? message)
    : ((catalogs[language]?.[message] ||
        (platformKey ? catalogs[language]?.[`${platform}.${platformKey}`] : undefined) ||
        catalogs[language]?.[platformKey]) ??
      (platformKey ? platformText(platformKey) : undefined) ??
      message);
  return interpolate(text, values);
}
/**
 * React hook returning the translator and active locale.
 * @returns {{t:function,locale:string}}
 */
export function useI18n() {
  useSyncExternalStore(
    subscribe,
    () => revision,
    () => revision
  );
  const locale = language;
  return { t: translate, locale };
}
