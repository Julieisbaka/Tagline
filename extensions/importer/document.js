export function documentResult(content, warnings) {
  const document = {
    type: 'tagline-document',
    version: 1,
    metadata: {},
    content: { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] },
  };
  if (JSON.stringify(document).length > 4_900_000) {
    throw new Error('The imported document exceeds the extension document size limit.');
  }
  return { document, warnings: [...warnings] };
}

export function requireBytes(source) {
  if (!(source instanceof Uint8Array) || !source.length || source.length > 20 * 1024 * 1024) {
    throw new Error('Choose a nonempty document up to 20 MB.');
  }
}
