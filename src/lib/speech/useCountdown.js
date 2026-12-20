import { useEffect, useRef, useState } from 'react';
import { remainingAt } from './countdown.js';

export function useCountdown(initial, onComplete) {
  const [remaining, setRemaining] = useState(initial);
  const [running, setRunning] = useState(false);
  const deadline = useRef(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (!running) {
      return undefined;
    }
    const id = setInterval(() => {
      if (deadline.current === null) {
        return;
      }
      const next = remainingAt(deadline.current);
      setRemaining(next);
      if (next === 0) {
        deadline.current = null;
        setRunning(false);
        onCompleteRef.current();
      }
    }, 200);
    return () => clearInterval(id);
  }, [running]);

  return {
    remaining,
    running,
    start: (at = performance.now()) => {
      if (deadline.current === null && remaining > 0) {
        deadline.current = at + remaining * 1000;
        setRunning(true);
      }
    },
    toggle: () => {
      if (deadline.current !== null) {
        setRemaining(remainingAt(deadline.current));
        deadline.current = null;
        setRunning(false);
      } else if (remaining > 0) {
        deadline.current = performance.now() + remaining * 1000;
        setRunning(true);
      }
    },
    stop: () => {
      if (deadline.current !== null) {
        setRemaining(remainingAt(deadline.current));
      }
      deadline.current = null;
      setRunning(false);
    },
    reset: (v) => {
      setRunning(false);
      deadline.current = null;
      setRemaining(v);
    },
  };
}
