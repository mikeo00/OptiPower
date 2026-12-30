import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { sentryVitePlugin } from '@sentry/bundler-plugins/vite';

export default defineConfig({
  plugins: [
    react(),
    // Uploads source maps so Sentry shows real file names and lines, then deletes them from the build.
    process.env.SENTRY_AUTH_TOKEN && sentryVitePlugin({
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT_WEB,
      telemetry: false,
    }),
  ],
  server: {
    port: Number(process.env.WEB_PORT) || 5173,
    proxy: {
      '/api': process.env.VITE_API_PROXY_TARGET || 'http://localhost:4000',
      '/socket.io': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:4000',
        ws: true,
      },
    },
  },
});
