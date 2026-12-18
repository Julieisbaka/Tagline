import { EMPTY_CANVAS } from '../canvas/canvas.js';
import { containsEvidence } from '../evidence/card.js';
import { detectCards } from '../evidence/cardDetection.js';
import {
  CITATION_FIELDS,
  DEFAULT_CHECKUP,
  auditCards,
  citedUrls,
  linkIssues,
  normalizeCheckup,
  scanCards,
  sourceIssues,
} from '../evidence/evidenceCheckup.js';
import { readFrontmatter } from '../legacyMarkdown/frontmatter.js';
import {
  KEYBINDINGS,
  binding,
  bindingConflict,
  editorBinding,
  eventBinding,
  matchesBinding,
  reservedBinding,
} from '../commands/keybindings.js';
import { LANGUAGES } from '../i18n/localization.js';
import { HYPOTHESIS_TEMPLATES } from '../evidence/nli.js';
import { DEFAULT_RIBBON_ITEMS, RIBBON_ITEMS } from '../settings/ribbonItems.js';
import {
  HYBRID_CANDIDATE_LIMIT,
  filterSearchDocuments,
  mergeHybridResults,
  parseQuery,
  searchExcerpt,
  searchVault,
} from '../search/search.js';
import {
  BUILTIN_THEMES,
  COLOR_TOKENS,
  checkThemeContrast,
  extensionThemes,
  getTheme,
  resolveThemeSettings,
  validateTheme,
} from '../ui/themes.js';
import { isJson } from '../vault/vault.js';
import { FILE_ACTIONS, STATUS_ITEMS } from '../settings/workspaceItems.js';
import {
  requireDocuments as documents,
  requireHelperText as text,
} from './extensionHelpers/helperInputs.js';

import {
  object,
  objects,
  strings,
  cards,
  results,
  searchIndex,
  searchOptions,
  limit,
  excerptLength,
  auditNow,
  shortcutOverrides,
  shortcutDefinitions,
  platform,
  shortcutEvent,
} from './extensionHelpers/utilityInputs.js';

/**
 * Dispatch additional pure utility helpers that do not require permissions.
 * @param {string} method
 * @param {Array<*>} args
 * @returns {*}
 */
export function extensionUtilityHelper(method, args) {
  switch (method) {
    case 'helpers.cards.detect':
      return detectCards(text(args[0], 'Markdown'));
    case 'helpers.cards.containsEvidence':
      return containsEvidence(text(args[0], 'Document'), text(args[1], 'Text'));
    case 'helpers.checkup.fields':
      return CITATION_FIELDS;
    case 'helpers.checkup.defaults':
      return DEFAULT_CHECKUP;
    case 'helpers.checkup.normalize':
      return normalizeCheckup(object(args[0] ?? {}, 'Checkup options'));
    case 'helpers.checkup.scan':
      return scanCards(documents(args[0]));
    case 'helpers.checkup.citedUrls':
      return citedUrls(cards(args[0]));
    case 'helpers.checkup.audit':
      return auditCards(
        cards(args[0]),
        object(args[1] ?? {}, 'Checkup options'),
        auditNow(args[2])
      );
    case 'helpers.checkup.linkIssues':
      return linkIssues(cards(args[0]), results(args[1]));
    case 'helpers.checkup.sourceIssues':
      return sourceIssues(cards(args[0]), results(args[1]));
    case 'helpers.frontmatter.read':
      return readFrontmatter(text(args[0], 'Markdown'));
    case 'helpers.keybindings.all':
      return KEYBINDINGS;
    case 'helpers.keybindings.binding':
      return binding(
        text(args[0], 'Command ID'),
        shortcutOverrides(args[1]),
        shortcutDefinitions(args[2])
      );
    case 'helpers.keybindings.reserved':
      return reservedBinding(
        text(args[0], 'Shortcut'),
        args[1] === undefined ? '' : text(args[1], 'Command ID')
      );
    case 'helpers.keybindings.event':
      return eventBinding(shortcutEvent(args[0]), platform(args[1]));
    case 'helpers.keybindings.matches':
      return matchesBinding(shortcutEvent(args[0]), text(args[1], 'Shortcut'), platform(args[2]));
    case 'helpers.keybindings.conflict':
      return bindingConflict(
        text(args[0], 'Command ID'),
        text(args[1], 'Shortcut'),
        shortcutOverrides(args[2]),
        shortcutDefinitions(args[3])
      );
    case 'helpers.keybindings.editor':
      return editorBinding(text(args[0], 'Shortcut'));
    case 'helpers.language.languages':
      return LANGUAGES;
    case 'helpers.nli.templates':
      return HYPOTHESIS_TEMPLATES;
    case 'helpers.layout.ribbonItems':
      return RIBBON_ITEMS;
    case 'helpers.layout.defaultRibbonItems':
      return DEFAULT_RIBBON_ITEMS;
    case 'helpers.layout.fileActions':
      return FILE_ACTIONS;
    case 'helpers.layout.statusItems':
      return STATUS_ITEMS;
    case 'helpers.search.parse':
      return parseQuery(text(args[0], 'Query'));
    case 'helpers.search.filter':
      return filterSearchDocuments(
        documents(args[0]),
        searchIndex(args[1]),
        text(args[2], 'Query')
      );
    case 'helpers.search.vault':
      return searchVault(
        documents(args[0]),
        searchIndex(args[1]),
        text(args[2], 'Query'),
        args[3] === undefined ? undefined : limit(args[3]),
        searchOptions(args[4])
      );
    case 'helpers.search.excerpt':
      return searchExcerpt(
        text(args[0], 'Text'),
        strings(args[1], 'Search terms'),
        args[2] === undefined ? 200 : excerptLength(args[2])
      );
    case 'helpers.search.mergeHybrid':
      return mergeHybridResults(
        objects(args[0], 'Keyword results'),
        objects(args[1], 'Semantic results'),
        args[2] === undefined ? undefined : limit(args[2])
      );
    case 'helpers.search.candidateLimit':
      return HYBRID_CANDIDATE_LIMIT;
    case 'helpers.themes.builtin':
      return BUILTIN_THEMES;
    case 'helpers.themes.colorTokens':
      return COLOR_TOKENS;
    case 'helpers.themes.validate':
      return validateTheme(object(args[0], 'Theme'));
    case 'helpers.themes.resolveSettings':
      return resolveThemeSettings(
        object(args[0], 'Theme'),
        args[1] === undefined ? {} : object(args[1], 'Theme settings')
      );
    case 'helpers.themes.get':
      return getTheme(
        text(args[0], 'Theme ID'),
        args[1] === undefined ? undefined : object(args[1], 'Custom theme'),
        args[2] === undefined ? {} : object(args[2], 'Theme settings')
      );
    case 'helpers.themes.extensionThemes':
      return extensionThemes();
    case 'helpers.themes.contrast':
      return checkThemeContrast(validateTheme(object(args[0], 'Theme')));
    case 'helpers.vault.isJson':
      return isJson(text(args[0], 'Path'));
    case 'helpers.canvas.empty':
      return EMPTY_CANVAS;
    default:
      throw new Error(`Unknown extension helper: ${method}`);
  }
}
