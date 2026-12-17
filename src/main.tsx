import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './shells.css';
import App from './App';
import { MediaPlaybackProvider } from './context/MediaPlaybackContext';
import { LayoutConfigProvider } from './context/LayoutConfigContext';
import { KitchenTimerProvider } from './context/KitchenTimerContext';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LayoutConfigProvider>
      <MediaPlaybackProvider>
        <KitchenTimerProvider>
          <App />
        </KitchenTimerProvider>
      </MediaPlaybackProvider>
    </LayoutConfigProvider>
  </StrictMode>
);
