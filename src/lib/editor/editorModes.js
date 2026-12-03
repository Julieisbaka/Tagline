import { isCanvas, isFlow } from '../vault/vault.js';

const valid = (value) => value === 'visual' || value === 'edit';

export function defaultEditorMode(settings, path) {
  const key =
    typeof path === 'string' && isFlow(path)
      ? 'flowEditorMode'
      : typeof path === 'string' && isCanvas(path)
        ? 'canvasEditorMode'
        : 'editorMode';
  return valid(settings[key]) ? settings[key] : 'visual';
}
