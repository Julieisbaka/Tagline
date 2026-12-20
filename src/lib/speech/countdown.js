/**
 * Return nonnegative seconds remaining between a deadline and a clock value.
 * @param {number} deadline - The target time in milliseconds on the performance.now() clock.
 * @param {number} [now] - The current time on the same clock as the deadline. Defaults to performance.now().
 * @returns {number} - The number of seconds remaining until the deadline, or 0 if the deadline has passed.
 */
export function remainingAt(deadline, now = performance.now()) {
  return Math.max(0, (deadline - now) / 1000);
}
