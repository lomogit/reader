import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initPwa } from './pwa';
import { initSync } from './sync/manager';
import { App } from './ui/App';
import './ui/styles.css';

initPwa();
void initSync();

const root = document.getElementById('root');
if (!root) throw new Error('Немає елемента #root');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
