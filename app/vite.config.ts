import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const basePath = (process.env.BASE_PATH ?? '/').replace(/\/$/, '');

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  root: path.resolve(import.meta.dirname),
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'source'),
      '@shared': path.resolve(import.meta.dirname, 'shared'),
    },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
        },
      },
    },
  },
  server: {
    // The app is previewed through a proxied iframe; allow all hosts.
    allowedHosts: true,
    proxy: {
      [`${basePath}/api`]: {
        target:
          process.env.VITA_API_PROXY_TARGET ?? 'http://127.0.0.1:3004',
        changeOrigin: false,
        ws: true,
        rewrite: (requestPath: string) => requestPath.slice(basePath.length),
      },
    },
  },
});
