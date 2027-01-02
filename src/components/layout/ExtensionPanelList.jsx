import { useI18n } from '../../lib/i18n/i18n.js';
import ErrorBoundary from '../ErrorBoundary.jsx';
import ExtensionSurface from '../ExtensionSurface.jsx';
import { panelsForPlacement, surfaceKey } from '../../lib/extensions/surfaces.js';

export function ExtensionPanel({ surface, extensions }) {
  const { t } = useI18n();
  const key = surfaceKey(surface);
  return (
    <section className={`extension-panel extension-panel-${surface.placement}`}>
      <header>
        <strong>{surface.title}</strong>
        <button aria-label={t('Close')} onClick={() => extensions.closeSurface(surface)}>
          &times;
        </button>
      </header>
      <ErrorBoundary
        region={`extension-panel:${key}`}
        variant='panel'
        resetKeys={[key]}
        onClose={() => extensions.closeSurface(surface)}
        closeLabel={t('Close')}
      >
        <ExtensionSurface surface={surface} onClose={extensions.closeSurface} />
      </ErrorBoundary>
    </section>
  );
}

export default function ExtensionPanelList({ extensions, placement, activePath, mode }) {
  return panelsForPlacement(extensions?.surfaces, placement, activePath, mode).map((surface) => (
    <ExtensionPanel key={surfaceKey(surface)} surface={surface} extensions={extensions} />
  ));
}
