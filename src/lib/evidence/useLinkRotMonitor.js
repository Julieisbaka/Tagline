import { useEffect, useRef, useSyncExternalStore } from 'react';

import { DEFAULT_CHECKUP, normalizeCheckup } from './evidenceCheckup.js';
import { runRecordedLinkRotCheck } from './linkRotCheck.js';
import {
  LINK_ROT_INTERVAL_MS,
  cancelAttempt,
  getVaultRecord,
  normalizeRetryCooldownMs,
  readLinkRotState,
  shouldRunBackgroundCheck,
  subscribeLinkRot,
  writeLinkRotState,
} from './linkRotState.js';
import { readStoredJson } from '../shared/storedJson.js';

export { LINK_ROT_KEY } from './linkRotState.js';

const isState = (value) => !!value && typeof value === 'object';

/** Subscribe to the persisted link-rot state for the current vault. */
export function useLinkRotState() {
  return useSyncExternalStore(subscribeLinkRot, readLinkRotState, readLinkRotState);
}

/** Convenience hook returning the current vault's link-check record. */
export function useLinkRotStatus(vaultKey) {
  return getVaultRecord(useLinkRotState(), vaultKey || '');
}

/** Opt-in: weekly idle link check of cited URLs; writes a health report note. */
export function useLinkRotMonitor({ contents, createFile, vaultKey }) {
  const latest = useRef({ contents, createFile });
  latest.current = { contents, createFile };
  useEffect(() => {
    const key = vaultKey || '';
    if (!key) {
      return undefined;
    }
    const state = readLinkRotState();
    if (!state.enabled) {
      return undefined;
    }
    const settings = normalizeCheckup(
      readStoredJson('tagline.evidenceCheckup', DEFAULT_CHECKUP, isState)
    );
    if (
      !shouldRunBackgroundCheck(state, key, Date.now(), {
        intervalMs: LINK_ROT_INTERVAL_MS,
        cooldownMs: normalizeRetryCooldownMs(settings.linkRotRetryHours),
      })
    ) {
      return undefined;
    }
    let canceled = false;
    let started = false;
    const timer = setTimeout(() => {
      started = true;
      runRecordedLinkRotCheck({
        vaultKey: key,
        contents: latest.current.contents,
        createFile: latest.current.createFile,
        settings,
        checkLinks: (urls, options) => window.api.checkEvidenceLinks(urls, options),
        isCanceled: () => canceled,
        shouldRecord: () => !canceled,
      }).catch(() => {
        // The failure is already recorded by runRecordedLinkRotCheck.
      });
    }, 30_000);
    return () => {
      clearTimeout(timer);
      if (started) {
        canceled = true;
        writeLinkRotState(cancelAttempt(readLinkRotState(), key, Date.now()));
      }
    };
  }, [vaultKey]);
}
