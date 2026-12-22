import { importMarkdown } from './documentImport.js';

export function importMarkdownVault(snapshot) {
  const documents = [];
  const warnings = [];
  const files = snapshot.files
    .filter(
      (file) =>
        /\.md$/i.test(file.path) && !file.path.split('/').some((part) => part.startsWith('.'))
    )
    .sort((a, b) => a.path.localeCompare(b.path));
  for (const file of files) {
    try {
      const bytes = Uint8Array.from(atob(file.base64), (character) => character.charCodeAt(0));
      const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const imported = importMarkdown(source);
      documents.push({
        path: file.path.replace(/\.md$/i, '.tagdoc'),
        content: `${JSON.stringify(imported.document, null, 2)}\n`,
      });
      warnings.push(...imported.warnings.map((warning) => `${file.path}: ${warning}`));
    } catch (error) {
      warnings.push(`${file.path}: ${error.message}`);
    }
  }
  return { documents, warnings };
}
