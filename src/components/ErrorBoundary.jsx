import { Component } from 'react';
import { useI18n } from '../lib/i18n/i18n.js';
import Icon from './Icon.jsx';

const MAX_DETAIL_LENGTH = 180;

export function haveResetKeysChanged(prevKeys, nextKeys) {
  if (prevKeys === nextKeys) {
    return false;
  }
  const prev = Array.isArray(prevKeys) ? prevKeys : [];
  const next = Array.isArray(nextKeys) ? nextKeys : [];
  if (prev.length !== next.length) {
    return true;
  }
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) {
      return true;
    }
  }
  return false;
}

export function formatErrorSummary(error) {
  const raw = typeof error === 'string' ? error : error?.message;
  if (typeof raw !== 'string') {
    return '';
  }
  const firstLine =
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) || '';
  if (!firstLine) {
    return '';
  }
  return firstLine.length > MAX_DETAIL_LENGTH
    ? `${firstLine.slice(0, MAX_DETAIL_LENGTH - 1)}…`
    : firstLine;
}

function defaultCopy(variant, t) {
  if (variant === 'root') {
    return {
      title: t('Tagline ran into an unexpected error'),
      description: t(
        'An unexpected error interrupted the application. Try rendering again, or reload Tagline.'
      ),
    };
  }
  if (variant === 'workspace') {
    return {
      title: t('This document could not load'),
      description: t(
        'An unexpected error occurred while rendering this view. Your other tabs and panels are unaffected.'
      ),
    };
  }
  if (variant === 'bar') {
    return {
      title: t('Tabs could not load'),
      description: '',
    };
  }
  return {
    title: t('This panel could not load'),
    description: t(
      'An unexpected error occurred while rendering this panel. Your active document and other tabs are unaffected.'
    ),
  };
}

export function ErrorFallback({
  error,
  variant = 'panel',
  className = '',
  title,
  description,
  onRetry,
  onClose,
  closeLabel,
  showReload = false,
  onReload,
}) {
  const { t } = useI18n();
  const copy = defaultCopy(variant, t);
  const heading = title || copy.title;
  const body = description !== undefined ? description : copy.description;
  const detail = formatErrorSummary(error);
  const handleReload = onReload || (() => window.location.reload());
  const containerClass = `error-boundary error-boundary-${variant}${className ? ` ${className}` : ''}`;

  if (variant === 'bar') {
    return (
      <div className={containerClass} role='alert'>
        <span className='error-boundary-icon'>
          <Icon name='warning' size={14} />
        </span>
        <span className='error-boundary-title' title={detail || undefined}>
          {heading}
        </span>
        <div className='error-boundary-actions'>
          <button type='button' className='error-boundary-retry' onClick={onRetry}>
            {t('Retry')}
          </button>
          {showReload && (
            <button type='button' onClick={handleReload}>
              {t('Reload')}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={containerClass} role='alert'>
      <div className='error-boundary-card'>
        <div className='error-boundary-icon'>
          <Icon name='warning' size={20} />
        </div>
        <h2 className='error-boundary-title'>{heading}</h2>
        {body && <p className='error-boundary-description'>{body}</p>}
        {detail && <p className='error-boundary-detail'>{detail}</p>}
        <div className='error-boundary-actions'>
          <button type='button' className='error-boundary-retry' onClick={onRetry}>
            {t('Retry')}
          </button>
          {onClose && (
            <button type='button' onClick={onClose}>
              {closeLabel || t('Close')}
            </button>
          )}
          {showReload && (
            <button type='button' onClick={handleReload}>
              {t('Reload')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default class ErrorBoundary extends Component {
  state = { error: null, retryAttempted: false };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    const region = this.props.region || 'app';
    console.error(`[${region}] Render error:`, error, info?.componentStack || info);
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prevProps) {
    if (
      this.state.error !== null &&
      haveResetKeysChanged(prevProps.resetKeys, this.props.resetKeys)
    ) {
      this.reset(true);
    }
  }

  reset = (automatic = false) => {
    this.setState({ error: null, retryAttempted: !automatic });
    this.props.onReset?.();
  };

  render() {
    const { error, retryAttempted } = this.state;
    if (!error) {
      return this.props.children;
    }
    if (typeof this.props.fallback === 'function') {
      return this.props.fallback({ error, reset: () => this.reset(false) });
    }
    return (
      <ErrorFallback
        error={error}
        variant={this.props.variant}
        className={this.props.className}
        title={this.props.title}
        description={this.props.description}
        onRetry={() => this.reset(false)}
        onClose={this.props.onClose}
        closeLabel={this.props.closeLabel}
        showReload={Boolean(this.props.showReload || retryAttempted)}
        onReload={this.props.onReload}
      />
    );
  }
}
