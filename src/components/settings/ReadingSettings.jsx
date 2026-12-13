import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDuration, spokenEvidence } from '../../lib/evidence/card.js';
import { useI18n } from '../../lib/i18n/i18n.js';
import {
  calibrateReading,
  readingAssessment,
  speechStats,
  validateReadingSample,
} from '../../lib/speech/readTime.js';
import { tagDocumentSpeechText } from '../../lib/speech/tagDocumentSpeech.js';
import { displayName, isMarkdown, isTagDocument } from '../../lib/vault/vault.js';
import SettingsGroup from './SettingsGroup.jsx';

export default function ReadingSettings({ settings, update, contents = {} }) {
  const { t } = useI18n();
  const [drafts, setDrafts] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(null);
  const timerRef = useRef(null);
  const samples = useMemo(() => settings.readingSamples || [], [settings.readingSamples]);
  const documents = useMemo(
    () =>
      Object.keys(contents)
        .filter((path) => isMarkdown(path) || isTagDocument(path))
        .sort((a, b) => a.localeCompare(b)),
    [contents]
  );
  const result = useMemo(() => {
    try {
      return { profile: calibrateReading(samples), error: '' };
    } catch (err) {
      return { profile: null, error: err.message };
    }
  }, [samples]);
  const importSamples = async () => {
    setError('');
    setBusy(true);
    try {
      const imported = await window.api.importReadingSamples();
      if (imported.canceled) {
        return;
      }
      if (samples.length + drafts.length + imported.documents.length > 100) {
        throw new Error(t('Use at most 100 timed reading samples.'));
      }
      setDrafts((previous) => [
        ...previous,
        ...imported.documents.map((document) => ({
          id: crypto.randomUUID(),
          name: document.name.slice(0, 200),
          text:
            document.format === 'tagdoc'
              ? tagDocumentSpeechText(document.text, 'full')
              : document.text,
          document: document.format === 'tagdoc' ? document.text : null,
          scope: 'full',
          seconds: '',
          warnings: document.warnings,
        })),
      ]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const save = (draft) => {
    try {
      const text = draft.document
        ? tagDocumentSpeechText(draft.document, draft.scope)
        : draft.scope === 'evidence'
          ? spokenEvidence(draft.text)
          : draft.text;
      const sample = validateReadingSample({
        id: draft.id,
        name: draft.name,
        scope: draft.scope,
        seconds: Number(draft.seconds),
        version: 1,
        stats: speechStats(text),
      });
      update({ readingSamples: [...samples, sample] });
      setDrafts((previous) => previous.filter((item) => item.id !== draft.id));
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };
  const change = (id, patch) =>
    setDrafts((previous) =>
      previous.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  useEffect(() => () => clearInterval(timerRef.current), []);
  const tick = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    timerRef.current = setInterval(
      () =>
        setRecording((previous) =>
          previous?.started
            ? { ...previous, elapsed: (performance.now() - previous.started) / 1000 }
            : previous
        ),
      200
    );
  };
  const startRecording = (path, scope) => {
    const text = contents[path];
    if (typeof text !== 'string' || !text.trim()) {
      setError(t('Choose a document with readable content.'));
      return;
    }
    setError('');
    setRecording({ path, scope, started: performance.now(), elapsed: 0 });
    tick();
  };
  const toggleRecording = () => {
    if (!recording) {
      return;
    }
    if (recording.started) {
      clearInterval(timerRef.current);
      timerRef.current = null;
      setRecording((previous) => (previous ? { ...previous, started: null } : previous));
    } else {
      const offset = performance.now() - recording.elapsed * 1000;
      setRecording((previous) => (previous ? { ...previous, started: offset } : previous));
      tick();
    }
  };
  const stopRecording = (save) => {
    clearInterval(timerRef.current);
    timerRef.current = null;
    const finished = recording;
    setRecording(null);
    if (!finished || !save) {
      return;
    }
    try {
      if (samples.length >= 100) {
        throw new Error(t('Use at most 100 timed reading samples.'));
      }
      const source = contents[finished.path];
      const text = isTagDocument(finished.path)
        ? tagDocumentSpeechText(source, finished.scope)
        : finished.scope === 'evidence'
          ? spokenEvidence(source)
          : source;
      const sample = validateReadingSample({
        id: crypto.randomUUID(),
        name: displayName(finished.path).slice(0, 200),
        scope: finished.scope,
        seconds: Number(finished.elapsed.toFixed(1)),
        version: 1,
        stats: speechStats(text),
      });
      update({ readingSamples: [...samples, sample] });
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <section className='reading-settings'>
      <SettingsGroup title={t('Personal speech calibration')}>
        <p>
          {t(
            'Speaking rate is used without calibration. Default estimates account for pronunciation and pauses and are optimized for English.'
          )}
        </p>
        <p>
          {t(
            'Record a timed reading of a document, or import documents and enter your reading time. Choose the full document or highlighted evidence and spoken citations. Only statistics and timing are saved locally.'
          )}
        </p>
        <button disabled={busy} onClick={importSamples}>
          {t('Import timed reading documents')}
        </button>
        {documents.length > 0 && !recording && (
          <Recorder documents={documents} onStart={startRecording} t={t} />
        )}
        {recording && (
          <fieldset className='reading-recording'>
            <legend>{displayName(recording.path)}</legend>
            <p role='timer' aria-live='off'>
              {formatDuration(recording.elapsed)} —{' '}
              {t(
                recording.scope === 'full'
                  ? 'Full document'
                  : 'Highlighted evidence and spoken citations'
              )}
            </p>
            <button onClick={toggleRecording}>{t(recording.started ? 'Pause' : 'Resume')}</button>
            <button onClick={() => stopRecording(true)}>{t('Stop and save sample')}</button>
            <button onClick={() => stopRecording(false)}>{t('Discard')}</button>
          </fieldset>
        )}
        {drafts.map((draft) => (
          <fieldset key={draft.id} data-reading-draft={draft.id}>
            <legend>{draft.name}</legend>
            <label className='setting-row'>
              <span>{t('Reading scope')}</span>
              <select
                aria-label={t('Reading scope')}
                value={draft.scope}
                onChange={(event) => change(draft.id, { scope: event.target.value })}
              >
                <option value='full'>{t('Full document')}</option>
                <option value='evidence'>{t('Highlighted evidence and spoken citations')}</option>
              </select>
            </label>
            <label className='setting-row'>
              <span>{t('Measured reading time (seconds)')}</span>
              <input
                aria-label={t('Measured reading time (seconds)')}
                type='number'
                min='0.1'
                max='86400'
                step='0.1'
                value={draft.seconds}
                onChange={(event) => change(draft.id, { seconds: event.target.value })}
              />
            </label>
            {draft.warnings && <p role='status'>{draft.warnings}</p>}
            <button onClick={() => save(draft)}>{t('Save timed sample')}</button>
            <button
              onClick={() =>
                setDrafts((previous) => previous.filter((item) => item.id !== draft.id))
              }
            >
              {t('Cancel')}
            </button>
          </fieldset>
        ))}
        <p role='status'>
          {result.profile
            ? t('Calibrated from {count} samples. Median timing error: {error}%.', {
                count: result.profile.count,
                error: (result.profile.medianRelativeError * 100).toFixed(1),
              })
            : samples.length > 0
              ? t('Add at least 3 timed samples to calibrate. Using the default speech algorithm.')
              : t('No valid samples: using the default speech algorithm and speaking rate.')}
        </p>
        {result.profile && (
          <p role='status'>
            {t('Cross-validated error: about {error} seconds (leave-one-out).', {
              error: result.profile.looMeanAbsoluteError.toFixed(1),
            })}
          </p>
        )}
        {result.profile?.outliers?.length > 0 && (
          <p role='alert' className='error-text'>
            {t('Possible mistimed samples: {names}. Re-time or remove them.', {
              names: result.profile.outliers.map((entry) => entry.name).join(', '),
            })}
          </p>
        )}
        <p>
          {t(
            'Readability uses an English formula. Personal effort is relative to your samples (100 = baseline), not a comprehension test. Calibration error does not guarantee accuracy for new speeches.'
          )}
        </p>
        {samples.map((sample) => (
          <div className='reading-sample' key={sample.id}>
            <span>
              {sample.name} — {formatDuration(sample.seconds)} —{' '}
              {t(
                sample.scope === 'full'
                  ? 'Full document'
                  : 'Highlighted evidence and spoken citations'
              )}
            </span>
            <button
              aria-label={t('Remove sample {name}', { name: sample.name })}
              onClick={() =>
                update({ readingSamples: samples.filter((item) => item.id !== sample.id) })
              }
            >
              {t('Remove')}
            </button>
            {result.profile && (
              <small>
                {t('Estimated: {time}', {
                  time: formatDuration(
                    readingAssessment(sample.stats, settings.syllablesPerMinute, result.profile)
                      .seconds
                  ),
                })}
              </small>
            )}
          </div>
        ))}
        {samples.length > 0 && (
          <button onClick={() => update({ readingSamples: [] })}>
            {t('Reset speech calibration')}
          </button>
        )}
        {(error || result.error) && (
          <p role='alert' className='error-text'>
            {error || result.error}
          </p>
        )}
      </SettingsGroup>
    </section>
  );
}

function Recorder({ documents, onStart, t }) {
  const [path, setPath] = useState('');
  const [scope, setScope] = useState('full');
  return (
    <fieldset className='reading-recorder'>
      <legend>{t('Record a timed reading')}</legend>
      <label className='setting-row'>
        <span>{t('Document')}</span>
        <select
          aria-label={t('Document')}
          value={path}
          onChange={(event) => setPath(event.target.value)}
        >
          <option value=''>{t('Select a document')}</option>
          {documents.map((document) => (
            <option key={document} value={document}>
              {displayName(document)}
            </option>
          ))}
        </select>
      </label>
      <label className='setting-row'>
        <span>{t('Reading scope')}</span>
        <select
          aria-label={t('Reading scope')}
          value={scope}
          onChange={(event) => setScope(event.target.value)}
        >
          <option value='full'>{t('Full document')}</option>
          <option value='evidence'>{t('Highlighted evidence and spoken citations')}</option>
        </select>
      </label>
      <button disabled={!path} onClick={() => onStart(path, scope)}>
        {t('Start timer')}
      </button>
    </fieldset>
  );
}
