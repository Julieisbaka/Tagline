import fs from 'node:fs/promises';
import path from 'node:path';
import { parseDocument, isMap } from 'yaml';

const MIGRATION_TAG_PATTERN = /(^|[\s(])#([A-Za-z][\w/-]*)/g;

export function migrationSplitFrontmatter(content) {
  const opening = /^(?:\uFEFF)?---[ \t]*\r?\n/.exec(content);
  if (!opening) {
    return { prefix: '', raw: null, body: content, offset: 0, error: '' };
  }
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/gm;
  closing.lastIndex = opening[0].length;
  const end = closing.exec(content);
  if (!end) {
    return {
      prefix: '',
      raw: null,
      body: content,
      offset: 0,
      error: 'Missing closing YAML frontmatter delimiter.',
    };
  }
  const offset = end.index + end[0].length;
  return {
    prefix: content.slice(0, offset),
    raw: content.slice(opening[0].length, end.index),
    body: content.slice(offset),
    offset,
    error: '',
  };
}

export function migrationReadTags(content) {
  const parts = migrationSplitFrontmatter(content);
  if (parts.error || parts.raw === null) {
    return [];
  }
  const document = parseDocument(parts.raw);
  const problem = document.errors[0] || document.warnings[0];
  if (problem) {
    throw new Error(problem.message);
  }
  const data = (isMap(document.contents) ? document.toJS() : {}) || {};
  const value = data.tags;
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,]+/) : [];
  const tags = [];
  for (const tag of values) {
    const cleaned = typeof tag === 'string' ? tag.trim().replace(/^#+/, '').toLowerCase() : '';
    if (/^[a-z][\w/-]*$/.test(cleaned) && !tags.includes(cleaned)) {
      tags.push(cleaned);
    }
  }
  return tags;
}

export function migrationInlineTags(content) {
  const parts = migrationSplitFrontmatter(content);
  const text = parts.body
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/^#{1,6}[ \t]+.*$/gm, '');
  const found = new Set();
  for (const match of text.matchAll(MIGRATION_TAG_PATTERN)) {
    found.add(match[2].toLowerCase());
  }
  return [...found];
}

export function migrationWriteTags(content, tags) {
  const newline = content.includes('\r\n') ? '\r\n' : '\n';
  const parts = migrationSplitFrontmatter(content);
  const document = parseDocument((parts.raw && parts.raw.trim()) || 'tags: []');
  const problem = document.errors[0] || document.warnings[0];
  if (problem) {
    throw new Error(problem.message);
  }
  document.set('tags', tags);
  const yaml = document.toString().replace(/\n/g, newline);
  if (parts.raw === null) {
    return `---\n${yaml}---\n${parts.body ? newline : ''}${parts.body}`.replace(/\n/g, newline);
  }
  const opening = /^(?:\uFEFF)?---[ \t]*\r?\n/.exec(content)[0];
  const closing = parts.prefix.slice(opening.length + parts.raw.length);
  return `${opening}${yaml}${closing}${parts.body}`;
}

export async function migrateInlineTags(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      await migrateInlineTags(full);
      continue;
    }
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) {
      continue;
    }
    const content = await fs.readFile(full, 'utf8');
    const existing = new Set(migrationReadTags(content));
    const additions = migrationInlineTags(content).filter((tag) => !existing.has(tag));
    if (!additions.length) {
      continue;
    }
    const tags = [...existing];
    for (const tag of additions) {
      if (!tags.includes(tag)) {
        tags.push(tag);
      }
    }
    await fs.writeFile(full, migrationWriteTags(content, tags), 'utf8');
  }
}

export async function validateInlineTags(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      await validateInlineTags(full);
      continue;
    }
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) {
      continue;
    }
    const content = await fs.readFile(full, 'utf8');
    const parts = migrationSplitFrontmatter(content);
    if (parts.error || parts.raw === null) {
      continue;
    }
    const document = parseDocument(parts.raw);
    const problem = document.errors[0] || document.warnings[0];
    if (problem) {
      throw new Error(`Invalid YAML frontmatter: ${problem.message}`);
    }
  }
}

export function migrationSteps() {
  return [tagMigrationStep()];
}

export function tagMigrationStep() {
  return {
    version: 4,
    title: 'Migrate inline tags to structured tags',
    description: 'Move inline #tags from note text into the frontmatter tags property.',
    async up(stagingRoot) {
      await migrateInlineTags(stagingRoot);
    },
    async validate(stagingRoot) {
      await validateInlineTags(stagingRoot);
    },
  };
}
