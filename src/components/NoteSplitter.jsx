import { useEffect, useRef } from 'react';
import { useI18n } from '../lib/i18n/i18n.js';

export default function NoteSplitter({ position, onChange }) {
  const { t } = useI18n();
  const dragging = useRef(false);
  useEffect(
    () => () => {
      if (dragging.current) {
        document.body.classList.remove('resizing-panels');
      }
    },
    []
  );
  const endDrag = (event) => {
    if (!dragging.current) {
      return;
    }
    dragging.current = false;
    document.body.classList.remove('resizing-panels');
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
  return (
    <div
      className='note-splitter'
      role='separator'
      aria-orientation='vertical'
      aria-label={t('Resize editor and preview')}
      aria-valuemin={20}
      aria-valuemax={80}
      aria-valuenow={Math.round(position)}
      tabIndex={0}
      title={t('Drag to resize; double-click to reset')}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragging.current = true;
        document.body.classList.add('resizing-panels');
      }}
      onPointerMove={(event) => {
        if (dragging.current) {
          const bounds = event.currentTarget.parentElement.getBoundingClientRect();
          const next = ((event.clientX - bounds.left) / bounds.width) * 100;
          onChange(Math.round(Math.max(20, Math.min(80, next))));
        }
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={() => {
        dragging.current = false;
        document.body.classList.remove('resizing-panels');
      }}
      onDoubleClick={() => onChange(50)}
      onKeyDown={(event) => {
        const amount = event.shiftKey ? 8 : 2;
        let next;
        if (event.key === 'ArrowRight') {
          next = Math.min(80, position + amount);
        } else if (event.key === 'ArrowLeft') {
          next = Math.max(20, position - amount);
        } else if (event.key === 'Home') {
          next = 20;
        } else if (event.key === 'End') {
          next = 80;
        } else if (event.key === 'Enter') {
          next = 50;
        } else {
          return;
        }
        onChange(next);
        event.preventDefault();
      }}
    />
  );
}
