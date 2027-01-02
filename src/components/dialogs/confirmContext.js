import { createContext, useContext } from 'react';

export const Confirmation = createContext(null);
export const useConfirm = () => useContext(Confirmation);

export function normalizeConfirmRequest(input) {
  if (typeof input === 'string') {
    return {
      message: input,
      title: null,
      confirmLabel: null,
      cancelLabel: null,
      tone: 'default',
    };
  }
  return {
    message: input?.message ?? '',
    title: input?.title || null,
    confirmLabel: input?.confirmLabel || null,
    cancelLabel: input?.cancelLabel || null,
    tone: input?.tone === 'danger' ? 'danger' : 'default',
  };
}
