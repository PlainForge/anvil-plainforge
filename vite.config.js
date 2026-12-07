import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const REQUIRED = ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_APP_ID', 'VITE_FIREBASE_MESSAGING_SENDER_ID'];

// Every build gets its own id. It is compiled into the app and written to /version.json, so a
// running app (e.g. an iOS home-screen app resumed from memory) can tell a newer build was deployed.
const BUILD_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function versionFile() {
  return {
    name: 'app-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: BUILD_ID }) });
    },
  };
}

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
    plugins: [react(), versionFile()],
    define: { __APP_VERSION__: JSON.stringify(command === 'build' ? BUILD_ID : 'dev') },
    server: { port: 5173 },
    build: { chunkSizeWarningLimit: 1200 },
  };
});
