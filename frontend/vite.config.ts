import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Keep Three's upstream core and WebGL module boundaries intact.
  // MapLibre ships a prebundled distribution; do not hide its size warning.
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const path = id.replace(/\\/g, '/');
          if (path.endsWith('/three/build/three.core.js')) return 'three-core';
          if (path.endsWith('/three/build/three.module.js')) return 'three-webgl';
        },
      },
    },
  },
  // Backend base URL is configured at runtime via VITE_MARITIME_API_URL (see .env.example).
  // No API keys ever live in frontend code.
});
