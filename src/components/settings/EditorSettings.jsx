import { useI18n } from '../../lib/i18n/i18n.js';
import SettingRow from './SettingRow.jsx';
import SettingsGroup from './SettingsGroup.jsx';

export default function EditorSettings({ settings, update }) {
  const { t } = useI18n();
  const checkbox = (label, key, description) =>
    description ? (
      <SettingRow label={t(label)} description={t(description)}>
        <input
          type='checkbox'
          data-setting={key}
          checked={settings[key]}
          onChange={(event) => update({ [key]: event.target.checked })}
        />
      </SettingRow>
    ) : (
      <label className='setting-row'>
        <span>{t(label)}</span>
        <input
          type='checkbox'
          data-setting={key}
          checked={settings[key]}
          onChange={(event) => update({ [key]: event.target.checked })}
        />
      </label>
    );
  return (
    <section className='editor-settings'>
      <SettingsGroup title={t('Note editor')}>
        <SettingRow label={t('Default editor')} description={t('Initial mode for JSON notes.')}>
          <select
            data-setting='editorMode'
            value={settings.editorMode}
            onChange={(event) => update({ editorMode: event.target.value })}
          >
            <option value='visual'>{t('Visual (Tiptap)')}</option>
            <option value='edit'>{t('JSON source')}</option>
          </select>
        </SettingRow>
        <SettingRow label={t('Readable line width')} description={t('Limit note text width.')}>
          <input
            type='checkbox'
            data-setting='readableWidth'
            checked={settings.readableWidth}
            onChange={(event) => update({ readableWidth: event.target.checked })}
          />
        </SettingRow>
        <SettingRow label={t('Editor font size')} description={t('Font size for note text.')}>
          <input
            type='number'
            data-setting='fontSize'
            min='10'
            max='32'
            step='1'
            value={settings.fontSize}
            onChange={(event) => {
              if (event.target.validity.valid && event.target.value !== '') {
                update({ fontSize: Number(event.target.value) });
              }
            }}
          />
        </SettingRow>
        {checkbox(
          'Show formatting toolbar',
          'visualToolbar',
          'Show formatting buttons above the editor.'
        )}
        {checkbox(
          'Visual editor spellcheck',
          'visualSpellcheck',
          'Underline possible misspellings.'
        )}
        <label className='setting-row'>
          <span>{t('Readable content width (pixels)')}</span>
          <input
            type='number'
            data-setting='readableWidthPixels'
            min='400'
            max='1600'
            step='20'
            value={settings.readableWidthPixels}
            onChange={(event) => {
              if (event.target.validity.valid && event.target.value !== '') {
                update({ readableWidthPixels: Number(event.target.value) });
              }
            }}
          />
        </label>
        <p className='settings-help'>
          {t('Applies to all editor modes when Readable line width is on.')}
        </p>
        <SettingRow label={t('Editor line height')} description={t('Line spacing for note text.')}>
          <input
            type='number'
            data-setting='visualLineHeight'
            min='1'
            max='2.5'
            step='0.05'
            value={settings.visualLineHeight}
            onChange={(event) => {
              if (event.target.validity.valid && event.target.value !== '') {
                update({ visualLineHeight: Number(event.target.value) });
              }
            }}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={t('Flow creation')}>
        {checkbox('Separate negative block in new flows (2NC and 1NR)', 'separateNegativeBlock')}
        <p className='settings-help'>
          {t('Only affects new flows; existing flows and sheets are unchanged.')}
        </p>
        <SettingRow
          label={t('Focus new flow rows')}
          description={t('Focus new flow rows as they are added.')}
        >
          <input
            type='checkbox'
            data-setting='focusNewFlowRow'
            checked={settings.focusNewFlowRow}
            onChange={(event) => update({ focusNewFlowRow: event.target.checked })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={t('Flow editor')}>
        <SettingRow label={t('Default editor')} description={t('Initial mode for flow files.')}>
          <select
            data-setting='flowEditorMode'
            value={settings.flowEditorMode}
            onChange={(event) => update({ flowEditorMode: event.target.value })}
          >
            <option value='visual'>{t('Visual')}</option>
            <option value='edit'>{t('JSON source')}</option>
          </select>
        </SettingRow>
        {checkbox(
          'Flow editor spellcheck',
          'flowSpellcheck',
          'Underline possible misspellings in flow cells and headings.'
        )}
      </SettingsGroup>
      <SettingsGroup title={t('Canvas editor')}>
        <SettingRow label={t('Default editor')} description={t('Initial mode for canvas files.')}>
          <select
            data-setting='canvasEditorMode'
            value={settings.canvasEditorMode}
            onChange={(event) => update({ canvasEditorMode: event.target.value })}
          >
            <option value='visual'>{t('Visual')}</option>
            <option value='edit'>{t('JSON source')}</option>
          </select>
        </SettingRow>
        {checkbox(
          'Show canvas minimap',
          'canvasMinimap',
          'Show an overview with the current viewport highlighted.'
        )}
      </SettingsGroup>
      <SettingsGroup title={t('Source editor (CodeMirror)')}>
        {checkbox('Show line numbers', 'sourceLineNumbers', 'Show a numbered gutter.')}
        {checkbox(
          'Wrap long lines',
          'sourceLineWrapping',
          'Wrap long lines without changing the file.'
        )}
        {checkbox(
          'Highlight active line',
          'sourceActiveLine',
          'Highlight the line with the cursor.'
        )}
        {checkbox(
          'Highlight other occurrences of selected text',
          'sourceSelectionMatches',
          'Highlight other matches when you select text.'
        )}
        {checkbox(
          'Show autocomplete suggestions',
          'sourceAutocomplete',
          'Suggest completions as you type.'
        )}
        <SettingRow label={t('Tab size')} description={t('Columns per tab.')}>
          <input
            type='number'
            data-setting='sourceTabSize'
            min='1'
            max='8'
            step='1'
            value={settings.sourceTabSize}
            onChange={(event) => {
              if (event.target.validity.valid && event.target.value !== '') {
                update({ sourceTabSize: Number(event.target.value) });
              }
            }}
          />
        </SettingRow>
        {checkbox(
          'Indent with tabs instead of spaces',
          'sourceIndentWithTabs',
          'Indent with tab characters.'
        )}
        {checkbox(
          'Highlight matching brackets',
          'sourceBracketMatching',
          'Highlight the matching bracket.'
        )}
        {checkbox(
          'Automatically close brackets',
          'sourceCloseBrackets',
          'Insert closing brackets and quotes as you type.'
        )}
        {checkbox('Enable code folding', 'sourceCodeFolding', 'Collapse sections from the gutter.')}
      </SettingsGroup>
    </section>
  );
}
