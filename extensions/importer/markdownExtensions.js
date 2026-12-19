import { visualExtensions } from '../../src/lib/editor/visualExtensions.js';

const migrationExtensions = {
  wikiLink: {
    markdownTokenizer: {
      name: 'wikiLink',
      level: 'inline',
      start: (src) => src.search(/!?\[\[/),
      tokenize(src) {
        const m = /^(!?)\[\[([^\]|#]+)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/.exec(src);
        if (!m) {
          return undefined;
        }
        return {
          type: 'wikiLink',
          raw: m[0],
          target: m[2],
          heading: m[3] || '',
          alias: m[4] || '',
          embed: !!m[1],
        };
      },
    },
    parseMarkdown: (token) => ({
      type: 'wikiLink',
      attrs: {
        target: token.target,
        heading: token.heading,
        alias: token.alias,
        embed: token.embed,
      },
    }),
    renderMarkdown: (node) => {
      const a = node.attrs;
      return `${a.embed ? '!' : ''}[[${a.target}${a.heading ? '#' + a.heading : ''}${a.alias ? '|' + a.alias : ''}]]`;
    },
  },
  evidenceCheckupComment: {
    markdownTokenizer: {
      name: 'evidenceCheckupComment',
      level: 'block',
      start: (src) => src.indexOf('<!-- Evidence checkup ('),
      tokenize(src) {
        const match =
          /^<!-- Evidence checkup \((citation|link|source|recut)\): ([^\r\n]*?) -->(?:\r?\n|$)/.exec(
            src
          );
        if (!match) {
          return undefined;
        }
        return {
          type: 'evidenceCheckupComment',
          raw: match[0],
          category: match[1],
          text: match[2],
        };
      },
    },
    parseMarkdown: (token) => ({
      type: 'evidenceCheckupComment',
      attrs: { category: token.category, text: token.text },
    }),
    renderMarkdown: (node) =>
      `<!-- Evidence checkup (${node.attrs.category}): ${node.attrs.text} -->`,
  },
  underline: {
    markdownTokenizer: {
      name: 'underline',
      level: 'inline',
      start: (src) => src.indexOf('++'),
      tokenize(src, _tokens, lexer) {
        const match = /^(\+\+)(?!\s)([\s\S]*?[^+\s])(\+\+)/.exec(src);
        if (!match) {
          return undefined;
        }
        return {
          type: 'underline',
          raw: match[0],
          text: match[2],
          tokens: lexer.inlineTokens(match[2]),
        };
      },
    },
    parseMarkdown: (token, helpers) =>
      helpers.applyMark('underline', helpers.parseInline(token.tokens || [])),
    renderMarkdown: (node, helpers) => `++${helpers.renderChildren(node)}++`,
  },
  cardMarker: {
    markdownTokenizer: {
      name: 'cardMarker',
      level: 'block',
      start: (src) => src.indexOf('<!-- card:'),
      tokenize(src) {
        const match = /^<!-- card:(start|end) -->(?:\r?\n|$)/.exec(src);
        return match ? { type: 'cardMarker', raw: match[0], kind: match[1] } : undefined;
      },
    },
    parseMarkdown: (token) => ({ type: 'cardMarker', attrs: { kind: token.kind } }),
    renderMarkdown: (node) => `<!-- card:${node.attrs.kind} -->`,
  },
};

export function markdownExtensions() {
  return visualExtensions().map((extension) => {
    const config = migrationExtensions[extension.name];
    return config ? extension.extend(config) : extension;
  });
}
