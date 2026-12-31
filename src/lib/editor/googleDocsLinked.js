import { googleDocsToTagDocument } from './googleDocsConversion.js';
import {
  applyGoogleDocsReconciliation,
  prepareGoogleDocsReconciliation,
} from './googleDocsEditing.js';
import { parseTagDocument, serializeTagDocument } from './tagDocument.js';

export const GOOGLE_DOCS_LINK = '_taglineGoogleDocs';
const MAX_VAULT_FILE_BYTES = 5 * 1024 * 1024;
const ID = /^[A-Za-z0-9_-]{1,256}$/;

function checkedSource(document) {
  const source = serializeTagDocument(document);
  if (new TextEncoder().encode(source).length > MAX_VAULT_FILE_BYTES) {
    throw new Error('The linked document and its merge base exceed the vault file size limit.');
  }
  return source;
}

function checkedRemote(remote, documentId) {
  if (
    !remote ||
    remote.documentId !== documentId ||
    typeof remote.revisionId !== 'string' ||
    !remote.revisionId
  ) {
    throw new Error('Google did not return the expected document and revision.');
  }
  return remote;
}

export function googleDocsLink(document) {
  if (!Object.hasOwn(document.metadata, GOOGLE_DOCS_LINK)) {
    return null;
  }
  const link = document.metadata[GOOGLE_DOCS_LINK];
  if (
    !link ||
    link.version !== 1 ||
    typeof link.documentId !== 'string' ||
    !ID.test(link.documentId) ||
    typeof link.connectionId !== 'string' ||
    !ID.test(link.connectionId) ||
    typeof link.accountEmail !== 'string' ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(link.accountEmail) ||
    typeof link.revisionId !== 'string' ||
    !link.revisionId ||
    !link.base
  ) {
    throw new Error('The Google Docs link metadata is invalid.');
  }
  const base = parseTagDocument(serializeTagDocument(link.base));
  if (Object.keys(base.metadata).length) {
    throw new Error('The Google Docs merge base is invalid.');
  }
  return link;
}

export function createLinkedGoogleDocument({ remote, connectionId, account }) {
  if (typeof remote?.documentId !== 'string' || !ID.test(remote.documentId)) {
    throw new Error('Google did not return a valid document ID.');
  }
  checkedRemote(remote, remote.documentId);
  const converted = googleDocsToTagDocument(remote);
  const document = {
    ...converted.document,
    metadata: {
      [GOOGLE_DOCS_LINK]: {
        version: 1,
        documentId: remote.documentId,
        connectionId,
        accountEmail: account?.email,
        revisionId: remote.revisionId,
        base: converted.document,
      },
    },
  };
  googleDocsLink(document);
  return { source: checkedSource(document), warnings: converted.warnings };
}

export async function prepareLinkedGoogleDocument({ readLocal, readRemote }) {
  const source = await readLocal();
  const document = parseTagDocument(source);
  const link = googleDocsLink(document);
  if (!link) {
    throw new Error('This document is not linked to Google Docs.');
  }
  const local = { ...document, metadata: {} };
  const prepared = await prepareGoogleDocsReconciliation({
    base: link.base,
    readLocal: () => local,
    readRemote: async () => checkedRemote(await readRemote(link), link.documentId),
  });
  return { source, link, prepared };
}

export async function applyLinkedGoogleDocument({ result, choices, readLocal, readRemote, save }) {
  let localOnly = false;
  await applyGoogleDocsReconciliation({
    prepared: result.prepared,
    choices,
    commit: async ({ document, expectedRemoteRevision, remoteBase }) => {
      if ((await readLocal()) !== result.source) {
        throw new Error('The local document changed. Refresh again before applying.');
      }
      const current = checkedRemote(await readRemote(result.link), result.link.documentId);
      if (current.revisionId !== expectedRemoteRevision) {
        throw new Error('The Google document changed. Refresh again before applying.');
      }
      if ((await readLocal()) !== result.source) {
        throw new Error('The local document changed. Refresh again before applying.');
      }
      const original = parseTagDocument(result.source);
      localOnly = JSON.stringify(document.content) !== JSON.stringify(remoteBase.content);
      const source = checkedSource({
        ...document,
        metadata: {
          ...original.metadata,
          [GOOGLE_DOCS_LINK]: {
            ...result.link,
            revisionId: expectedRemoteRevision,
            base: remoteBase,
          },
        },
      });
      await save(source, result.source);
    },
  });
  return { localOnly };
}
