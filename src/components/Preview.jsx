import { useEffect, useRef } from 'react';

export default function Preview({ content, onReady, className = '' }) {
  const ref = useRef(null);

  useEffect(() => {
    onReady?.();
  }, [onReady]);

  return (
    <pre ref={ref} className={`preview plain-text${className ? ` ${className}` : ''}`}>
      {content || ''}
    </pre>
  );
}
