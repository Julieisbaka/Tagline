export function createStatusStatsStore(initial = null) {
  let value = initial;
  const listeners = new Set();

  const subscribe = (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const getSnapshot = () => value;

  const set = (next) => {
    if (Object.is(value, next)) {
      return;
    }
    value = next;
    for (const listener of listeners) {
      listener();
    }
  };

  return { subscribe, getSnapshot, set };
}
