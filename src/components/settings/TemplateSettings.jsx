import { useI18n } from '../../lib/i18n/i18n.js';
import { isMarkdown, isTagDocument } from '../../lib/vault/vault.js';
import { templateBody } from '../../lib/markdown/template.js';
import SettingsGroup from './SettingsGroup.jsx';

export default function TemplateSettings({ settings, update, contents = {}, extensions }) {
  const { t } = useI18n();
  const folder = (settings.templateFolder || 'Templates').replace(/^\/+|\/+$/g, '');
  const prefix = `${folder.toLowerCase()}/`;
  const templates = Object.keys(contents)
    .filter((p) => p.toLowerCase().startsWith(prefix) && (isMarkdown(p) || isTagDocument(p)))
    .sort();
  const extensionTemplates = extensions?.templates ?? [];
  return (
    <SettingsGroup title={t('Templates')}>
      <label className='setting-row'>
        <span>{t('Template folder')}</span>
        <input
          type='text'
          data-setting='templateFolder'
          value={settings.templateFolder ?? 'Templates'}
          onChange={(event) => update({ templateFolder: event.target.value })}
          onBlur={(event) => update({ templateFolder: event.target.value.trim() || 'Templates' })}
        />
      </label>
      {templates.length || extensionTemplates.length ? (
        <ul className='template-list'>
          {templates.map((p) => (
            <li key={p}>
              {p}
              {isMarkdown(p) && templateBody(contents[p] || '').hasFrontmatter
                ? ` (${t('has properties')})`
                : ''}
            </li>
          ))}
          {extensionTemplates.map((template) => (
            <li key={template.id}>
              {template.extensionName}: {template.title}
              {isMarkdown(template.file) && templateBody(template.content || '').hasFrontmatter
                ? ` (${t('has properties')})`
                : ''}
            </li>
          ))}
        </ul>
      ) : (
        <p className='settings-help'>{t('No templates found in this folder.')}</p>
      )}
      <p className='settings-help'>
        {t(
          'Document templates support {{date}}, {{time}}, {{title}}, {{path}}, {{content}}, {{properties}}, and {{cursor}}. The first cursor marker positions the JSON source caret. Put {{content}} alone in a paragraph to preserve the original document structure.'
        )}
      </p>
      {extensionTemplates.length > 0 && (
        <p className='settings-help'>
          {t('Extension templates are bundled and disappear when their extension is disabled.')}
        </p>
      )}
    </SettingsGroup>
  );
}
