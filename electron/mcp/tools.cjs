const fs = require('node:fs/promises');
const path = require('node:path');
const { listVault, readVaultSnapshot } = require('../vaultFiles.cjs');
const { ToolError, flatten, MCP_DOCUMENT_EXTS } = require('./vault.cjs');

async function tagDocumentApi() {
  return import('../../src/lib/editor/tagDocument.js');
}

function tagNodeText(node) {
  if (node.type === 'text') {
    return node.text;
  }
  if (node.type === 'hardBreak') {
    return '\n';
  }
  if (node.type === 'wikiLink') {
    return node.attrs?.alias || node.attrs?.target || '';
  }
  if (node.type === 'evidenceCheckupComment') {
    return `Evidence checkup: ${node.attrs?.text || ''}`;
  }
  const text = (node.content || []).map(tagNodeText).join('');
  if (node.type === 'citation') {
    const citation = ['author', 'year', 'title', 'publication', 'url', 'accessed']
      .map((field) => node.attrs?.[field])
      .filter(Boolean)
      .join(', ');
    return citation || text;
  }
  if (node.type === 'card') {
    return text;
  }
  return text;
}

function tagDocumentBlocks(document) {
  const blocks = (document.content.content || []).map((node, index) => ({
    nodePath: [index],
    text: tagNodeText(node).trim(),
  }));
  const tags = document.metadata.tags;
  if (Array.isArray(tags) && tags.length) {
    blocks.unshift({ nodePath: [], text: `Tags: ${tags.join(', ')}` });
  }
  return blocks;
}

function createTools(
  {
    getVaultRoot,
    getAllowWrites,
    getAllowModels,
    getLocalModels,
    writeNote,
    renamePath,
    trashItem,
    notifyChanged,
    openNote,
    version,
    root,
    resolve,
    requireWrites,
    requireModels,
    exists,
    checkContent,
    readNote,
  },
  evidenceTools
) {
  const pathProperty = (description) => ({ type: 'string', description });
  return [
    {
      name: 'get_status',
      title: 'Tagline status',
      description:
        'Report the Tagline version, the open vault, and whether agents may change notes.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
      run: async () => {
        const base = getVaultRoot();
        return {
          app: 'Tagline',
          version,
          vaultOpen: !!base,
          vaultName: base ? path.basename(base) : null,
          allowWrites: !!getAllowWrites(),
          allowModels: !!getAllowModels(),
          noteExtensions: MCP_DOCUMENT_EXTS,
        };
      },
    },
    {
      name: 'local_model_status',
      title: 'Local model status',
      description:
        'Report whether agent model access is enabled and each local model is loaded or busy.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
      run: async () => {
        const models = getLocalModels();
        return {
          allowed: !!getAllowModels(),
          models: models
            ? Object.fromEntries(
                Object.entries(models).map(([name, model]) => [name, model.status()])
              )
            : {},
        };
      },
    },
    {
      name: 'embed_text',
      title: 'Embed text locally',
      description:
        'Generate a normalized embedding with the loaded local semantic search model. Long text may be truncated by the model.',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', minLength: 1, maxLength: 10000 } },
        required: ['text'],
      },
      annotations: { readOnlyHint: true },
      run: async ({ text } = {}) => {
        if (typeof text !== 'string' || text.length > 10000) {
          throw new ToolError('text must be a string of at most 10000 characters.');
        }
        return {
          model: 'Xenova/all-MiniLM-L6-v2',
          vector: await requireModels().embeddings.embed(text),
        };
      },
    },
    {
      name: 'summarize_text',
      title: 'Summarize text locally',
      description:
        'Summarize text with the loaded local summary model. Long inputs may be truncated.',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', minLength: 1, maxLength: 500000 } },
        required: ['text'],
      },
      annotations: { readOnlyHint: true },
      run: async ({ text } = {}) => {
        if (typeof text !== 'string' || text.length > 500000) {
          throw new ToolError('text must be a string of at most 500000 characters.');
        }
        return { summary: await requireModels().summary.summarize(text) };
      },
    },
    {
      name: 'analyze_hypotheses',
      title: 'Analyze hypotheses locally',
      description:
        'Score whether passages support hypotheses using the loaded Political DEBATE model. Scores are estimates, not verified facts.',
      inputSchema: {
        type: 'object',
        properties: {
          premise: { type: 'string', minLength: 1, maxLength: 200000 },
          hypotheses: {
            type: 'array',
            minItems: 1,
            maxItems: 10,
            items: { type: 'string', maxLength: 400 },
          },
        },
        required: ['premise', 'hypotheses'],
      },
      annotations: { readOnlyHint: true },
      run: async ({ premise, hypotheses } = {}) => {
        const models = requireModels();
        if (
          typeof premise !== 'string' ||
          premise.length > 200000 ||
          !Array.isArray(hypotheses) ||
          hypotheses.length < 1 ||
          hypotheses.length > 10 ||
          hypotheses.some((item) => typeof item !== 'string' || !item.trim() || item.length > 400)
        ) {
          throw new ToolError('Provide text and 1 to 10 hypotheses of up to 400 characters each.');
        }
        return models.nli.analyze({ premise, hypotheses });
      },
    },
    {
      name: 'list_notes',
      title: 'List notes',
      description:
        'List notes, flows (.flow), canvases (.canvas) and JSON files in the vault, optionally within a folder.',
      inputSchema: {
        type: 'object',
        properties: { folder: pathProperty('Vault-relative folder. Omit for the whole vault.') },
      },
      annotations: { readOnlyHint: true },
      run: async ({ folder } = {}) => {
        const { rel } = resolve(folder ?? '', { allowRoot: true });
        const prefix = rel ? `${rel}/` : '';
        const files = flatten(await listVault(root())).filter(
          (file) =>
            file.path.startsWith(prefix) &&
            MCP_DOCUMENT_EXTS.includes(path.extname(file.path).toLowerCase())
        );
        return {
          count: files.length,
          notes: files
            .slice(0, 2000)
            .map((file) => ({ path: file.path, modified: new Date(file.mtime).toISOString() })),
          truncated: files.length > 2000,
        };
      },
    },
    {
      name: 'read_note',
      title: 'Read note',
      description: 'Read the full text of a note, flow, or canvas file.',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathProperty('Vault-relative path. ".tagdoc" is assumed when omitted.'),
        },
        required: ['path'],
      },
      annotations: { readOnlyHint: true },
      run: async ({ path: rel } = {}) => {
        const note = await readNote(rel);
        return { path: note.rel, content: note.text };
      },
    },
    {
      name: 'get_outline',
      title: 'Note outline',
      description: 'List TagDocument headings with their levels and node paths.',
      inputSchema: {
        type: 'object',
        properties: { path: pathProperty('Vault-relative note path.') },
        required: ['path'],
      },
      annotations: { readOnlyHint: true },
      run: async ({ path: rel } = {}) => {
        const note = await readNote(rel);
        if (path.extname(note.rel).toLowerCase() !== '.tagdoc') {
          throw new ToolError('Note outlines require a Tagline document.');
        }
        const { parseTagDocument } = await tagDocumentApi();
        const document = parseTagDocument(note.text);
        const headings = [];
        const visit = (node, nodePath) => {
          if (node.type === 'heading') {
            headings.push({
              level: node.attrs?.level || 1,
              text: tagNodeText(node).trim(),
              nodePath,
            });
          }
          (node.content || []).forEach((child, index) => visit(child, [...nodePath, index]));
        };
        visit(document.content, []);
        return { path: note.rel, headings };
      },
    },
    {
      name: 'search_notes',
      title: 'Search notes',
      description:
        'Case-insensitive text search across vault documents. Tagline documents return matching text blocks with node paths.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Text to find.' },
          limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum matches.' },
        },
        required: ['query'],
      },
      annotations: { readOnlyHint: true },
      run: async ({ query, limit = 25 } = {}) => {
        if (typeof query !== 'string' || !query.trim()) {
          throw new ToolError('query is required.');
        }
        const max = Math.min(Math.max(Number.isInteger(limit) ? limit : 25, 1), 100);
        const needle = query.toLowerCase();
        const matches = [];
        const { contents } = await readVaultSnapshot(root(), { extensions: MCP_DOCUMENT_EXTS });
        for (const [file, text] of Object.entries(contents)) {
          if (!MCP_DOCUMENT_EXTS.includes(path.extname(file).toLowerCase())) {
            continue;
          }
          if (file.toLowerCase().includes(needle)) {
            matches.push({ path: file, line: 0, text: '(file name)' });
          }
          if (path.extname(file).toLowerCase() === '.tagdoc') {
            const { parseTagDocument } = await tagDocumentApi();
            const document = parseTagDocument(text);
            for (const block of tagDocumentBlocks(document)) {
              if (block.text.toLowerCase().includes(needle) && matches.length < max) {
                matches.push({
                  path: file,
                  nodePath: block.nodePath,
                  text: block.text.slice(0, 300),
                });
              }
            }
          } else {
            const lines = text.split(/\r?\n/);
            for (let i = 0; i < lines.length && matches.length < max; i++) {
              if (lines[i].toLowerCase().includes(needle)) {
                matches.push({ path: file, line: i + 1, text: lines[i].trim().slice(0, 300) });
              }
            }
          }
          if (matches.length >= max) {
            break;
          }
        }
        return { query, count: matches.length, matches: matches.slice(0, max) };
      },
    },
    ...evidenceTools,
    {
      name: 'write_note',
      title: 'Write note',
      description:
        'Create a note, or replace an existing one when overwrite is true. Replaced text is kept in revision history.',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathProperty(
            'Vault-relative path. ".tagdoc" is added when no known extension is given.'
          ),
          content: { type: 'string' },
          overwrite: { type: 'boolean', description: 'Replace the note if it already exists.' },
        },
        required: ['path', 'content'],
      },
      annotations: { destructiveHint: true },
      run: async ({ path: rel, content, overwrite = false } = {}) => {
        requireWrites();
        checkContent(content);
        const target = resolve(rel, { note: true });
        if (path.extname(target.rel).toLowerCase() === '.tagdoc') {
          const { parseTagDocument, serializeTagDocument } = await tagDocumentApi();
          try {
            content = serializeTagDocument(parseTagDocument(content));
          } catch (error) {
            throw new ToolError(`Invalid Tagline JSON document: ${error.message}`);
          }
        }
        const created = await writeNote(
          target.rel,
          async (full) => {
            const existed = await exists(full);
            if (existed && overwrite !== true) {
              throw new ToolError(
                `${target.rel} already exists. Pass overwrite: true to replace it.`
              );
            }
            return { content, result: !existed };
          },
          target.root
        );
        notifyChanged();
        return { path: target.rel, created };
      },
    },
    {
      name: 'append_to_note',
      title: 'Append to note',
      description:
        'Append content to a TagDocument as paragraphs, creating it when it does not exist.',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathProperty('Vault-relative path. ".tagdoc" is assumed when omitted.'),
          content: { type: 'string' },
        },
        required: ['path', 'content'],
      },
      annotations: { destructiveHint: false },
      run: async ({ path: rel, content } = {}) => {
        requireWrites();
        checkContent(content);
        const target = resolve(rel, { note: true });
        if (path.extname(target.rel).toLowerCase() === '.tagdoc') {
          const { createTagDocument, parseTagDocument, serializeTagDocument } =
            await tagDocumentApi();
          const paragraphs = content.split(/\r\n|\r|\n/).map((line) => ({
            type: 'paragraph',
            ...(line ? { content: [{ type: 'text', text: line }] } : {}),
          }));
          const characters = await writeNote(
            target.rel,
            async (full) => {
              const existsAlready = await exists(full);
              let document;
              if (existsAlready) {
                try {
                  document = parseTagDocument(await fs.readFile(full, 'utf8'));
                } catch (error) {
                  throw new ToolError(`Invalid existing Tagline JSON document: ${error.message}`);
                }
              } else {
                document = createTagDocument({ type: 'doc', content: [] });
              }
              document.content.content.push(...paragraphs);
              const next = serializeTagDocument(document);
              checkContent(next);
              return { content: next, result: next.length };
            },
            target.root
          );
          notifyChanged();
          return { path: target.rel, characters };
        }
        const characters = await writeNote(
          target.rel,
          async (full) => {
            const current = (await exists(full)) ? await fs.readFile(full, 'utf8') : '';
            const separator = current && !current.endsWith('\n') ? '\n' : '';
            const next = `${current}${separator}${content}`;
            checkContent(next);
            return { content: next, result: next.length };
          },
          target.root
        );
        notifyChanged();
        return { path: target.rel, characters };
      },
    },
    {
      name: 'create_folder',
      title: 'Create folder',
      description: 'Create a folder in the vault, including missing parent folders.',
      inputSchema: {
        type: 'object',
        properties: { path: pathProperty('Vault-relative folder path.') },
        required: ['path'],
      },
      annotations: { destructiveHint: false },
      run: async ({ path: rel } = {}) => {
        requireWrites();
        const target = resolve(rel);
        await fs.mkdir(target.full, { recursive: true });
        notifyChanged();
        return { path: target.rel };
      },
    },
    {
      name: 'rename_path',
      title: 'Rename or move',
      description:
        'Rename or move a note or folder. Revision history moves with it; existing destinations are never overwritten.',
      inputSchema: {
        type: 'object',
        properties: { from: pathProperty('Current path.'), to: pathProperty('New path.') },
        required: ['from', 'to'],
      },
      annotations: { destructiveHint: true },
      run: async ({ from, to } = {}) => {
        requireWrites();
        const source = resolve(from);
        const stat = await fs.stat(source.full).catch(() => null);
        if (!stat) {
          throw new ToolError(`Not found: ${source.rel}`);
        }
        if (stat.isFile() && /\.md$/i.test(source.rel)) {
          throw new ToolError('Markdown files are not Tagline vault documents.');
        }
        const sourceExtension = path.posix.extname(source.rel).toLowerCase();
        const destination = resolve(to, {
          note: stat.isFile() && ['.tagdoc', '.flow', '.canvas', '.json'].includes(sourceExtension),
          vaultRoot: source.root,
        });
        const result = await renamePath(source.rel, destination.rel, source.root);
        if (!result.ok) {
          throw new ToolError(`${destination.rel} already exists.`);
        }
        notifyChanged();
        return { from: source.rel, to: result.path };
      },
    },
    {
      name: 'delete_path',
      title: 'Delete (move to trash)',
      description: 'Move a note or folder to the operating system trash. It can be restored there.',
      inputSchema: {
        type: 'object',
        properties: { path: pathProperty('Vault-relative path to delete.') },
        required: ['path'],
      },
      annotations: { destructiveHint: true },
      run: async ({ path: rel } = {}) => {
        requireWrites();
        const target = resolve(rel);
        if (!(await exists(target.full))) {
          throw new ToolError(`Not found: ${target.rel}`);
        }
        if (/\.md$/i.test(target.rel) && (await fs.stat(target.full)).isFile()) {
          throw new ToolError('Markdown files are not Tagline vault documents.');
        }
        await trashItem(target.full, target.root);
        notifyChanged();
        return { path: target.rel, trashed: true };
      },
    },
    {
      name: 'open_note',
      title: 'Open note in Tagline',
      description: 'Open a note in a Tagline tab so the user can see it.',
      inputSchema: {
        type: 'object',
        properties: { path: pathProperty('Vault-relative note path.') },
        required: ['path'],
      },
      annotations: { readOnlyHint: true },
      run: async ({ path: rel } = {}) => {
        const note = await readNote(rel);
        openNote(note.rel);
        return { path: note.rel, opened: true };
      },
    },
  ];
}

module.exports = { createTools };
