import { parseFlow } from '../../electron/flow.mjs';

function upgradeVersion(source) {
  let depth = 0;
  const versions = [];
  for (let i = 0; i < source.length; i++) {
    const character = source[i];
    if (character === '"') {
      const start = i;
      for (i++; i < source.length; i++) {
        if (source[i] === '\\') {
          i++;
        } else if (source[i] === '"') {
          break;
        }
      }
      if (depth !== 1 || JSON.parse(source.slice(start, i + 1)) !== 'version') {
        continue;
      }
      let next = i + 1;
      while (/\s/.test(source[next] || '')) {
        next++;
      }
      if (source[next] !== ':') {
        continue;
      }
      next++;
      while (/\s/.test(source[next] || '')) {
        next++;
      }
      const value = source.slice(next).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
      if (!value) {
        throw new Error('Invalid version value.');
      }
      versions.push({ start: next, end: next + value[0].length });
    } else if (character === '{' || character === '[') {
      depth++;
    } else if (character === '}' || character === ']') {
      depth--;
    }
  }
  if (versions.length !== 1) {
    throw new Error('Flow must have exactly one top-level version property.');
  }
  const { start, end } = versions[0];
  return `${source.slice(0, start)}2${source.slice(end)}`;
}

export function migrateFlows(snapshot) {
  const changes = [];
  const encoder = new TextEncoder();
  for (const file of snapshot.files.filter((item) => /\.flow$/i.test(item.path))) {
    try {
      const bytes = Uint8Array.from(atob(file.base64), (character) => character.charCodeAt(0));
      const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      const content = source.startsWith('\uFEFF') ? source.slice(1) : source;
      const data = JSON.parse(content);
      if (data?.version !== 1) {
        continue;
      }
      parseFlow(content);
      const output = upgradeVersion(source);
      parseFlow(output.startsWith('\uFEFF') ? output.slice(1) : output);
      let binary = '';
      const encoded = encoder.encode(output);
      for (let offset = 0; offset < encoded.length; offset += 32768) {
        binary += String.fromCharCode(...encoded.subarray(offset, offset + 32768));
      }
      changes.push({ path: file.path, base64: btoa(binary) });
    } catch (error) {
      throw new Error(`Cannot migrate ${file.path}: ${error.message}`, { cause: error });
    }
  }
  return changes;
}
