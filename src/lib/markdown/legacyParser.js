import { MarkdownManager } from '@tiptap/markdown';

const marked = new MarkdownManager({ extensions: [] }).instance;

export const legacyMarkdown = {
  lexer(source, extensions = []) {
    const inline = extensions.map(
      (extension) =>
        function tokenizer(input, tokens) {
          return extension.tokenizer.call(this, input, tokens);
        }
    );
    const startInline = extensions
      .filter((extension) => extension.start)
      .map(
        (extension) =>
          function start(input) {
            return extension.start.call(this, input);
          }
      );
    return marked.Lexer.lex(source, {
      gfm: true,
      breaks: true,
      extensions: extensions.length
        ? { renderers: {}, childTokens: {}, inline, startInline }
        : undefined,
    });
  },
};
