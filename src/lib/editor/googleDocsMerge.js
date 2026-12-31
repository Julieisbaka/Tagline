import { parseTagDocument, serializeTagDocument } from './tagDocument.js';

const missing = Symbol('missing');
const clone = (value) => (value === missing ? missing : structuredClone(value));

function equal(left, right) {
  if (left === right) {
    return true;
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  if (Array.isArray(left) !== Array.isArray(right)) {
    return false;
  }
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && equal(left[key], right[key]))
  );
}

function changeRange(base, changed) {
  let start = 0;
  while (start < base.length && start < changed.length && equal(base[start], changed[start])) {
    start++;
  }
  let end = base.length;
  let changedEnd = changed.length;
  while (end > start && changedEnd > start && equal(base[end - 1], changed[changedEnd - 1])) {
    end--;
    changedEnd--;
  }
  return { start, end, replacement: changed.slice(start, changedEnd) };
}

function mergeBlocks(base, local, remote) {
  // Repeated blocks make correspondence ambiguous after insertions or deletions.
  if (
    base.length > 1000 ||
    base.some((item, index) => base.slice(index + 1).some((other) => equal(item, other)))
  ) {
    return null;
  }
  const changes = [changeRange(base, local), changeRange(base, remote)].sort(
    (a, b) => a.start - b.start
  );
  const [first, second] = changes;
  if (
    first.end > second.start ||
    (first.end === second.start && (first.start === first.end || second.start === second.end))
  ) {
    return null;
  }
  return [
    ...base.slice(0, first.start),
    ...first.replacement,
    ...base.slice(first.end, second.start),
    ...second.replacement,
    ...base.slice(second.end),
  ];
}

function variant(value) {
  return value === missing ? { exists: false } : { exists: true, value: clone(value) };
}

function mergeValue(base, local, remote, path, conflicts) {
  if (equal(local, remote)) {
    return clone(local);
  }
  if (equal(base, local)) {
    return clone(remote);
  }
  if (equal(base, remote)) {
    return clone(local);
  }
  if (
    path.join('.') === 'content.content' &&
    Array.isArray(base) &&
    Array.isArray(local) &&
    Array.isArray(remote)
  ) {
    const blocks = mergeBlocks(base, local, remote);
    if (blocks) {
      return clone(blocks);
    }
  }
  const objects = [base, local, remote].every(
    (value) => value !== missing && value && typeof value === 'object' && !Array.isArray(value)
  );
  if (objects) {
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
    const entries = [];
    for (const key of keys) {
      const merged = mergeValue(
        Object.hasOwn(base, key) ? base[key] : missing,
        Object.hasOwn(local, key) ? local[key] : missing,
        Object.hasOwn(remote, key) ? remote[key] : missing,
        [...path, key],
        conflicts
      );
      if (merged !== missing) {
        entries.push([key, merged]);
      }
    }
    return Object.fromEntries(entries);
  }
  conflicts.push({ path, base: variant(base), local: variant(local), remote: variant(remote) });
  return clone(remote);
}

export function mergeGoogleDocsChanges(base, local, remote) {
  const documents = [base, local, remote].map((document) =>
    parseTagDocument(serializeTagDocument(document))
  );
  const conflicts = [];
  const document = mergeValue(...documents, [], conflicts);
  serializeTagDocument(document);
  return { document, conflicts };
}

export function resolveGoogleDocsConflicts(merge, choices) {
  if (!merge || !Array.isArray(merge.conflicts) || !Array.isArray(choices)) {
    throw new Error('Merge results and conflict choices are required.');
  }
  if (choices.length !== merge.conflicts.length) {
    throw new Error('Every merge conflict requires a choice.');
  }
  const document = structuredClone(merge.document);
  merge.conflicts.forEach((conflict, index) => {
    const choice = choices[index];
    if (choice !== 'local' && choice !== 'remote') {
      throw new Error('Each conflict choice must be local or remote.');
    }
    let parent = document;
    for (const key of conflict.path.slice(0, -1)) {
      if (!parent || !Object.hasOwn(parent, key)) {
        throw new Error('The conflict path is no longer valid.');
      }
      parent = parent[key];
    }
    const key = conflict.path.at(-1);
    const selected = conflict[choice];
    if (selected.exists) {
      Object.defineProperty(parent, key, {
        value: structuredClone(selected.value),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else {
      delete parent[key];
    }
  });
  serializeTagDocument(document);
  return document;
}
