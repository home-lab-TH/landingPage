import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react-swc';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import { publicConfig } from './public-view.js';

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [
    {
      // the bundle is public: it only gets the public part of services.json (the rest comes from /api/registry after sign-in)
      name: 'public-services-json',
      enforce: 'pre',
      load: (id) => (id.endsWith('/src/config/services.json') ? JSON.stringify(publicConfig(JSON.parse(readFileSync(id, 'utf8')))) : null),
    },
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': path.resolve('./src'),
    },
  },
});
