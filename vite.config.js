import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

const pkg = JSON.parse(readFileSync('./package.json', 'utf8'))

// The commit this build came from. Wrapped because a build can legitimately
// happen without git — a fresh clone of the tarball, or CI without history —
// and a missing hash must never be the reason a deploy fails.
const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return ''
  }
})()

// https://vite.dev/config/
export default defineConfig({
  // Baked in at build time so the running app can say exactly which build it
  // is. The timestamp matters as much as the version: two deploys can share a
  // version number, but never a build time — so "did my change actually ship?"
  // always has an answer.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(commit),
    __APP_BUILT_AT__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    // Wipe dist first. Without this, chunks from earlier builds accumulate —
    // 50 files where only 12 were current — and the PWA precache glob happily
    // sweeps the orphans into the manifest, so every install downloaded dead
    // code. Vite is documented to default this to true; it demonstrably was not
    // happening here, so it is stated rather than assumed.
    emptyOutDir: true,
    // Keep big, rarely-changing vendors in their own chunks so their hashes
    // survive app-code deploys and the PWA precache only re-downloads the
    // small app chunks on update.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'firebase', test: /node_modules[\\/](@firebase|firebase)[\\/]/ },
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
  // Component tests run in jsdom, declared per file with
  //   // @vitest-environment jsdom
  // at the top. Everything else stays a fast plain-node test — a thousand pure
  // functions do not need a document.
  //
  // Added after a session in which every single defect that reached production
  // was in the component layer — the one layer with no tests. The lib layer had
  // a thousand and did not break once.
  test: {
    environment: 'node',
    setupFiles: ['./vitest.setup.js'],
    // Placeholder Firebase config, so the suite never depends on a .env.
    //
    // Three pure-logic tests reach src/lib/firebase.js through an import chain,
    // and getAuth() throws auth/invalid-api-key when the key is undefined. On a
    // machine that has already been set up, .env supplies one and everything
    // passes; a fresh clone has no .env, so those three suites failed to load
    // and nobody checking the repo out could verify it. Found by cloning the
    // branch into a temp directory and running verify there, which is the only
    // way this class of "works on my disk" ever shows up.
    //
    // These values reach no network: every test that touches data mocks the
    // Firestore layer. They only have to exist and look real.
    env: {
      VITE_FIREBASE_API_KEY: 'test-api-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'test.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'test-project',
      VITE_FIREBASE_STORAGE_BUCKET: 'test.appspot.com',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '0',
      VITE_FIREBASE_APP_ID: '1:0:web:test',
      VITE_FIREBASE_MEASUREMENT_ID: 'G-TEST',
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: false,
      includeAssets: ['icon-192.png', 'icon-512.png'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest}', 'assets/inter-latin-wght-normal-*.woff2'],
      },
    }),
  ],
})
