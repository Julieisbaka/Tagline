export const LANGUAGES = { en: 'English', es: 'Español', fr: 'Français' };
export const LANGUAGE_DETAILS = {
  es: { deprecated: false },
  fr: { deprecated: true },
};

export function registerLanguages(languages = []) {
  for (const id of Object.keys(LANGUAGES)) {
    delete LANGUAGES[id];
  }
  LANGUAGES.en = 'English';
  for (const id of Object.keys(LANGUAGE_DETAILS)) {
    delete LANGUAGE_DETAILS[id];
  }
  for (const language of languages) {
    if (
      language &&
      typeof language.id === 'string' &&
      /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(language.id) &&
      typeof language.name === 'string' &&
      language.name.trim()
    ) {
      LANGUAGES[language.id] = language.name.trim();
      LANGUAGE_DETAILS[language.id] = {
        deprecated: language.deprecated === true,
      };
    }
  }
}

/**
 * Return the first supported language found among system locale identifiers.
 * @param {string[]} languages
 * @returns {string}
 */
export function systemLanguage(languages = []) {
  for (const locale of languages) {
    if (typeof locale !== 'string') {
      continue;
    }
    const normalized = locale.toLowerCase().replace(/_/g, '-');
    if (Object.hasOwn(LANGUAGES, normalized)) {
      return normalized;
    }
    const base = normalized.split('-')[0];
    if (Object.hasOwn(LANGUAGES, base)) {
      return base;
    }
  }
  return 'en';
}

/**
 * Choose a supported saved language or fall back to the system preference.
 * @param {string} saved
 * @param {string[]} languages
 * @returns {string}
 */
export function initialLanguage(saved, languages) {
  if (
    typeof saved === 'string' &&
    /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(saved)
  ) {
    return saved;
  }
  return systemLanguage(languages);
}
