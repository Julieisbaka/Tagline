/**
 * Validate a bounded plain object.
 * @param {*} value
 * @param {string} label
 * @returns {object}
 */
export function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value;
}

/**
 * Validate a bounded list of plain objects.
 * @param {*} value
 * @param {string} label
 * @returns {object[]}
 */
export function objects(value, label) {
  if (!Array.isArray(value) || value.length > 10_000) {
    throw new Error(`${label} must be an array of at most 10,000 objects.`);
  }
  if (value.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
    throw new Error(`${label} must contain only objects.`);
  }
  return value;
}

/**
 * Validate a list of short strings.
 * @param {*} value
 * @param {string} label
 * @returns {string[]}
 */
export function strings(value, label) {
  if (
    !Array.isArray(value) ||
    value.length > 1000 ||
    value.some((item) => typeof item !== 'string' || item.length > 200)
  ) {
    throw new Error(`${label} must be an array of at most 1,000 strings up to 200 characters.`);
  }
  return value;
}

/**
 * Validate a card list returned by scanCards or supplied by an extension.
 * @param {*} value
 * @returns {object[]}
 */
export function cards(value) {
  return objects(value, 'Cards');
}

/**
 * Validate a link or source result map keyed by URL.
 * @param {*} value
 * @returns {object}
 */
export function results(value) {
  const map = object(value, 'Results');
  const entries = Object.entries(map);
  if (entries.length > 10_000) {
    throw new Error('Results must contain at most 10,000 entries.');
  }
  if (entries.some(([, result]) => !result || typeof result !== 'object')) {
    throw new Error('Each result must be an object.');
  }
  return map;
}

/**
 * Validate a search index with a bounded tag-to-path map.
 * @param {*} value
 * @returns {object}
 */
export function searchIndex(value) {
  const index = object(value, 'Search index');
  const tags = object(index.tags, 'Search index tags');
  const entries = Object.entries(tags);
  if (
    entries.length > 10_000 ||
    entries.some(
      ([tag, paths]) =>
        typeof tag !== 'string' ||
        tag.length > 200 ||
        !Array.isArray(paths) ||
        paths.length > 10_000 ||
        paths.some((path) => typeof path !== 'string' || path.length > 1000)
    )
  ) {
    throw new Error('Search index tags must map to bounded path arrays.');
  }
  return index;
}

/**
 * Validate search options.
 * @param {*} value
 * @returns {object}
 */
export function searchOptions(value) {
  if (value === undefined) {
    return {};
  }
  const options = object(value, 'Search options');
  if (options.matchAll !== undefined && typeof options.matchAll !== 'boolean') {
    throw new Error('Search matchAll must be a boolean.');
  }
  return options;
}

/**
 * Validate a result limit.
 * @param {*} value
 * @returns {number}
 */
export function limit(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 1000) {
    throw new Error('Result limit must be an integer from 1 to 1,000.');
  }
  return value;
}

/**
 * Validate an excerpt length.
 * @param {*} value
 * @returns {number}
 */
export function excerptLength(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 10_000) {
    throw new Error('Excerpt length must be an integer from 1 to 10,000.');
  }
  return value;
}

/**
 * Validate the audit reference time.
 * @param {*} value
 * @returns {Date}
 */
export function auditNow(value) {
  if (value === undefined) {
    return new Date();
  }
  if (!(value instanceof Date) && typeof value !== 'string' && typeof value !== 'number') {
    throw new Error('Now must be a date, timestamp, or date string.');
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error('Now must be a valid date or timestamp.');
  }
  return date;
}

/**
 * Validate shortcut overrides.
 * @param {*} value
 * @returns {Record<string,string>}
 */
export function shortcutOverrides(value) {
  if (value === undefined) {
    return {};
  }
  const overrides = object(value, 'Shortcut overrides');
  const entries = Object.entries(overrides);
  if (
    entries.length > 1000 ||
    entries.some(([id, key]) => id.length > 200 || typeof key !== 'string' || key.length > 200)
  ) {
    throw new Error('Shortcut overrides must map at most 1,000 IDs to short strings.');
  }
  return overrides;
}

/**
 * Validate extra shortcut definitions.
 * @param {*} value
 * @returns {object[]}
 */
export function shortcutDefinitions(value) {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.length > 1000) {
    throw new Error('Shortcut definitions must be an array of at most 1,000 items.');
  }
  for (const item of value) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      item.id.length > 200 ||
      typeof item.key !== 'string' ||
      item.key.length > 200
    ) {
      throw new Error('Each shortcut definition requires an ID and key up to 200 characters.');
    }
  }
  return value;
}

/**
 * Validate a platform name used by keybinding helpers.
 * @param {*} value
 * @returns {string}
 */
export function platform(value) {
  if (!['darwin', 'win32', 'linux'].includes(value)) {
    throw new Error('Platform must be darwin, win32, or linux.');
  }
  return value;
}

/**
 * Validate a keyboard event-like object.
 * @param {*} value
 * @returns {object}
 */
export function shortcutEvent(value) {
  const event = object(value, 'Keyboard event');
  for (const key of ['key', 'code']) {
    if (event[key] !== undefined && (typeof event[key] !== 'string' || event[key].length > 100)) {
      throw new Error('Keyboard event key and code must be text up to 100 characters.');
    }
  }
  for (const key of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey']) {
    if (event[key] !== undefined && typeof event[key] !== 'boolean') {
      throw new Error('Keyboard event modifiers must be booleans.');
    }
  }
  return event;
}
