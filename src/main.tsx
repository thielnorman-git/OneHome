import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './shells.css';
import App from './App';
import { MediaPlaybackProvider } from './context/MediaPlaybackContext';
import { LayoutConfigProvider } from './context/LayoutConfigContext';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LayoutConfigProvider>
      <MediaPlaybackProvider>
        <App />
      </MediaPlaybackProvider>
    </LayoutConfigProvider>
  </StrictMode>
);
