import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Market data requests go through this local proxy to avoid CORS. Keys entered in
// the Settings page arrive as request headers; if none are sent, the proxy falls
// back to ALPACA_KEY_ID / ALPACA_SECRET_KEY from .env.local (never bundled).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react()],
    server: {
      port: 5180,
      proxy: {
        '/alpaca': {
          target: 'https://data.alpaca.markets',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/alpaca/, ''),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq, req) => {
              if (!req.headers['apca-api-key-id'] && env.ALPACA_KEY_ID) {
                proxyReq.setHeader('APCA-API-KEY-ID', env.ALPACA_KEY_ID);
                proxyReq.setHeader('APCA-API-SECRET-KEY', env.ALPACA_SECRET_KEY ?? '');
              }
            });
          },
        },
      },
    },
    test: {
      environment: 'node',
    },
  };
});
