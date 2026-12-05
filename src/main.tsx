import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initBackButton } from './backButton';
import { initI18n } from './i18n';
import { initPwa } from './pwa';
import { initStatusBar } from './statusBar';
import { initSync } from './sync/manager';
import { App } from './ui/App';
import './ui/styles.css';

initPwa();
initBackButton();
initStatusBar();
void initSync();

const root = document.getElementById('root');
if (!root) throw new Error('No #root element');

// The first screen appears already in the chosen language (its dictionary is a separate file).
void initI18n().then(() =>
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
