import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // Built pages load from the app bundle, so asset links stay relative.
  base: './',
  // The app bundle includes the icon; the page has no public assets.
  publicDir: false,
  plugins: [react()],
  // `tauri dev` loads the page from this port.
  server: { port: 5173, strictPort: true },
  clearScreen: false,
  build: {
    // The app's web view is the system WebKit; Big Sur gets Safari 16 updates.
    target: 'safari16',
    rollupOptions: {
      output: {
        // Split the heavy, rarely-changing libraries out of the app chunk so a code
        // change doesn't invalidate a megabyte of vendor code.
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          // Keep React out of the editor chunk so the shell and Quick Capture
          // can render without importing the writing tools.
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id) || id.includes('commonjsHelpers')) return 'react';
          if (/node_modules\/(@tiptap\/|prosemirror-)/.test(id)) return 'editor';
          if (/node_modules\/(lowlight|highlight.js)\//.test(id)) return 'syntax';
          if (/node_modules\/katex\//.test(id)) return 'math';
        }
      }
    },
    chunkSizeWarningLimit: 700
  }
})
