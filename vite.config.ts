import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { isHttpsEnabled, loadOrCreateHttpsCert } from './server/httpsCert';

function lanProxyDevFallbackPlugin(): Plugin {
  return {
    name: 'onehome-lan-proxy-dev-fallback',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = req.url ?? '';
        if (
          !url ||
          url === '/' ||
          url.startsWith('/api/') ||
          url.startsWith('/src/') ||
          url.startsWith('/@') ||
          url.startsWith('/node_modules/')
        ) {
          return next();
        }
        const refMatch = String(req.headers.referer ?? '').match(/\/api\/lan-proxy\/([^/?#]+)/);
        const cookieMatch =
          req.headers['sec-fetch-dest'] !== 'document'
            ? String(req.headers.cookie ?? '').match(/(?:^|;\s*)onehome_lan_proxy=([^;]+)/)
            : null;
        const enc = refMatch?.[1] ?? (cookieMatch?.[1] ? decodeURIComponent(cookieMatch[1]) : null);
        if (enc) {
          req.url = `/api/lan-proxy/${enc}${url.startsWith('/') ? url : `/${url}`}`;
        }
        next();
      });
    },
  };
}

const httpsActive = isHttpsEnabled();
const viteHttpsConfig = httpsActive
  ? (() => {
      const certInfo = loadOrCreateHttpsCert();
      return { key: certInfo.key, cert: certInfo.cert };
    })()
  : undefined;

export default defineConfig({
  plugins: [lanProxyDevFallbackPlugin(), react(), tailwindcss()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  server: {
    port: 5173,
    https: viteHttpsConfig,
    proxy: {
      '/api': {
        target: httpsActive ? 'https://localhost:3100' : 'http://localhost:3100',
        changeOrigin: true,
        secure: false,
        ws: true,
      },
    },
  },
});
