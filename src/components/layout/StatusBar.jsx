import { useSyncExternalStore } from 'react';
import { useI18n } from '../../lib/i18n/i18n.js';
import { STATUS_ITEMS } from '../../lib/settings/workspaceItems.js';
import Icon from '../Icon.jsx';
import ConfigurableBar from './ConfigurableBar.jsx';

export default function StatusBar({
  statsStore,
  activePath,
  mode,
  highlightOnly,
  statusBarItems,
  onStatusBarItemsChange,
  ext,
}) {
  const { t } = useI18n();
  const stats = useSyncExternalStore(statsStore.subscribe, statsStore.getSnapshot);

  return (
    <ConfigurableBar
      className='status-bar'
      label='Status bar'
      catalog={STATUS_ITEMS}
      value={statusBarItems}
      onChange={onStatusBarItemsChange}
      renderItem={(id) => {
        if (!activePath) {
          return null;
        }
        if (id === 'mode') {
          return (
            <span>
              {t(
                mode === 'edit'
                  ? 'Source editing'
                  : mode === 'visual'
                    ? 'Visual editing'
                    : highlightOnly
                      ? 'Reading (highlights)'
                      : 'Reading'
              )}
            </span>
          );
        }
        return stats?.[id] ? <span>{stats[id]}</span> : null;
      }}
    >
      {stats?.error && <span role='alert'>{stats.error}</span>}
      {ext.statusBarItems.map((item) => (
        <button
          className='link-btn extension-status-item'
          key={`${item.host.manifest.id}:${item.id}`}
          data-bar-item={`ext:${item.host.manifest.id}:${item.id}`}
          title={item.tooltip}
          onClick={() => ext.run({ extensionId: item.host.manifest.id, command: item.command })}
        >
          <Icon name={item.icon} size={12} /> {item.text}
        </button>
      ))}
    </ConfigurableBar>
  );
}
