import { useI18n } from '../../lib/i18n/i18n.js';
import ExtensionSurface from '../ExtensionSurface.jsx';
import { panelsForPlacement, surfaceKey } from '../../lib/extensions/surfaces.js';

export function ExtensionPanel({ surface, extensions }) {
  const { t } = useI18n();
  return (
    <section className={`extension-panel extension-panel-${surface.placement}`}>
      <header>
        <strong>{surface.title}</strong>
        <button aria-label={t('Close')} onClick={() => extensions.closeSurface(surface)}>
          &times;
        </button>
      </header>
      <ExtensionSurface surface={surface} onClose={extensions.closeSurface} />
    </section>
  );
}

export default function ExtensionPanelList({ extensions, placement, activePath, mode }) {
  return panelsForPlacement(extensions?.surfaces, placement, activePath, mode).map((surface) => (
    <ExtensionPanel key={surfaceKey(surface)} surface={surface} extensions={extensions} />
  ));
}
