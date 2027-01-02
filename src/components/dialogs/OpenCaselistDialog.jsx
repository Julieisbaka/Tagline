import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n/i18n.js';
import {
  cancelOperation,
  createOperationId,
  formatBytes,
  isAbortError,
} from '../../lib/shared/networkOperation.js';
import ModalBackdrop from './ModalBackdrop.jsx';
import NetworkProgressStrip from './NetworkProgressStrip.jsx';

const getApi = () => window.api.openCaselist;
const nameOf = (item) => item.display_name || item.name;
const blankRound = { tournament: '', side: 'A', round: '', opponent: '', judge: '', report: '' };

function stripTags(value) {
  let previous;
  do {
    previous = value;
    value = value.replace(/<[^>]*>/g, '');
  } while (value !== previous);
  return value.replace(/[<>]/g, '');
}

export default function OpenCaselistDialog({ hasVault, onDownload, onClose }) {
  const { t, locale } = useI18n();
  const [session, setSession] = useState(null);
  const [caselists, setCaselists] = useState([]);
  const [schools, setSchools] = useState([]);
  const [teams, setTeams] = useState([]);
  const [rounds, setRounds] = useState([]);
  const [cites, setCites] = useState([]);
  const [selection, setSelection] = useState({ caselist: '', school: '', team: '' });
  const [results, setResults] = useState(null);
  const [query, setQuery] = useState('');
  const [form, setForm] = useState(null);
  const [working, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [pendingWrite, setPendingWrite] = useState(null);
  const [writePassword, setWritePassword] = useState('');
  const busy = working || !!pendingWrite;
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [downloaded, setDownloaded] = useState('');
  const active = useRef(true);
  const runIdRef = useRef(0);
  const activeRunRef = useRef(0);
  const activeOpsRef = useRef(new Set());
  const canceledRunsRef = useRef(new Set());

  const cancelActive = ({ showCanceled = false } = {}) => {
    if (activeRunRef.current) {
      canceledRunsRef.current.add(activeRunRef.current);
    }
    const ids = [...activeOpsRef.current];
    activeOpsRef.current.clear();
    for (const id of ids) {
      cancelOperation(id);
    }
    if (active.current) {
      setBusy(false);
      setProgress(null);
      if (showCanceled) {
        setError('');
        setMessage(t('Canceled.'));
      }
    }
  };

  const trackOp = async (prefix, fn) => {
    const operationId = createOperationId(prefix);
    activeOpsRef.current.add(operationId);
    try {
      return await fn(operationId);
    } finally {
      activeOpsRef.current.delete(operationId);
    }
  };

  const run = async (action, label = t('Working…')) => {
    const runId = ++runIdRef.current;
    activeRunRef.current = runId;
    const isCanceled = () => !active.current || canceledRunsRef.current.has(runId);
    setBusy(true);
    setProgress({ label, loaded: 0, total: null, elapsedSeconds: 0 });
    setError('');
    setMessage('');
    try {
      await action({ runId, isCanceled });
    } catch (error) {
      if (isCanceled() || isAbortError(error)) {
        return;
      }
      if (active.current && activeRunRef.current === runId) {
        setError(error.message);
        try {
          setSession(await getApi().status());
        } catch (statusError) {
          setError(`${error.message} ${statusError.message}`);
        }
      }
    } finally {
      if (active.current && activeRunRef.current === runId) {
        setBusy(false);
        setProgress(null);
      }
    }
  };
  const write = (action, label = t('Publishing to OpenCaselist…')) =>
    run(async ({ isCanceled }) => {
      const status = await getApi().writePasswordStatus();
      if (isCanceled()) {
        return;
      }
      if (status.enabled && !status.passwordSet) {
        throw new Error(
          t('Set an OpenCaselist write password in Settings > Integrations > OpenCaselist.')
        );
      }
      if (!status.unlocked) {
        setWritePassword('');
        setPendingWrite(() => ({ action, label }));
        return;
      }
      await action({ isCanceled });
    }, label);
  useEffect(() => {
    active.current = true;
    const unsubscribe = window.api?.onNetworkProgress?.((event) => {
      if (
        !active.current ||
        !event?.operationId ||
        !activeOpsRef.current.has(event.operationId) ||
        event.kind !== 'opencaselist:download'
      ) {
        return;
      }
      setProgress((current) =>
        current
          ? {
              ...current,
              loaded: Number(event.loaded) || 0,
              total: Number.isFinite(event.total) && event.total > 0 ? event.total : null,
            }
          : current
      );
    });
    const canceledRuns = canceledRunsRef.current;
    const activeOps = activeOpsRef.current;
    run(async ({ isCanceled }) => {
      const status = await getApi().status();
      if (isCanceled()) {
        return;
      }
      if (status.signedIn) {
        try {
          const items = await trackOp('opencaselist-list', (operationId) =>
            getApi().list('caselists', undefined, { operationId })
          );
          if (!isCanceled()) {
            setCaselists(items);
          }
        } finally {
          if (!isCanceled()) {
            setSession(status);
          }
        }
      } else {
        setSession(status);
      }
    }, t('Loading OpenCaselist…'));
    return () => {
      active.current = false;
      unsubscribe?.();
      if (activeRunRef.current) {
        canceledRuns.add(activeRunRef.current);
      }
      const ids = [...activeOps];
      activeOps.clear();
      for (const id of ids) {
        cancelOperation(id);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only initial load and unmount cleanup
  }, []);
  useEffect(() => {
    if (!working) {
      return undefined;
    }
    const timer = setInterval(() => {
      setProgress((current) =>
        current ? { ...current, elapsedSeconds: (current.elapsedSeconds || 0) + 1 } : current
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [working]);
  const refreshTeam = async (current = selection, isCanceled = () => !active.current) => {
    const [rounds, cites] = await Promise.all([
      trackOp('opencaselist-rounds', (operationId) =>
        getApi().list('rounds', current, { operationId })
      ),
      trackOp('opencaselist-cites', (operationId) =>
        getApi().list('cites', current, { operationId })
      ),
    ]);
    if (!isCanceled()) {
      setRounds(rounds);
      setCites(cites);
    }
  };
  const select = (kind, value) =>
    run(async ({ isCanceled }) => {
      const current = { ...selection, [kind]: value };
      setRounds([]);
      setCites([]);
      setResults(null);
      if (kind === 'caselist') {
        current.school = '';
        current.team = '';
        setSchools([]);
        setTeams([]);
      }
      if (kind === 'school') {
        current.team = '';
        setTeams([]);
      }
      setSelection(current);
      if (!value) {
        return;
      }
      if (kind === 'caselist') {
        const items = await trackOp('opencaselist-schools', (operationId) =>
          getApi().list('schools', current, { operationId })
        );
        if (!isCanceled()) {
          setSchools(items);
        }
      }
      if (kind === 'school') {
        const items = await trackOp('opencaselist-teams', (operationId) =>
          getApi().list('teams', current, { operationId })
        );
        if (!isCanceled()) {
          setTeams(items);
        }
      }
      if (kind === 'team') {
        await refreshTeam(current, isCanceled);
      }
    }, t('Loading OpenCaselist…'));
  const selectedCase = caselists.find((item) => item.name === selection.caselist);
  const canWrite = selection.team && !selectedCase?.archived;
  const download = (path) =>
    run(async ({ isCanceled }) => {
      const result = await trackOp('opencaselist-download', (operationId) =>
        getApi().download(path, { operationId })
      );
      if (isCanceled() || result.cancelled) {
        return;
      }
      await onDownload();
      if (isCanceled()) {
        return;
      }
      setDownloaded(result.path);
      setMessage(t('Saved disclosure: {path}', { path: result.path }));
    }, t('Downloading disclosure…'));
  const save = () =>
    write(
      async ({ isCanceled }) => {
        let result;
        if (form.kind === 'cite') {
          result = await trackOp('opencaselist-write', (operationId) =>
            getApi().write('create-cite', selection, form.data, { operationId })
          );
        } else if (form.kind === 'upload') {
          result = await trackOp('opencaselist-upload', (operationId) =>
            getApi().upload(selection, form.data, { operationId })
          );
        } else {
          result = await trackOp('opencaselist-write', (operationId) =>
            getApi().write(
              form.id ? 'update-round' : 'create-round',
              { ...selection, round: form.id },
              form.data,
              { operationId }
            )
          );
        }
        if (isCanceled() || result.cancelled) {
          return;
        }
        setForm(null);
        setMessage(t('Change published to OpenCaselist.'));
        await refreshTeam(selection, isCanceled);
      },
      form?.kind === 'upload' ? t('Uploading disclosure…') : t('Publishing to OpenCaselist…')
    );
  const remove = (kind, itemId) =>
    write(async ({ isCanceled }) => {
      const result = await trackOp('opencaselist-write', (operationId) =>
        getApi().write(`delete-${kind}`, { ...selection, [kind]: itemId }, undefined, {
          operationId,
        })
      );
      if (isCanceled() || result.cancelled) {
        return;
      }
      setMessage(t('Change published to OpenCaselist.'));
      await refreshTeam(selection, isCanceled);
    });
  const close = () => {
    cancelActive({ showCanceled: false });
    onClose();
  };
  const field = (key, label, multiline = false) => (
    <label className='opencaselist-field' key={key}>
      <span>{t(label)}</span>
      {multiline ? (
        <textarea
          value={form.data[key] || ''}
          maxLength={100000}
          rows={6}
          required={key === 'cites'}
          onChange={(event) =>
            setForm({ ...form, data: { ...form.data, [key]: event.target.value } })
          }
        />
      ) : (
        <input
          value={form.data[key] || ''}
          maxLength={255}
          required={['tournament', 'round', 'title'].includes(key)}
          onChange={(event) =>
            setForm({ ...form, data: { ...form.data, [key]: event.target.value } })
          }
        />
      )}
    </label>
  );
  return (
    <ModalBackdrop onMouseDown={close}>
      <div
        className='modal dialog opencaselist-dialog'
        role='dialog'
        aria-modal='true'
        aria-labelledby='opencaselist-title'
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className='opencaselist-actions'>
          <h3 id='opencaselist-title'>OpenCaselist</h3>
          <button type='button' onClick={close}>
            {t('Close')}
          </button>
        </header>
        <p>
          {t(
            'Sign in on the website. Your password and session cookies are never exposed to extensions.'
          )}
        </p>
        <div className='opencaselist-actions'>
          <span role='status'>
            {session ? t(session.signedIn ? 'Signed in' : 'Not signed in') : t('Loading…')}
          </span>
          {session?.signedIn && session.expiresAt && (
            <span>
              {t('Session expires: {date}', {
                date: new Date(session.expiresAt).toLocaleString(locale),
              })}
            </span>
          )}
          <button
            disabled={busy}
            onClick={() =>
              run(async ({ isCanceled }) => {
                const status = await getApi().login();
                if (isCanceled()) {
                  return;
                }
                if (status.signedIn) {
                  try {
                    const items = await trackOp('opencaselist-list', (operationId) =>
                      getApi().list('caselists', undefined, { operationId })
                    );
                    if (!isCanceled()) {
                      setCaselists(items);
                    }
                  } finally {
                    if (!isCanceled()) {
                      setSession(status);
                    }
                  }
                } else {
                  setSession(status);
                  setMessage(t('Sign-in cancelled.'));
                }
              }, t('Signing in to OpenCaselist…'))
            }
          >
            {t(session?.signedIn ? 'Sign in again' : 'Sign in')}
          </button>
          {session?.signedIn && (
            <button
              disabled={busy || !!form}
              onClick={() =>
                run(async ({ isCanceled }) => {
                  const next = await getApi().logout();
                  if (isCanceled()) {
                    return;
                  }
                  setSession(next);
                  setCaselists([]);
                  setSchools([]);
                  setTeams([]);
                  setRounds([]);
                  setCites([]);
                  setResults(null);
                  setSelection({ caselist: '', school: '', team: '' });
                }, t('Signing out…'))
              }
            >
              {t('Sign out')}
            </button>
          )}
        </div>
        {!hasVault && (
          <p>
            {t(
              'Open a vault to save downloaded files. Browsing and publishing are still available.'
            )}
          </p>
        )}
        {error && (
          <p className='error-text' role='alert'>
            {error}
          </p>
        )}
        {pendingWrite && (
          <form
            className='opencaselist-write-unlock'
            onSubmit={(event) => {
              event.preventDefault();
              const password = writePassword;
              setWritePassword('');
              run(
                async ({ isCanceled }) => {
                  await getApi().verifyWritePassword(password);
                  if (isCanceled()) {
                    return;
                  }
                  const pending = pendingWrite;
                  setPendingWrite(null);
                  await pending.action({ isCanceled });
                },
                pendingWrite?.label || t('Publishing to OpenCaselist…')
              );
            }}
          >
            <p>
              {t(
                'Enter your local write password to publish changes. Write access is remembered for 30 minutes of write activity.'
              )}
            </p>
            <label className='opencaselist-field'>
              <span>{t('Write password')}</span>
              <input
                type='password'
                autoComplete='current-password'
                autoFocus
                required
                maxLength={1024}
                disabled={working}
                value={writePassword}
                onChange={(event) => setWritePassword(event.target.value)}
              />
            </label>
            <button
              type='button'
              disabled={working}
              onClick={() => {
                setPendingWrite(null);
                setWritePassword('');
                setError('');
              }}
            >
              {t('Cancel')}
            </button>
            <button type='submit' disabled={working}>
              {t('Unlock and continue')}
            </button>
          </form>
        )}
        {message && <p role='status'>{message}</p>}
        {downloaded && (
          <button disabled={busy} onClick={() => run(() => window.api.reveal(downloaded))}>
            {t('Show downloaded file')}
          </button>
        )}
        {working && (
          <NetworkProgressStrip
            label={progress?.label || t('Working…')}
            counter={
              progress?.loaded > 0 && progress?.total
                ? `${formatBytes(progress.loaded)} / ${formatBytes(progress.total)}`
                : progress?.loaded > 0
                  ? formatBytes(progress.loaded)
                  : progress?.elapsedSeconds > 0
                    ? t('{seconds}s elapsed', { seconds: progress.elapsedSeconds })
                    : ''
            }
            percent={progress?.total ? (progress.loaded / progress.total) * 100 : null}
            onCancel={() => cancelActive({ showCanceled: true })}
            cancelLabel={t('Cancel')}
          />
        )}
        {session?.signedIn && (
          <>
            <fieldset disabled={busy || !!form} className='opencaselist-selectors'>
              <legend>{t('Browse disclosures')}</legend>
              {[
                ['caselist', 'Caselist', caselists, (item) => item.name],
                ['school', 'School', schools, (item) => item.name],
                ['team', 'Team', teams, (item) => item.name],
              ].map(([key, label, items, valueOf]) => (
                <label key={key} className='opencaselist-field'>
                  <span>{t(label)}</span>
                  <select
                    data-caselist-select={key}
                    value={selection[key]}
                    onChange={(event) => select(key, event.target.value)}
                  >
                    <option value=''>{t('Select…')}</option>
                    {items.map((item) => (
                      <option key={valueOf(item)} value={valueOf(item)}>
                        {nameOf(item)}
                        {item.archived ? ` (${t('Archived')})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>
            {selectedCase?.archived && <p>{t('Archived caselists are read-only.')}</p>}
            <form
              className='opencaselist-actions'
              onSubmit={(event) => {
                event.preventDefault();
                run(async ({ isCanceled }) => {
                  const found = await trackOp('opencaselist-search', (operationId) =>
                    getApi().search(selection.caselist, query, { operationId })
                  );
                  if (!isCanceled()) {
                    setResults(found);
                  }
                }, t('Searching disclosures…'));
              }}
            >
              <label className='opencaselist-field'>
                <span>{t('Search disclosures')}</span>
                <input
                  required
                  maxLength={500}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  disabled={busy || !selection.caselist || !!form}
                />
              </label>
              <button disabled={busy || !selection.caselist || !!form}>{t('Search')}</button>
              {results && (
                <button type='button' disabled={busy || !!form} onClick={() => setResults(null)}>
                  {t('Clear search')}
                </button>
              )}
            </form>
            {results && (
              <section aria-label={t('Search results')}>
                <h4>
                  {t('Search results')} ({results.length})
                </h4>
                {!results.length && <p>{t('No results found.')}</p>}
                {results.map((item, index) => (
                  <article className='opencaselist-card' key={`${item.id || item.path}:${index}`}>
                    <strong>{item.title || item.team_display_name || item.path}</strong>
                    <p>{item.path}</p>
                    <p>{stripTags(item.snippet || item.content || '')}</p>
                    {item.download_path && (
                      <button
                        disabled={busy || !hasVault}
                        onClick={() => download(item.download_path)}
                      >
                        {t('Download to vault')}
                      </button>
                    )}
                    {item.path && (
                      <button
                        disabled={busy || !!form}
                        onClick={() =>
                          run(async ({ isCanceled }) => {
                            const parts = item.path.replace(/^\/+|\/+$/g, '').split('/');
                            if (parts.length < 3 || parts[0] !== selection.caselist) {
                              throw new Error(t('Select a team using the browse controls.'));
                            }
                            const current = {
                              caselist: parts[0],
                              school: parts[1],
                              team: parts[2],
                            };
                            const [schools, teams, rounds, cites] = await Promise.all([
                              trackOp('opencaselist-schools', (operationId) =>
                                getApi().list('schools', current, { operationId })
                              ),
                              trackOp('opencaselist-teams', (operationId) =>
                                getApi().list('teams', current, { operationId })
                              ),
                              trackOp('opencaselist-rounds', (operationId) =>
                                getApi().list('rounds', current, { operationId })
                              ),
                              trackOp('opencaselist-cites', (operationId) =>
                                getApi().list('cites', current, { operationId })
                              ),
                            ]);
                            if (isCanceled()) {
                              return;
                            }
                            setSelection(current);
                            setSchools(schools);
                            setTeams(teams);
                            setRounds(rounds);
                            setCites(cites);
                            setResults(null);
                          }, t('Loading team disclosures…'))
                        }
                      >
                        {t('Browse team')}
                      </button>
                    )}
                  </article>
                ))}
              </section>
            )}
            {selection.team && !results && (
              <>
                <div className='opencaselist-actions'>
                  <h4>{t('Rounds and disclosures')}</h4>
                  <button
                    disabled={busy || !!form}
                    onClick={() =>
                      run(({ isCanceled }) => refreshTeam(selection, isCanceled), t('Refreshing…'))
                    }
                  >
                    {t('Refresh')}
                  </button>
                  <button
                    disabled={busy || !canWrite || !!form}
                    onClick={() => setForm({ kind: 'round', data: { ...blankRound } })}
                  >
                    {t('Add round')}
                  </button>
                  <button
                    disabled={busy || !canWrite || !!form}
                    onClick={() => setForm({ kind: 'upload', data: { ...blankRound } })}
                  >
                    {t('Upload disclosure')}
                  </button>
                </div>
                {form && (
                  <form
                    className='opencaselist-form'
                    onSubmit={(event) => {
                      event.preventDefault();
                      save();
                    }}
                  >
                    <h4>
                      {t(
                        form.kind === 'cite'
                          ? 'Add citations'
                          : form.kind === 'upload'
                            ? 'Upload disclosure'
                            : form.id
                              ? 'Edit round'
                              : 'Add round'
                      )}
                    </h4>
                    <fieldset disabled={busy}>
                      {form.kind === 'cite' ? (
                        <>
                          {field('title', 'Title')}
                          {field('cites', 'Citations', true)}
                        </>
                      ) : (
                        <>
                          {field('tournament', 'Tournament')}
                          <label className='opencaselist-field'>
                            <span>{t('Side')}</span>
                            <select
                              value={form.data.side}
                              onChange={(event) =>
                                setForm({
                                  ...form,
                                  data: { ...form.data, side: event.target.value },
                                })
                              }
                            >
                              <option value='A'>{t('Affirmative')}</option>
                              <option value='N'>{t('Negative')}</option>
                              {!['A', 'N'].includes(form.data.side) && (
                                <option value={form.data.side}>{form.data.side}</option>
                              )}
                            </select>
                          </label>
                          {field('round', 'Round')}
                          {field('opponent', 'Opponent')}
                          {field('judge', 'Judge')}
                          {field('report', 'Report', true)}
                          {form.kind === 'upload' && <p>{t('Choose a DOCX file up to 50 MB.')}</p>}
                          {form.kind === 'round' && (
                            <p>
                              {t(
                                'Editing round details leaves existing disclosure files unchanged.'
                              )}
                            </p>
                          )}
                        </>
                      )}
                      <div className='opencaselist-actions'>
                        <button type='button' onClick={() => setForm(null)}>
                          {t('Cancel')}
                        </button>
                        <button className='primary'>
                          {t(
                            form.kind === 'upload'
                              ? 'Choose file and publish…'
                              : 'Review and publish…'
                          )}
                        </button>
                      </div>
                    </fieldset>
                  </form>
                )}
                {!rounds.length && <p>{t('No rounds yet.')}</p>}
                {rounds.map((round) => (
                  <article className='opencaselist-card' key={round.round_id}>
                    <h4>
                      {round.tournament} — {round.round} — {round.side}
                    </h4>
                    <p>
                      {round.opponent}
                      {round.judge ? ` / ${round.judge}` : ''}
                    </p>
                    {round.report && <p className='opencaselist-report'>{round.report}</p>}
                    <div className='opencaselist-actions'>
                      {round.opensource && (
                        <button
                          disabled={busy || !hasVault}
                          onClick={() => download(round.opensource)}
                        >
                          {t('Download to vault')}
                        </button>
                      )}
                      <button
                        disabled={busy || !canWrite || !!form}
                        onClick={() =>
                          setForm({
                            kind: 'round',
                            id: round.round_id,
                            data: { ...blankRound, ...round },
                          })
                        }
                      >
                        {t('Edit round')}
                      </button>
                      <button
                        disabled={busy || !canWrite || !!form}
                        onClick={() =>
                          setForm({
                            kind: 'cite',
                            data: { round_id: round.round_id, title: '', cites: '' },
                          })
                        }
                      >
                        {t('Add citations')}
                      </button>
                      <button
                        disabled={busy || !canWrite || !!form}
                        onClick={() => remove('round', round.round_id)}
                      >
                        {t('Delete round')}
                      </button>
                    </div>
                    {cites
                      .filter((cite) => cite.round_id === round.round_id)
                      .map((cite) => (
                        <div key={cite.cite_id}>
                          <strong>{cite.title}</strong>
                          <p className='opencaselist-report'>{cite.cites}</p>
                          <button
                            disabled={busy || !canWrite || !!form}
                            onClick={() => remove('cite', cite.cite_id)}
                          >
                            {t('Delete citations')}
                          </button>
                        </div>
                      ))}
                  </article>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </ModalBackdrop>
  );
}
