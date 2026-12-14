/**
 * Build the jump target produced when a search result is opened.
 *
 * JSON document matches carry editor positions; flow matches carry synthetic
 * lines and a cell map. Legacy Markdown callers can still pass a bare line.
 *
 * @param {string} path - Vault path being opened.
 * @param {number|{line?: number, position?: number, cellMap?: Array}} line - Line number or payload.
 * @param {number} [now] - Jump sequence value (defaults to current time).
 * @returns {{path: string, line: number|undefined, position?: number, cellMap: Array|undefined, n: number}}
 */
export function makeJump(path, line, now = Date.now()) {
  const payload = line && typeof line === 'object' ? line : { line };
  return {
    path,
    line: payload.line,
    cellMap: payload.cellMap,
    ...(payload.position === undefined ? {} : { position: payload.position }),
    n: now,
  };
}
