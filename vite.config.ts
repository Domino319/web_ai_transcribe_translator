import { defineConfig } from 'vite';

// npm run dev: フロントエンドのみ（Vite）。/api/* は wrangler dev（:8787）へプロキシする。
export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
