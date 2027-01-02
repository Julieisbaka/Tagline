export default function NetworkProgressStrip({
  label,
  counter = '',
  sublabel = '',
  percent = null,
  onCancel,
  cancelLabel = 'Cancel',
}) {
  const isDeterminate = typeof percent === 'number' && Number.isFinite(percent);
  const clamped = isDeterminate ? Math.max(0, Math.min(100, Math.round(percent))) : null;

  return (
    <div className='network-progress-strip' role='status' aria-live='polite'>
      <div className='network-progress-header'>
        <div className='network-progress-copy'>
          <div className='network-progress-title-row'>
            <strong className='network-progress-title'>{label}</strong>
            {counter && <span className='network-progress-counter'>{counter}</span>}
          </div>
          {sublabel && <div className='network-progress-sublabel'>{sublabel}</div>}
        </div>
        {onCancel && (
          <button type='button' className='network-progress-cancel' onClick={onCancel}>
            {cancelLabel}
          </button>
        )}
      </div>
      <div
        className='network-progress-track'
        role='progressbar'
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={isDeterminate ? clamped : undefined}
      >
        <div
          className={`network-progress-fill${isDeterminate ? '' : ' is-indeterminate'}`}
          style={isDeterminate ? { width: `${clamped}%` } : undefined}
        />
      </div>
    </div>
  );
}
