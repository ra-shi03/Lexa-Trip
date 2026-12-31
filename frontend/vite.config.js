import path from 'node:path';
import { createLogger, defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const LOST = new Set(['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ECONNABORTED']);

/**
 * The backend closes every open connection when it restarts (each saved file) or stops. The site reconnects by itself,
 * so instead of a stack trace per connection the terminal says once that it is gone and once that it is back.
 * Any other proxy error is printed as usual.
 */
function quietProxyLogger(backend) {
  const logger = createLogger();
  const { error } = logger;
  let waiting = false;
  const watch = async (told) => {
    const up = await fetch(backend, { signal: AbortSignal.timeout(3000) }).then(() => true, () => false);
    if (up) {
      waiting = false;
      if (told) logger.info('backend is running again', { timestamp: true });
      return;
    }
    if (!told) logger.warn(`backend is not running on ${backend}. Waiting for it (start it with: cd backend && npm run dev)`, { timestamp: true });
    setTimeout(watch, 1500, true).unref();
  };
  logger.error = (msg, options) => {
    const e = options?.error;
    const lost = LOST.has(e?.code) || e?.message === 'socket hang up';
    if (!lost || !/(http|ws) proxy (socket )?error/.test(msg)) return error(msg, options);
    if (!waiting) {
      waiting = true;
      setTimeout(watch, 3000, false).unref(); // a quick restart is not worth a message
    }
  };
  return logger;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const backend = env.VITE_BACKEND_URL || 'http://localhost:5001';
  // Everything the Express server owns: API, uploads, SSR SEO pages, sitemaps, robots
  const proxied = ['/api', '/uploads', '/hotels', '/blog', '/sitemap.xml', '/sitemaps', '/robots.txt', '/seo-assets'];
  return {
    customLogger: quietProxyLogger(backend),
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': path.resolve('src') } },
    server: {
      port: 5173,
      host: true, // reachable from phones on the same Wi-Fi
      proxy: Object.fromEntries(proxied.map((p) => [p, { target: backend, changeOrigin: true, ws: p === '/api' }])), // ws → Socket.IO (/api/v1/socket)
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: (id) => {
            if (id.includes('node_modules/recharts') || id.includes('node_modules/d3')) return 'charts';
            if (id.includes('node_modules/@tiptap') || id.includes('node_modules/prosemirror')) return 'editor';
          },
        },
      },
    },
  };
});
