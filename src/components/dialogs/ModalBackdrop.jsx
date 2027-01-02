import { useEffect, useLayoutEffect, useRef } from 'react';
import { containFocus } from '../../lib/ui/focusScope.js';

export default function ModalBackdrop({ children, className = 'modal-backdrop', onMouseDown }) {
  const ref = useRef(null);
  const previousFocus = useRef(document.activeElement);
  const onDismissRef = useRef(onMouseDown);
  onDismissRef.current = onMouseDown;
  useLayoutEffect(() => containFocus(ref.current, previousFocus.current), []);
  useEffect(() => {
    const onDocumentKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !onDismissRef.current) {
        return;
      }
      const element = ref.current;
      if (!element || element.contains(event.target)) {
        return;
      }
      if (document.activeElement && document.activeElement !== document.body) {
        return;
      }
      const backdrops = document.querySelectorAll('.modal-backdrop');
      if (backdrops[backdrops.length - 1] !== element) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onDismissRef.current();
    };
    document.addEventListener('keydown', onDocumentKeyDown);
    return () => document.removeEventListener('keydown', onDocumentKeyDown);
  }, []);
  return (
    <div
      ref={ref}
      className={className}
      tabIndex={-1}
      onMouseDown={onMouseDown}
      onKeyDown={(event) => {
        if (event.target.closest('select')?.matches(':open')) {
          return;
        }
        if (event.key === 'Escape' && !event.defaultPrevented && onMouseDown) {
          event.preventDefault();
          event.stopPropagation();
          onMouseDown();
        }
      }}
    >
      {children}
    </div>
  );
}
