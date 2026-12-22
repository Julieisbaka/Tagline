/**
 * Determine whether a document contains the specified text, ignoring whitespace differences.
 */
export function containsEvidence(document, text) {
  const normalize = (value) => value.replace(/\s+/g, ' ').trim();
  const needle = normalize(text || '');
  return !!needle && normalize(document || '').includes(needle);
}

/**
 * Format a nonnegative duration in seconds as minutes and zero-padded seconds.
 */
export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
