import { googleDocsToTagDocument } from './googleDocsConversion.js';
import { mergeGoogleDocsChanges, resolveGoogleDocsConflicts } from './googleDocsMerge.js';
import { parseTagDocument, serializeTagDocument } from './tagDocument.js';

export async function prepareGoogleDocsReconciliation({ base, readLocal, readRemote }) {
  const local = parseTagDocument(serializeTagDocument(await readLocal()));
  const remote = await readRemote();
  if (!remote || typeof remote.revisionId !== 'string' || !remote.revisionId) {
    throw new Error('A Google document revision is required for reconciliation.');
  }
  const converted = googleDocsToTagDocument(remote);
  const merge = mergeGoogleDocsChanges(base, local, converted.document);
  return {
    local,
    remote: converted.document,
    remoteRevision: remote.revisionId,
    warnings: converted.warnings,
    merge,
  };
}

export async function applyGoogleDocsReconciliation({ prepared, choices, commit }) {
  if (!prepared || typeof prepared.remoteRevision !== 'string' || !prepared.remoteRevision) {
    throw new Error('A prepared reconciliation and remote revision are required.');
  }
  const document = resolveGoogleDocsConflicts(prepared.merge, choices);
  // The host must check the remote revision, guard the local write, and retain the prior copy.
  await commit({
    document,
    expectedLocal: prepared.local,
    expectedRemoteRevision: prepared.remoteRevision,
    remoteBase: prepared.remote,
  });
  return document;
}
