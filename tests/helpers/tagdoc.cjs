const text = (value, marks = []) => ({
  type: 'text',
  text: value,
  ...(marks.length ? { marks } : {}),
});
const paragraph = (value) => ({
  type: 'paragraph',
  ...(value ? { content: typeof value === 'string' ? [text(value)] : value } : {}),
});
const heading = (value, level = 1) => ({
  type: 'heading',
  attrs: { level },
  content: typeof value === 'string' ? [text(value)] : value,
});
const wikiLink = (target, attrs = {}) => ({ type: 'wikiLink', attrs: { target, ...attrs } });
const tagdoc = (content = [paragraph()], metadata = {}) =>
  JSON.stringify(
    {
      type: 'tagline-document',
      version: 1,
      metadata,
      content: {
        type: 'doc',
        content: typeof content === 'string' ? content.split('\n').map(paragraph) : content,
      },
    },
    null,
    2
  );

module.exports = { tagdoc, text, paragraph, heading, wikiLink };
