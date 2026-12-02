import { createRoot } from 'react-dom/client';
import platformTranslations from '@platform-settings';
import App from './App.jsx';
import ConfirmProvider from './components/dialogs/ConfirmProvider.jsx';
import { registerPlatformTranslations } from './lib/i18n/i18n.js';
import './styles/base.css';
import './styles/content.css';
import './styles/integrations.css';
import './styles/layout.css';
import './styles/native-ui.css';
import './styles/widgets.css';

registerPlatformTranslations(platformTranslations.en);

createRoot(document.getElementById('root')).render(
  <ConfirmProvider>
    <App />
  </ConfirmProvider>
);
