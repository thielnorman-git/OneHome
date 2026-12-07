import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { MediaPlaybackProvider } from './context/MediaPlaybackContext';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MediaPlaybackProvider>
      <App />
    </MediaPlaybackProvider>
  </StrictMode>
);
