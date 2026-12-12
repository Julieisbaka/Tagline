import { useEffect, useMemo, useRef } from 'react';

export default function Preview({ content, scrollTo, onReady, className = '' }) {
  const ref = useRef(null);
  const lines = useMemo(() => (content || '').split('\n'), [content]);

  useEffect(() => {
    onReady?.();
  }, [onReady]);

  useEffect(() => {
    if (!Number.isInteger(scrollTo?.line) || !ref.current) {
      return;
    }
    const target = ref.current.querySelector(`[data-line="${scrollTo.line}"]`);
    target?.scrollIntoView({ block: 'start' });
  }, [scrollTo, lines]);

  return (
    <pre ref={ref} className={`preview plain-text${className ? ` ${className}` : ''}`}>
      {lines.map((line, i) => (
        <span key={i} data-line={i}>
          {i < lines.length - 1 ? `${line}\n` : line}
        </span>
      ))}
    </pre>
  );
}
