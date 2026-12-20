import fileActions from './fileActions.json' with { type: 'json' };
import statusItems from './statusItems.json' with { type: 'json' };

export const FILE_ACTIONS = fileActions;
export const STATUS_ITEMS = statusItems;

/**
 * Normalize the visible workspace item order against the supplied catalog.
 * @param {unknown} value - The current order of workspace items.
 * @param {object[]} catalog - The catalog of all available workspace items.
 * @returns {string[]} - The normalized array of workspace item IDs.
 */
export function normalizeWorkspaceItems(value, catalog) {
  const ids = catalog.map((item) => item.id);
  return Array.isArray(value) ? [...new Set(value.filter((id) => ids.includes(id)))] : ids;
}

/**
 * Move one workspace item to another item's position without mutating the input.
 * @param {string[]} items - The current array of workspace item IDs.
 * @param {string} id - The ID of the workspace item to move.
 * @param {string} target - The ID of the target workspace item to move before.
 * @returns {string[]} - The new array of workspace item IDs with the item moved.
 */
export function moveWorkspaceItem(items, id, target) {
  if (id === target || !items.includes(id) || !items.includes(target)) {
    return items;
  }
  const next = [...items];
  next.splice(items.indexOf(id), 1);
  next.splice(items.indexOf(target), 0, id);
  return next;
}
