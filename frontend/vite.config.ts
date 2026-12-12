import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Backend base URL is configured at runtime via VITE_MARITIME_API_URL (see .env.example).
  // No API keys ever live in frontend code.
});
