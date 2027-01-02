import { useEffect, useState } from 'react';
import { baseName } from '../lib/vault/vault.js';

export function useNoteTitleRename(path, onRename) {
  const [title, setTitle] = useState(() => baseName(path));
  const [renameSubmitting, setRenameSubmitting] = useState(false);
  const [renameError, setRenameError] = useState('');

  useEffect(() => {
    setTitle(baseName(path));
    setRenameError('');
  }, [path]);

  const commitTitle = () => {
    if (renameSubmitting) {
      return;
    }
    const next = title.trim();
    if (!next || next === baseName(path)) {
      setTitle(baseName(path));
      return;
    }
    setRenameSubmitting(true);
    onRename(path, next, (error, result) => {
      setRenameSubmitting(false);
      setRenameError(error || '');
      setTitle(error ? baseName(path) : baseName(result || path));
    });
  };

  return {
    title,
    setTitle,
    renameSubmitting,
    renameError,
    commitTitle,
  };
}
