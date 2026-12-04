import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Market data requests go through this local proxy so the Alpaca secret stays in
// .env.local (no VITE_ prefix → never bundled into the page) and CORS is avoided.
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
          headers: {
            'APCA-API-KEY-ID': env.ALPACA_KEY_ID ?? '',
            'APCA-API-SECRET-KEY': env.ALPACA_SECRET_KEY ?? '',
          },
        },
      },
    },
    test: {
      environment: 'node',
    },
  };
});
