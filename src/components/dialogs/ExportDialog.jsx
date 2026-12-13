import { useEffect, useState } from 'react';
import { generateHTML } from '@tiptap/core';
import DOMPurify from 'dompurify';
import {
  Card,
  Citation,
  CITATION_ATTRIBUTES,
  citationLabel,
} from '../../lib/editor/debateNodes.js';
import { parseTagDocument } from '../../lib/editor/tagDocument.js';
import { visualExtensions } from '../../lib/editor/visualExtensions.js';
import { useI18n } from '../../lib/i18n/i18n.js';
import ModalBackdrop from './ModalBackdrop.jsx';

const UNSAFE_EXPORT_TAGS = [
  'style',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'img',
  'audio',
  'video',
  'source',
  'track',
];
const FORMATS = [
  ['google-docs', 'Google Docs'],
  ['docx', 'Word (.docx)'],
  ['odt', 'OpenDocument (.odt)'],
  ['rtf', 'Rich text (.rtf)'],
  ['html', 'HTML (.html)'],
  ['epub', 'EPUB (.epub)'],
  ['pdf', 'PDF (requires a PDF engine)'],
];

export function exportHtml(content, isTagDocument = false) {
  const html = isTagDocument
    ? DOMPurify.sanitize(
        generateHTML(parseTagDocument(content).content, [...visualExtensions(), Card, Citation]),
        { FORBID_TAGS: UNSAFE_EXPORT_TAGS }
      )
    : `<pre>${String(content || '').replace(
        /[&<>"']/g,
        (character) =>
          ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
          })[character]
      )}</pre>`;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('[data-tagline-citation]').forEach((el) => {
    if (!el.textContent.trim()) {
      el.textContent = citationLabel(
        Object.fromEntries(
          CITATION_ATTRIBUTES.map((field) => [
            field,
            el.getAttribute(`data-citation-${field}`) || '',
          ])
        )
      );
    }
  });
  // Pandoc must never fetch remote resources or interpret raw note HTML as code.
  doc.querySelectorAll('img, script, style, iframe, object, embed').forEach((el) => el.remove());
  doc.querySelectorAll('a.internal-link').forEach((el) => {
    el.replaceWith(doc.createTextNode(el.textContent));
  });
  doc.querySelectorAll('[data-evidence-checkup-comment], [data-card-marker]').forEach((el) => {
    el.remove();
  });
  return doc.body.innerHTML;
}

export function standaloneHtml(title, content, isTagDocument = false, language = 'en') {
  const doc = new DOMParser().parseFromString(
    '<!doctype html><html><head></head><body></body></html>',
    'text/html'
  );
  doc.documentElement.lang = language;
  doc.head.innerHTML =
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">';
  const heading = doc.createElement('title');
  heading.textContent = title;
  doc.head.append(heading);
  const csp = doc.createElement('meta');
  csp.httpEquiv = 'Content-Security-Policy';
  csp.content =
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  doc.head.append(csp);
  const style = doc.createElement('style');
  style.textContent =
    'body{max-width:56rem;margin:3rem auto;padding:0 1.5rem;font:16px/1.6 system-ui;color:#111;background:#fff}mark{background:#fff176;color:#111}table{border-collapse:collapse}td,th{border:1px solid #555;padding:.4rem}pre{white-space:pre-wrap}a{color:#003c8f}';
  doc.head.append(style);
  doc.body.innerHTML = exportHtml(content, isTagDocument);
  return '<!doctype html>\n' + doc.documentElement.outerHTML;
}

export default function ExportDialog({ title, content, isTagDocument = false, onClose }) {
  const { t, locale } = useI18n();
  const [format, setFormat] = useState(isTagDocument ? 'docx' : 'html');
  const [pandoc, setPandoc] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [connections, setConnections] = useState([]);
  const [connectionId, setConnectionId] = useState('');
  const [author, setAuthor] = useState('');
  const [date, setDate] = useState('');
  const [toc, setToc] = useState(false);
  const [referenceDoc, setReferenceDoc] = useState('');
  const googleDocs = format === 'google-docs';
  const pandocFormat = !googleDocs && format !== 'html';
  const referenceFormat = format === 'docx' || format === 'odt';

  useEffect(() => {
    window.api
      .pandocStatus()
      .then(setPandoc)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!googleDocs) {
      return;
    }
    let active = true;
    window.api.googleDocs
      .status()
      .then((value) => {
        if (!active) {
          return;
        }
        const verified = value.connections.filter((connection) => connection.account);
        setConnections(verified);
        setConnectionId(verified.length === 1 ? verified[0].id : '');
      })
      .catch((failure) => {
        if (active) {
          setError(failure.message);
        }
      });
    return () => {
      active = false;
    };
  }, [googleDocs]);

  const perform = async () => {
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const result = googleDocs
        ? await window.api.googleDocs.sendNote({
            title,
            html: standaloneHtml(title, content, isTagDocument, locale),
            connectionId,
          })
        : format === 'html'
          ? await window.api.exportHtml({
              title,
              html: standaloneHtml(title, content, isTagDocument, locale),
            })
          : await window.api.exportDocument({
              title,
              format,
              html: exportHtml(content, isTagDocument),
              author,
              date,
              toc,
              referenceDoc: referenceFormat ? referenceDoc : undefined,
            });
      if (!result.canceled) {
        setResult(result);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalBackdrop onMouseDown={() => !busy && onClose()}>
      <div
        className='modal dialog export-dialog'
        role='dialog'
        aria-modal='true'
        aria-label={t('Export {title}', { title })}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h3>{t('Export {title}', { title })}</h3>
        <p>
          {googleDocs
            ? t(
                'Creates a new Google Doc using the selected Google sign-in or Apps Script connection. Set it up in Settings > Integrations.'
              )
            : format === 'html'
              ? t('Built-in HTML export.')
              : pandoc?.available
                ? pandoc.version
                : t('Pandoc is required for this format. Locate it in Settings.')}
        </p>
        <label className='setting-row'>
          <span>{t('Format')}</span>
          <select
            value={format}
            disabled={busy}
            onChange={(e) => {
              setFormat(e.target.value);
              if (e.target.value !== 'docx' && e.target.value !== 'odt') {
                setReferenceDoc('');
              }
              setResult(null);
              setError('');
            }}
          >
            {FORMATS.map(([id, label]) => (
              <option key={id} value={id}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        {googleDocs && (
          <label className='setting-row'>
            <span>{t('Destination Google account')}</span>
            <select
              value={connectionId}
              disabled={busy}
              data-setting='googleDocsDestination'
              onChange={(event) => {
                setConnectionId(event.target.value);
                setResult(null);
                setError('');
              }}
            >
              <option value=''>{t('Choose a Google account')}</option>
              {connections.map((connection) => (
                <option key={connection.id} value={connection.id}>
                  {connection.account.email} —{' '}
                  {connection.type === 'oauth'
                    ? t('Google sign-in')
                    : `Apps Script: ${connection.endpoint.split('/').at(-2)}`}
                </option>
              ))}
            </select>
          </label>
        )}
        {pandocFormat && (
          <>
            <label className='setting-row'>
              <span>{t('Author')}</span>
              <input
                value={author}
                disabled={busy}
                placeholder={t('Optional')}
                onChange={(event) => setAuthor(event.target.value)}
              />
            </label>
            <label className='setting-row'>
              <span>{t('Date')}</span>
              <input
                type='date'
                value={date}
                disabled={busy}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <label className='setting-row'>
              <span>{t('Table of contents')}</span>
              <input
                type='checkbox'
                checked={toc}
                disabled={busy}
                onChange={(event) => setToc(event.target.checked)}
              />
            </label>
          </>
        )}
        {referenceFormat && (
          <div className='setting-row'>
            <span>{t('Reference document')}</span>
            <span className='export-reference'>
              <span title={referenceDoc}>
                {referenceDoc ? referenceDoc.replace(/^.*[\\/]/, '') : t('Pandoc defaults')}
              </span>
              <button
                disabled={busy}
                onClick={async () => {
                  try {
                    const chosen = await window.api.chooseReferenceDoc(format);
                    if (!chosen.canceled) {
                      setReferenceDoc(chosen.path);
                      setResult(null);
                      setError('');
                    }
                  } catch (failure) {
                    setError(failure.message);
                  }
                }}
              >
                {t('Choose')}
              </button>
              {referenceDoc && (
                <button disabled={busy} onClick={() => setReferenceDoc('')}>
                  {t('Clear')}
                </button>
              )}
            </span>
          </div>
        )}
        <p>
          {t(
            'Exports the entire note, including unsaved edits. Wiki links become labels; images are omitted. Support varies by format.'
          )}
        </p>
        {format === 'pdf' && <p>{t('PDF also needs a Pandoc-compatible LaTeX engine on PATH.')}</p>}
        {error && (
          <p className='error-text' role='alert'>
            {error}
          </p>
        )}
        {result && (
          <div role='status'>
            {result.document ? (
              <>
                <p>{t('Google Doc created: {title}', { title: result.document.title })}</p>
                <p>{t('Destination account: {email}', { email: result.document.accountEmail })}</p>
                <button
                  onClick={async () => {
                    try {
                      await window.api.googleDocs.openDocument(
                        result.document.url,
                        result.document.accountEmail
                      );
                    } catch (failure) {
                      setError(failure.message);
                    }
                  }}
                >
                  {t('Open Google Doc')}
                </button>
              </>
            ) : (
              <p>{t('Exported to {path}', { path: result.path })}</p>
            )}
            {result.warnings && <pre>{result.warnings}</pre>}
          </div>
        )}
        <div className='dialog-buttons'>
          <button disabled={busy} onClick={onClose}>
            {t('Close')}
          </button>
          <button
            className='primary'
            disabled={
              busy || (googleDocs ? !connectionId : format !== 'html' && !pandoc?.available)
            }
            onClick={perform}
          >
            {t(busy ? 'Exporting...' : googleDocs ? 'Send to Google Docs' : 'Save export')}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
