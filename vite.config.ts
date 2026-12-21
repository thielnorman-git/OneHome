import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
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

/**
 * The wake word runs on onnxruntime-web (WASM, loaded from this server, never from a CDN). The two runtime files are
 * taken from the installed package, so they always match its version: emitted into the build and served by the dev
 * server under the same path the adapter configures (`/models/wake-word/ort/`).
 */
function ortWasmPlugin(): Plugin {
  const prefix = '/models/wake-word/ort/';
  const dir = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
  const files = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
  return {
    name: 'onehome-ort-wasm',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0];
        const name = url.startsWith(prefix) ? url.slice(prefix.length) : '';
        if (!files.includes(name)) return next();
        res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
        fs.createReadStream(path.join(dir, name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of files) {
        this.emitFile({ type: 'asset', fileName: `models/wake-word/ort/${name}`, source: fs.readFileSync(path.join(dir, name)) });
      }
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
  plugins: [lanProxyDevFallbackPlugin(), ortWasmPlugin(), react(), tailwindcss()],
  resolve: {
    alias: [
      { find: '@shared', replacement: path.resolve(__dirname, 'shared') },
      // The build variant without the WASM runtime inside: the runtime comes from /models/wake-word/ort/ (see ortWasmPlugin)
      { find: /^onnxruntime-web\/wasm$/, replacement: path.resolve(__dirname, 'node_modules/onnxruntime-web/dist/ort.wasm.min.mjs') },
    ],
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
