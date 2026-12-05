import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const REQUIRED = ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_APP_ID', 'VITE_FIREBASE_MESSAGING_SENDER_ID'];

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  // Without the Firebase web config the app crashes on load and shows a blank page,
  // so refuse to produce a production build that would be deployed like that.
  if (command === 'build' && env.VITE_USE_EMULATORS !== 'true') {
    const missing = REQUIRED.filter((k) => !env[k]?.trim());
    if (missing.length) {
      throw new Error(
        `Missing Firebase config in .env.local: ${missing.join(', ')}.\n` +
          'Copy them from Firebase console → Project settings → Your apps → Web app.',
      );
    }
  }
  return {
    plugins: [react()],
    server: { port: 5173 },
    build: { chunkSizeWarningLimit: 1200 },
  };
});
