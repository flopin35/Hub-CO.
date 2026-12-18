import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/fraunces/500.css';
import '@fontsource/fraunces/600.css';
import './styles/app.css';
import './styles/landing.css';
import { detectPlatform } from './lib/platform';
import { captureInstallPrompt } from './lib/install';
import { applyTheme } from './lib/theme';
import { watchForStaleBuild } from './lib/staleBuild';
import App from './App';

watchForStaleBuild();
detectPlatform();
captureInstallPrompt();
applyTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
