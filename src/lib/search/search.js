import defaults from '../settings/defaultSettings.json' with { type: 'json' };
import { baseName, isCanvas, isFlow, normalizeMetadataTags } from '../vault/vault.js';
import { flowDocument } from '../flow/flowText.js';
import { parseCanvas } from '../canvas/canvas.js';
import { tagDocumentSearchIndex } from '../editor/tagDocument.js';

/**
 * Fold accents and case for locale-independent search matching.
 * This normalization ensures that searches are insensitive to diacritics and letter casing.
 * @param {string} text - The input text to normalize.
 * @returns {string} - The normalized text with accents removed and converted to lowercase.
 */
const fold = (text) =>
  /[^\x00-\x7f]/.test(text)
    ? text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    : text.toLowerCase();

/**
 * Split normalized text into Unicode letter/number tokens.
 * This function tokenizes the input text into an array of words and numbers, ignoring punctuation and other symbols.
 * @param {string} text - The input text to tokenize.
 * @returns {string[]} - An array of normalized tokens extracted from the text.
 */
const words = (text) => fold(text).match(/[\p{L}\p{N}]+/gu) || [];

export const HYBRID_CANDIDATE_LIMIT = 1000;

/**
 * Validate a requested search-result count against the supported range.
 * This function ensures that the specified maximum number of search results is an integer between 1 and 1000, inclusive.
 * @param {number} maxResults - The requested maximum number of search results.
 * @returns {void}
 */
function validateLimit(maxResults) {
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 1000) {
    throw new Error('Maximum search results must be an integer between 1 and 1000.');
  }
}

/**
 * Parse free-text search terms, quoted phrases, tag filters, and exclusions.
 * Supports quoted phrases and `-exclude` / `-"exclude phrase"` tokens.
 * @param {string} query - The raw search query input by the user.
 * @returns {object}
 */
export function parseQuery(query) {
  const tags = [];
  const excludeTags = [];
  let text = String(query || '').replace(/(^|\s)(-?)tag:#?([\w/-]+)/gi, (_, lead, neg, tag) => {
    (neg ? excludeTags : tags).push(tag.toLowerCase());
    return lead;
  });
  const terms = [];
  const phrases = [];
  const excludes = [];
  const excludePhrases = [];
  const token = /(-?)"([^"]*)"|(-?)(\S+)/g;
  let match;
  while ((match = token.exec(text))) {
    const quoted = match[2];
    if (quoted !== undefined) {
      const value = fold(quoted).trim();
      if (!value) {
        continue;
      }
      if (match[1]) {
        excludePhrases.push(value);
      } else {
        phrases.push(value);
        terms.push(value);
      }
      continue;
    }
    const value = fold(match[4] || '').trim();
    if (!value) {
      continue;
    }
    if (match[3]) {
      excludes.push(value);
    } else {
      terms.push(value);
    }
  }
  return {
    tags,
    excludeTags,
    terms: [...new Set(terms)],
    phrases,
    excludes: [...new Set(excludes)],
    excludePhrases,
    text: text.trim(),
  };
}

function canvasText(content) {
  try {
    const canvas = parseCanvas(content);
    return (canvas.nodes || [])
      .flatMap((node) => {
        if (node.type === 'text') {
          return [node.text || ''];
        }
        if (node.type === 'file') {
          return [node.file || ''];
        }
        if (node.type === 'link') {
          return [node.url || ''];
        }
        if (node.type === 'group') {
          return [node.label || ''];
        }
        return [];
      })
      .filter(Boolean)
      .join('\n');
  } catch {
    return '';
  }
}

const isTagDocument = (path) => path.toLowerCase().endsWith('.tagdoc');
const isSearchable = (path) => isFlow(path) || isCanvas(path) || isTagDocument(path);
const searchText = (path, content) => {
  if (isFlow(path)) {
    return flowDocument(content).text;
  }
  if (isCanvas(path)) {
    return canvasText(content);
  }
  return content;
};
const searchTitle = (path) =>
  isTagDocument(path)
    ? path
        .split('/')
        .pop()
        .replace(/\.tagdoc$/i, '')
    : baseName(path);

function searchDocuments(contents, { includePositions = true, includeHeadings = true } = {}) {
  return Object.entries(contents).flatMap(([path, raw]) => {
    if (!isSearchable(path)) {
      return [];
    }
    if (isFlow(path)) {
      const projection = flowDocument(raw);
      return [[path, projection.text, undefined, undefined, projection.headingLines]];
    }
    if (!isTagDocument(path)) {
      return [[path, searchText(path, raw)]];
    }
    try {
      const { text, tags, positions, headings } = tagDocumentSearchIndex(raw, {
        positions: includePositions,
        headings: includeHeadings,
        links: false,
      });
      return [[path, text, normalizeMetadataTags(tags), positions, undefined, headings]];
    } catch (error) {
      console.warn(`Could not index ${path}: ${error.message}`);
      return [];
    }
  });
}

const headingLabels = (path, headings, positions) => {
  if (!isTagDocument(path) || !headings?.length || !positions) {
    return new Map();
  }
  const lineByPosition = new Map([...positions].map(([line, position]) => [position, line]));
  return new Map(
    headings.flatMap(({ position, text }) => {
      const line = lineByPosition.get(position + 1);
      return line === undefined ? [] : [[line, text]];
    })
  );
};

/** Return searchable document text matching the query's tag and phrase constraints. */
export function filterSearchDocuments(contents, index, query) {
  const parsed = parseQuery(query);
  return Object.fromEntries(
    searchDocuments(contents, { includePositions: false, includeHeadings: false })
      .filter(([path, content, tags]) =>
        matchesConstraints(path, fold(searchTitle(path)), fold(content), index, parsed, tags)
      )
      .map(([path, content]) => [path, content])
  );
}

function matchesConstraints(
  path,
  title,
  body,
  index,
  { tags = [], phrases = [], excludeTags = [], excludePhrases = [], excludes = [] },
  documentTags
) {
  const haystack = `${title} ${body}`;
  const hasTag = (tag) =>
    documentTags ? documentTags.includes(tag) : (index.tags[tag] || []).includes(path);
  return (
    tags.every(hasTag) &&
    phrases.every((phrase) => haystack.includes(phrase)) &&
    excludeTags.every((tag) => !hasTag(tag)) &&
    excludePhrases.every((phrase) => !haystack.includes(phrase)) &&
    excludes.every((term) => !haystack.includes(term))
  );
}

/** Prepare a snapshot once per vault-content change, not once per keystroke. */
export function createSearchEngine(contents, index) {
  const prepared = new Map(
    searchDocuments(contents).map(([path, content, tags, positions, headingLines, headings]) => {
      const labels = headingLabels(path, headings, positions);
      const foldedContent = fold(content);
      const foldedLabels = new Map();
      const foldedLabelValues = [];
      for (const [line, label] of labels) {
        const foldedLabel = fold(label);
        foldedLabels.set(line, foldedLabel);
        foldedLabelValues.push(foldedLabel);
      }
      const body = `${foldedContent}\n${foldedLabelValues.join('\n')}`;
      const tokens = body.match(/[\p{L}\p{N}]+/gu) || [];
      const counts = new Map();
      for (const token of tokens) {
        counts.set(token, (counts.get(token) || 0) + 1);
      }
      const title = fold(searchTitle(path));
      const foldedLines = foldedContent.split('\n');
      const lines = content.split('\n').map((text, line) => ({
        text: labels.get(line) ?? text,
        line,
        position: positions?.get(line),
        heading: labels.has(line) || headingLines?.has(line) === true,
        normalized: `${foldedLines[line]} ${foldedLabels.get(line) ?? ''}`,
      }));
      return [
        path,
        {
          path,
          title,
          content,
          foldedContent,
          body,
          counts,
          length: tokens.length,
          lines,
          positions,
          tags,
        },
      ];
    })
  );

  const search = (query, maxResults = defaults.searchMaxResults, { matchAll = true } = {}) => {
    validateLimit(maxResults);
    if (!query.trim()) {
      return [];
    }
    const parsed = parseQuery(query);
    const { terms, phrases } = parsed;
    const documents = [...prepared.values()].filter((doc) =>
      matchesConstraints(doc.path, doc.title, doc.body, index, parsed, doc.tags)
    );
    const exact = rankDocuments(
      documents,
      terms.map((term) => [term]),
      maxResults,
      matchAll
    );
    if (exact.length || !terms.length) {
      return exact;
    }

    // Only recover typos when exact search is empty; quoted phrases stay literal.
    const vocabulary = new Set(
      documents.flatMap((doc) => [...doc.counts.keys(), ...words(doc.title)])
    );
    const alternatives = terms.map((term) => {
      if (
        phrases.includes(term) ||
        term.length < 5 ||
        words(term).length !== 1 ||
        documents.some((doc) => `${doc.title} ${doc.body}`.includes(term))
      ) {
        return [term];
      }
      return [term, ...[...vocabulary].filter((word) => oneEditApart(term, word))];
    });
    if (alternatives.every((items) => items.length === 1)) {
      return [];
    }
    return rankDocuments(documents, alternatives, maxResults, matchAll).map((result) => ({
      ...result,
      approximate: true,
    }));
  };

  search.filterDocuments = (query) => {
    const parsed = parseQuery(query);
    const filtered = {};
    for (const doc of prepared.values()) {
      if (matchesConstraints(doc.path, doc.title, doc.foldedContent, index, parsed, doc.tags)) {
        filtered[doc.path] = doc.content;
      }
    }
    return filtered;
  };

  search.positionFor = (path, line) => prepared.get(path)?.positions?.get(line);

  return search;
}

function oneEditApart(a, b) {
  if (Math.abs(a.length - b.length) > 1) {
    return false;
  }
  let i = 0;
  while (i < a.length && a[i] === b[i]) {
    i++;
  }
  if (a.length === b.length) {
    return (
      a.slice(i + 1) === b.slice(i + 1) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
    );
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

function rankDocuments(documents, alternatives, maxResults, matchAll) {
  const average = documents.reduce((n, doc) => n + doc.length, 0) / Math.max(1, documents.length);
  const frequencies = alternatives.map(
    (terms) =>
      documents.filter(({ title, body }) =>
        terms.some((term) => title.includes(term) || body.includes(term))
      ).length
  );
  return documents
    .flatMap(({ path, title, body, counts, length, lines }) => {
      const terms = alternatives.map((items) =>
        items.find((term) => `${title} ${body}`.includes(term))
      );
      if (terms.length && !(matchAll ? terms.every(Boolean) : terms.some(Boolean))) {
        return [];
      }
      const matchedTerms = terms.filter(Boolean);
      const queryText = matchedTerms.join(' ');
      let rank = 0;
      const titleWords = new Set(words(title));
      for (const [i, term] of terms.entries()) {
        if (!term) {
          continue;
        }
        // BM25 saturation and length normalization avoid rewarding long, repetitive files.
        const exact = counts.get(term) || 0;
        const tf = exact || body.split(term).length - 1;
        const idf = Math.log(
          1 + (documents.length - frequencies[i] + 0.5) / (frequencies[i] + 0.5)
        );
        const partial = !exact && words(term).length === 1;
        rank +=
          (partial ? 0.35 : 1) *
          idf *
          ((tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * length) / Math.max(1, average))));
        if (title === term) {
          rank += 12;
        } else if (titleWords.has(term)) {
          rank += 6;
        } else if (title.includes(term)) {
          rank += 2;
        }
      }
      if (queryText && title === queryText) {
        rank += 8;
      }
      if (queryText && body.includes(queryText)) {
        rank += 3;
      }
      const headingTerms = new Set();
      const passages = lines
        .map(({ text, line, position, normalized, heading }) => {
          const found = matchedTerms.filter((term) => normalized.includes(term));
          const count = found.length;
          if (heading) {
            found.forEach((term) => headingTerms.add(term));
          }
          const positions = found.map((term) => normalized.indexOf(term));
          const span = count > 1 ? Math.max(...positions) - Math.min(...positions) : 0;
          const proximity = count > 1 ? count / (1 + span / 80) : 0;
          return {
            line,
            position,
            text,
            weight: count + proximity + (heading ? 0.5 : 0),
            proximity,
          };
        })
        .filter((m) => m.weight >= 1)
        .sort((a, b) => b.weight - a.weight || a.line - b.line);
      rank += (passages[0]?.proximity || 0) * 2;
      const matches = passages.slice(0, 4).map(({ line, position, text }) => ({
        line: isTagDocument(path) ? undefined : line,
        ...(position === undefined ? {} : { position }),
        text,
      }));
      rank += headingTerms.size * 2;
      return [{ path, matches, rank, matchedTerms }];
    })
    .sort((a, b) => b.rank - a.rank || a.path.localeCompare(b.path))
    .slice(0, maxResults);
}

/** Rank vault documents with strict tag and phrase filters and single-edit typo recovery. */
export function searchVault(
  contents,
  index,
  query,
  maxResults = defaults.searchMaxResults,
  options = {}
) {
  return createSearchEngine(contents, index)(query, maxResults, options);
}

/** Split a match-centered excerpt into highlighted and plain segments, preserving original Unicode. */
export function searchExcerpt(text, terms, maxLength = 200) {
  const offsets = [];
  let normalized = '';
  let offset = 0;
  for (const character of text) {
    const value = fold(character);
    for (let i = 0; i < value.length; i++) {
      offsets.push(offset);
    }
    normalized += value;
    offset += character.length;
  }
  offsets.push(text.length);
  const ranges = [];
  for (const term of terms.map(fold).filter(Boolean)) {
    let start = normalized.indexOf(term);
    while (start !== -1) {
      ranges.push([offsets[start], offsets[start + term.length]]);
      start = normalized.indexOf(term, start + term.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  // Prefer a window containing multiple matches, rather than always clipping at column 200.
  let start = 0;
  let bestCount = 0;
  let right = 0;
  for (let left = 0; left < ranges.length; left++) {
    const candidate = Math.max(0, ranges[left][0] - 40);
    right = Math.max(left, right);
    while (right < ranges.length && ranges[right][1] <= candidate + maxLength) {
      right++;
    }
    if (right - left > bestCount) {
      start = candidate;
      bestCount = right - left;
    }
  }
  const end = Math.min(text.length, start + maxLength);
  const segments = [];
  let cursor = start;
  if (start) {
    segments.push({ text: '…', match: false });
  }
  for (const [from, to] of ranges) {
    if (to <= cursor || from >= end) {
      continue;
    }
    if (from > cursor) {
      segments.push({ text: text.slice(cursor, from), match: false });
    }
    segments.push({ text: text.slice(Math.max(cursor, from), Math.min(end, to)), match: true });
    cursor = Math.min(end, to);
  }
  if (cursor < end) {
    segments.push({ text: text.slice(cursor, end), match: false });
  }
  if (end < text.length) {
    segments.push({ text: '…', match: false });
  }
  return segments;
}

/**
 * Merge keyword and semantic rankings using reciprocal-rank fusion.
 * This function combines the results from keyword-based and semantic search, giving higher priority to documents that rank well in both, while ensuring a balanced fusion of scores.
 * @param {object[]} keywordResults - An array of search result objects from the keyword search.
 * @param {object[]} semanticResults - An array of search result objects from the semantic search.
 * @param {number} [maxResults] - The maximum number of merged search results to return.
 * @returns {object[]} - An array of merged and ranked search result objects.
 */
export function mergeHybridResults(
  keywordResults,
  semanticResults,
  maxResults = defaults.searchMaxResults
) {
  validateLimit(maxResults);
  const merged = new Map();
  for (const [source, results] of [
    ['keyword', keywordResults],
    ['semantic', semanticResults],
  ]) {
    const seen = new Set();
    results.forEach((result, position) => {
      if (seen.has(result.path)) {
        return;
      }
      seen.add(result.path);
      const item = merged.get(result.path) || {
        path: result.path,
        matches: [],
        sources: [],
        rank: 0,
      };
      // Reciprocal-rank fusion combines unlike scores without treating cosine as BM25.
      item.rank += 1 / (60 + position + 1);
      item.sources.push(source);
      if (result.matchedTerms) {
        item.matchedTerms = result.matchedTerms;
      }
      if (result.approximate) {
        item.approximate = true;
      }
      const matches =
        source === 'keyword'
          ? result.matches
          : [
              {
                line: isTagDocument(result.path) ? undefined : result.line,
                ...(result.position === undefined ? {} : { position: result.position }),
                text: result.text,
              },
            ];
      for (const match of matches) {
        if (
          item.matches.length < 4 &&
          !item.matches.some(
            (existing) =>
              existing.line === match.line &&
              (match.line !== undefined || existing.text === match.text)
          )
        ) {
          item.matches.push(match);
        }
      }
      if (source === 'semantic') {
        item.score = result.score;
      }
      merged.set(result.path, item);
    });
  }
  return [...merged.values()]
    .sort((a, b) => b.rank - a.rank || a.path.localeCompare(b.path))
    .slice(0, maxResults);
}
