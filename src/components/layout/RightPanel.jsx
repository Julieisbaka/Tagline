import { useEffect, useMemo, useRef, useState } from 'react';
import { panelsForPlacement, surfaceKey } from '../../lib/extensions/surfaces.js';
import { useI18n } from '../../lib/i18n/i18n.js';
import { flowsUsingCard } from '../../lib/flow/flowCardLinks.js';
import { tagDocumentOutline, tagDocumentText } from '../../lib/editor/tagDocument.js';
import { useRovingTabIndex } from '../../lib/ui/useRovingTabIndex.js';
import {
  backlinkSnippets,
  baseName,
  displayName,
  isFlow,
  isTagDocument,
} from '../../lib/vault/vault.js';
import Icon from '../Icon.jsx';
import Timer from '../Timer.jsx';
import { ExtensionPanel } from './ExtensionPanelList.jsx';

const TABS = [
  ['backlinks', 'link', 'Backlinks'],
  ['outline', 'list', 'Outline'],
  ['tags', 'tag', 'Tags'],
  ['timer', 'timer', 'Timer'],
];

function snippetsFor(content, name) {
  const lower = name.toLowerCase();
  return content
    .split('\n')
    .filter((l) => l.toLowerCase().includes(lower))
    .slice(0, 3)
    .map((l) => l.trim().slice(0, 160));
}

function Backlinks({ activePath, index, contents, onOpen, settings }) {
  const { t } = useI18n();
  const name = activePath ? baseName(activePath) : '';
  const linked = useMemo(
    () => (activePath ? index.backlinks[activePath] || [] : []),
    [activePath, index.backlinks]
  );
  const usedInRounds = useMemo(
    () => (activePath && isTagDocument(activePath) ? flowsUsingCard(index, activePath) : []),
    [activePath, index]
  );
  const otherLinked = useMemo(
    () => (activePath && isTagDocument(activePath) ? linked.filter((p) => !isFlow(p)) : linked),
    [activePath, linked]
  );
  const unlinked = useMemo(() => {
    if (!name || name.length < 3) {
      return [];
    }
    const lower = name.toLowerCase();
    return Object.keys(contents).flatMap((p) => {
      if (p === activePath || linked.includes(p) || !isTagDocument(p)) {
        return [];
      }
      let text = contents[p];
      if (isTagDocument(p)) {
        try {
          text = tagDocumentText(text);
        } catch (error) {
          console.warn(`Could not read mentions in ${p}: ${error.message}`);
          return [];
        }
      }
      return text.toLowerCase().includes(lower) ? [{ path: p, text }] : [];
    });
  }, [contents, name, activePath, linked]);

  const itemIds = useMemo(
    () => [
      ...usedInRounds.map((p) => `flow:${p}`),
      ...otherLinked.map((p) => `linked:${p}`),
      ...unlinked.map(({ path: p }) => `unlinked:${p}`),
    ],
    [usedInRounds, otherLinked, unlinked]
  );
  const { getItemProps } = useRovingTabIndex({ ids: itemIds, roving: false });

  if (!activePath) {
    return <div className='empty-hint'>{t('Open a note to see its backlinks.')}</div>;
  }
  return (
    <div>
      {isTagDocument(activePath) && (
        <>
          <div className='panel-section-title'>
            {t('Used in flows ({count})', { count: usedInRounds.length })}
          </div>
          {usedInRounds.length === 0 ? (
            <div className='empty-hint'>{t('No flows link to this note yet.')}</div>
          ) : (
            <ul className='panel-list' aria-label={t('Used in flows')}>
              {usedInRounds.map((p) => (
                <li key={p}>
                  <button
                    type='button'
                    {...getItemProps(`flow:${p}`)}
                    className='backlink flow-backlink'
                    title={p}
                    onClick={(e) => onOpen(p, e.ctrlKey || e.metaKey)}
                  >
                    {displayName(p, settings.hideFlowExtension)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className='panel-section-title'>
        {t('Linked mentions ({count})', { count: otherLinked.length })}
      </div>
      {otherLinked.length === 0 ? (
        <div className='empty-hint'>{t('No notes link here yet.')}</div>
      ) : (
        <ul className='panel-list' aria-label={t('Linked mentions')}>
          {otherLinked.map((p) => (
            <li key={p}>
              <button
                type='button'
                {...getItemProps(`linked:${p}`)}
                className='backlink'
                title={p}
                onClick={(e) => onOpen(p, e.ctrlKey || e.metaKey)}
              >
                <span className='backlink-title'>{displayName(p, settings.hideFlowExtension)}</span>
                {backlinkSnippets(contents[p] || '', p, activePath, index.paths || []).map(
                  (s, i) => (
                    <span key={i} className='backlink-snippet'>
                      {s}
                    </span>
                  )
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className='panel-section-title'>
        {t('Unlinked mentions ({count})', { count: unlinked.length })}
      </div>
      {unlinked.length > 0 && (
        <ul className='panel-list' aria-label={t('Unlinked mentions')}>
          {unlinked.map(({ path: p, text }) => (
            <li key={p}>
              <button
                type='button'
                {...getItemProps(`unlinked:${p}`)}
                className='backlink'
                title={p}
                onClick={(e) => onOpen(p, e.ctrlKey || e.metaKey)}
              >
                <span className='backlink-title'>{displayName(p, settings.hideFlowExtension)}</span>
                {snippetsFor(text, name).map((s, i) => (
                  <span key={i} className='backlink-snippet'>
                    {s}
                  </span>
                ))}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Outline({ activePath, content, onJump }) {
  const { t } = useI18n();
  const items = useMemo(() => {
    if (!activePath || !isTagDocument(activePath)) {
      return [];
    }
    try {
      return tagDocumentOutline(content);
    } catch (error) {
      console.warn(`Could not read outline for ${activePath}: ${error.message}`);
      return [];
    }
  }, [activePath, content]);
  const itemIds = useMemo(() => items.map((_, i) => `outline:${i}`), [items]);
  const { getItemProps } = useRovingTabIndex({ ids: itemIds, roving: false });

  if (!items.length) {
    return (
      <div className='empty-hint'>
        {t('No headings. Use F4–F7 to add pockets, hats, blocks and tags.')}
      </div>
    );
  }
  const labels = ['', 'Pocket', 'Hat', 'Block', 'Tag', 'H5', 'H6'];
  return (
    <ul className='outline panel-list' aria-label={t('Outline')}>
      {items.map((h, i) => (
        <li key={i}>
          <button
            type='button'
            {...getItemProps(`outline:${i}`)}
            className={`outline-item level-${h.level}`}
            style={{ paddingLeft: 6 + (h.level - 1) * 12 }}
            onClick={() => onJump(h)}
            title={t(labels[h.level])}
          >
            {h.text}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Tags({ index, onTagClick }) {
  const { t: tr } = useI18n();
  const tags = useMemo(
    () =>
      Object.entries(index.tags).sort(
        (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
      ),
    [index.tags]
  );
  const itemIds = useMemo(() => tags.map(([tag]) => `tag:${tag}`), [tags]);
  const { getItemProps } = useRovingTabIndex({ ids: itemIds, roving: false });

  if (!tags.length) {
    return <div className='empty-hint'>{tr('Add tags in note Properties.')}</div>;
  }
  return (
    <ul className='tag-list panel-list' aria-label={tr('Tags')}>
      {tags.map(([t, ps]) => (
        <li key={t}>
          <button
            type='button'
            {...getItemProps(`tag:${t}`)}
            className='tag-row'
            onClick={() => onTagClick(t)}
          >
            <span className='tag'>#{t}</span>
            <span className='count'>{ps.length}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function RightPanel(props) {
  const { t } = useI18n();
  const [tab, setTab] = useState('backlinks');
  const [timerArmed, setTimerArmed] = useState(false);
  const activation = useRef(0);
  const panels = panelsForPlacement(
    props.extensions?.surfaces,
    'right-panel',
    props.activePath,
    props.mode
  );
  const activeTab =
    TABS.some(([id]) => id === tab) || panels.some((surface) => surfaceKey(surface) === tab)
      ? tab
      : 'backlinks';
  useEffect(() => {
    const newest = panels.reduce(
      (latest, surface) => (surface.activation > (latest?.activation || 0) ? surface : latest),
      null
    );
    if (newest && newest.activation > activation.current) {
      activation.current = newest.activation;
      setTab(surfaceKey(newest));
    } else if (activeTab !== tab) {
      setTab(activeTab);
    }
  }, [panels, activeTab, tab]);
  return (
    <aside className='right-panel'>
      <div className='panel-tabs'>
        {TABS.map(([id, icon, title]) => (
          <button
            key={id}
            className={`icon-btn${activeTab === id ? ' active' : ''}`}
            aria-pressed={activeTab === id}
            title={id === 'timer' && timerArmed ? t('Timer (microphone armed)') : t(title)}
            aria-label={id === 'timer' && timerArmed ? t('Timer (microphone armed)') : t(title)}
            onClick={() => setTab(id)}
            style={id === 'timer' && timerArmed ? { position: 'relative' } : undefined}
          >
            <Icon name={icon} />
            {id === 'timer' && timerArmed && (
              <span
                className='armed-dot'
                aria-hidden='true'
                style={{
                  position: 'absolute',
                  top: 2,
                  right: 2,
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: 'var(--text-error, #d33)',
                }}
              />
            )}
          </button>
        ))}
        {panels.map((surface) => (
          <button
            key={surfaceKey(surface)}
            className={`icon-btn${activeTab === surfaceKey(surface) ? ' active' : ''}`}
            title={surface.title}
            aria-label={surface.title}
            aria-pressed={activeTab === surfaceKey(surface)}
            onClick={() => setTab(surfaceKey(surface))}
          >
            <Icon name={surface.icon} />
          </button>
        ))}
      </div>
      <div className='panel-body'>
        {panels.map((surface) => (
          <div key={surfaceKey(surface)} hidden={activeTab !== surfaceKey(surface)}>
            <ExtensionPanel surface={surface} extensions={props.extensions} />
          </div>
        ))}
        {activeTab === 'backlinks' && <Backlinks {...props} />}
        {activeTab === 'outline' && (
          <Outline activePath={props.activePath} content={props.content} onJump={props.onJump} />
        )}
        {activeTab === 'tags' && <Tags index={props.index} onTagClick={props.onTagClick} />}
        {/* Timer stays mounted so it keeps running while other tabs are shown. */}
        <div style={{ display: activeTab === 'timer' ? 'block' : 'none' }}>
          <Timer
            format={props.settings.format}
            onFormatChange={(format) => props.updateSettings({ format })}
            presets={[...(props.settings.timerPresets || []), ...props.extensions.timerPresets]}
            onAddPreset={(preset) => {
              const presets = Array.isArray(props.settings.timerPresets)
                ? props.settings.timerPresets
                : [];
              props.updateSettings({
                timerPresets: presets.some((p) => p?.id === preset.id)
                  ? presets.map((p) => (p?.id === preset.id ? preset : p))
                  : [...presets, preset],
                format: preset.id,
              });
            }}
            timerSoundEnabled={props.settings.timerSoundEnabled}
            timerSoundName={props.settings.timerSoundName}
            timerAutoStartUseSpeechRecognition={props.settings.timerAutoStartUseSpeechRecognition}
            timerAutoStartThreshold={props.settings.timerAutoStartThreshold}
            onThresholdChange={(value) => props.updateSettings({ timerAutoStartThreshold: value })}
            timerFloatingWindow={props.settings.timerFloatingWindow}
            timerState={props.settings.timerState}
            onTimerStateChange={(timerState) => props.updateSettings({ timerState })}
            recognitionLanguage={props.settings.language}
            onArmedChange={setTimerArmed}
          />
        </div>
      </div>
    </aside>
  );
}
